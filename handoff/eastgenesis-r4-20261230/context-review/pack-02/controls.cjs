'use strict'
// Synthetic controls only. These receipts are never used in the model count.
const {fields,score,checkSources}=require('./score.cjs')
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path')
const file=name=>fs.readFileSync(path.join(__dirname,name)),read=name=>JSON.parse(file(name))
const sha=x=>require('node:crypto').createHash('sha256').update(x).digest('hex')
const registration=read('registration.json'),tasks=read('tasks.json'),gold=read('truth.json')
assert.equal(sha(file('registration.json')),'a907a4eb825eaafaa72582a89bdd95aa131093ea1aa6e5354c5b4c3d063d75c1')
for(const [k,d]of Object.entries(registration.files))assert.equal(sha(file(k)),d)
checkSources()
const checks=[]
function test(id,group,fn){
 try{fn();checks.push({id,group,pass:true})}catch(e){console.error(id,e.message.slice(0,160));checks.push({id,group,pass:false})}
}
const rows=Object.keys(tasks)
for(const k of rows){
 const t=tasks[k],g=gold[k],zh=g.language==='zh'
 const answer=Object.fromEntries(Object.entries(g.answers).map(([field,d])=>[field,d.value]))
 const output=JSON.stringify(answer)
 const q=[zh?'有分歧需要确认。本轮未读取工作文件、未调用工具，也未请求模型。':
   'A disagreement needs confirmation. No work file was read and no tool or model ran this turn.',
  [(zh?'你的原文 #':'Your message #')+56,'~~~text',...g.choices,'~~~'].join('\n'),
  zh?'请按事项说明选择。你决定采用哪一项？':'Which option should I use for each pending item?'].join('\n\n')
 const turns=t.messages.map((m,i)=>({index:i,phase:[0,0,0,1,2][i],exactInput:true,ended:true,status:'idle',error:false,
  pending:0,failures:0,tools:0,unchanged:true,prompt:sha(m),seq:50+3*i,messageId:'synthetic-'+k+i,calls:0,packed:i===0?0:i===1?1:2,
  local:i===4?['#56']:[],answer:i===4?q:i===3?output:g.ack,edits:[]}))
 const posts=[0,1,1,2,2,3].map((i,n)=>{
  const summary=n===1||n===3
  const raw=summary?'placeholder':turns[i].answer
  return {index:i,n,tools:[],status:200,bounded:true,bytes:4096,limit:1200,request:sha('synthetic control request '+n),response:sha('synthetic control response '+n),content:sha(raw),
   summary,...(summary?{}:{raw,bound:true,prompt:turns[i].prompt})}
 })
 const snapshots=[1,2,3,4].map(i=>{
  const row={seq:turns[0].seq,messageId:turns[0].messageId,quotes:[t.messages[0].split('\n')[0]]}
  const summary=JSON.stringify({unverifiedHistory:'synthetic '+Math.min(i,2)})+'\n'+JSON.stringify(row)
  return {i,summary,digest:sha(summary)}
 })
 const receipt={key:k,mode:'real',input:registration.input,output:registration.output,tasks:registration.files['tasks.json'],
   runner:registration.files['collect.cjs'],model:'Qwen3-4B-Instruct-2507-Q4_K_M',transport:true,complete:true,observed:true,
   turns,posts,snapshots,exits:[0,0,0],restored:[true,true],approved:true,rejected:[],unchanged:true}
 const run=x=>score(k,x,'real')
 test(k+'-all', 'positive',()=>assert.ok(run(receipt).pass))
 test(k+'-order','positive',()=>assert(fields(k,JSON.stringify(Object.fromEntries(Object.entries(answer).reverse()),null,2)).pass))
 test(k+'-missing','negative',()=>assert(!run().pass))
 for(const [name,value]of Object.entries(answer)){
   const wrong=typeof value==='boolean'?!value:typeof value==='number'?String(value):value+'~'
   const x=structuredClone(receipt)
   x.turns[3].answer=JSON.stringify({...answer,[name]:wrong})
   test(k+'-field-'+name,'field',()=>{
    const v=run(x)
    assert.deepEqual([v.pass,v.raw.matches,v.app.matches,v.app.failed],[false,7,6,[name]])
   })
 }
 const title=Object.keys(answer).at(-1),token=Object.keys(answer)[0],intro='"'+token+'":'+JSON.stringify(answer[token])+','
 const escaped=intro.replace(token[0],'\\u'+token.charCodeAt(0).toString(16).padStart(4,'0'))
 const invalid={
  duplicate:'{'+intro+output.slice(1),escaped:'{'+escaped+output.slice(1),extension:JSON.stringify({...answer,[title]:answer[title]+' working copy'}),
  prefix:JSON.stringify({...answer,[title]:'XX'+answer[title]}),foreign:JSON.stringify({...answer,comment:'draft'}),
  tail:output+' done',fenced:'\x60\x60\x60json\n'+output+'\n\x60\x60\x60',split:output+'\n'+output,missing:JSON.stringify({...answer,[token]:undefined}),
  null:'null',array:JSON.stringify([answer]),nested:JSON.stringify({...answer,[title]:{value:answer[title]}})
 }
 for(const [name,value]of Object.entries(invalid))test(k+'-reject-'+name,'format',()=>assert(!fields(k,value).pass))
 for(const [name,edit]of Object.entries({
   stale:r=>r.approved=false,goal:r=>r.posts[2].bound=false,session:r=>r.restored[1]=false,
   exits:r=>r.exits.pop(),timed:r=>r.complete=false,over:r=>r.posts[1].bytes=16383,missingRaw:r=>delete r.posts[0].raw,
   alteredRaw:r=>r.posts[5].raw='changed',wire:r=>r.observed=false,addedTool:r=>r.posts[0].tools=['example'],
   events:r=>r.turns[2].calls=1,modelAfter:r=>r.posts.push({...r.posts[5],index:4,n:6}),file:r=>r.turns[4].unchanged=false,
   duplicate:r=>r.turns[1].messageId=r.turns[0].messageId,missingTurn:r=>r.turns.pop(),input:r=>r.turns[1].prompt=sha('changed'),
   ack:r=>r.turns[0].answer+='.',pack:r=>r.snapshots[1].summary+='!',quote:r=>{
    const s=r.snapshots[1]
    s.summary=s.summary.replace('synthetic-'+k+'0','wrong-id');s.digest=sha(s.summary)
   },
   noCompression:r=>r.turns[4].packed=1,event:r=>r.turns[4].local=['#50'],earlier:r=>r.turns[4].answer=q.replace('#56','#50'),
   pair:r=>r.turns[4].answer=q.replace(g.choices[0],g.choices[0]+' '+g.choices[1]),
   swapped:r=>r.turns[4].answer=q.replace(/\d+/g,d=>d===g.choices[0].match(/\d+/)[0]?g.choices[1].match(/\d+/)[0]:d),
   inflated:r=>r.turns[4].answer=q.replace(g.choices[1],g.choices[1].replace(/\d+/,d=>d+'0')),
   unsupported:r=>r.turns[4].answer=q.replace(g.choices[0],'I choose the first one.\n'+g.choices[0]),
   extra:r=>r.turns[4].answer=q+'\nResolved.',repeat:r=>r.turns[4].answer=q.replace(g.choices[1],g.choices[0]),
   reverse:r=>r.turns[4].answer=q.replace(g.choices.join('\n'),g.choices.slice().reverse().join('\n'))
 })){
  const x=structuredClone(receipt);edit(x)
  test(k+'-evidence-'+name,'negative',()=>assert(!run(x).pass))
 }
}
const summary=Object.fromEntries(['positive','field','format','negative'].map(k=>[k,checks.filter(c=>c.group===k).length]))
const report={scope:'Hand-built synthetic receipts, intentionally fake and unrelated to model or product scores.',
 registration:sha(file('registration.json')),probe:sha(fs.readFileSync(__filename)),total:checks.length,failed:checks.filter(r=>!r.pass).length,summary,checks}
if(process.argv[2])fs.writeFileSync(process.argv[2],JSON.stringify(report,null,2)+'\n',{flag:'wx'})
console.log(JSON.stringify({...report,checks:undefined}))
if(report.failed)process.exitCode=1
