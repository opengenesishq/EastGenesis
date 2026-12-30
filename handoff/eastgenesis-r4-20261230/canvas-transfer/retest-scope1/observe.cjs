'use strict'
// Preload in the temporary loopback challenge only. All data stays in memory
// except fixed keys, known enumerations, counters and ratios. No message text.
const fs = require('node:fs'), path = require('node:path'), http = require('node:http')
const { StringDecoder } = require('node:string_decoder')
const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const label = process.argv[3]
assert(/^[\w-]+$/.test(label) && path.resolve(process.argv[1]) === path.join(__dirname, 'run.cjs') && process.argv[4] === 'live')
const observed = []
const file = path.join(__dirname, label, 'observer.json')
const digest = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex')
function stats(text) {
  const groups = new Map()
  for(let i=0;i+12<=text.length;i++){
    const k=text.slice(i,i+12)
    groups.set(k,(groups.get(k)||0)+1)
  }
  return {chars:text.length, lines:text.split('\n').length-1, repeated12:Math.max(0,Math.round(100*(1-groups.size/Math.max(1,text.length-11))))*(text.length>=12?1:0),
    top12:Math.max(0,...groups.values()), spaces:(text.match(/\s/g)||[]).length, punctuation:(text.match(/[\[\]{}":,()/\\]/g)||[]).length }
}
function observe(up, entry) {
  const decoder = new StringDecoder('utf8')
  let pending='', answer='', reason=''
  const tools=new Map()
  const event = line => {
    if(!line.startsWith('data:')) return
    line=line.slice(5).trim()
    if(line==='[DONE]'){entry.done=true;return}
    let data
    try {data=JSON.parse(line)} catch {entry.invalid++;return}
    entry.events++
    if(data.usage) entry.tokens=[data.usage.prompt_tokens,data.usage.completion_tokens].map(n=>Number.isInteger(n)?n:null)
    if(data.timings) entry.timingTokens=[data.timings.prompt_n,data.timings.predicted_n].map(n=>Number.isInteger(n)?n:null)
    for(const c of data.choices||[]){
      if(c.finish_reason)entry.finish=['stop','length','tool_calls','content_filter'].includes(c.finish_reason)?c.finish_reason:'other'
      const d=c.delta||c.message||{}
      if(typeof d.content==='string')answer+=d.content
      if(typeof d.reasoning_content==='string')reason+=d.reasoning_content
      for(const call of d.tool_calls||[]){
        const k=call.index??0
        if(!tools.has(k))tools.set(k,{fragments:0,raw:'',labels:0})
        const t=tools.get(k)
        t.fragments++
        if(call.function?.name)t.labels++
        if(typeof call.function?.arguments==='string')t.raw+=call.function.arguments
      }
    }
  }
  up.on('data',chunk=>{
    try {
      pending+=decoder.write(chunk)
      const lines=pending.split('\n')
      pending=lines.pop()
      for(const line of lines)event(line)
    } catch {entry.invalid++}
  })
  up.on('end',()=>{
    try {
      event(pending+decoder.end())
      entry.content=stats(answer)
      entry.reasoning=stats(reason)
      entry.calls=[...tools.values()].map(({raw,labels,fragments})=>{
        let valid=false, count=null, old=null, next=null
        try{
          const item=JSON.parse(raw)
          valid=true
          if(Array.isArray(item?.replacements))count=item.replacements.length
          if(typeof item?.replacements?.[0]?.old_str==='string')old=stats(item.replacements[0].old_str)
          if(typeof item?.replacements?.[0]?.new_str==='string')next=stats(item.replacements[0].new_str)
        }catch{}
        return {fragments,labels,valid,count,old,next,...stats(raw)}
      })
    } catch {entry.invalid++}
  })
}
const request=http.request
http.request=function(options,...args){
  const outgoing=request.call(this,options,...args)
  if(options?.hostname==='127.0.0.1'&&options?.path==='/v1/chat/completions'&&options?.method==='POST'){
    const entry={events:0,invalid:0,done:false}
    observed.push(entry)
    const send=outgoing.end
    outgoing.end=function(text,...rest){
      try{
        const body=JSON.parse(text)
        for(const key of ['max_tokens','max_completion_tokens','temperature','seed','parallel_tool_calls','stream']){
          if(['number','boolean'].includes(typeof body[key]))entry[key]=body[key]
        }
        entry.tools=body.tools?.length
      }catch{entry.invalid++}
      return send.call(this,text,...rest)
    }
    outgoing.prependOnceListener('response',up=>observe(up,entry))
  }
  return outgoing
}
process.on('exit',()=>{
  const result=path.join(__dirname,label,'results.json')
  if(observed.length&&fs.existsSync(result))fs.writeFileSync(file,JSON.stringify({observer:digest(__filename),result:digest(result),observed},null,2)+'\n',{flag:'wx'})
})
