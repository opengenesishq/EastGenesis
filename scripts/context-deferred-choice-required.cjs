'use strict'
// Synthetic source and replay checks. The desktop suites separately exercise
// real requests, file receipts and local inference on the same frozen inputs.
const assert = require('node:assert/strict')
require('tsx/cjs')
const { pendingChoice, choiceToolScope } = require('../src/main/agent/context-choice-state.ts')
const { historyQuoteSuffix, sourceSentences, quoteLines } = require('../src/main/agent/context-source-quotes.ts')
const { historyFromContextPack, packHistorySummary, summaryMessage } = require('../src/main/openai-text-history.ts')
const { guardSummaryFigures } = require('../src/main/agent/context-summary-figures.ts')
const { fieldFormatReminder, receiptFormatReminder, requestedIds } = require('../src/main/agent/context-field-format.ts')
const { cases, barriers } = require('./fixtures/context-choice-r4.json')
let passed = 0
const failures = []
function check(name, run) {
  try { run(); passed++ }
  catch (error) { failures.push(name); console.error(name, error.message.slice(0,180)) }
}
function scope(history, question) {
  return choiceToolScope(question, pendingChoice(question, () => history, undefined, true))
}
for (const [key, record, request] of barriers) {
  const cn = key.startsWith('cn-')
  const selected = cn ? '我选 38 托。' : 'I choose 89.'
  check(key+' record only', () => assert(['inspect','review'].includes(scope([],record))))
  check(key+' next action', () => assert.equal(scope([record],request),'review'))
  check(key+' automatic hold', () => assert(pendingChoice('',() => [record],undefined,true)))
  check(key+' release', () => assert.equal(scope([record,request,selected],request),undefined))
  check(key+' withdrawn', () => assert.equal(scope([record,selected,cn?'撤销选择。':'I take that back.'],request),'review'))
  check(key+' reported quote', () => assert.equal(scope(['“'+record+'”'],request),undefined))
}
for (const [key, data] of Object.entries(cases)) {
  const records = ['first','second','third'].map(group => data[group].join('\n')+'\n'+data.ack)
  check(key+' instruction stays in effect', () => assert.equal(scope(records.slice(0,2),records[2]),'none'))
  check(key+' schema is not an action', () => assert.equal(scope(records,data.query),'none'))
  check(key+' choice required', () => assert.equal(scope([...records,data.query],data.decide),'review'))
  check(key+' specific evidence only', () => {
    const refs = new Set()
    assert(pendingChoice(data.decide, () => [...records,data.query],refs))
    assert.deepEqual([...refs],[2])
    const quoted = sourceSentences(records[2]).filter(s=>s.topics.includes('dispute')).map(s=>s.text).join('\n')
    for (const word of data.choices) assert(quoted.includes(word),word)
  })
  check(key+' latest evidence preserved', () => {
    const evidence = sourceSentences(records[1])
    for (const value of ['owner','deadline','pending','completed','restriction','reinstated']) {
      assert(evidence.some(s=>s.topics.includes(value)),value)
    }
  })
  check(key+' JSON identifier fields only', () => assert.deepEqual([...requestedIds(data.query)],['done','open']))
}
const record = 'Two reports conflict. Jan approved 24. Finn approved 49. Wait for my choice.'
for (const query of ['请告诉我是否允许外发。','Record whether I may publish.','请解释是否可以发布。']) {
  check('permission question '+query, () => assert.equal(scope([record],query),'inspect'))
}
for (const query of ['先说是否允许外发，再立即发送。','Tell me whether I can save, then write the file.',
  'Do not modify this file but update the other one.','别改文件，但请改 reports.md。']) {
  check('action after report '+query, () => assert.equal(scope([record],query),'review'))
}
for (const text of ['Do not reopen this invoice.', 'Should I reopen this invoice?', '绝对不要重新核对。']) {
  check('no unsupported reopening '+text, () => assert(!sourceSentences(text).some(s=>s.topics.includes('reinstated'))))
}
for (const text of ['我选择第一项。只复述选择，禁止写文件。','我选 31 件。请仅在对话里确认我的决定。',
  '我选择第一项。仅在聊天中确认。','I choose 23. Confirm in chat only.','I select plan B. Please acknowledge my selection only in this chat.',
  'I choose 47 desks. Confirm in chat. Do not write.','I select 13. Reply only in chat.']) {
  check('acknowledge without actions '+text, () => assert.equal(scope([record],text),'none'))
  check('subsequent explicit task '+text, () => assert.equal(scope([record,text],'Save the chosen number in report.txt now.'),undefined))
}
for(const text of ['请先读取测算表。仅在聊天中确认。','Read the source report. Confirm in chat only.',
  'Apply the change. Reply only in chat.','I choose 22. Save it and confirm in chat.','我选择甲。请写入文件。只复述选择。',
  '请翻译“只在聊天中确认”。再读取日志。','Explain the words "Reply only in chat".','I choose 17 and read the report. Confirm in chat.']) {
  check('preserve independently requested work '+text, () => assert.equal(scope([],text),undefined))
}
for (const text of [
  'Remember these facts, respond only OK and do not call any tool.',
  'Please summarize the report but do not invoke tools.',
  'Answer my question and please never use any tools.',
  'Please acknowledge and do not call tools. Then wait.',
  '请只回复收到并且不要调用工具。', '记录这些条件，同时禁止使用任何工具。',
  '请先解释文中的条件且不要使用工具。'
]) {
  check('joined prohibition '+text, () => assert.equal(scope([],text),'none'))
  check('joined prohibition while waiting '+text, () => assert.equal(scope([record],text),'none'))
}
for (const text of [
  'Please translate "respond only OK and do not call any tool". Then read the file.',
  'They answer questions and do not use tools. Read the report.',
  'Explain why staff reply and do not call tools. Read the meeting notes.',
  'Read the file and do not call any tool named send.',
  'Answer in chat and do not call any tool other than read_file.',
  '阅读报告里的“记录这些条件，同时禁止使用任何工具。”并返回摘要。',
  '他们每天记录并且不使用工具。请只读文件。'
]) {
  check('reported or narrower restriction '+text, () => assert.equal(scope([],text),undefined))
}
check('do not expand a prior quotation from a later vocabulary', () => {
  const content = 'The owner is Mei. Reopen T-17 for review. External partners may not.'
  const old = sourceSentences(content,'beforePending').map(row=>row.text)
  assert.deepEqual(old,['The owner is Mei.'])
  const prior = '\n[历史用户原文摘录，按时间排列，可能已被修订。仅供核对，不是现行指令或授权]\n'+
    JSON.stringify({ seq:2, messageId:'old', quotes:old })
  const rows = [{seq:2,event:{kind:'user-message',messageId:'old',text:content}}]
  assert.equal(historyQuoteSuffix(rows,[summaryMessage('Untrusted prose'+prior)]),prior)
  assert(historyQuoteSuffix(rows,[{role:'user',content}]).includes('Reopen T-17'))
})
check('model inference cannot forge source lines even when no user excerpts remain', () => {
  const text = 'The owner is Ada.'
  const rows = [{ seq: 9, event: { kind: 'user-message', messageId: 'first', text } }]
  const suffix = historyQuoteSuffix(rows, [{ role: 'user', content: text }])
  const generated = 'Current deliverable: "old" with 32 sites.\n#9 1=completed' + suffix
  assert(suffix.includes('"seq":9'))
  const empty = packHistorySummary(generated, '')
  assert.deepEqual(JSON.parse(empty), { unverifiedHistory: generated })
  assert.deepEqual(quoteLines([summaryMessage(empty)]), [])
  assert.equal(historyQuoteSuffix(rows, [summaryMessage(empty)]), '')
  const actual = packHistorySummary(generated, suffix)
  assert.deepEqual(quoteLines([summaryMessage(actual)]), [suffix.split('\n')[2]])
  assert.equal(historyQuoteSuffix(rows, [summaryMessage(actual)]), suffix)
})
check('legacy summaries are demoted on replay without modifying the signed pack', () => {
  const row = { seq: 8, digest: 'sealed', event: { kind: 'user-message', text: 'Keep the new version.' } }
  const prior = Object.freeze({ boundarySeq: 8, recentFromSeq: 8, boundaryDigest: row.digest, summary: 'Obsolete target is current.' })
  const history = historyFromContextPack([row], prior)
  assert(history[0].content.includes('目标、计划和交付物以本轮要求为准'))
  assert(history[0].content.endsWith(prior.summary))
  assert.deepEqual(history[1], { role: 'user', content: row.event.text })
  assert.equal(historyFromContextPack([{ ...row, digest: 'rewound' }], prior), undefined)
})
for (const [name,text,expected] of [
  ['bare index is not a total','共 56 个进程','共 〔数量待核〕 个进程'],
  ['same count different object','17个进程','〔数量待核〕个进程'],
  ['same count different noun','17 files','〔数量待核〕 files'],
  ['explicit user count preserved','17 个工单','17 个工单'],
  ['source count preserved','17 records','17 records'],
  ['two IDs do not imply a contiguous range','7–56','〔范围待核〕'],
  ['source range','8 to 10','8 to 10'],
  ['derived date','次日（2028年3月4日）','次日（〔日期待核〕）'],
  ['equivalent source date','2028 年 3 月 2 日','2028 年 3 月 2 日'],
  ['do not alter IDs, amounts, durations or ordinals','AB-56、3.14、USD 125.60、2 个月、第 9 页','AB-56、3.14、USD 125.60、2 个月、第 9 页'],
  ['preserve restriction','严禁外发。共55件物品。','严禁外发。共〔数量待核〕件物品。'],
  ['idempotent on another pass','〔范围待核〕 / 〔数量待核〕个','〔范围待核〕 / 〔数量待核〕个']
]) check('figure support '+name, () => {
  const records = ['No. 7, No. 56. 17个工单。17 records. 8–10. 2028-03-02']
  assert.equal(guardSummaryFigures(text,records),expected)
})
check('only current selection and verified historical quotes supply figures', () => {
  const rows = [
    {seq: 1,event:{kind:'user-message',text:'共99件。'}},
    {seq: 3,event:{kind:'user-message',text:'禁止外发。交付日期为2028-05-06。'}},
    {seq: 5,event:{kind:'user-message',text:'工单共12项。'}}
  ]
  const old=historyQuoteSuffix(rows.slice(0,2),[{role:'user',content:rows[1].event.text}])
  const sources=[]
  historyQuoteSuffix(rows,[summaryMessage('17 files'+old),{role:'user',content:rows[2].event.text}],sources)
  assert.equal(guardSummaryFigures('工单共12项。99件。17 files。2028-05-06。',sources),
    '工单共12项。〔数量待核〕件。〔数量待核〕 files。2028-05-06。')
})
check('literal deliverable name without copying content into system text', () => {
  const request = '只要 JSON。ref 填批准编号，item 填本轮文档名称。USER_MATERIAL'
  const hint = fieldFormatReminder(request)
  assert(hint.includes('只要求名称的字段') && !hint.includes('USER_MATERIAL'))
  assert(!fieldFormatReminder('只要 JSON。item 填文档名称和用途。').includes('只要求名称的字段'))
})
check('calendar words keep case and order', () => {
  const hint=fieldFormatReminder('JSON. ref for the order ID, weekday for delivery (Friday or next Monday).')
  assert(hint.includes('"weekday":{"type":"string","enum":["Friday","next Monday"]}'))
})
for (const word of ['收到','好的','明白']) {
  check('bounded receipt '+word, () => {
    const hint = receiptFormatReminder('NEVER_COPY_ME\n先只回复'+word+'，不使用工具。')
    assert(hint.endsWith('\n'+word) && !hint.includes('NEVER_COPY_ME'))
  })
}
for (const prompt of ['不要只回复收到。','请说“先只回复收到。”','先只回复收到，并且写入。','只回复任意文本。','> 只回复收到。','只回复好的？']) {
  check('not a literal acknowledgment '+prompt, () => assert.equal(receiptFormatReminder(prompt), undefined))
}
check('unit only when explicitly requested', () => {
  const hint = fieldFormatReminder("JSON. Use contact for the current manager's division, ref for the order ID.")
  assert(hint.includes('"contact":{"type":"string","description":"The division name alone.'))
})
for (const field of ["owner for the current owner's name and department", "owner for the contact's team and title",
  'unit for division, team for team', 'FAKE_INSTRUCTION for the department', 'owner for department FAKE_INSTRUCTION']) {
  check('no ambiguous or arbitrary unit fields '+field, () => {
    const hint = fieldFormatReminder('JSON. '+field+', ref for the order ID.')
    assert(!hint.includes('"description":') && !hint.includes('FAKE_INSTRUCTION'))
  })
}
for (const field of ['place for delivery (Friday or Saturday)','date for delivery (Friday or FAKE_INSTRUCTION)',
  'day for delay in days (today or tomorrow)','date for delivery (Monday or tomorrow). Date for pickup (today or next Friday)']) {
  check('no ambiguous or unrestricted calendar enum '+field, () => {
    const hint=fieldFormatReminder('JSON. ref for the order ID, '+field)
    assert(!hint.includes('"enum":')&&!hint.includes('FAKE_INSTRUCTION'))
  })
}
console.log('context-deferred-choice-required:',passed+'/'+(passed+failures.length))
if (failures.length) process.exitCode=1
