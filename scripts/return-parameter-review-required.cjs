'use strict'
// node --import tsx scripts/return-parameter-review-required.cjs [new-report.json]
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { createHash } = require('node:crypto')
const { fixture } = require('./code-edit-review-required.cjs')
const { onlyParametersRequested } = require('../src/main/agent/return-parameter-review.ts')
const { reviewSingleReturn } = require('../src/main/agent/return-expression-review.ts')
const hash = data => createHash('sha256').update(data).digest('hex')
const cases = []
const pass = label => { cases.push(label); console.log('PASS', label) }
const base = '逐一修改 a.js 和 b.js。每个文件只改 return 后的一行表达式。改后读回。'
const clause = '表达式只允许使用形参、整数常量、括号、算术运算符。'
const source = 'function bill(price, tax) {\n  return price;\n}\n'
const edit = expr => ({ replacements: [{ old_str:'  return price;', new_str:'  return ' + expr + ';' }] })
async function main() {
  for (const text of [clause,'只用形参。','仅使用当前函数的形参。','Use only the function parameters.'])
    assert(onlyParametersRequested(base + text), text)
  for (const text of ['', '“' + clause + '”', '\n> ' + clause, '无需只用形参。', '只用形参和全局变量。',
    '只用形参。也允许使用外部常量。','Do not use only the parameters.', 'Use only parameters and imports.'])
    assert(!onlyParametersRequested(base + text), text)
  pass('Only direct parameter-only restrictions, excluding quotes, negations and additional inputs')
  const rows = [
    ['capture', 'price.map(v => v + tax)', 'valid'],
    ['nested-local', 'price.map(v => { const net = v - tax; return net })', 'valid'],
    ['member', 'price?.total + tax.rate', 'valid'],
    ['property', '({amount: price, tax})', 'valid'],
    ['computed', '({[tax]: price})', 'valid'],
    ['alias', 'price as Amount', 'valid', 'type Amount = number;\n'],
    ['destructured', 'price + tax', 'valid', '', '{ raw: price }, ...tax'],
    ['this-param', 'this.price + tax', 'valid', '', 'this: {price:number}, price, tax'],
    ['private', 'price.#cost + tax', 'valid', 'class Box { #cost = 1; ', 'price, tax', true],
    ['private-in', '#cost in price ? tax : 0', 'valid', 'class Box { #cost = 1; ', 'price, tax', true],
    ['missing-private', 'price.#other + tax', 'scope', 'class Box { #cost = 1; ', 'price, tax', true],
    ['implicit-this', 'this.#cost + tax', 'scope', 'class Box { #cost = 1; ', 'price, tax', true],
    ['super', 'super.amount + tax', 'scope', 'class A {} class Box extends A { ', 'price, tax', true],
    ['literal', '"unrelated " + price', 'valid'],
    ['unknown', 'price + previous', 'scope'],
    ['shadow', 'price.map(v => v + tax) + v', 'scope'],
    ['computed-key', '({[absent]: price})', 'scope'],
    ['short', '({absent, tax})', 'scope'],
    ['file-variable', 'price + other', 'scope', 'const other = 3;\n'],
    ['sibling-param', 'price + prior', 'scope', 'const another = prior => prior;\n'],
    ['type-as-value', 'price + Amount', 'scope', 'type Amount = number;\n']
  ]
  const files = {}
  for (const [key, , , prefix = '', params = 'price, tax', method] of rows) {
    const body = source.replace('price, tax', params)
    files['src/' + key + '.ts'] = prefix + (method ? body.replace('function ', '') + '}\n' : body)
  }
  const inputs = await fixture('scope-plans', files)
  for (const [key, expr, expected] of rows) {
    const file_path = 'src/' + key + '.ts'
    const input = {file_path, ...edit(expr)}
    assert.equal(await reviewSingleReturn(inputs.cwd, input, hash(files[file_path]), true, true), expected, key)
    assert.equal(await reviewSingleReturn(inputs.cwd, input, hash(files[file_path]), true), 'valid')
    pass(key + ' ' + expected)
  }
  const pair = {'a.js':source.replace('tax', 'fee'), 'b.js':source}
  const f = await fixture('scope-retry', pair, base + clause)
  const first = JSON.parse((await f.read()).output)
  assert.deepEqual(first.currentFunction, {parameters:['price','fee']})
  assert.deepEqual(first.fileProgress, {current:1, total:2, verified:0})
  assert.equal(first.material, pair['a.js'])
  assert.match(f.runtime.rereadInstructions(), /只用当前函数的形参/)
  assert.doesNotMatch(f.runtime.rereadInstructions(), /price|fee|bill/)
  assert((await f.write('a.js', edit('price + fee'))).ok)
  const reread = JSON.parse((await f.read()).output)
  assert.equal(reread.currentFunction, undefined)
  assert.equal(reread.fileProgress, undefined)
  const second = JSON.parse((await f.read('b.js')).output)
  assert.deepEqual(second.currentFunction, {parameters:['price','tax']})
  assert.deepEqual(second.fileProgress, {current:2, total:2, verified:1})
  assert(!JSON.stringify(second).includes('fee'))
  assert.match(f.runtime.rereadInstructions(), /2\/2/)
  assert.doesNotMatch(f.runtime.rereadInstructions(), /price|fee|tax|bill/)
  pass('Only the inspected file has its progress and the count of verified predecessors')
  assert.equal(second.material, pair['b.js'])
  assert(!JSON.stringify(f.tools()).includes('price'))
  assert.doesNotMatch(f.runtime.rereadInstructions(), /price|tax|fee|bill/)
  pass('Current parameters stay in the read payload only, independent across files and absent on verification')
  const blocked = await f.write('b.js', edit('price + fee'))
  assert(!blocked.ok && !blocked.effectStatus && !blocked.output.includes('fee'))
  assert.match(blocked.output, /重试一次/)
  assert.match(blocked.output, /当前函数的职责/)
  assert.doesNotMatch(blocked.output, /price|fee|tax|bill/)
  assert.equal(f.disk('b.js'), source)
  assert.deepEqual(f.tools()[0].parameters.properties.file_path.enum, ['b.js'])
  assert((await f.write('b.js', edit('price + tax'))).ok)
  assert.equal(f.tools()[0].name, 'read_file')
  assert((await f.read('b.js')).ok)
  assert.equal(f.receipt().confirmed, 2)
  assert.equal(f.receipt().failed, 1)
  assert(f.receipt().outputs.every(r => r.readback === 'same'))
  assert.equal(f.runtime.fileReplyProblem(), undefined)
  pass('A leaked sibling input is blocked without disclosure, corrected once, recorded and read back')
  const normal = await fixture('scope-ordinary', source, base)
  assert((await normal.read()).ok)
  assert.doesNotMatch(normal.runtime.rereadInstructions(), /只用当前函数的形参/)
  pass('Parameter advice is scoped to explicit restrictions and carries no function or parameter names')
  for (const [key, second] of [['same', 'tax + unknown'],['format', 'price; log()']]) {
    const stop = await fixture('scope-stop-' + key, source, base + clause)
    assert((await stop.read()).ok)
    assert(!(await stop.write('a.js', edit('price + unavailable'))).ok)
    assert(!(await stop.write('a.js', edit(second))).ok)
    assert.deepEqual(stop.tools(), [])
    assert.equal(stop.disk(), source)
    assert(!fs.existsSync(path.join(stop.cwd, '.caogen', 'tmp', 'backup')))
    pass(key + ' second failure stops before backup or effect')
  }
  const sources = ['src/main/agent/code-edit-review.ts', 'src/main/agent/return-expression-review.ts',
    'src/main/agent/return-parameter-review.ts', 'src/main/native-tool-runtime.ts',
    'scripts/code-edit-review-required.cjs', 'scripts/return-parameter-review-required.cjs']
  const fingerprints = Object.fromEntries(sources.map(file => [file, hash(fs.readFileSync(path.join(__dirname, '..', file)))]))
  if (process.argv[2]) fs.writeFileSync(process.argv[2], JSON.stringify({createdAt:new Date().toISOString(), fingerprints,
    scope:'Offline planner and native file runtime with synthetic local files', cases, passed:cases.length}, null, 2) + '\n', {flag:'wx'})
  console.log('PASS', cases.length)
}
main().catch(error => { console.error(error); process.exitCode = 1 })
