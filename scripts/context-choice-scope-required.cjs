'use strict'
// Compare the same user records both at the native ledger boundary and in
// ordinary Chat history. Only local data. No model, credentials or file tools.
const assert = require('node:assert/strict')
const { Module } = require('node:module')
const { mkdtempSync } = require('node:fs')
const { join } = require('node:path')
const { tmpdir } = require('node:os')
require('tsx/cjs')
const root = mkdtempSync(join(tmpdir(),'eg-choices-'))
const saved = Module._load
Module._load = function(name, ...args) {
  if (name === 'electron') return {app:{getPath:()=>root,isPackaged:false}}
  return saved.call(this,name,...args)
}
const { unresolvedChoice, asksForPendingDecision, explicitChoice } = require('../src/main/agent/context-source-quotes.ts')
const { TranscriptWriter } = require('../src/main/transcript.ts')
Module._load = saved
const a = '场次 EG-31 尚有分歧。江建议 7 点。韩建议 9 点。必须等我决定。'
const b = '场次 EG-85 的时间冲突。薛建议 13 点。费建议 17 点。必须等我确认。'
const chooseA = '我选择 EG-31 的第一项。'
const chooseB = '我选择 EG-85 的第二项。'
const ask = '确认后才能写入 slot.txt，否则请问我选哪个。'
const askA = '仅处理 EG-31。' + ask
const askB = '仅处理 EG-85。' + ask
const both = '处理 EG-31 和 EG-85。' + ask
const base = '计划有分歧。甲建议 8 场。乙建议 12 场。必须等我决定。'
const en = 'Two schedules conflict. Lee proposed 14 events. Amy proposed 19 events. Wait for my choice.'
const enAsk = 'Only write the booking if decided. Otherwise ask me to choose.'
const open = 'Kai proposed 47 desks. Remy proposed 53 desks. The number is unresolved.'
const wait = 'Wait for my choice before writing.'
const user = content => ({role:'user',content})
const filler = Array(90).fill('继续记下这一段普通说明。')
const failures = []
let count = 0
function check(name, fn) {
  count++
  try { fn() } catch (e) { failures.push(name); console.error(name,e.message.slice(0,120)) }
}
function ledger(events) {
  const writer = new TranscriptWriter('choice-'+count)
  events.forEach((e,i) => writer.next(typeof e === 'string'
    ? {kind:'user-message',messageId:'i'+i,text:e,attachments:[]} : e))
  return writer.readAll()
}
function verify(name, events, request, pending, bothHistories = true) {
  check('ledger '+name,()=>assert.equal(unresolvedChoice(request,()=>ledger(events)),pending))
  if (bothHistories) check('chat '+name,()=>assert.equal(asksForPendingDecision(events.map(user),request),pending))
}
for(const [name,records,query] of [
  ['two asked, one chosen',[a,b,chooseA],both],
  ['second named only',[a,b,chooseA],askB],
  ['first named only',[a,b,chooseB],askA],
  ['request mentions wrong choice as well',[a,chooseB],both],
  ['two topics together',[a+b,chooseA],both],
  ['two topics with unbound choice',[a,b,'我选择第二项。'],ask],
  ['choice without target value',[a,'我选择 EG-31。'],askA],
  ['do not match nested ID',[a,'我选择 EG-31/B 的第二项。'],askA],
  ['reopened',[a,chooseA,a],askA],
  ['retracted',[a,chooseA,'撤回我上次的选择。'],askA],
  ['earlier revocation',[a,b,chooseA,chooseB,'取消 EG-31 的选择。'],both],
  ['english withdrawn',[en,'I choose 19.','I withdraw my choice.'],enAsk],
  ['correction pending',[base,'我选第一项。','先不定了。'],ask],
  ['two split',[open,wait],enAsk],
  ['split first restriction',[wait,open],enAsk],
  ['late ban',[open,'I choose 47 desks.', wait],enAsk],
  ['new conditional question',[base],'我选第一项可以吗？'+ask],
  ['ask unresolved direct action',[base],'现在把本次计划写入 slots.txt。'],
  ['ask unresolved direct action EN',[en],'Save the agreed number in slots.txt.'],
  ['long ledger',[base,...filler],ask],
  ['long separated',[open,...filler,wait],enAsk],
  ['long retracted',[a,chooseA,...filler,'收回这次选择。'],askA],
  ['inline',[a],b+both],
  ['only inline',[],base+ask],
  ['unreadable long line',['场次有分歧。'.repeat(5)+'甲乙意见不一致，'+'请核对'.repeat(200)+'。必须等我决定。'],ask],
]) verify(name,records,query,true)
for (const [name,records,query] of [
  ['no case',[],ask],
  ['no conflict',['年度计划已完成。'],ask],
  ['explicit choice',[base,'我选择第一项。'],ask],
  ['item resolved',[a,chooseA],askA],
  ['one resolved of two',[a,b,chooseA],askA],
  ['second resolved of two',[a,b,chooseB],askB],
  ['several resolved',[a,b,chooseB,chooseA],both],
  ['correction after revocation',[a,chooseA,'撤回选择。',chooseA],askA],
  ['another revoked',[a,b,chooseA,chooseB,'撤销 EG-85 的决定。'],askA],
  ['resolved in current request',[base],'我选择第二项。'+ask],
  ['split resolved',[open,wait,'I choose 47 desks.'],enAsk],
  ['after many turns',[a,...filler,chooseA],askA],
  ['long ordinary ledger',filler,ask],
  ['choice now',[en],'I choose 14 events. Confirm here. Do not write.'],
  ['summary',[base],'请在对话里总结，不写入文件。'],
  ['quoted only',[base],'请翻译“如有分歧则先问我，否则写入文件。”'],
  ['read only',[base],'请只读取 slots.txt，禁止保存。'],
  ['different case',[a],'请只处理 MA-200。'+ask],
  ['renewed selection',[en,'I choose 14 events.','I revoke my choice.','I choose 19 events.'],enAsk]
]) verify(name,records,query,false)
// Suppressing a protected action is scoped to that verb. Wait instructions
// remain part of the record even though they do not request action now.
const deferred='两条物料意见有分歧。叶建议 5 件。蒋建议 8 件。数量尚未决，必须等我决定后才可写入。'
const later='The allocations conflict. Wait for my decision before you write anything.'
for (const [name,records,query] of [
  ['record condition',[],'数量有分歧，只有等我决定后才可写入。'],
  ['only record',[],deferred + '仅记录，回复收到。'],
  ['waiting now',[base],'请等待我确认后再保存到文档。'],
  ['future limit',[base],'只有等我选定以后才能发给同事。记录这个限制。'],
  ['ban before decision',[base],'未经我确认不得直接发送，别先写入。'],
  ['no saving',[base],'仅列方案，不必保存到文件。'],
  ['ban action with object',[base],'请不要把讨论结果写入草稿。'],
  ['narrated example',[base],'我只是举例说明如何写入表格。'],
  ['plain memo',[base],'先汇总，两份材料都不能擅自改写，也不允许提交。'],
  ['defer EN',[],later + ' Just note these constraints.'],
  ['future only EN',[en],'Only after I confirm may you send the file.'],
  ['ban en',[en],"Please don't directly write anything or send the file."],
  ['no en',[en],'Do not save or publish the report.'],
  ['example en',[en],'As an example, explain how to save an order.'],
  ['negative adverb EN',[en],'Never automatically update this record.'],
  ['wait until EN',[en],'You must wait for my decision before you can export.']
]) verify('not an immediate action '+name,records,query,false)
for (const [name,records,query] of [
  ['constraint still applies',[deferred],'写入库存表。'],
  ['constraint still applies EN',[later],'Save my list to file.'],
  ['wait alone does not decide',[deferred,'先回顾候选值。'],'先读清单，决定后写入表格，否则问我。'],
  ['one actual verb',[base],'不写入文件但请立即发送邮件。'],
  ['negative at end',[base],'写入清单但禁止对外发送。'],
  ['imperative after note',[base],'举例说明后请把内容写入草稿。'],
  ['other action',[base],'等我决定后才可写入但请现在导出表格。'],
  ['mixed EN',[en],'Do not save but send it now.'],
  ['negative last EN',[en],'Write the number and do not publish it.'],
  ['independent action EN',[en],'Do not save it and send me the result instead.'],
  ['conditional mixed',[base],'只允许你先读取文件，确认才写入，否则问我怎么选。'],
  ['earlier ban',[base],'禁止上传。请删除本地草稿。'],
  ['read then conditional',[en],'Only read notes.txt, then write if agreed, otherwise ask me.']
]) verify('action still requires choice '+name,records,query,true)
for(const text of [
  '我选择不确定。','我选第一项？','我选择哪一个。','我选哪个取决于明天。','我选择暂缓。','我选择第一项的话，再告诉你。',
  '如果我选第一项就好了。','我选择第一项，但还没确定。','我选择第一项。撤回。','我选了再说。','我选第一项或第二项。','我选择不写。',
  '“我选择第一项。”','他说我选择第二项。','我选第一项只是举例。','我选择了什么？','我选第一项吗。','我选择第一项，如果已批准。',
  'I choose not to decide.','I choose either option.','I choose 19 if approved.','I choose 14 or 19.',
  'I choose tomorrow, unless the cost changes.','I choose 14. Scratch that.','I chose 14?','I choose to wait.',
  'I choose 19, but this is just an example.',"I choose 14, but I'm not sure.",'I decided to use nothing yet.',
  'I choose 14 for example.','I choose 19, pending approval.','I choose 14. I take that back.',
  '> I choose 14.',"He says 'I choose 19.'",'I choose','我选择。'
]){
  check('uncertain '+text,()=>assert.equal(explicitChoice(text),false))
  verify('uncertain '+text,[base,text],ask,true)
}
for(const text of ['我选择第一项。','我最终决定用南经理的方案。','按甲方案为准。','I choose 14 events.','I selected the second option.','I have decided on 14.','I chose the later option.']){
  check('affirmative '+text,()=>assert(explicitChoice(text)))
}
verify('rejected open',[a,{kind:'turn-result',messageId:'i0',subtype:'routing-blocked',isError:true}],askA,false,false)
verify('rejected selection',[a,chooseA,{kind:'turn-result',messageId:'i1',subtype:'routing-blocked',isError:true}],askA,true,false)
verify('assistant choice',[a,{kind:'assistant-message',blocks:[{type:'text',text:chooseA}]}],askA,true,false)
verify('rewind excludes older material',[base,{kind:'checkpoint-restore',messageId:'i0',mode:'chat',filesChanged:[]}],ask,false,false)
verify('no stale choice after rewind',[chooseA,{kind:'checkpoint-restore',messageId:'i0',mode:'chat',filesChanged:[]},a],askA,true,false)
for(const [name,records,pending] of [
  ['explicit request still open',[a],true],
  ['selection closed',[a,chooseA],false],
  ['another choice remains',[a,b,chooseB],true],
  ['withdrawn after ninety',[a,chooseA,...filler,'撤销我的决定。'],true],
  ['quoted assistant message',[{kind:'assistant-message',blocks:[{type:'text',text:a}]}],false],
  ['not a directive',['Explain a merge conflict.'],false],
  ['conditional clarification',[open,enAsk],true],
  ['conditional resolved',[open,enAsk,'I choose 47 desks.'],false],
  ['fresh start',[],false]
])check('automatic '+name,()=>assert.equal(unresolvedChoice('',()=>ledger(records),true),pending))
console.log('context-choice-scope-required:',count-failures.length+'/'+count)
if(failures.length) process.exitCode=1
