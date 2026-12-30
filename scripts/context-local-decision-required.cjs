'use strict'
// Model-history privacy, sealed local excerpts and actual Messages wire sizes.
// All records and providers in this script are synthetic.
const assert = require('node:assert/strict')
const { Module } = require('node:module')
const { mkdtempSync } = require('node:fs')
const { join } = require('node:path')
const { tmpdir } = require('node:os')
require('tsx/cjs')
const root = mkdtempSync(join(tmpdir(),'eg-local-review-'))
const saved = Module._load
Module._load = function(name, ...args) {
  if (name === 'electron') return {app:{getPath:()=>root,isPackaged:false}}
  return saved.call(this,name,...args)
}
const { TranscriptWriter,verifyConversationLedgerEntries } = require('../src/main/transcript.ts')
const { forModelHistory, buildPortableConversationReplay } = require('../src/main/conversation-ledger-replay.ts')
const { rebuildOpenAiTextHistory, projectRetainedTurns, retainedTurnIndex, historyFromContextPack } = require('../src/main/openai-text-history.ts')
const { completedToolReplay } = require('../src/main/completed-tool-replay.ts')
const { assertPortableTextBoundary } = require('../src/main/session-runtime-continuation-context.ts')
const { rebuildAnthropicHistory } = require('../src/main/anthropic-history.ts')
const { historyQuoteSuffix } = require('../src/main/agent/context-source-quotes.ts')
const { localDecisionReview } = require('../src/main/agent/context-decision.ts')
const { fitMessageTools } = require('../src/main/agent/message-tool-budget.ts')
const { buildAnthropicMessagesWireBody:wire } = require('../src/main/anthropicMessagesRequest.ts')
const { assertNativeRequestContext,measureNativeRequest } = require('../src/main/model/native-request-cost.ts')
const {buildReviewSummary,runAutoSkillReview}=require('../src/main/skill/auto-skill-review.ts')
const {buildCrossValidationReviewPrompt,buildCrossValidationArbitrationPrompt}=require('../src/main/model/cross-validation.ts')
const {ModelCrossValidationRuntime}=require('../src/main/model/cross-validation-runtime.ts')
Module._load = saved
let count=0
const failures=[]
const check = (name,fn) => {
  count++
  try { fn() } catch (err) { failures.push(name);console.error(name,err.message.slice(0,170)) }
}
const marker='NEVER_DISCLOSE_LOCAL_750'
const open='场次 JS-52 的分配意见相左。许提议 63 份。章建议 61 份。必须等我决定。'
const ask='只有确定才写入，否则问我选哪一项。'+marker
const writer=new TranscriptWriter('fixture')
const user=(id,text,privateTurn=false)=>writer.next({kind:'user-message',text,messageId:id,attachments:[],...(privateTurn?{localOnly:true}:{})})
const answer=(text,privateTurn=false)=>{
  const options=privateTurn?{localOnly:true}:{}
  writer.next({kind:'assistant-message',blocks:[{type:'text',text}],...options})
  writer.next({kind:'turn-result',isError:false,subtype:'success',resultText:text,...options})
}
user('past',open)
answer('Received')
user('local',ask,true)
const first=writer.readAll()
const proof=localDecisionReview(first,'local',ask)
check('source selected',()=>assert.deepEqual(proof.refs,[first[0].seq]))
check('local alternatives complete',()=>assert(proof.text.includes('63 份')&&proof.text.includes('61 份')))
check('wrong request',()=>assert(!localDecisionReview(first,'local',ask.slice(2)).refs.length))
check('wrong ID',()=>assert(!localDecisionReview(first,'past',ask).refs.length))
check('unverified',()=>assert(!localDecisionReview(first.map(({seq,event})=>({seq,event})),'local',ask).refs.length))
check('altered',()=>{
  const altered=structuredClone(first)
  altered[0].event.text=altered[0].event.text.replace('61','60')
  assert(!localDecisionReview(altered,'local',ask).refs.length)
})
answer(proof.text+' '+marker,true)
writer.next({kind:'checkpoint',messageId:'chat:'+marker,scope:'chat',localOnly:true})
user('next','我选 JS-52 第一项。')
answer('Done')
const records=writer.readAll()
const cleaned=records.filter(e=>!e.event.localOnly)
const never=()=>{throw Error('No image should be resolved')}
check('original sealed',()=>assert(verifyConversationLedgerEntries(records).valid))
check('four private events',()=>assert.equal(records.length-cleaned.length,4))
check('retained first user',()=>assert.equal(retainedTurnIndex(records, [{role:'user'},{role:'user'}]),0))
check('local ledger unchanged',()=>assert(JSON.stringify(records).includes(marker)))
const projections={
  'minimal':rows=>forModelHistory(rows),
  'direct':rows=>rebuildOpenAiTextHistory(rows),
  'retained with tools':rows=>projectRetainedTurns(rows),
  'portable':rows=>buildPortableConversationReplay(rows),
  'continuation':rows=>assertPortableTextBoundary(rows),
  'completed':rows=>completedToolReplay(rows),
  'anthropic':rows=>rebuildAnthropicHistory(rows,never),
  'quotes':rows=>historyQuoteSuffix(rows,[{role:'user',content:open},{role:'user',content:'我选 JS-52 第一项。'}]),
  'pack':rows=>historyFromContextPack(rows,{summary:'brief',boundarySeq:records[2].seq,boundaryDigest:records[2].digest,recentFromSeq:records[0].seq})
}
for(const [key,fn] of Object.entries(projections)) {
  check(key+' exact',()=>assert.deepEqual(fn(records),fn(cleaned)))
  check(key+' no local text',()=>{const text=JSON.stringify(fn(records));assert(!text.includes(marker)&&text.includes('63'))})
}
for(const n of [3,4,5,6]) {
  check('clipped '+n,()=>{
    const tail=records.slice(n)
    for(const fn of [projections.portable,projections.direct,projections.anthropic])assert(!JSON.stringify(fn(tail)).includes(marker))
  })
}
const tools=['looks_optional','write_file','read_file','review_table','extra','unspecified'].map(name=>({
  name,description:'计算并核对'.repeat(18),input_schema:{type:'object',properties:{path:{type:'string'}}}
}))
const original={model:'budget',system:'Original requirements',messages:[
  {role:'user',content:'Keep the exact original text.'},
  {role:'assistant',content:[{type:'tool_use',id:'old',name:'review_table',input:{path:'original'}}]},
  {role:'user',content:[{type:'tool_result',tool_use_id:'old',content:'观察到的资料'}]},
  {role:'user',content:'Save the file.'}
],tools,maxTokens:1600}
const snapshot=structuredClone(original)
const measure=r=>measureNativeRequest(wire(r),true).total
const full=measure(original)
const enough=measure({...original,tools:tools.slice(1,4)})
const fit=(n,prompt='Save the agreed value.',r=original)=>fitMessageTools(r,prompt,n,wire)
check('full fits unchanged',()=>assert.equal(fit(full),original))
check('invalid limit',()=>assert.equal(fit(0),original))
check('authored tool choice',()=>{
  const r={...original,extraBody:{tool_choice:{type:'tool',name:'extra'}}}
  assert.equal(fit(enough,'save',r),r)
})
check('retains required',()=>assert.deepEqual(fit(enough).tools.map(t=>t.name),['write_file','read_file','review_table']))
check('retains explicit name',()=>assert(fit(enough,'Use extra and save').tools.some(t=>t.name==='extra')))
check('preserve history',()=>assert.equal(fit(enough).messages,original.messages))
check('preserve output',()=>assert.equal(fit(enough).maxTokens,original.maxTokens))
check('byte checked',()=>assertNativeRequestContext(wire(fit(enough)),enough))
check('no hidden overflow',()=>assert.throws(()=>assertNativeRequestContext(wire(fit(20)),20)))
check('never disabled all tools',()=>assert(fit(20).tools.length>0))
check('unaltered original',()=>assert.deepEqual(snapshot,original))
for(let n=enough;n<full;n+=61)check('exact size '+n,()=>{
  const attempt=fit(n)
  assert(measure(attempt)<=n)
  assert(attempt.tools.every(t=>tools.includes(t)))
  assert(attempt.tools.some(t=>t.name==='review_table'))
})
// A user's private choice is not an answer to submit to other models,
// include in a learned skill, or present as an ordinary completion.
const meta = {id:'choice-test',cwd:root,title:'Local decision test'}
const routePlan={ enabled:true, primary:{providerId:'a',model:'alpha'}, validators:[
  {providerId:'b',model:'beta'},{providerId:'c',model:'gamma'}] }
const local=records.find(({event})=>event.kind==='turn-result'&&event.localOnly).event
const regular=records.at(-1).event
const early=records.slice(0,records.findIndex(({event})=>event.kind==='user-message' && event.messageId==='next'))
const earlyPublic=early.filter(({event})=>!event.localOnly)
const note=transcript=>buildReviewSummary({event:regular,transcript,meta})
const review=transcript=>buildCrossValidationReviewPrompt({transcript,routePlan,parentMeta:meta,resultText:'verified'})
const arbitration=transcript=>buildCrossValidationArbitrationPrompt({transcript,routePlan,parentMeta:meta,primaryResultText:'result',reviewerResultText:'review'})
check('no local summary',()=>assert.equal(buildReviewSummary({event:local,transcript:records,meta}), ''))
for (const [key,make] of Object.entries({note,review,arbitration})){
  check('latest private '+key,()=>assert.equal(make(early),make(earlyPublic)))
  check('private response omitted '+key,()=>assert.equal(make(records),make(cleaned)))
  check('still has public request '+key,()=>assert(make(early).includes('63 份')))
  check('marker excluded '+key,()=>assert(!make(early).includes(marker)))
}
async function checkHooks(){
  const outcome=await runAutoSkillReview({meta,transcript:records,event:local},{enabled:true,skillRoot:'never-use-this-directory'})
  check('skill creation skipped',()=>assert.equal(outcome.status,'skipped'))
  let touched=0
  const stop=()=>{touched++;throw Error('A local decision entered a secondary model process')}
  const runtime=new ModelCrossValidationRuntime({create:stop,send:stop,getTranscript:stop,getMeta:stop,getRun:stop,dispatch:stop})
  await runtime.handleEvent(meta.id,{kind:'routing',crossValidationPlan:routePlan},{seq:0})
  await runtime.handleEvent(meta.id,local,{seq:1})
  check('secondary review suppressed',()=>assert.equal(touched,0))
  console.log('context-local-decision-required:',count-failures.length+'/'+count)
  if(failures.length)process.exitCode=1
}
checkHooks().catch(err=>{console.error(err.message);process.exitCode=1})
