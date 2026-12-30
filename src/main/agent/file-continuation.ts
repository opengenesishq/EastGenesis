import type { TranscriptEntry } from '../../shared/types'
import { createHash } from 'node:crypto'
import { resolve } from 'node:path'
import { readFileSync, statSync } from 'node:fs'
import { resolveExistingProjectPathSync } from '../utils/safe-project-path'
import type { RunFileReads } from './read-context'

// Do not turn a conditional prohibition, a quoted instruction, or an exception
// for a second file into a blanket refusal to deliver the requested file.
export function explicitReadOnly(text:string):boolean {
  const request=text.replace(/“[^”]*”|「[^」]*」|"[^"]*"|\x60[^\x60]*\x60/g,' ')
  const negative=/(?:只读不写|(?:不要|不|禁止|不得)(?:再|去)?(?:写|修改|创建|更改)(?:入)?(?:任何)?文件|\b(?:without writing(?: files?)?|no writing|no changes to files|do not (?:edit anything|write (?:any )?files?)|read[ -]only mode)\b)/gi
  const remaining=request.replace(negative,' ')
  if (request===remaining) return false
  // A passive report of a completed change is not an instruction to write.
  const rest=remaining.replace(/(?:已(?:经)?被?|刚刚被|被人)(?:重新)?(?:写入|保存|修改|生成|删除|另存|创建|追加|替换|更新)(?:了)?/g,' ')
  if (/(?:写入|新建|保存|修改|生成|删除|另存|创建|追加|替换|输出到|\b(?:write|save|create|edit|update|append|overwrite|modify|except|otherwise)\b)/i.test(rest))return false
  return request.split(/[。；\n]|[.;]\s/).some(sentence=>
    !/(?:若|如果|否则|除非|除了|但(?:是)?(?:可|要)|\b(?:if|unless|except)\b)/i.test(sentence) &&
    sentence.replace(negative,' ')!==sentence)
}

// A plain filename with spaces must be quoted. Never narrow a request by
// guessing the suffix of a path, a second file name or a quoted instruction.
function singleLocalName(text:string):string|undefined {
  if (!text || text.length>24000 || /[/\\\u0000]/.test(text) ||
      (text.match(/\.(?:txt|md|log|csv|json|tsv)\b/gi)??[]).length!==1)return
  const pattern=/(?:["“「《'\x60]([\p{L}\p{N}_ .-]{1,128}\.(?:txt|md|log|csv|json|tsv))["”」》'\x60]|(?:^|[\s，,、。；;：(（:])([\p{L}\p{N}_.-]{1,128}\.(?:txt|md|log|csv|json|tsv))\b(?!\.[\p{L}\p{N}_-]))/iu
  const match=pattern.exec(text)
  if(!match)return
  const name=match[1]??match[2].replace(/^(?:(?:先|请|帮我|再|然后|并)){0,6}(?:重读|重新读取?|重新查阅|重看|再看一遍|再读一遍|读取|阅读|查阅|读|写入|生成|保存为?|新建|创建)/u,'')
  if(!match[1] && name===match[2] && match.index>0 &&
    !/(?:[，,、。；;：(（:]|重读|重新读取?|重新查阅|重看|再看一遍|再读一遍|读取|阅读|查阅|读|写入|生成|保存为?|新建|创建|\b(?:re-?read|read|open|create|write|save|review|to|as|file))\s*$/iu.test(text.slice(0,match.index)))return
  if (!name || name.length>128 || name.trim()!==name || name.startsWith('.') || name.includes('..'))return
  return name
}

export function explicitReread(text:string):string|undefined {
  if (!explicitReadOnly(text))return
  const request=text.replace(/“[^”]*”|「[^」]*」|"[^"]*"|\x60[^\x60]*\x60/g,' ')
  if (/(?:不|别|禁止|不要|不用|无需|不许|不得|只用|仅用).{0,7}(?:重读|重新读|重新查阅|再看|再读|重看)|\b(?:if|unless|without|never|do not|don['’]t|no need to)\b[^.。\n]{0,20}\b(?:re-?)?read\b|(?:若|如果|除非)[^。；\n]{0,24}(?:重读|重新读|重新查阅|再读|重看)/i.test(request))return
  if (!/(?:重读|重新读|重新查阅|再(?:看|读)一遍|重看|\b(?:re-?read|read .{1,140} again)\b)/i.test(request))return
  return singleLocalName(text)
}

export interface PriorFile {
  file:string
  output:string
  digest:string
}

export function needsPriorSource(text:string):boolean {
  return /(?:其他不变|其余不变|其他.{0,6}照旧|沿用(?:原|上)|按(?:照)?(?:刚才|上次|之前)(?:确认|约定|决定)|\b(?:as agreed|as before|other fields.{0,12}(?:remain|stay|unchanged)|previously agreed|prior decision)\b)/i.test(text) &&
    /(?:写入|新建|创建|生成|保存|\b(?:write|create|save)\b)/i.test(text) &&
    !/(?:不要.{0,6}读|不(?:再|用|许|要)读|只用|仅用|禁止.{0,6}读|无需.{0,6}读|without (?:re)?reading|do not (?:re)?read|use only|\b(?:instead|unless|except)\b)/i.test(text)
}

/** Narrow dependency for a follow-up based on one explicit earlier decision
 * file. Never trust a model's filename hint, replay a former grant, or insert
 * a previous tool result into a new model request. Ambiguity disables it. */
export function priorDecisionSource(text:string,entries:TranscriptEntry[]):PriorFile|undefined {
  if(!needsPriorSource(text) || explicitReadOnly(text))return
  const output=singleLocalName(text)
  if (!output || !/\.(?:md|txt)$/i.test(output))return
  const choices=new Map<string,string>()
  let readId:string|undefined, candidate:string|undefined, digest:string|undefined
  let accepted=0
  for (const {event} of entries.slice(-500)) {
    if(event.kind==='checkpoint-restore') {choices.clear();candidate=undefined;continue}
    if(event.kind==='user-message') {
      candidate=undefined
      readId=digest=undefined
      const question=event.text
      if (!question || !/冲突|意见不一|两种.{0,6}决定|确认.{0,5}数量|\b(?:conflict|disagree|resolve|approval|approved)\b/i.test(question) ||
          /未批准|转述|未签|作废|无效|忽略|unapproved|unsigned|discarded|invalid|external suggestion/i.test(question)) continue
      const source=singleLocalName(question)
      if(source && source.toLowerCase()!==output.toLowerCase())candidate=source
    } else if(event.kind==='assistant-message' && candidate) {
      for(const b of event.blocks) {
        if(b.type!=='tool_use' || b.name!=='read_file' || !b.input ||
          typeof b.input!=='object' || Array.isArray(b.input))continue
        const input=b.input as Record<string,unknown>
        if(input.path===candidate && input.page===undefined && typeof b.id==='string' && b.id)readId=b.id
      }
    } else if(event.kind==='tool-result' && candidate && readId && event.toolUseId===readId && !event.isError) {
      const material=event.content
      if (typeof material==='string' && material.length>0 && material.length<=24000 &&
        !/输出截断|REDACTED|content_omitted|contentIncluded|[\u0000\ufffd]/i.test(material))
        digest=createHash('sha256').update(material).digest('hex')
      readId=undefined
    } else if (event.kind==='turn-result') {
      if (!event.isError && candidate && digest && event.fileReceipt?.reads===1 && !event.fileReceipt.failed &&
          !event.fileReceipt.confirmed && !event.fileReceipt.pending && !event.fileReceipt.citedSources) {
        choices.set(candidate,digest)
        accepted=0
      } else if(event.fileReceipt?.confirmed || event.fileReceipt?.pending)choices.clear()
      candidate=undefined
      if(++accepted>8)choices.clear()
    }
  }
  if(choices.size!==1)return
  const [file,hash]=[...choices][0]
  return {file,digest:hash,output}
}

export function verifyPriorSource(prior:PriorFile|undefined,run:string|undefined,cwd:string,
  path:unknown,reads:RunFileReads,allowed:(file:string)=>boolean):string|undefined {
  if(!prior || typeof path!=='string' || resolve(cwd,path)!==resolve(cwd,prior.output))return
  if(!allowed(prior.file))return '原资料读取权限已变化，请先核对授权。'
  const digest=reads.get(run,cwd,prior.file)
  if(!digest)return '原文未随历史记录恢复，请先按当前权限用 read_file 重新读取原始决策资料。'
  const stale='原始决策资料与此前读取时不同，请明确确认最新依据再写入。'
  if(digest!==prior.digest)return stale
  try {
    const source=resolveExistingProjectPathSync(cwd,prior.file)
    if(statSync(source.fullPath).size>200*1024 ||
       createHash('sha256').update(readFileSync(source.fullPath)).digest('hex')!==digest)return stale
  } catch {return '原始决策资料不可用，请先确认。'}
}
