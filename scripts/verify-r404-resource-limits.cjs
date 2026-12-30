'use strict'
// node --import tsx scripts/verify-r404-resource-limits.cjs
// Derive complete UTF-16 prefixes by iterating code points, independently of
// the product's cursor, fast slicing and remaining-space calculation.
const assert = require('node:assert/strict')
const { ProjectResourcePrompt, boundedResourceText } = require('../src/main/project-workspace/resource-prompt')
const size = text => Buffer.byteLength(text, 'utf8')
const lead = '## A\nsource: 中文/version'
const header = '\n\n' + lead
const body = (value, truncated) => ({
  content: value, bytes: size(value) + (truncated ? 5 : 0), truncated
})
function candidates(material) {
  if (!material) return [{ text: header, promptCoverage: 'metadata', promptContentBytes: 0 }]
  const start = header + '\nbytes: ' + material.bytes
  const rows = []
  if (!material.truncated) {
    rows.push({ text: start + '\n\n' + material.content,
      promptCoverage: 'full', promptContentBytes: size(material.content) })
  }
  let prefix = ''
  const partial = []
  for (const scalar of material.content) {
    prefix += scalar
    if (prefix === material.content && !material.truncated) continue
    partial.unshift({ text: start + ' (content truncated)\n\n' + prefix,
      promptCoverage: 'partial', promptContentBytes: size(prefix), complete: prefix === material.content })
  }
  return [...rows, ...partial]
}
let sections = 0, prefixes = 0
const bodies = [undefined, body('', false), body('💻', false), body('文', true)]
for (const text of ['甲🚀β \n\n## B\nbytes: test\n\n'.repeat(4), '🙋🏽‍♀️and\r\n🍀'.repeat(8), 'z'.repeat(110)]) {
  for (const partial of [false, true]) bodies.push(body(text, partial))
}
for (const material of bodies) {
  const choices = candidates(material)
  const largest = Math.max(...choices.map(choice => choice.text.length))
  for (let space = 0; space <= largest + 6; space++) {
    const intro = 'a'.repeat(48000 - space)
    const budget = new ProjectResourcePrompt(intro)
    const expected = choices.find(row => row.text.length <= space)
    const usage = budget.append(lead.split('\n'), material)
    assert.deepEqual(usage, {
      promptCoverage: expected?.promptCoverage ?? 'omitted',
      promptContentBytes: expected?.promptContentBytes ?? 0
    })
    const visible = expected ? intro + expected.text : ''
    assert.equal(budget.prompt === visible, true, 'section with ' + space + ' units')
    const next = expected && (expected.promptCoverage !== 'partial' || expected.complete) &&
      visible.length + 3 <= 48000
    assert.equal(budget.append(['B']).promptCoverage, next ? 'metadata' : 'omitted')
    assert.equal(budget.prompt === visible + (next ? '\n\nB' : ''), true)
    assert(budget.prompt.length <= 48000 && budget.prompt.isWellFormed())
    sections++
  }
}
const raw = '🤝e\u0301約💡\r\n'.repeat(1350)
let prefix = ''
for (const scalar of raw) {
  for (let width = 0; width < scalar.length; width++) {
    assert.equal(boundedResourceText(raw, prefix.length + width) === prefix, true)
    prefixes++
  }
  prefix += scalar
}
assert.equal(boundedResourceText(raw, raw.length), raw)
assert.equal(boundedResourceText(raw), boundedResourceText(raw, 12000))
console.log(JSON.stringify({ sections, prefixes, passed: sections + prefixes + 2, total: sections + prefixes + 2 }))
