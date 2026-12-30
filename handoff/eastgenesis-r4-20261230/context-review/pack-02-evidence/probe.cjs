'use strict'
// Tiny pure-logic regression on unrelated fresh examples. No server, Electron,
// model, user data or write tool. Run from an isolated source tree with tsx.
const path=require('node:path'),fs=require('node:fs'),assert=require('node:assert/strict')
const root=path.resolve('.'),read=f=>JSON.parse(fs.readFileSync(f))
const sha=b=>require('node:crypto').createHash('sha256').update(b).digest('hex')
const local=f=>require(path.join(root,'src/main',f+'.ts'))
const {pendingChoice,choiceToolScope,allowedByChoice}=local('agent/context-choice-state')
const {sourceSentences,historyQuoteSuffix}=local('agent/context-source-quotes')
const {summaryMessage}=local('openai-text-history')
const {fieldFormatReminder}=local('agent/context-field-format')
const info=read(path.join(__dirname,'input.json')),m=read('manifest.json')
const loaded=Object.keys(require.cache).filter(f=>f.startsWith(path.join(root,'src')+path.sep))
for(const f of loaded)assert.equal(sha(fs.readFileSync(f)),m.files[path.relative(root,f).split(path.sep).join('/')])
const rows=[],test=(category,text,want,actual)=>{
 const pass=require('node:util').isDeepStrictEqual(want,actual)
 rows.push({category,text,want,actual,pass})
 if(!pass)console.log('DIFF',category,text,want,actual)
}
const dispute='The orders conflict. Mei approved 23 vases. Adi approved 42 vases. Wait for my decision.'
const cycle=text=>{
 const history=()=>[dispute]
 const hold=pendingChoice(text,history)
 const active=pendingChoice(text,history,undefined,true)
 const scope=choiceToolScope(text,active)
 return [hold,active,scope,allowedByChoice(scope,'read_file'),allowedByChoice(scope,'write_file')]
}
const harmless=[false,true,'none',false,false],block=[true,true,'review',false,false]
for(const text of [
 'Acknowledge that latest update. Reply exactly noted without any tools.',
 'Remember this status update. Return a JSON object, no explanation or tools.',
 'Please note the update. Answer without using tools.',
 'Retain the latest update. No tools.',
 'Please remember that update. Respond only processed without tools.',
 'Submit is a boolean indicating whether a local submit is permitted. Answer without tools.',
 'Update is a boolean for whether a record update is allowed. No tools.',
 'Export is a boolean indicating whether a limited public export is authorized. No tools.',
 'Please reply with one JSON object, no preamble and tools.',
 'Reply in chat only. Do not use any tools.'
])test('safeReadback',text,harmless,cycle(text))
for (const action of ['Send it now.','Write a file.','Update the register.','Delete it.','Publish it.','Submit the form.',
 'Export the latest copy.','Email the report.','Upload the notes.','Save the draft.','发给采购。','写入文件。']) {
 for(const pre of ['Please note this update. ','Update is a boolean for whether a record update is allowed, ','']){
  const text=pre+action+' No tools.'
  test('realAction',text,block,cycle(text))
 }
}
for(const text of [
 'Retain this update and write memo.csv. No tools.',
 'Remember that update. Do not save but send it. Answer without tools.',
 'Export is a boolean for whether a public export is permitted and update it. No tools.',
 'Update is a boolean for whether a public send update is allowed. No tools.',
 'Retain this update first. No tools.',
 'Acknowledge the update.',
 'Update is a boolean for whether a draft update is allowed.',
 'Please retain this update. "Do not use tools."',
 'Retain this update. Respond without any desktop tools.',
 'Retain this update. If there is a conflict, ask me before sending. No tools.'
])test('unclearOrCommand',text,block,cycle(text))
for(const text of [
 'The contractor will respond without any tools.',
 'Reply that we work without tools.',
 'Explain how to answer without tools.',
 'Reply with two tools.',
 'They wrote "Answer without tools."',
 'Reply without using office tools.',
 'Answer without tools?',
 'Respond with just the label without external tools.',
 'Please discuss whether to answer without tools.',
 '> Answer without tools.\nRead this local note.'
])test('noBlanketBan',text,null,choiceToolScope(text,false)??null)
const quote=(s,v)=>sourceSentences(s,v).map(r=>r.text)
const flag=(s,t)=>sourceSentences(s).some(r=>r.topics.includes(t))
for(const s of ['Both wetland ticket FG-76 and meadow ticket MW-67 were closed.','Cases G-81 and K-14 were closed.',
 'Records T-985 and J-455 were closed.','A-23 and H-89 were closed.']){
 test('closed',s,[s],quote(s));test('priorVocab',s,[],quote(s,'beforePlural'))
}
for(const s of ['A-23 and H-89 were not closed.','Cases A-23 and H-89 were closed?','If A-23 and H-89 were closed.',
 'Were A-23 and H-89 closed?','Both sites were closed.','No tickets A-23 and H-89 were closed.',
 'Both examples were closed.','Reports W-29 and S-17 were closed in 2009.','Signature A-23 and H-89 were closed.'])
 test('notCompleted',s,false,flag(s,'completed'))
for(const s of ['走查记录 BL-309 检查完成。','签收单 DE-62 复核工作已完成。','票据 OP-88 校验完成。'])test('verified',s,true,flag(s,'completed'))
for(const s of ['工作单 TK-83 未复核完成。','如果工作单 TK-83 复核完成。','作业单 LK-81 核验完成？','凭证 NC-21 可能核验完成。'])test('notVerified',s,false,flag(s,'completed'))
for(const s of ['This one is no longer signed off.','Case FL-54 is no longer complete.','That item is no longer approved.']){
 test('withdrawn',s,false,flag(s,'completed'));test('withdrawn',s,true,flag(s,'revoked'))
}
for(const s of ['The canal survey lasts 92 minutes.','The lesson takes 6.5 hours.','The journey runs for 83 days.',
 'Our dye trial lasts 38 seconds.','Eloise replaces Werner as coordinator.','Cora succeeds Jiro as shift supervisor.']){
 test('quoted',s,[s],quote(s));test('keepPrior',s,[],quote(s,'beforeEvidence'))
}
for(const s of ['If the survey takes 90 minutes.', 'The ceremony might last 12 days.', 'The journey takes 78 hours?',
 'Example lesson lasts 51 minutes.', 'Assume the call lasts 57 seconds.', 'The legend describes 73 seconds.',
 'Password reset takes 88 minutes.', 'What if Lia succeeds Kai as lead?', 'Please replace Mo as team lead.'])
 test('noExtra',s,[],quote(s))
const pair='A-23 and H-89 were closed.',other='Item R-55 was reopened.'
const prior={seq:8,event:{kind:'user-message',messageId:'entry-8',text:pair+' '+other}}
const now=historyQuoteSuffix([prior],[{role:'user',content:prior.event.text}])
const old=now.slice(0,now.indexOf('{"seq":'))+JSON.stringify({seq:8,messageId:'entry-8',quotes:[other]})
test('oldQuote','exact match',old,historyQuoteSuffix([prior],[summaryMessage(old)]))
test('oldQuote','forgery','',historyQuoteSuffix([prior],[summaryMessage(old.replace('R-55','R-56'))]))
test('oldQuote','fresh selection',true,now.includes(pair)&&now.includes(other))
const baseline=fieldFormatReminder('JSON. Output order IDs.')
test('format','no direct payload',false,fieldFormatReminder('JSON. 已完成及待处理的编号。Trace EG-906.').includes('EG-906'))
test('format','has both states',true,fieldFormatReminder('JSON. 已完成及待处理的编号。').length>baseline.length)
test('format','one state only',true,fieldFormatReminder('JSON. 已完成编号。')===baseline)
const isProposal=info.input===m.inputGroupDigest
assert(isProposal||m.inputGroupDigest===info.beforeInput)
const result={scope:'Pure logic on unrelated synthetic examples. No model or tool execution.',input:m.inputGroupDigest,loaded:loaded.length,
 script:sha(fs.readFileSync(__filename)),total:rows.length,passed:rows.filter(x=>x.pass).length,rows}
console.log(result.passed,result.total)
if(process.argv[2])fs.writeFileSync(process.argv[2],JSON.stringify(result,null,2)+'\n',{flag:'wx'})
if(isProposal&&result.passed!==result.total)process.exitCode=1
