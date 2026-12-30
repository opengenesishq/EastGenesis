import { clipToolOutput } from './tool-output'
import type { ReadPage } from './read-context'

// Each page must fit *after* JSON escaping and the source envelope. Keep a
// paragraph break when practical. Neither version nor coverage is supplied by
// the model. Page numbers only select text within the already approved file.
function splitMaterial(content: string): string[] {
  const pages: string[] = []
  let start = 0
  while (start < content.length) {
    let end = Math.min(content.length, start + 6000)
    while (JSON.stringify(content.slice(start, end)).length > 11900) {
      end = start + Math.floor((end - start) * 0.75)
    }
    if (end < content.length) {
      const line = content.lastIndexOf('\n', end - 1)
      if (line > start + (end - start) * 0.65) end = line + 1
      if (/[\ud800-\udbff\r]/.test(content[end - 1])) end--
    }
    if (end <= start) throw Error('无法安全分段读取来源文件。')
    pages.push(content.slice(start, end))
    start = end
  }
  return pages.length ? pages : ['']
}

// Preserve every character and its order for repeated rows. Unlike a natural
// language summary, the representation has a deterministic inverse and can
// carry embedded quotes, whitespace, CRLF and literal control-like strings.
interface RepeatedLine {text:string;repeat:number}
interface NumberedLines {prefix:string;first:string;last:string;suffix:string}

// A range is emitted only after reproducing every literal line, including its
// line ending. Keep decimal strings so leading zeros survive JSON round trips.
// A missing number, an exception and a changed separator end the range.
function numberedLines(lines:string[],index:number):{run:NumberedLines;count:number}|undefined {
  const first=lines[index]
  if (index+3>=lines.length || first.length>1024 || first===lines[index+1])return
  let pos=0
  const next=lines[index+1]
  while(pos<first.length && first[pos]===next[pos])pos++
  if(!/[0-9]/.test(first[pos]??'') || !/[0-9]/.test(next[pos]??''))return
  while(pos>0 && /[0-9]/.test(first[pos-1]))pos--
  const digits=first.slice(pos).match(/^\d+/)?.[0]
  if(!digits || digits.length>12)return
  const prefix=first.slice(0,pos), suffix=first.slice(pos+digits.length)
  let count=1, last=digits
  while(index+count<lines.length){
    const value=String(Number(digits)+count).padStart(digits.length,'0')
    if(value.length!==digits.length || prefix+value+suffix!==lines[index+count])break
    last=value
    count++
  }
  if(count>=4)return {run:{prefix,first:digits,last,suffix},count}
}

function encodeMaterial(material:string) {
  if (material.length < 512) return {material}
  const lines=material.match(/[^\n]*\n|[^\n]+$/g)??[]
  const runs:Array<RepeatedLine|NumberedLines>=[]
  let numbered=false
  for (let i=0;i<lines.length;) {
    const range=numberedLines(lines,i)
    if(range){
      runs.push(range.run)
      i+=range.count
      numbered=true
      continue
    }
    const line=lines[i++]
    const last=runs.at(-1)
    if (last && 'text' in last && last.text===line) last.repeat++
    else runs.push({text:line,repeat:1})
  }
  const encoding=numbered
    ? 'in order: repeat text verbatim, or prefix + each decimal number from first to last inclusive (keep width) + suffix'
    : 'repeat each text verbatim in order'
  const packed={encoding,material:runs}
  if (JSON.stringify(packed).length < JSON.stringify({material}).length * 0.75) return packed
  return {material}
}

export function citationPage(source: string, content: string, requested: unknown):
  { output: string; page: ReadPage } {
  const index = requested === undefined ? 1 : requested
  if (typeof index !== 'number' || !Number.isSafeInteger(index) || index < 1)
    throw Error('请按 read_file 返回的正整数页码读取资料。')
  const chunks = splitMaterial(content)
  const total = chunks.length
  if (index > total || total > 256) throw Error('来源文件页码超出范围，请重新读取第一页。')
  const payload = encodeMaterial(chunks[index - 1])
  const output = JSON.stringify(total === 1
    ? { source, ...payload }
    : { source, page:index, pages:total, next_page:index < total ? index + 1 : null, ...payload })
  if (clipToolOutput(output) !== output) throw Error('资料分段仍超限，未计入阅读进度。')
  return {output, page:{index,total}}
}
