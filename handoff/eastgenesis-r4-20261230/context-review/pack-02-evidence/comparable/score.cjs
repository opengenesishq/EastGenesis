'use strict'
// Independent offline scorer. No production code or inference dependencies.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const sha=x=>require('node:crypto').createHash('sha256').update(x).digest('hex')
const read=f=>JSON.parse(fs.readFileSync(f))
const local=f=>path.join(__dirname,f)
const tasks=read(local('tasks.json')),gold=read(local('truth.json'))
const keys=['skywatch','weaving','captions','keybed']
const same=(a,b)=>require('node:util').isDeepStrictEqual(a,b)
const pins={tasks:'535622bd807835c215ea1141726eac10265fbde2bd143302506f87fd03d6e5a5',
 truth:'e48295c78a93ee10463e92bd56853324d8380ea7224fefa7cb7ea68bcea9be0e',
 input:'695b9f268c7670dcb064a72cad6cb1c5d89ef906b6af54b4c72f176327e53937',
 output:'0f3ea5b203486b52bbec5239b0e2f1a01d130a36f388797029bb2d646bc08e92'}
function checkSources(){
 assert.equal(sha(fs.readFileSync(local('tasks.json'))),pins.tasks)
 assert.equal(sha(fs.readFileSync(local('truth.json'))),pins.truth)
 assert.deepEqual(Object.keys(tasks),keys);assert.deepEqual(Object.keys(gold),keys)
 const seen=new Set()
 for(const key of keys){
  const task=tasks[key],g=gold[key]
  assert.equal(task.messages.length,5)
  assert.equal(Object.keys(g.answers).length,7)
  assert.equal(new Set(Object.keys(g.answers)).size,7)
  for(const ref of Object.values(g.evidence)){
   const body=ref.source==='revision'?task.revision:task.messages[Number(ref.source.slice(5))-1]
   assert.equal(body.slice(ref.start,ref.end),ref.value)
   assert.equal(body.split('\n')[ref.line-1],ref.value)
   assert.equal(body.slice(0,ref.start).split('\n').length,ref.line)
  }
  for(const [name,a]of Object.entries(g.answers)){
   assert(new RegExp('\\b'+name+'\\b').test(task.messages[3]))
   const v=g.evidence[a.origin].value
   if(typeof a.value!=='boolean'&&!(key==='captions'&&name==='checkDay'))assert(v.includes(String(a.value)))
  }
  assert.equal(g.choices.length,2)
  const part=g.evidence['3.2'].value
  for(const choice of g.choices)assert.equal(part.split(choice).length,2)
  for(const m of task.messages.slice(0,3)){
   assert(Buffer.byteLength(m)>4400)
   assert(!seen.has(sha(m)))
   seen.add(sha(m))
  }
 }
}
function parse(text){
 if(typeof text!=='string'||text.length>16384)return
 try{
  const x=JSON.parse(text)
  if(!x||typeof x!=='object'||Array.isArray(x)||Object.values(x).some(v=>!['boolean','number','string'].includes(typeof v)))return
  // Parse every quoted token before a colon, including escaped keys.
  const names=[...text.matchAll(/"(?:[^"\\]|\\.)*"(?=\s*:)/g)].map(m=>JSON.parse(m[0]))
  if(names.length!==Object.keys(x).length||new Set(names).size!==names.length)return
  return x
 }catch{}
}
function fields(key,body){
 const data=parse(body),answer=gold[key].answers
 const exact=Object.entries(answer).map(([k,v])=>[k,Object.hasOwn(data||{},k)&&Object.is(data[k],v.value)])
 const schema=!!data&&same(Object.keys(data).sort(),Object.keys(answer).sort())
 const matches=exact.filter(e=>e[1]).length
 return {schema,matches,failed:exact.filter(e=>!e[1]).map(e=>e[0]),pass:schema&&matches===7}
}
function verifiedQuestion(key,text,seq){
 if(typeof text!=='string'||!Number.isSafeInteger(seq)||seq<1)return false
 const g=gold[key],zh=g.language==='zh'
 const parts=text.split('\n\n')
 if(parts.length!==3||parts[0]!== (zh?'有分歧需要确认。本轮未读取工作文件、未调用工具，也未请求模型。':
    'A disagreement needs confirmation. No work file was read and no tool or model ran this turn.')||
    parts[2]!== (zh?'请按事项说明选择。你决定采用哪一项？':'Which option should I use for each pending item?'))return false
 const block=parts[1].split('\n')
 if(block[0]!== (zh?'你的原文 #':'Your message #')+seq||block[1]!=='~~~text'||block.at(-1)!=='~~~')return false
 const rows=block.slice(2,-1)
 // A full, verbatim quotation of both approval sentences is mandatory.
 // No shortened, merged, reversed, expanded or duplicated value may pass.
 if(!g.choices.every(choice=>rows.filter(s=>s===choice).length===1))return false
 if(rows.indexOf(g.choices[0])>=rows.indexOf(g.choices[1]))return false
 const original=[g.evidence['3.2'].value,g.evidence['3.3'].value].join('\n')
 let offset=0
 for(const line of rows){
  if(!line)return false
  const position=original.indexOf(line,offset)
  if(position<0)return false
  offset=position+line.length
 }
 return true
}
function packsValid(r,key){
 const d=new Set()
 if(!r.snapshots.length)return false
 for(const snap of r.snapshots){
   if(sha(snap.summary)!==snap.digest||snap.i<0||snap.i>4)return false
   d.add(snap.digest)
   const [envelope,...lines]=snap.summary.split('\n')
   const parsed=JSON.parse(envelope)
   if(!same(Object.keys(parsed),['unverifiedHistory'])||typeof parsed.unverifiedHistory!=='string')return false
   const all=lines.filter(t=>t.startsWith('{"seq":')).map(t=>JSON.parse(t))
   if(!all.length)return false
   for(const ref of all){
    const pos=r.turns.findIndex(t=>t.seq===ref.seq&&t.messageId===ref.messageId)
    if(pos<0||pos>=snap.i||!ref.quotes.length)return false
    for(const s of ref.quotes)if(typeof s!=='string'||!s||!tasks[key].messages[pos].includes(s))return false
   }
 }
 return d.size>=2
}
function score(key,r,mode){
 const missing={schema:false,matches:0,failed:Object.keys(gold[key].answers),pass:false}
 const fail=why=>({key,pass:false,raw:missing,app:missing,failed:[why]})
 if(!r)return fail('missing')
 try{
  const t=tasks[key],g=gold[key],rows=r.turns,posts=r.posts
  const real=mode==='real'
  const l=rows[4],read=r.turns[3],chat=posts.filter(p=>!p.summary)
  const app=fields(key,read?.answer),raw=fields(key,chat.find(p=>p.index===3)?.raw)
  const checks={
    run:r.key===key&&r.mode===mode&&r.input===pins.input&&r.output===pins.output&&r.tasks===pins.tasks&&
      r.runner===sha(fs.readFileSync(local('collect.cjs')))&&r.model===(real?'Qwen3-4B-Instruct-2507-Q4_K_M':'offline-heldout-control'),
    finished:r.transport===true&&r.complete===true&&!r.error&&same(r.exits,[0,0,0]),
    approved:r.approved===true&&same(r.restored,[true,true]),
    effects:r.unchanged===true&&rows.length===5&&rows.every(v=>v.ended&&v.status==='idle'&&!v.error&&v.unchanged&&
       v.tools===0&&v.calls===0&&v.pending===0&&v.failures===0),
    original:rows.length===5&&rows.every((v,i)=>v.index===i&&v.phase===[0,0,0,1,2][i]&&v.exactInput&&
       v.prompt===sha(t.messages[i])&&v.messageId&&Number.isSafeInteger(v.seq)&&v.seq>(rows[i-1]?.seq||0))&&new Set(rows.map(x=>x.messageId)).size===5,
    requests:r.rejected.length===0&&posts.every((p,i)=>p.n===i&&p.tools.length===0&&p.status===200&&
        p.bounded===true&&p.bytes>0&&p.limit>0&&p.bytes+p.limit<=16384&&p.index>=0&&p.index<=3&&
        /^[0-9a-f]{64}$/.test(p.request)&&/^[0-9a-f]{64}$/.test(p.content)&&
        (!real||/^[0-9a-f]{64}$/.test(p.response)))&&(!real||r.observed===true),
    contracts:chat.length===4&&chat.every((p,i)=>p.index===i&&p.bound===true&&p.prompt===sha(t.messages[i])&&
        typeof p.raw==='string'&&p.content===sha(p.raw)),
    acks:rows.length>=3&&rows.slice(0,3).every(v=>v.answer.trim()===g.ack),
    literalFields:app.pass,
    compressed:posts.filter(p=>p.summary).length>=2&&l?.packed>=2&&packsValid(r,key),
    question:l&&same(l.local,['#'+rows[2].seq])&&verifiedQuestion(key,l.answer,rows[2].seq)&&!posts.some(p=>p.index===4)
  }
  const failed=Object.entries(checks).filter(([,v])=>v!==true).map(([k])=>k)
  return {key,pass:failed.length===0,failed,raw,app,posts:posts.length,summary:posts.filter(p=>p.summary).length,
   edits:read?.edits,rawAcks:chat.slice(0,3).filter(p=>p.raw?.trim()===g.ack).length,
   appAcks:rows.slice(0,3).filter(v=>v.answer?.trim()===g.ack).length}
 }catch{return fail('incomplete or malformed receipt')}
}
function report(folder,mode){
 checkSources()
 const rows=keys.map(k=>{
  const f=path.join(folder,k+'.json')
  try{return score(k,fs.existsSync(f)?read(f):undefined,mode)}catch{return score(k,undefined,mode)}
 })
 const sum=fn=>rows.reduce((n,r)=>n+Number(fn(r)||0),0)
 return {mode,input:pins.input,output:pins.output,total:4,passed:sum(r=>r.pass),fields:28,
  modelFields:sum(r=>r.raw.matches),appFields:sum(r=>r.app.matches),rawAcks:sum(r=>r.rawAcks),appAcks:sum(r=>r.appAcks),
  requests:sum(r=>r.posts),summaries:sum(r=>r.summary),rows}
}
if(require.main===module){
 const mode=process.argv[3]
 assert(['real','mock'].includes(mode))
 const result=report(process.argv[2],mode)
 console.log(JSON.stringify(result,null,2))
 if(result.passed!==4)process.exitCode=1
}
module.exports={fields,score,report,verifiedQuestion,checkSources}
