'use strict'
// Pure data returned to the session review, without creating a renderer.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { join } = require('node:path')
const fixture = require('./lib/r404-context-recovery.cjs')('attribution-review')
const checkBefore = require('./lib/r404-context-attribution-before.cjs')({ reviewOnly: true })
const { sessionSourceReview } = require('../src/main/agent/context-source-review')
const checks = []
const check = (name, op) => {
  try { op(); checks.push({ name, ok: true }) }
  catch (e) { checks.push({ name, ok: false, error: String(e.message).slice(0, 165) }) }
}
const user = (text, seq) => ({ seq, event: { kind: 'user-message', messageId: 'u-' + seq, text } })
const turns = texts => texts.map((text, i) => user(text, i + 1))
const range = count => Array.from({ length: count }, (_, i) => i + 1)
const clause = i => 'The studio manual, section ' + i + ', specifies a brass fitting.'
const rule = i => 'Never circulate inspection form ' + i + '.'
const first = 'Never distribute the original inspection forms.'
const last = 'The project budget changed to EUR 617.'
const verify = (entries, expected, count) => {
  const result = sessionSourceReview(entries)
  assert.ok(result.notes.length <= 80)
  assert.equal(result.omitted, count - expected.length)
  assert.deepEqual(result.notes.map(n => n.text), expected)
  assert.equal(new Set(result.notes.map(n => [n.seq, n.sentence].join('-'))).size, result.notes.length)
  for (const note of result.notes) {
    const source = entries.find(e => e.seq === note.seq).event
    assert.equal(source.messageId, note.messageId)
    assert.equal(source.text.split('\n')[note.sentence - 1], note.text)
  }
  return result
}
for (const n of [5, 79, 148, 340]) check('one document, ' + n + ' additional clauses', () => {
  const extras = range(n).map(clause)
  const kept = [last, ...extras.slice(-78).reverse(), first]
  verify([user([first, ...extras, last].join('\n'), 1)], kept, n + 2)
})
for (const n of [78, 79, 140]) check('separate messages, ' + n + ' clauses', () => {
  const extras = range(n).map(clause)
  const kept = [last, ...extras.slice(-78).reverse(), first]
  verify(turns([first, ...extras, last]), kept, n + 2)
})
for (const n of [79, 80, 81, 117]) check('original rules alone, ' + n, () => {
  const rules = range(n).map(rule)
  verify(turns(rules), rules.slice(-80).reverse(), n)
})
check('original rules themselves exceed 80 with later extra material', () => {
  const rules = range(92).map(rule)
  verify(turns([...rules, ...range(93).map(clause)]), rules.slice(-80).reverse(), 185)
})
check('all additions, most recent first', () => {
  const extras = range(125).map(clause)
  const { notes } = verify(turns(extras), extras.slice(-80).reverse(), extras.length)
  assert.ok(notes.every(n => !n.topics.length && !n.earlier))
})
check('private clauses, rejected drafts, assistant and tool text never displace original notes', () => {
  const entries = [user(first, 1), user(clause(3), 2),
    { seq: 3, event: { kind: 'turn-result', subtype: 'routing-blocked', messageId: 'u-2', isError: true } },
    { seq: 4, event: { kind: 'assistant-message', blocks: [{ type: 'text', text: clause(4) }] } },
    { seq: 5, event: { kind: 'tool-result', isError: false, toolUseId: 'historic', content: clause(5) } },
    user('The manual section 7 specifies the password format.', 6)]
  verify(entries, [first], 1)
})
check('the original clipping and receipt counts are independent', () => {
  const entries = [user('Never release ' + 'd'.repeat(750) + '.', 1),
    ...range(25).map(i => ({ seq: i + 1, event: { kind: 'hook-event', event: 'outbound-response',
      outboundResponse: { requestTag: 'fixture-' + i } } }))]
  const r = sessionSourceReview(entries)
  assert.equal(r.truncated, true)
  assert.equal(r.notes[0].text.length, 641)
  assert.equal(r.notes[0].needsReview, true)
  assert.equal(r.receipts.length, 20)
  assert.equal(r.omittedReceipts, 5)
  assert.equal(r.receipts[0].requestTag, 'fixture-25')
})
check('a conditional citation does not relabel the neighbouring original records', () => {
  const original = ['经办人是罗梓。', '经办人更正为蒋冰。']
  const conditional = 'If the board meets, file P-36 could be approved in May.'
  const review = texts => sessionSourceReview(turns(texts)).notes.filter(n => original.includes(n.text))
    .map(({ text, topics, earlier, needsReview }) => ({ text, topics, earlier, needsReview }))
  const old = review(original)
  assert.ok(old.some(n => n.earlier?.includes('owner')))
  assert.deepEqual(review([original[0], conditional, original[1]]), old)
})
const failed = checks.filter(c => !c.ok)
const result = { suite: 'r404-context-attribution-review', root: fixture.root, passed: checks.length - failed.length,
  revision: process.argv.includes('--before-review') ? '4ab4637-review-with-current-selector' : 'worktree',
  total: checks.length, failed, network: fixture.network() }
fs.writeFileSync(join(fixture.root, 'results.json'), JSON.stringify({ result, checks }, null, 2), { flag: 'wx' })
console.log(JSON.stringify(result, null, 2))
fixture.verify()
checkBefore()
if (checks.length !== 16 || failed.length) process.exitCode = 1
