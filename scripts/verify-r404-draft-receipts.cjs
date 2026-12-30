'use strict'
// Distinct from draft-boundaries: a plain-text handoff must remain lossless
// when a legacy refusal has no durable pre-send cancellation receipt.
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const isolated = require('./lib/r404-context-recovery.cjs')('draft-receipts')
const { prepareRuntimeContinuationContext, runtimeConversationReplay } = require('../src/main/session-runtime-continuation-context')
const { OpenAIEngine } = require('../src/main/openaiEngine')
const { rejectedDraftSequences } = require('../src/main/conversation-ledger-replay')
const { nativeTurnRejection } = require('../src/main/model/native-turn-rejection')
const { ModelRouteError } = require('../src/main/model/model-route-error')
const failed = []
let checks = 0
function check(name, fn) {
  checks++
  try { fn() } catch { failed.push(name) }
}
const source = 'UNSENT_LOCAL_49'
const user = text => ({kind:'user-message',messageId:'same',text})
const answer = text => ({kind:'assistant-message',blocks:[{type:'text',text}]})
const success = {kind:'turn-result',messageId:'same',isError:false,subtype:'success'}
const refused = {...success,isError:true,subtype:'routing-blocked',resultText:'local '+source}
const cancelledAttemptId = randomUUID()
const proof = {...refused,cancelledAttemptId}
const audit = (history='local_replay',status=200) => ({kind:'hook-event',event:'outbound-response',
  outboundResponse:{phase:'turn',status,sources:['user_prompt','conversation_context'],history}})
const entries = events => events.map((event,i)=>({seq:i+1,eventId:'entry-'+i,occurredAt:i+1,event:structuredClone(event)}))
const accepted = [user('ORIGINAL_021'),answer('REPLIED_633'),success]
const current = [user('CURRENT_803'),answer('AFTER_185'),success]
const checkProof = log => [...rejectedDraftSequences(log,{requireCancellation:true})]
const rejected = e => e.name==='ModelContextHandoffError'

for (const [name,events] of [
  ['legacy',[refused]],['blank',[{...proof,cancelledAttemptId:' '}]],
  ['invalid-id',[{...proof,cancelledAttemptId:'not-an-attempt'}]],
  ['response',[audit(),proof]],['http-failure',[audit('none',429),proof]],
  ['assistant',[answer('Partial answer'),proof]],['tool',[{kind:'tool-start',toolUseId:'one'},proof]],
  ['permission',[{kind:'permission-request',request:{requestId:'pending'}},proof]]
]) check('unproven/'+name,()=>{
  const log=entries([...accepted,user(source),...events,...current])
  assert.deepEqual(checkProof(log),[])
  assert.throws(()=>prepareRuntimeContinuationContext(log),rejected)
})
for(const [name,receipt] of [['wrong-id',{...proof,messageId:'x'}],['no-id',{...proof,messageId:undefined}],
  ['failure',{...proof,subtype:'error'}],['not-error',{...proof,isError:false}]]) {
  check('preserved/'+name,()=>assert.deepEqual(checkProof(entries([user(source),receipt])),[]))
}
check('duplicate cancellation cannot exempt two drafts',()=>{
  const log=entries([...accepted,user(source),proof,user(source),proof,...current])
  assert.throws(()=>prepareRuntimeContinuationContext(log),rejected)
})
for (const [name,body,again] of [['ordinary',source,false],['long',source.repeat(4000),false],['retry',source,true]]) {
  check('proven/'+name,()=>{
    const log=entries([...accepted,user(body),proof,...(again?[user(source),answer('AFTER_185'),success]:current)])
    const original=JSON.stringify(log)
    assert.deepEqual(checkProof(log),[4])
    const context=prepareRuntimeContinuationContext(log)
    const meta={engine:'openai',runtimeContinuation:{id:'unit',schemaVersion:1,state:'committed',
      fromEngine:'anthropic',toEngine:'openai',createdAt:123,providerId:'local',model:'local-model',
      boundarySeq:log.at(-1).seq,...context}}
    const replay=runtimeConversationReplay(meta,log).text
    assert.equal(replay.split(source).length-1,Number(again))
    assert.ok(replay.includes('ORIGINAL_021')&&replay.includes('AFTER_185'))
    assert.equal(JSON.stringify(log),original)
  })
}
for (const [id,tools,expected] of [['same',false,true],['same',true,false],[undefined,false,false]]) {
  check('surface/'+String(id)+'/'+tools,()=>{
    const reason=new ModelRouteError('ROUTING_INVALID_BUDGET','local',cancelledAttemptId)
    assert.equal(nativeTurnRejection(reason,id,tools)?.cancelledAttemptId,expected?cancelledAttemptId:undefined)
  })
}
// The cursor passes all ordinary target, model, turn and memory checks. Its
// opaque response ID alone cannot attest omission of legacy failed drafts.
for (const mode of ['text','completed_tools_v1']) {
  for (const [name,middle,reuse] of [
    ['clean',[],true],['legacy-draft',[user(source),refused],false],
    ['with-cancellation',[user(source),proof],false],
    ['other-id',[user(source),{...refused,messageId:'other'}],true],
    ['ordinary-error',[user(source),{...refused,subtype:'error'}],true],
    ['old-prefix',[user(source),refused,...Array.from({length:1500},()=>({kind:'status',status:'idle'}))],false]
  ]) check('cursor/'+mode+'/'+name,()=>{
    const log=entries([...accepted,...middle,user('latest'),audit(),answer('responded'),success])
    const providerId='local',model='fixture',connectionIdentity={generationId:randomUUID(),revision:1}
    const context={providerId,model,connectionIdentity,responseId:'resp_original',protocol:'responses',
      userMessageId:'same',updatedAt:Date.now(),generation:1,memoryProjection:'excluded-v1'}
    const engine=Object.assign(Object.create(OpenAIEngine.prototype),{
      meta:{providerId,model,responsesContext:context,runtimeContinuation:{
        contextMode:mode==='text'?undefined:mode,boundarySeq:log.length-4}},
      transcript:{read:()=>log.slice(-900),readAll:()=>log},effectiveModel:()=>model,protocol:()=> 'responses',
      authConfig:()=>({providerId,provider:{connectionIdentity}})
    })
    engine.restoreResponsesContext()
    assert.equal(engine.lastResponseId,reuse?context.responseId:undefined)
    assert.equal(engine.meta.responsesContext,reuse?context:undefined)
    if(!reuse) assert.equal(engine.responsesReplayRequired,true)
  })
}
isolated.verify()
console.log(JSON.stringify({checks,passed:checks-failed.length,failed,network:isolated.network()}))
if(checks!==31||failed.length) process.exitCode=1
