import { basename, extname, relative, resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { readFileSync, statSync } from 'node:fs'
import { resolveExistingProjectPathSync } from '../utils/safe-project-path'
import type { RunFileReads } from './read-context'
import { declinesDecision, requestedAction, type DecisionAction } from './decision-action'

/** A narrow check for explicit, named, local-source requests. No inference
 * from project files, system prompts, filenames in tool output or old turns.
 * Presence is necessary for a citation, but is never proof of entailment. */
export interface CitationRequest {
  inputs: string[]
  output: string
  adjacent?: true
  decision?: true
  verdictLanguage?: 'zh'|'en'
  action?: DecisionAction
  sourceFirst?: true
}

// Restrict the automatic check to an unambiguous list of flat file names.
// Separate Chinese verbs/conjunctions only at syntax boundaries so filenames
// inside quotes or containing words such as "和" remain unchanged.
const namesIn = (text: string, output=false): string[] => {
  if (/[/\\]/.test(text)) return []
  const normalized = text.trimStart()
    .replace(/^(?:(?:请|帮我|先|然后|并|再)){0,6}(?:读取|读完|阅读|查阅|根据|对比|比较|分析|参考|资料|生成|创建|起草|撰写|写入|写到|写一份|保存为?|输出到?|产出|交付)/u, ' ')
    .replace(/(\.(?:txt|md|csv|json|log|tsv))\s*(?:以及|和|及|与|还有)(?=[\p{L}\p{N}_-])/giu,'$1 ')
  const names: string[]=[]
  const namePattern=/(?:["“「《'`]([\p{L}\p{N}_ .-]{1,128}\.(?:txt|md|csv|json|log|tsv))["”」》'`]|(?<![\w./\\-])([\p{L}\p{N}_.-]{1,128}\.(?:txt|md|csv|json|log|tsv))\b(?!\.[\p{L}\p{N}_-]))/giu
  for (const match of normalized.matchAll(namePattern)) {
    const name=match[1] ?? (output ? match[2].replace(/^.{1,16}(?:保存为|写入|保存到|输出到|到)(?=[\p{L}\p{N}_-])/u,'') : match[2])
    if(name.startsWith('.') || name.includes('..') || name.trim()!==name || name.length>128)return []
    names.push(name)
  }
  // Never silently drop a directory-qualified or otherwise unsupported source.
  if(names.length!==(text.match(/\.(?:txt|md|csv|json|log|tsv)\b/gi)?.length??0)) return []
  return names
}

export function explicitCitations(request: string): CitationRequest | undefined {
  if (!request || request.length>24000 || /(?:不(?:要|用|必|需)|无需|禁止|省略|不得|omit|without|don't|do not)[^。;；\n]{0,18}(?:文件名|来源|引用|file ?name|cit(?:e|ation))/i.test(request)) return
  if (!/(?:每[一份个条项处段]+|所有|分别|逐[条一项份])[^。；\n]{0,25}(?:标出|标明|列出|注明|标注|写明|包含|附上|保留)[^。；\n]{0,12}文件名|\b(?:cite|include|mention|show|list)\b[^.\n]{0,32}\b(?:all|every|each)\b[^.\n]{0,32}\bfile ?names?\b/i.test(request)) return
  const division=request.search(/生成|创建|起草|撰写|写(?:入|到|一份)|保存|输出|产出|交付|\b(?:write|create|save|produce|deliver)\b/i)
  if(division<0)return
  const before=request.slice(0,division)
  if(!/(?:读取|读完|阅读|查阅|根据|对比|比较|分析|参考|资料|\b(?:read|compare|review|use|analyze)\b)/i.test(before))return
  const inputs=[...new Set(namesIn(before))]
  const outputs=[...new Set(namesIn(request.slice(division),true).filter(f=>!inputs.includes(f)))]
  if(inputs.length<2 || inputs.length>12 || outputs.length!==1 || !/\.(?:md|txt)$/i.test(outputs[0]))return
  if(inputs.some(name=>name.length>128 || name.includes('..') || basename(name)!==name))return
  const adjacent=/(?:就近|紧接|(?:每(?:个|条)?来源|事实|结论|数据)?旁边?|逐(?:条|句))[^\n。]{0,15}(?:标注|标出|标明|注明|引用|附上)|(?:alongside|beside|next to|adjacent to|inline with) (?:its |the |each )?(?:facts?|claims?|findings?|statements?)/i.test(request)
  // Do not turn a filename or a quoted example into a decision instruction.
  const intent=[...inputs,outputs[0]].sort((a,b)=>b.length-a.length)
    .reduce((s,name)=>s.replaceAll(name,' '),request)
    .replace(/[“「《][^”」》\n]{0,240}[”」》]|"[^"\n]{1,240}"/gu,' ')
  const action=adjacent ? requestedAction(intent) : undefined
  const decision=adjacent && !declinesDecision(intent) &&
    /(?:与否|是否|能否|准不准|可否|达标情况|\b(?:whether|go or no.go|pass or fail)\b)/i.test(intent) &&
    (action || /(?:达标|合格|符合|通过|放行|完成|验收|移交|交付|审核|批准|上线|许可|门槛|标准|条件|要求|启动|开始|出货|发货|放款|启用|准入|\b(?:requirements?|threshold|pass|fail|qualif\w*|allow\w*|permitted|approv\w*|eligible|start|ready|meets?|satisf\w*|ship|release|complet\w*)\b)/i.test(intent)) &&
    !/(?:%|％|百分|比例|比率|合格率|通过率|计算|换算|推算|推导|估算|同比|环比|\b(?:percent\w*|rate|ratio|calculat\w*|estimat\w*|derive\w*|compute\w*)\b)/i.test(intent)
  const base:CitationRequest={inputs,output:outputs[0],...(adjacent?{adjacent:true as const}:{})}
  if(!decision)return base
  const verdictLanguage: 'zh'|'en'=/\b(?:in )?English\b|用英文|英语/i.test(intent)?'en':
    /(?:中文|\bChinese\b|[\u4e00-\u9fa5]{3,})/i.test(intent)?'zh':'en'
  // A per-source attribution labels the entire excerpt, including subsequent
  // sentences and caveats. Per-claim references keep the suffix convention.
  const sourceFirst=/(?:每(?:一)?(?:个|份|条)?|各(?:个|份)?|逐份|按)(?:来源|资料|材料|原始记录)(?:旁|边|逐|分|标|注)|\b(?:by source|per source|each source|each input document)\b/iu.test(intent)
  return {...base,decision:true,verdictLanguage,...(sourceFirst?{sourceFirst:true as const}:{}),...(action?{action}:{})}
}

const word = /[a-zA-Z0-9_-]/
export function includesSourceName(content:string,name:string):boolean {
  let i=-1
  while ((i=content.indexOf(name,i+1))!==-1) {
    const after=i+name.length
    if (i>0 && (word.test(content[i-1]) || content[i-1]==='.'))continue
    if (word.test(content[after]??'') || content[after]==='.'&&word.test(content[after+1]??''))continue
    return true
  }
  return false
}

/** Reject a bare bibliography only when the user asks for local attribution.
 * This is a placement check. It cannot decide whether a statement is true. */
export function hasAttributedLine(content:string, name:string, sources:string[]): boolean {
  return content.split(/\r\n?|\n/).some(line=>{
    if (!includesSourceName(line,name))return false
    let rest=line
    for(const source of sources)rest=rest.replaceAll(source,' ')
    rest=rest.replace(/\b(?:references?|file(?:names?)?|based on|and|from|cited|source(?:s)?|see|also)\b|来源|参考|文献|原文件名?|资料|依据|引文|引用|数据源|取自|以及|和|与/giu,'')
    return /[\p{L}\p{N}]/u.test(rest)
  })
}

// The check is intentionally narrower than fact checking. It enforces
// placement of decision lines and rejects unsupported quoted percentages.
// It cannot decide whether a given source entails a user's conclusion.
function percents(text:string):string[] {
  return Array.from(text.normalize('NFKC').matchAll(/(?<![\d.])([+−-]?\d+(?:\.\d+)?)\s*%/gu),m=>
    m[1].replace('−','-').replace(/^\+/,'').replace(/\.0+$/,'').replace(/(\.\d*?[1-9])0+$/,'$1'))
}

export function decisionLineProblem(content:string,materials:ReadonlyMap<string,string>):string|undefined {
  const references=[...materials.keys()]
  const facts=new Map([...materials].map(([name,data])=>[name,new Set(percents(data))]))
  for(const line of content.split(/\r\n?|[\n\u2028\u2029]/)){
    const t=line.trim()
    if(!t || /^#{1,6}\s+[^:：%\d]*$/u.test(t) || !/[\p{L}\p{N}]/u.test(t))continue
    const names=references.filter(name=>includesSourceName(t,name))
    if(!names.length){
      if(/^(?:[-*+>]\s+|\d+[.)、]\s*|[^:：\r\n]{1,20}[：:])|[%％\d]/u.test(t))
        return '有一行判断、事项或数值缺少来源。请把原文件名放在同一行，相关责任人及期限可以合并。'
      continue
    }
    let body=t
    for(const file of names)body=body.replaceAll(file,' ')
    for (const value of percents(body)) {
      if(!names.some(name=>facts.get(name)?.has(value)))
        return '同一行所引资料没有这个百分比。请保留原数量和原单位，避免把数量当成百分率。如需换算，请先确认计算口径。'
    }
  }
}

export function citationProblem(request:CitationRequest|undefined, run:string|undefined,
  cwd:string, path:unknown, content:unknown, reads:RunFileReads,
  canRead:(relativeName:string)=>boolean):string|undefined {
  if(!request || !run || typeof path!=='string' || typeof content!=='string' ||
      relative(resolve(cwd),resolve(cwd,path))!==request.output || !['.md','.txt'].includes(extname(path).toLowerCase()))return
  const missing:string[]=[]
  const materials = new Map<string,string>()
  for (const file of request.inputs) {
    if(!canRead(file))return '原资料的读取权限发生变化，已停止。'
    const hash=reads.get(run,cwd,file)
    if(!hash) {
      const next=reads.nextPage(run,cwd,file)
      return next ? '请先用 read_file 继续读取 '+file+'，尚缺第 '+next+' 页。' :
        '请先用 read_file 在本轮完整读取明确指定的来源文件 '+file+'，再提交正文。'
    }
    try {
      const source=resolveExistingProjectPathSync(cwd,file)
      if(statSync(source.fullPath).size>200*1024)return '来源文件过大，请重新读取并核对。'
      const raw=readFileSync(source.fullPath)
      if(raw.length>200*1024 || createHash('sha256').update(raw).digest('hex')!==hash)return '来源文件已变化，请重新读取并核对。'
      if(request.decision)materials.set(file,raw.toString('utf8'))
    } catch { return '无法复核来源，请检查文件是否可用。' }
    if(!includesSourceName(content,file))missing.push(file)
  }
  if(missing.length)return '正文缺少用户要求的原文件名 '+JSON.stringify(missing)+'。请按实际来源逐条标注，重新提交完整正文。'
  if(request.adjacent && request.inputs.some(file=>!hasAttributedLine(content,file,request.inputs)))
    return '用户要求就近标注。请把文件名放在对应事实的同一行，仅列出处无法核对。'
  if(request.decision)return decisionLineProblem(content,materials)
}
