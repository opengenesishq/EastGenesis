'use strict'
// node --import tsx scripts/verify-r404-coding-selectors.cjs
// Generate a syntax string and an independent closure together. The latter
// uses native operators on synthetic inputs. Never evaluate supplied source.
const ts = require('typescript')
const assert = require('node:assert/strict')
const { sameReturnSelection } = require('../src/main/agent/return-selector-review.ts')

const initialSeed = 404
let seed = initialSeed
const draw = n => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) % n
const atoms = [
  ['p', a => a[0]], ['q', a => a[1]], ['r', a => a[2]],
  ['0', () => 0], ['null', () => null], ['false', () => false], ['true', () => true],
  ['""', () => ''], ['"alt"', () => 'alt'], ['7', () => 7]
]

function generate(depth) {
  if (!depth || draw(6) === 0) return atoms[draw(atoms.length)]
  const [x, a] = generate(depth - 1), [y, b] = generate(depth - 1), [z, c] = generate(depth - 1)
  const [literal, value] = atoms[3 + draw(atoms.length - 3)]
  return [
    ['(' + x + ' || ' + y + ')', k => a(k) || b(k)],
    ['(' + x + ' && ' + y + ')', k => a(k) && b(k)],
    ['(' + x + ' ?? ' + y + ')', k => a(k) ?? b(k)],
    ['(!' + x + ')', k => !a(k)],
    ['(' + x + ' ? ' + y + ' : ' + z + ')', k => a(k) ? b(k) : c(k)],
    ['(' + x + ' === ' + literal + ')', k => a(k) === value(k)],
    ['(' + x + ' !== ' + literal + ')', k => a(k) !== value(k)]
  ][draw(7)]
}

function pair(kind) {
  const [x, a] = generate(2), [y, b] = generate(2)
  if (kind === 0) return [[x, a], [y, b]]
  if (kind === 1) return [
    ['(' + x + ' || ' + y + ')', k => a(k) || b(k)],
    ['(' + x + ' ? ' + x + ' : ' + y + ')', k => a(k) ? a(k) : b(k)]
  ]
  return [
    ['(' + x + ' && ' + y + ')', k => a(k) && b(k)],
    ['(!' + x + ' ? ' + x + ' : ' + y + ')', k => !a(k) ? a(k) : b(k)]
  ]
}

function tree(x) {
  const source = 'function demo(p,q,r) {return ' + x + '}'
  const file = ts.createSourceFile('generated.js', source, ts.ScriptTarget.Latest, true)
  assert.equal(file.parseDiagnostics.length, 0)
  return file.statements[0].body.statements[0].expression
}

// Reusing the same two objects across axes covers equal and distinct identities.
const domain = [{}, Symbol('a'), {}, NaN, 0, -0, null, undefined, false, true, 0n, 1n, '', 'z', 'alt', '0', 7, -1, Infinity]
const pairs = 800
let checked = 0, positives = 0
for (let i = 0; i < pairs; i++) {
  const kind = i % 3
  const [[x, left], [y, right]] = pair(kind)
  const claimed = sameReturnSelection(tree(x), tree(y))
  if (kind !== 0) assert(claimed, 'Pure rewrite missed at pair ' + i + ' [' + x + ', ' + y + ']')
  if (!claimed) continue
  positives++
  for (const p of domain) for (const q of domain) for (const r of domain) {
    const args = [p, q, r]
    if (!Object.is(left(args), right(args))) assert.fail('Counterexample at pair ' + i + ' [' + x + ', ' + y + ']')
    checked++
  }
}
assert(positives > 0 && positives < pairs)
console.log(JSON.stringify({ suite: 'r404-coding-selectors', seed: initialSeed, pairs, domain: domain.length,
  equivalenceClaims: positives, concreteComparisons: checked }))
