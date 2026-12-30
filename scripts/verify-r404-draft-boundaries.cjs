'use strict'
// Validate projections separately from the full engine and restart fixture.
const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const isolated = require('./lib/r404-context-recovery.cjs')('draft-boundaries')
const { prepareRuntimeContinuationContext, runtimeConversationReplay,
  runtimeContinuationContextItems } = require('../src/main/session-runtime-continuation-context')
const { rejectedDraftSequences } = require('../src/main/conversation-ledger-replay')
const { digest } = require('../src/main/task/workflow-ledger-canonical')
const failed = []
let checks = 0
function test(name, fn) {
  checks++
  try { fn() } catch { failed.push(name) }
}
const blocked = e => e.name === 'ModelContextHandoffError'
const user = (text, messageId='same') => ({kind:'user-message', messageId, text})
const answer = text => ({kind:'assistant-message',blocks:[{type:'text',text}]})
const done = {kind:'turn-result',messageId:'same',isError:false,subtype:'success'}
const refused = {...done,isError:true,subtype:'routing-blocked'}
const tool = [
  {kind:'assistant-message',blocks:[{type:'tool_use',id:'lookup',name:'read_file',input:{path:'local.txt'}}]},
  {kind:'tool-start',toolUseId:'lookup',name:'read_file'},
  {kind:'tool-result',toolUseId:'lookup',content:'READ_ONCE',isError:false}
]
const entries = events => events.map((event,i)=>({seq:i+1,eventId:'evt-'+i,occurredAt:100+i,event:structuredClone(event)}))
const only = (text,fragment,expected=1) => assert.equal(text.split(fragment).length-1,expected)
const partial = 'NOT_SENT_072'
const tooLong = 'Z'.repeat(46000)
for (const withTools of [false,true]) {
  const prefix=[user('ORIGINAL_490'),...(withTools?tool:[]),answer('PRIOR_901'),done]
  const suffix=[user('CURRENT_402'),answer('RESULT_512'),done]
  const name = withTools?'tool/':'text/'
  const replay = (middle, end=suffix) => {
    const log=entries([...prefix,...middle,...end])
    const frozen=JSON.stringify(log)
    const boundary=prepareRuntimeContinuationContext(log)
    const meta={engine:'anthropic',runtimeContinuation:{id:'unit',schemaVersion:1,state:'committed',
      fromEngine:'openai',toEngine:'anthropic',createdAt:999,providerId:'local',model:'local-model',
      boundarySeq:log.at(-1).seq,...boundary}}
    const text=runtimeConversationReplay(meta,log).text
    only(text,'ORIGINAL_490')
    only(text,'PRIOR_901')
    only(text,'RESULT_512')
    if(withTools) {
      only(text,'READ_ONCE')
      assert.equal(boundary.contextDigest,'sha256:'+digest(log))
      const [item]=runtimeContinuationContextItems(meta,log)
      assert.equal(item.digest,'sha256:'+createHash('sha256').update(JSON.stringify(text)).digest('hex'))
      assert.equal(item.bytes,Buffer.byteLength(text))
    }
    assert.equal(JSON.stringify(log),frozen)
    return {text,meta,log}
  }
  for(const [label,middle,expected] of [
    ['rejected',[user(partial),refused],0],
    ['echoed-by-receipt',[user(partial),{...refused,resultText:'Blocked '+partial}],0],
    ['two-refusals',[user(partial),refused,user(partial),refused],0],
    ['wrong-receipt-id',[user(partial),{...refused,messageId:'other'}],1],
    ['no-receipt-id',[user(partial),{...refused,messageId:undefined}],1],
    ['completed',[user(partial),answer('accepted'),done],1],
    ['transport-uncertain',[user(partial),{...refused,subtype:'error'}],1],
    ['interrupted',[user(partial),{...refused,subtype:'interrupted'}],1],
    ['local-only',[{...user(partial),localOnly:true},{...done,localOnly:true}],0]
  ]) test(name+label,()=>{
    const {text}=replay(middle)
    only(text,partial,expected)
    only(text,'CURRENT_402')
    if (withTools&&label==='echoed-by-receipt') only(text,'routing-blocked')
  })
  test(name+'explicit-retry',()=>only(replay([user(partial),refused],[user(partial),answer('RESULT_512'),done]).text,partial))
  test(name+'long-unsent',()=>only(replay([user(tooLong),refused]).text,'ZZZZ',0))
  test(name+'long-sent',()=>assert.throws(()=>replay([user(tooLong),done]),blocked))
  test(name+'last-failed',()=>assert.throws(()=>replay([user(partial),refused],[]),blocked))
  test(name+'attachment',()=>assert.throws(()=>replay([{...user('attachment'),attachments:[{id:'photo'}]},done]),blocked))
  test(name+'unresolved',()=>assert.throws(()=>replay([user(partial),{kind:'permission-request',request:{requestId:'pending'}},refused]),blocked))
}
test('tool/modified-original',()=>{
  const log=entries([user('ORIGINAL_490'),...tool,done,user(partial),refused,user('current'),done])
  const boundary=prepareRuntimeContinuationContext(log)
  const meta={engine:'anthropic',runtimeContinuation:{id:'unit',schemaVersion:1,state:'committed',
    fromEngine:'openai',toEngine:'anthropic',createdAt:999,providerId:'local',model:'local-model',
    boundarySeq:log.at(-1).seq,...boundary}}
  const [seq]=rejectedDraftSequences(log)
  log.find(e=>e.seq===seq).event.text+=' changed'
  assert.throws(()=>runtimeConversationReplay(meta,log),blocked)
})
test('tool/refusal-after-physical-tool',()=>{
  const log=entries([user(partial),...tool,refused,user('current'),done])
  assert.equal(rejectedDraftSequences(log).size,0)
  const { completedToolReplay }=require('../src/main/completed-tool-replay')
  only(completedToolReplay(log).text,partial)
})
isolated.verify()
console.log(JSON.stringify({checks,passed:checks-failed.length,failed,network:isolated.network()}))
if(checks!==32||failed.length) process.exitCode=1
