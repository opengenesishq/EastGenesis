'use strict'
// Hold-out examples. Verify literal evidence and conservative labels separately.
const assert = require('node:assert/strict')
const {sessionSourceReview} = require('../src/main/agent/context-source-review.ts')
const {historyQuoteSuffix} = require('../src/main/agent/context-source-quotes.ts')
const {summaryMessage} = require('../src/main/openai-text-history.ts')
const {buildPortableConversationReplay,portableConversationReplayDetail} = require('../src/main/conversation-ledger-replay.ts')
const user=(text,seq)=>({seq,event:{kind:'user-message',messageId:'u'+seq,text}})
const rows = texts => texts.map((t,i)=>user(t,i+1))
const review=(...texts)=>sessionSourceReview(rows(texts)).notes.reverse()
const messages = texts=>texts.map(content=>({role:'user',content}))
const check=(label,op)=>{
  try {op();console.log('PASS',label)}
  catch (e) {console.log('FAIL',label,String(e.message).slice(0,145));process.exitCode=1}
}
const exact=[
  ['物流改由林一跟进。','owner'],
  ['下个工作日之前交稿。','deadline'],
  ['收款金额是 CNY 3,008.06。','amount'],
  ['校样还没有审完。','pending'],
  ['资料千万别转给采购。','restriction'],
  ['这次的变动撤销。','revoked'],
  ['还是按原来的报价。','reinstated'],
  ['Dana is taking over the checklist.','owner'],
  ['Please deliver by Wednesday evening.','deadline'],
  ['Keep the appendix private.','restriction'],
  ['The invoice is not yet verified.','pending'],
  ['Balance: €10.02.','amount'],
  ['Please reinstate the previous delivery arrangement.','reinstated'],
  ['Please do not upload this archive.','restriction'],
  ['The second invoice is still waiting for review.','pending']
]
for (const [text,topic] of exact) check('verbatim '+topic+' #'+(exact.findIndex(pair=>pair[0]===text)+1),()=>{
  const [note]=review(text)
  assert.equal(note.text,text)
  assert(note.topics.includes(topic))
  assert(historyQuoteSuffix(rows([text]),messages([text])).includes(JSON.stringify(text)))
})
check('a qualified amount never scopes an independent owner or deadline',()=>{
  const [old] = review('对账金额为 2,003.21 元，交付日期为周四，经办人李韵。','经办人改了。\n换成邱兰。','交期改了。\n周六交。')
  assert(old.earlier?.includes('owner') && old.earlier.includes('deadline') && !old.earlier.includes('amount'))
})
check('two different contacts with the same name',()=>{
  for(const texts of [
    ['甲方负责人是陆晨。','乙方负责人改为陆晨。'],
    ['项目一负责人是季云。','项目二负责人改为季云。'],
    ['Owner of invoice A is Blair.','Owner of invoice B changed to Blair.']
  ]){
    const notes=review(...texts)
    assert.equal(notes.length,2)
    assert(!notes[0].earlier?.includes('owner'), 'a different subject must not supersede the first')
  }
})
check('unresolved doubt never counts as completed',()=>{
  for(const text of ['验收单尚未完成。','The invoice is not done.','The review is not yet completed.','回执核对完了吗？','The receipt was never approved.']){
    assert(!review(text).some(n=>n.topics.includes('completed')))
  }
})
check('matching pending subject only',()=>{
  const notes=review('待办：甲方签收页。','待办：乙方签收页。','甲方签收页已经核对。')
  assert(notes[0].earlier?.includes('pending'))
  assert(!notes[1].earlier)
  const other=review('待办：北区订单。','订单已经核对。')
  assert(!other[0].earlier, 'a substring alone does not establish the same subject')
})
check('negated change never supersedes confirmed owner',()=>{
  const [previous, proposed] = review('经办人是郑亭。','经办人并未改为于明。')
  assert(!previous.earlier)
  assert(proposed.needsReview)
})
check('withdrawal and restoration remain reviewable, never executable',()=>{
  const notes=review('经办人是李韵。','经办人改为齐贝。','上一次修改撤回。','恢复最初的安排。')
  assert(notes[0].earlier.includes('owner'))
  assert(notes[2].needsReview && notes[3].needsReview)
  assert(!notes.some(n=>n.approved || n.authorized))
})
check('do not silently close a prohibition across sentences',()=>{
  const notes=review('资料不要上传。','还没有批准。','Please do not send it outside.','This is not approved.')
  assert.equal(notes.filter(n=>n.topics.includes('restriction') && n.needsReview).length,2)
  assert(!notes.some(n=>n.topics.includes('completed')))
})
check('old exact quote without index stays byte-equivalent',()=>{
  const text='总价改为 17.96 元。'
  const suffix=historyQuoteSuffix(rows([text]),messages([text])).split('\n[原文核对线索')[0]
  assert.equal(historyQuoteSuffix(rows([text]),[summaryMessage('prior'+suffix)]),suffix)
})
check('4,000 character replay boundary lists affected source without adding hidden text',()=>{
  const text='汉'.repeat(4000)+'。禁止发给丙方。'
  const data=rows([text])
  const replay=buildPortableConversationReplay(data,undefined,{providerNeutral:true})
  assert.equal(replay.text.includes('丙方'),false)
  assert.deepEqual(replay.omissions,{turns:0,units:0,clippedUserSeqs:[1]})
  assert.match(portableConversationReplayDetail(replay),/#1/)
  assert.equal(sessionSourceReview(data).replayLimits.clippedUserSeqs[0],1)
  assert(!buildPortableConversationReplay(rows(['汉'.repeat(4000)])).omissions)
  assert(!historyQuoteSuffix(data,messages([replay.text])).includes('丙方'))
})
check('turn and whole replay caps are distinguishable',()=>{
  const entries=rows(['启动'])
  for (let i=0;i<9;i++) entries.push({seq:i+2,event:{kind:'assistant-message',blocks:[{type:'text',text:'k'.repeat(3900)}]}})
  const truncated=buildPortableConversationReplay(entries)
  assert(truncated.omissions.units>0 && truncated.omissions.turns===0)
  assert(buildPortableConversationReplay(rows(Array(16).fill('z'.repeat(3900)))).omissions.turns>0)
})
check('old, rejected and tool-generated content cannot leak through the review panel',()=>{
  const data=[...rows(Array.from({length:81},(_,i)=>'金额为 '+(200+i)+' 元。')),user('禁止转发 REJECTED_MARKER。',82),
    {seq:83,event:{kind:'turn-result',messageId:'u82',subtype:'routing-blocked',isError:true}},
    {seq:84,event:{kind:'tool-result',toolUseId:'x',content:'负责人改为 TOOL_MARKER。',isError:false}},
    user('令牌值 TOKEN_MARKER，金额是 50 元。',85)]
  const result=sessionSourceReview(data)
  assert.equal(result.notes.length,80)
  assert.equal(result.omitted,1)
  assert.doesNotMatch(JSON.stringify(result),/REJECTED_MARKER|TOOL_MARKER|TOKEN_MARKER|200 元/)
})
