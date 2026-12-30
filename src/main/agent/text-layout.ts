import { resolve } from 'node:path'


// A user may ask to review a proposed change even inside an already allowed
// file scope. This can only ADD a one-shot approval, never grant authority.
// Only the current user message is consulted. Ignore quoted example text.
export function requestsWriteApproval(text:string):boolean {
  const clean=text.replace(/“[^”]*”|「[^」]*」|"[^"]*"|\x60[^\x60]*\x60/gu,' ')
  return clean.split(/[。！？\r\n;；]|[.?!](?:\s|$)/u).some(part=>{
    if(/(?:无需|不用|不需要|不必|不要|别|跳过|无需再).{0,8}(?:确认|审批|核准)|(?:示例|例如|举例)|\b(?:without (?:my )?(?:confirmation|approval)|do not ask|don't ask|no (?:need|approval|confirmation)|for example)\b/iu.test(part))return false
    return /(?:写入|写文件|写盘|落盘|保存|覆盖|修改)(?:文件|内容|结果|正文|成稿)?(?:之)?前.{0,18}(?:让我(?:先)?(?:看|确认|审批|核准|过目)|我(?:的)?(?:确认|审核|审批|同意|核准)|向我确认|问我|请我确认)|(?:等(?:待)?|经(?:过)?|待|让|由|得到|取得|要|需)我(?:的)?(?:确认|同意|审批|核准|审核|批准).{0,9}(?:再|后|才)(?:能|可以|允许|进行)?(?:写入|写文件|写盘|落盘|保存|覆盖|修改)|\b(?:ask me|(?:ask for |obtain |wait for |require |get )?my (?:approval|permission|confirmation)|let me (?:approve|review|confirm)|confirm with me)\b.{0,32}\bbefore (?:you )?(?:writ(?:e|ing)|sav(?:e|ing)|edit(?:ing)?|overwrit(?:e|ing))\b|\bbefore (?:you )?(?:writ(?:e|ing)|sav(?:e|ing)|edit(?:ing)?|overwrit(?:e|ing))\b.{0,40}\b(?:ask me|my (?:approval|permission|confirmation)|let me (?:approve|review)|confirm with me)\b/iu.test(part)
  })
}

export interface TextLayout {
  target:string
  lines:number
  exact:boolean
  delimiter?:','|'|'
}

const counts:Record<string,number>={一:1,二:2,两:2,三:3,四:4,五:5,六:6,七:7,八:8,九:9,十:10,one:1,two:2,three:3,four:4,five:5}

// Only explicit output constraints on one flat .txt/.md destination. An example,
// a per-record layout, a negative or a conditional is not a whole-file contract.
export function explicitTextLayout(request:string):TextLayout|undefined {
  if(!request || request.length>24000 || /[/\\\0]/.test(request))return
  const clean=request.replace(/“[^”]*”|「[^」]*」|"[^"]*"|\x60[^\x60]*\x60/g,' ')
  const start=clean.search(/新建|写入|写到|写一份|保存为|生成|创建|输出到|\b(?:write|create|save|produce)\b/i)
  if(start<0 || /(?:假如|如果|示例|例如|每.{0,6}一行|一行一|逐行|至少|追加|不要.{0,6}(?:一行|创建|新建|写入)|禁止.{0,5}(?:写入|新建)|\b(?:if|unless|examples?|at least|per (?:row|item|record)|each (?:row|item|record)|append|do not (?:write|create)|no (?:more|less) than)\b)/i.test(clean))return
  const tail=clean.slice(start)
  const outputs=Array.from(tail.matchAll(/(?:^|[\s，,。：:、])([\p{L}\p{N}_-][\p{L}\p{N}_.-]{0,120}\.(?:txt|md))\b(?!\.[\p{L}\p{N}_-])/giu))
  if(outputs.length!==1 || (tail.match(/\.(?:md|txt|csv|tsv|json|log|docx|xlsx|pptx|pdf)\b/gi)??[]).length!==1)return
  const target=outputs[0][1]
  if(target.includes('..'))return
  const claims=Array.from(tail.matchAll(/(?:^|[\s，、。；,])(?:内容(?:必须)?|全文|总共|只写)?(严格|只有|仅限|仅|最多|至多|不超过)?\s*([1-9]\d?|[一二两三四五六七八九十])\s*行(?=$|[\s，。；、,！])|\b(?:(exactly|only|at most|up to)\s+|(?:on|in)\s+)([1-9]\d?|one|two|three|four|five)\s+lines?\b/gi))
  if(claims.length!==1)return
  const matchAt=claims[0].index
  const targetAt=outputs[0].index
  if(matchAt===undefined||targetAt===undefined||matchAt<targetAt)return
  // "Write report.md. Answer in one line" constrains the chat response.
  // Never transfer that line count to the report itself.
  const between=tail.slice(targetAt+outputs[0][0].length,matchAt)
  if(between.length>60 || /(?:答复|回答|回复|告诉我|摘要|结论|说明|每|各|逐|另外|发言|单独|单位|不必|无需|不要|禁止|不是|不是说|\b(?:answer|reply|respond|each|per|summary|explain|message|separate|not)\b)/i.test(between))return
  if(/[。！？;\n；]|[.?!]\s/.test(between) && !/(?:文件|全文|正文|内容|document|file|body)/i.test(between+claims[0][0]))return
  const [,zh,cn,en,latin]=claims[0]
  const token=(cn??latin).toLowerCase()
  const lines=counts[token]??Number(token)
  const exact=!/^(最多|至多|不超过|at most|up to)$/i.test(zh??en??'')
  if(!Number.isInteger(lines)||lines<1||lines>99)return
  const delimiter=lines!==1||!exact ? undefined :
    /(?:英文|半角)逗号分隔|\bcomma[- ]separated\b/i.test(tail) ? ',' :
    /(?:半角)?竖线分隔|\bpipe[- ]separated\b/i.test(tail) ? '|' : undefined
  return {target,lines,exact,...(delimiter?{delimiter}:{})}
}


// This is a corroboration requirement, never a grant to open a file.
// Only a clear request for readback of one named text output selects a path.
export function outputReviewTarget(request:string,knownTarget?:string):string|undefined {
  if(!request || request.length>24000 || /[/\\\0]/.test(request))return
  const clean=request.replace(/“[^”]*”|「[^」]*」|"[^"]*"|\x60[^\x60]*\x60/g,' ')
  if(/(?:如果|除非|若|需要时|仅供|示例|例如|(?:不要|请勿|禁止|不能|不许|别|不用|无需|不必|不得).{0,8}(?:写|改|新建|生成|创建)|(?:不要|请勿|不必|勿|别|无需|禁止|不允许|不需要).{0,10}(?:读|核对)|\b(?:if|unless|optionally|examples?|without writing|(?:do not|never|don't) (?:write|create|edit|modify|save)|never read|do not (?:re-?)?read|without (?:re)?reading|no need to read|don't (?:re-?)?read)\b)/i.test(clean))return
  const start=clean.search(/新建|写入|写到|写一份|保存为|生成|创建|输出到|修改|修复|替换|\b(?:write|create|save|produce|modify|change|fix|replace)\b/i)
  if(start<0)return
  const tail=clean.slice(start)
  if(!/(?:读回|回读|写(?:完|好)后?(?:请|再|重新){0,4}(?:重读|读取|读一遍)|(?:修改|创建)后(?:再|重新)?读取|\bread (?:it|the (?:result|file|output|written text)) back\b|\breading it back\b)/i.test(tail))return
  if(knownTarget && !knownTarget.includes('..') && /^[\p{L}\p{N}_ -][\p{L}\p{N}_ .-]{0,120}\.(?:md|txt)$/iu.test(knownTarget))return knownTarget
  const targets=Array.from(tail.matchAll(/(?:^|[\s，,。：:、])([\p{L}\p{N}_-][\p{L}\p{N}_.-]{0,120}\.(?:txt|md))\b(?!\.[\p{L}\p{N}_-])/giu))
  if(targets.length!==1 || (tail.match(/\.(?:md|txt|csv|tsv|json|log|docx|xlsx|pptx|pdf)\b/gi)??[]).length!==1)return
  return targets[0][1].includes('..')?undefined:targets[0][1]
}

export function layoutProblem(layout:TextLayout|undefined,cwd:string,path:unknown,content:unknown):string|undefined {
  if(!layout||typeof path!=='string'||typeof content!=='string'||resolve(cwd,path)!==resolve(cwd,layout.target))return
  const rows=content.replace(/(?:\r\n|[\r\n\u0085\u2028\u2029])$/u,'').split(/\r\n|[\r\n\u0085\u2028\u2029]/u)
  if ((layout.exact ? rows.length!==layout.lines : rows.length>layout.lines) || !content.trim())
    return '正文须'+(layout.exact?'严格为':'不超过')+layout.lines+' 行，请按用户指定的格式重新整理。'
  if(layout.delimiter && !rows[0].includes(layout.delimiter))return '正文须使用用户指定的分隔符 '+layout.delimiter+'。'
}
