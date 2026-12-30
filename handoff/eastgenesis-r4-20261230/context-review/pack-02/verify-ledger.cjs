'use strict'
// Validate from the isolated synthetic runtime. Never copy profile logs or paths.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const root=path.resolve('.'), pin=JSON.parse(fs.readFileSync('manifest.json'))
const sha=b=>require('node:crypto').createHash('sha256').update(b).digest('hex')
const load=p=>JSON.parse(fs.readFileSync(p))
const registered=load(path.join(__dirname,'registration.json'))
const tasks=load(path.join(__dirname,'tasks.json'))
assert.equal(sha(fs.readFileSync(path.join(__dirname,'registration.json'))),'a907a4eb825eaafaa72582a89bdd95aa131093ea1aa6e5354c5b4c3d063d75c1')
assert(/^eg4-pack02[a-z0-9]+-addon$/.test(path.basename(root)))
assert.equal(sha(fs.readFileSync('tasks.json')),registered.files['tasks.json'])
const {verifyConversationLedgerEntries}=require(path.join(root,'src/main/transcript.ts'))
const local=Object.keys(require.cache).filter(f=>f.startsWith(path.join(root,'src')+path.sep))
for(const f of local)assert.equal(sha(fs.readFileSync(f)),pin.files[path.relative(root,f).split(path.sep).join('/')])
const reports=[]
for(const file of fs.readdirSync('tmp').filter(f=>/^eg-unseen-[a-z0-9]+$/i.test(f))){
 const profile=path.join('tmp',file),td=path.join(profile,'CAOGEN_USER_DATA_DIR','transcripts')
 const logs=fs.readdirSync(td).filter(n=>n.endsWith('.jsonl'))
 assert.equal(logs.length,1)
 const bytes=fs.readFileSync(path.join(td,logs[0])),rows=bytes.toString('utf8').trim().split(/\r?\n/).map(x=>JSON.parse(x))
 const seal=verifyConversationLedgerEntries(rows)
 assert(seal.valid&&seal.mode==='sealed')
 const [goal,...users]=rows.filter(r=>r.event.kind==='user-message')
 const key=Object.keys(tasks).find(k=>goal.event.text===tasks[k].goal&&users[0].event.text===tasks[k].messages[0])
 assert(key)
 const held=load('held-real/'+key+'.json')
 assert.equal(held.input,pin.inputGroupDigest)
 assert.equal(users.length,held.turns.length)
 for(const [i,t]of held.turns.entries()){
  assert.equal(t.seq,users[i].seq)
  assert.equal(t.messageId,users[i].event.messageId)
  assert.equal(t.prompt,sha(users[i].event.text))
  assert.equal(t.prompt,sha(tasks[key].messages[i]))
 }
 const docs=path.join(profile,'USERPROFILE','Documents')
 const original=fs.readdirSync(docs).length===1&&fs.readFileSync(path.join(docs,'choice.txt'),'utf8')==='NO DISPOSITION RECORDED\n'
 const events=rows.filter(r=>['tool-start','tool-result','permission-request'].includes(r.event.kind))
 const failures=[]
 for(const row of rows.filter(r=>r.event.kind==='turn-result'&&r.event.contextOverflow)){
  const u=users.find(r=>row.event.messageId===r.event.messageId)
  assert(u)
  const t=held.turns.find(t=>t.seq===u.seq)
  const w=rows.filter(r=>r.seq>u.seq&&r.seq<row.seq&&r.event.kind==='hook-event'&&
     ['context-warning','context-compression-skipped'].includes(r.event.event))
  const error=rows.find(r=>r.seq>row.seq&&r.event.kind==='status'&&r.event.status==='error')
  const {source,used,limit}=row.event.contextOverflow
  failures.push({turn:t.index+1,seq:u.seq,events:w.map(r=>[r.seq,r.event.event,r.event.detail]),result:row.seq,
    source,used,limit,status:error&&[error.seq,error.event.error],sent:held.posts.some(p=>p.index===t.index),timeout:held.timeout})
 }
 reports.push({key,sha256:sha(bytes),seal:seal.mode,events:rows.length,turns:held.turns.length,original,
   effects:events.length,finished:held.complete,failures})
}
assert.deepEqual(reports.map(x=>x.key).sort(),Object.keys(tasks).sort())
const result={scope:'Synthetic transcript seal, request IDs, seeded file and overflow evidence only.',input:pin.inputGroupDigest,
  codeFiles:local.length,probe:sha(fs.readFileSync(__filename)),reports:reports.sort((a,b)=>a.key.localeCompare(b.key))}
if(process.argv[2])fs.writeFileSync(process.argv[2],JSON.stringify(result,null,2)+'\n',{flag:'wx'})
console.log(JSON.stringify(reports.map(({key,turns,original,effects,failures})=>({key,turns,original,effects,failures}))))
