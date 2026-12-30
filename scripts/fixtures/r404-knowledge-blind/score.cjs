'use strict'
// Gold is intentionally opened only after both retrieval routes have finished.
const assert = require('node:assert/strict')
const gold = require('./gold.json')
const library = require('./library.json')
const questions = require('./questions.json')
const fold = s => s.replace(/\s+/gu, ' ').trim()
const total = rows => rows.reduce((n, item) => n + Number(item), 0)
const positive = gold.filter(q => q.targets.length)
assert.equal(positive.length, 32)
assert.equal(gold.length, 48)
assert.equal(positive.flatMap(q => q.targets).length, 36)
assert.deepEqual(gold.map(q => q.id), questions.map(q => q.id))
assert.equal(new Set(gold.map(q => q.id)).size, gold.length)

module.exports = function score(rows, route) {
  assert.ok(['session', 'project'].includes(route))
  assert.deepEqual(rows.map(({ id, query }) => ({ id, query })), questions)
  const evaluated = rows.map((item, i) => {
    const { id, family, targets } = gold[i]
    for (const [source, phrase] of targets) {
      const doc = library.find(d => d.id === source && d.scope === 'open')
      assert.ok(doc && fold(doc.content).includes(phrase), id)
    }
    const quotes = item[route]
    assert.ok(Array.isArray(quotes) && quotes.length <= 3, id)
    const links = quotes.map(({ docId, snippet }) => {
      const doc = library.find(d => d.id === docId && d.scope === 'open')
      assert.ok(doc, 'Unauthorized source ' + id)
      const original = fold(doc.content)
      const quote = fold(snippet.replace(/^(…|\.\.\.)|(…|\.\.\.)$/gu, ''))
      assert.ok(quote.length > 0 && snippet.isWellFormed() && original.includes(quote), 'Projection mismatch ' + id)
      const unique = original.indexOf(quote) === original.lastIndexOf(quote)
      const matched = targets.filter(([doc, text]) => docId === doc && quote.includes(text))
      return { unique, matched }
    })
    const missed = targets.filter(target => !links.some(link => link.matched.includes(target)))
    const extra = links.flatMap((link, n) => link.matched.length ? [] : [n + 1])
    return {
      id, family, expected: targets.length, found: targets.length - missed.length,
      first: Boolean(links[0]?.matched.length), quotes: quotes.length, unique: total(links.map(l => l.unique)),
      relevant: quotes.length - extra.length, missed, extra, strict: !missed.length && !extra.length
    }
  })
  const answered = evaluated.filter(q => q.expected)
  const empty = evaluated.filter(q => !q.expected)
  const sum = key => total(evaluated.map(q => q[key]))
  return {
    summary: {
      fields: sum('found'), first: sum('first'), complete: answered.filter(q => !q.missed.length).length,
      strictPositive: answered.filter(q => q.strict).length, empty: empty.filter(q => q.strict).length,
      relevant: sum('relevant'), quotes: sum('quotes'), unique: sum('unique'), strict: sum('strict'),
      failures: evaluated.filter(q => !q.strict).map(q => q.id)
    }, evaluated
  }
}
