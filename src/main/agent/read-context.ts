import { resolve } from 'node:path'

/** Only remember the hash of a successful read in this live run. Never allow a
 * tool argument to select or supply the guard. Expired or truncated reads cannot
 * authorize short matches: the planner compares the entire current file. */
export interface ReadPage {
  index: number
  total: number
}

interface FileStamp {
  sha256: string
  complete: boolean
  pages?: Set<number>
  total?: number
  repeatedCode?: boolean
}

export class RunFileReads {
  private run?:string
  private stamps = new Map<string,FileStamp>()
  clear():void {
    this.stamps.clear()
    this.run=undefined
  }
  private key(run:string,cwd:string,file:string):string {
    if(this.run!==run){this.stamps.clear();this.run=run}
    return resolve(cwd,file)
  }
  record(run:string,cwd:string,file:string,sha256:string,complete:boolean,page?:ReadPage,repeatedCode=false):void {
    if(!run || !file || !/^[0-9a-f]{64}$/.test(sha256))return
    const key=this.key(run,cwd,file)
    const previous = this.stamps.get(key)
    const stamp: FileStamp = previous?.sha256===sha256 ? previous : {sha256,complete:false}
    if (complete && !page) {
      stamp.complete = true
      stamp.repeatedCode = repeatedCode
    }
    // Only the trusted serializer reports page counts. Calls may arrive in
    // parallel, out of order, replayed, or with different file versions.
    if (page && Number.isSafeInteger(page.index) && Number.isSafeInteger(page.total) &&
      page.index>=1 && page.index<=page.total && page.total<=256) {
      if (stamp.total!==page.total) {
        stamp.total=page.total
        stamp.pages=new Set()
      }
      stamp.pages?.add(page.index)
      if (stamp.pages?.size===page.total) stamp.complete=true
    }
    this.stamps.delete(key)
    if(this.stamps.size>=32)this.stamps.delete(this.stamps.keys().next().value!)
    this.stamps.set(key,stamp)
  }
  get(run:string|undefined,cwd:string,file:unknown,requireFull=true):string|undefined {
    if(!run||run!==this.run||!file||typeof file!=='string')return
    const stamp=this.stamps.get(resolve(cwd,file))
    if(stamp && (stamp.complete || !requireFull))return stamp.sha256
  }
  nextPage(run:string,cwd:string,file:string):number|undefined {
    if (!run || run!==this.run) return
    const stamp=this.stamps.get(resolve(cwd,file))
    if (!stamp?.total || stamp.complete) return
    for(let i=1;i<=stamp.total;i++) if(!stamp.pages?.has(i))return i
  }
  hasRepeatedCode(run?:string):boolean {
    return !!run && run===this.run && Array.from(this.stamps.values()).some(stamp=>stamp.repeatedCode)
  }
  hasCsv(run?:string):boolean {
    return !!run && run===this.run && Array.from(this.stamps.keys()).some(key=>/\.csv$/i.test(key))
  }
}

/** Return one bit of shape information. Never copy source text into tool
 * metadata, history instructions or another turn. */
export function repeatedCodeLines(path:string,content:string):boolean {
  if(!/\.(?:[cm]?[jt]sx?|py|go|rs|java|cs|c|cc|cpp|hpp|rb|php|kt|swift|scala|vue)$/i.test(path))return false
  const seen=new Set<string>()
  for(const raw of content.split('\n')){
    const line=raw.trim()
    if(line.length<4 || !/[\p{L}\p{N}]/u.test(line) || /^(?:\/\/|#|\*)/.test(line))continue
    if(seen.has(line))return true
    seen.add(line)
  }
  return false
}

/** For a single uniquely matched whole line, preserve actual whitespace and
 * add neighbouring source lines. No fuzzy matching or replace-all is used. */
export function anchoredLine(content:string,oldLine:string,newLine:string,preceding?:string) {
  if(preceding!==undefined && (typeof preceding!=='string' || !preceding.trim() ||
    preceding.length>4096 || /[\r\n\0]/.test(preceding)))return
  if(!oldLine.trim()||!newLine.trim()||oldLine.length>4096||newLine.length>4096||
    /[\r\n\0]/.test(oldLine+newLine)||oldLine.trim()===newLine.trim())return
  const lines=content.split('\n')
  const matches:number[]=[]
  for(let i=0;i<lines.length;i++) {
    if(lines[i].trim()!==oldLine.trim())continue
    if(preceding!==undefined && (!i || lines[i-1].replace(/\r$/,'')!==preceding))continue
    matches.push(i)
  }
  if(matches.length!==1)return
  const index=matches[0]
  const whole=lines[index]
  const prefix=whole.match(/^\s*/)?.[0]??''
  const suffix=whole.match(/\s*$/)?.[0]??''
  const oldPrefix=oldLine.match(/^\s*/)?.[0]??''
  const oldSuffix=oldLine.match(/\s*$/)?.[0]??''
  if((oldPrefix && oldPrefix!==prefix) || (oldSuffix && oldSuffix!==suffix.replace(/\r$/,'')) ||
     oldPrefix!==newLine.match(/^\s*/)?.[0] || oldSuffix!==newLine.match(/\s*$/)?.[0])return
  const next=prefix+newLine.trim()+suffix
  let start=index,end=index,n=1
  while(n<3 && (start>0||end<lines.length-1)){
    if(start>0 && lines[--start].trim())n++
    if(end<lines.length-1 && lines[++end].trim())n++
    if(end-start>48)return
  }
  if(n<3)return
  const before=lines.slice(start,end+1)
  const after=before.slice()
  after[index-start]=next
  const old_str=before.join('\n')
  if(old_str.length>32768 || content.indexOf(old_str)!==content.lastIndexOf(old_str))return
  return {old_str,new_str:after.join('\n'),replace_all:false}
}