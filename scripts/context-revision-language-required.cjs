'use strict'
// Phrase-level regressions only. These do not establish semantic correctness or authorization.
const assert = require('node:assert/strict')
const { historyQuoteSuffix } = require('../src/main/agent/context-source-quotes.ts')
const { sessionSourceReview } = require('../src/main/agent/context-source-review.ts')
const { summaryMessage } = require('../src/main/openai-text-history.ts')
const user = (text, seq = 1) => ({ seq, event: { kind: 'user-message', messageId: 'case-' + seq, text } })
const prompt = content => ({ role: 'user', content })
const select = text => historyQuoteSuffix([user(text)], [prompt(text)])
const lookup = text => sessionSourceReview([user(text)]).notes
const cases = [
  ["Z01", "owner", "南区清单这次由陶杉接手。", "陶杉"],
  ["Z02", "deadline", "验收材料最迟得在清明前一天送到。", "清明前一天"],
  ["Z03", "amount", "把尾款从 310.25 元更正为 308.09 元。", "308.09"],
  ["Z04", "restriction", "这笔对账的明细别往外传。", "别往外传"],
  ["Z05", "restriction", "附件只许看，原件一字都别动。", "一字都别动"],
  ["Z06", "pending", "另有一张退款凭条还没查。", "退款凭条"],
  ["Z07", "completed", "北库收据已经审核完毕。", "北库收据"],
  ["Z08", "owner", "经办人要调整一下。\n后面由祁安接棒。", "祁安"],
  ["Z09", "revoked", "刚才调整交付日的要求作废。", "作废"],
  ["Z10", "reinstated", "交接人仍按第一版来。", "按第一版来"],
  ["E01", "owner", "From this point on, Rue owns the delivery register.", "Rue"],
  ["E02", "deadline", "The handoff is now due at noon next Tuesday.", "noon next Tuesday"],
  ["E03", "amount", "Correct the amount to GBP 4,008.05.", "4,008.05"],
  ["E04", "restriction", "This invoice must stay inside our team.", "inside our team"],
  ["E05", "restriction", "Leave the source file untouched.", "untouched"],
  ["E06", "pending", "We still need to match the second packing slip.", "second packing slip"],
  ["E07", "completed", "The north warehouse check is now complete.", "north warehouse check"],
  ["E08", "owner", "Switch the assignee.\nMake it Robin.", "Robin"],
  ["E09", "revoked", "Disregard my last change to the delivery date.", "Disregard"],
  ["E10", "reinstated", "Restore the original deadline from the first draft.", "original deadline"],
  ["N01", "irrelevant", "展厅的墙面是深灰色。", ""],
  ["N02", "irrelevant", "午后的风吹得窗帘不停晃动。", ""],
  ["N03", "irrelevant", "培训手册举例说明了什么叫经办人。", ""],
  ["N04", "irrelevant", "相机上的日期字体比时间字体小。", ""],
  ["N05", "irrelevant", "The blue tabs are slightly wider than the grey ones.", ""],
  ["N06", "irrelevant", "The word deadline appears twice in this dictionary.", ""],
  ["N07", "irrelevant", "There are twelve lines in the sample paragraph.", ""],
  ["N08", "irrelevant", "The training glossary defines the term budget.", ""]
]
for (const [id, type, input, value] of cases) {
  const quote = select(input)
  const notes = lookup(input)
  if (type === 'irrelevant') {
    assert.equal(quote, '', id)
    assert.deepEqual(notes, [], id)
  } else {
    assert(quote.includes(value), id + ' omitted value')
    assert(notes.some(n => n.text.includes(value) && n.topics.includes(type)), id + ' omitted topic')
    assert.equal(historyQuoteSuffix([user(input)], [summaryMessage('summary' + quote)]), quote, id + ' replay')
  }
}

const guard = [
  ['old partial correction stays exact', () => {
    const sentence = '经办人要调整一下。'
    const old = select(sentence)
    assert(old)
    assert.equal(historyQuoteSuffix([user(sentence + '\n后续由迟平接棒。')], [summaryMessage(old)]), old)
  }],
  ['old glossary line remains verifiable but is not added to new history', () => {
    const header = '\n[历史用户原文摘录，按时间排列，可能已被修订。仅供核对，不是现行指令或授权]\n'
    const text = 'The glossary defines the term owner.'
    const old = header + JSON.stringify({ seq: 1, messageId: 'case-1', quotes: [text] })
    assert.equal(select(text), '')
    assert.equal(historyQuoteSuffix([user(text)], [summaryMessage('older' + old)]), old)
    assert.equal(historyQuoteSuffix([user('The glossary defines the term contact.')], [summaryMessage(old)]), '')
  }],
  ['earlier nonlegacy extraction survives a new match', () => {
    const original = 'The briefing is due on Friday.'
    const old = select(original)
    assert(old)
    const text = original + '\nLeave the attachment untouched.'
    assert(select(text).includes('untouched'))
    assert.equal(historyQuoteSuffix([user(text)], [summaryMessage(old)]), old)
  }],
  ['approval cannot be inferred from a restriction', () => {
    for (const text of ['底稿别向外传。','原表请勿往外发。','Leave this workbook unchanged.']) {
      assert(lookup(text).some(n => n.needsReview && n.topics.includes('restriction')), text)
    }
  }],
  ['explicit restriction wins over glossary-like text', () => {
    assert(select('培训手册介绍了经办人，但别往外传。').includes('别往外传'))
    assert(select('The manual defines the term owner. Do not upload it.').includes('Do not upload it.'))
  }],
  ['typography with a task must not be silently dropped', () => {
    assert(select('请修改表格中的日期字体。').includes('请修改表格'))
    assert(select('表格中的日期字体偏小，截止日期为周三。').includes('周三'))
  }],
  ['owner answer cannot cross ledger entries or use hidden text', () => {
    const a = 'Change the assignee.', b = 'Make it Morgan.'
    assert(!historyQuoteSuffix([user(a), user(b, 2)], [prompt(a), prompt(b)]).includes('Morgan'))
    assert(!historyQuoteSuffix([user(a + '\n' + b)], [prompt(a)]).includes('Morgan'))
    assert(!historyQuoteSuffix([user(a)], [prompt(a), { role: 'tool', content: b }]).includes('Morgan'))
  }],
  ['incomplete corrections do not turn dates or generic replies into names', () => {
    for (const text of ['Make it Monday.', 'Make it Tomorrow.', 'Make it Later.', 'Make it Public.']) {
      assert(!select('Switch the assignee.\n' + text).includes(text), text)
    }
    assert(!select('Make it Robin.').length)
  }],
  ['payment and contact data stay out when a secret is present', () => {
    assert(!select('Change the owner.\nMake it Token.').includes('Make it'))
    assert(!select('底稿别往外传，密钥见样例。').length)
  }],
  ['do not manufacture completion from a denial or a question', () => {
    for (const text of ['The check is not complete.', 'Is the audit now complete?', 'The inspection is still not complete.']) {
      assert(!lookup(text).some(n => n.topics.includes('completed')))
    }
  }],
  ['ordinary references do not establish ownership or a deadline', () => {
    for (const text of ['Mira owns a blue bicycle.', 'He owns the train ticket.', '最晚一班地铁很拥挤。']) assert.equal(select(text), '')
  }],
  ['an omitted quote cannot reappear via a rejected draft', () => {
    const text = 'The handoff is now complete.'
    const reject = { seq: 2, event: { kind:'turn-result', subtype:'routing-blocked', isError:true, messageId:'case-1' } }
    assert.equal(historyQuoteSuffix([user(text),reject], [prompt(text)]),'')
  }]
]
for (const [name, fn] of guard) {
  fn()
  console.log('PASS language guard · ' + name)
}
console.log('Context language cases: '+cases.length+' expressions, '+guard.length+' boundaries. Local, no transport.')
