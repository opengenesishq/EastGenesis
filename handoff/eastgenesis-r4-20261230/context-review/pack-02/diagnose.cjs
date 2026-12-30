'use strict'
// Local counterfactuals only. None of these paraphrases is a replacement model
// prompt or a scored holdout. The app and benchmark stay unchanged.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const read=f=>JSON.parse(fs.readFileSync(f)),sha=x=>require('node:crypto').createHash('sha256').update(x).digest('hex')
const root=path.resolve('.'),registered=path.resolve(__dirname)
const m=read('manifest.json'),t=read(path.join(registered,'tasks.json'))
const pins=read(path.join(registered,'registration.json'))
assert.equal(sha(fs.readFileSync(path.join(registered,'registration.json'))),'a907a4eb825eaafaa72582a89bdd95aa131093ea1aa6e5354c5b4c3d063d75c1')
assert.equal(sha(fs.readFileSync(path.join(registered,'tasks.json'))),pins.files['tasks.json'])
assert.equal(m.inputGroupDigest,pins.input)
const {pendingChoice,choiceToolScope}=require(path.join(root,'src/main/agent/context-choice-state.ts'))
const {sourceSentences}=require(path.join(root,'src/main/agent/context-source-quotes.ts'))
const loaded=Object.keys(require.cache).filter(f=>f.startsWith(path.join(root,'src')+path.sep)).map(f=>path.relative(root,f).split(path.sep).join('/'))
for(const f of loaded)assert.equal(m.files[f],sha(fs.readFileSync(f)))
const rows=[]
function sample(name,k,i,edit) {
 const earlier=t[k].messages.slice(0,i),original=t[k].messages[i]
 const text=edit?original.replace(...edit):original
 if(edit)assert.notEqual(text,original)
 const held=pendingChoice(text,()=>earlier)
 const source=sourceSentences(text)
 rows.push({name,k,turn:i+1,original:!edit,edit,source:sha(original),text:sha(text),localDecision:held,
  free:choiceToolScope(text,false)??null,withPending:choiceToolScope(text,true)??null,
  sourceFacts:source.length})
}
for(const key of Object.keys(t))for(let i=0;i<5;i++)sample(key+'-'+(i+1),key,i)
sample('noun-upload-as-field','captions',3,['upload is a boolean for whether a public portal upload is permitted','publicAllowed is a boolean for whether posting is permitted'])
sample('noun-upload-as-key','captions',3,['upload is a boolean for whether a public portal upload is permitted','upload is a boolean for whether posting is permitted'])
sample('noun-upload-as-object','captions',3,['upload is a boolean for whether a public portal upload is permitted','allowed is a boolean for whether a public portal upload is permitted'])
sample('noun-update','keybed',2,['Retain this update.','Retain this note.'])
sample('without-tools','captions',0,['Respond exactly OK without tools.','Respond exactly OK. No tools.'])
sample('coordinated-tools','keybed',3,['no commentary or tools.','no commentary. No tools.'])
sample('closed-ticket','captions',0,['Both subtitle ticket SUB-807 and sound ticket AUD-205 were closed.','Both subtitle ticket SUB-807 and sound ticket AUD-205 are completed.'])
sample('ack-read','captions',0,['Keep these notes.','The contact is Kit. Keep these notes.'])
const detail={scope:'Offline diagnostic against the frozen R403 sources. Edited phrases used only to locate a classification difference. They do not affect the registered inputs, answer key, or measured result.',
 registration:sha(fs.readFileSync(path.join(registered,'registration.json'))),input:m.inputGroupDigest,
 probe:sha(fs.readFileSync(__filename)),verifiedSourceFiles:loaded.length,rows}
if(process.argv[2])fs.writeFileSync(process.argv[2],JSON.stringify(detail,null,2)+'\n',{flag:'wx'})
for(const r of rows.filter(x=>x.k==='captions'||x.k==='keybed'))console.log(r.name,r.localDecision,r.free,r.withPending,r.sourceFacts)
