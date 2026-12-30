'use strict'
// node --import tsx scripts/return-expression-review-required.cjs [new-report.json]
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { createHash } = require('node:crypto')
const { fixture } = require('./code-edit-review-required.cjs')
const { singleReturnRequested } = require('../src/main/agent/code-edit-review.ts')
const { onlyReturnExpressionChanged, hasUniqueReturnLine, returnLineReview } = require('../src/main/agent/return-expression-review.ts')
const cases = []
const pass = label => { cases.push(label); console.log('PASS', label) }
const instruction = '逐一修改 a.js 和 b.js。每个文件只改 return 后的一行表达式。改后读回。'
const input = 'function double(n) {\r\n  return n; // public API\r\n}\r\n'
const proposal = replacement => ({ replacements: [{ old_str: '  return n; // public API', new_str: replacement }] })
const ok = proposal('  return 2 * n; // public API')
const oversized = proposal('  let twice = n * 2;\r\n  return twice; // public API')
const hash = f => createHash('sha256').update(fs.readFileSync(f)).digest('hex')
async function main() {
  assert(singleReturnRequested(instruction))
  assert(singleReturnRequested('各文件仅修改单行 return 表达式。'))
  assert(singleReturnRequested('Only change the single-line return expression in each file.'))
  for (const text of ['每个文件改后读回。', '每个文件不要只改 return 后的一行表达式。', '“' + instruction + '”',
    '> ' + instruction, 'Do not only change the single-line return expression in each file.']) assert(!singleReturnRequested(text))
  pass('Only explicit per-file single-return instructions trigger the extra constraint')
  for (const [file, content, old, replacement] of [
    ['amount.ts', 'function f(n: number) {\n  return n;\n}', 'return n;', 'return n * 2;'],
    ['label.jsx', 'function f(n) {\n  return <i>{n}</i>\n}', '<i>{n}</i>', '<b>{n}</b>'],
    ['text.js', input, 'return n;', 'return /[a-z]/.test(n) ? "a;b" : n;'],
    ['raw.cjs', input, 'return n;', 'return String(n).trim();']
  ]) assert(onlyReturnExpressionChanged(file, content, content.replace(old, replacement)))
  pass('TypeScript, JSX, valid regex literals and strings with semicolons are supported')
  for (const [label, replacement] of [
    ['new statements', 'return n * 2; console.log(n);'],
    ['new line', 'const x = n; \n  return x;'],
    ['broken syntax', 'return n * ;'],
    ['new comment', 'return n * 2; // extra'],
    ['different keyword', 'throw n;'],
    ['no change', 'return n;']
  ]) {
    assert(!onlyReturnExpressionChanged('a.js', input, input.replace('return n;', replacement)))
    pass('Rejected ' + label)
  }
  for (const source of ['/*\n  return n;\n*/', 'const label = \x60\n  return n;\n\x60']) {
    assert(!onlyReturnExpressionChanged('a.js', source, source.replace('return n;', 'return n + 2;')))
  }
  assert(!onlyReturnExpressionChanged('a.js', input, input.replace('return n;', 'return n * 2;').replace('public API', 'edited')))
  pass('A comment, template literal or unrelated edit cannot masquerade as a return statement')
  const envelope = (material, options = {}) => JSON.stringify({source:'a.js', material, ...options})
  const stamp = material => createHash('sha256').update(material).digest('hex')
  assert(hasUniqueReturnLine('a.js', envelope(input), stamp(input)))
  const facts = body => JSON.parse(returnLineReview('a.js', envelope(body), stamp(body)).output).currentFunction
  assert.deepEqual(facts(input), {parameters:['n']})
  for (const [expr, names] of [
    ['n.trimEnd().toLowerCase()', ['trimEnd','toLowerCase']], ['n.normalize()', ['normalize']],
    ['n.trimStart().toUpperCase()', ['trimStart','toUpperCase']], ['n.trim()', ['trim']],
    ['other.trim()', []], ['other().trim()', []], ['n.trim(1)', []], ['n?.trim()', []],
    ['n.trim().custom()', []], ['n + other.trim()', []], ['n.trim().value', []],
    ['n.toUpperCase().trim().normalize().toLowerCase().trimEnd()', []]
  ]) {
    const data = facts(input.replace('return n;', 'return ' + expr + ';'))
    assert.deepEqual(data.parameters, ['n'])
    assert.equal(data.receiver, names.length ? 'n' : undefined, expr)
    assert.deepEqual((data.alreadyAppliedIfString || []).map(s => s.split('(')[0]), names, expr)
    assert(!JSON.stringify(data).includes('public API'))
  }
  const multi = facts('function f(a, b) {\n  return b.trimEnd().toUpperCase();\n}')
  assert.deepEqual(multi.parameters, ['a','b'])
  assert.equal(multi.receiver, 'b')
  assert.deepEqual(multi.alreadyAppliedIfString.map(s => s.split('(')[0]), ['trimEnd','toUpperCase'])
  pass('The ordered method list belongs to its actual input')
  assert(!facts(input.replace('double(n)', 'double({ n })')))
  assert(!facts(input.replace('double(n)', 'double(' + 'n'.repeat(41) + ')')))
  assert(!returnLineReview('a.js', envelope(input, {currentFunction:{parameters:['other']}}), stamp(input)))
  assert(!returnLineReview('a.js', envelope(input, {fileProgress:{verified:7}}), stamp(input)))
  for (const p of [{verified:1,total:1},{verified:0,total:9},{verified:-1,total:3},{verified:1.2,total:4}]) {
    assert.equal(JSON.parse(returnLineReview('a.js', envelope(input), stamp(input), p).output).fileProgress, undefined)
  }
  pass('Progress hints cannot be supplied by the file or describe impossible steps')
  pass('Expression facts describe only direct calls on current parameters, with a bounded fallback')
  for (const [label, source] of [
    ['block shadow', 'function f(n) {\n  { const n = "sample";\n    return n.trim();\n  }\n}'],
    ['catch shadow', 'function f(n) {\n  try { throw 0 } catch (n) {\n    return n.trim();\n  }\n}'],
    ['reassignment', 'function f(n) {\n  n = "sample";\n  return n.trim();\n}'],
    ['indirect mutation', 'function f(n) {\n  arguments[0] = "sample";\n  return n.trim();\n}'],
    ['parameter initializer', 'function f(n, x = (n = "sample")) {\n  return n.trim();\n}'],
    ['rest parameter', 'function f(...n) {\n  return n.trim();\n}'],
    ['reverse earlier mapping', 'function f(n) {\n  return n.toUpperCase().toLowerCase();\n}']
  ]) {
    const info = facts(source)
    assert.deepEqual(info, {parameters: label === 'parameter initializer' ? ['n','x'] : ['n']}, label)
    pass('No derived method claim for ' + label)
  }
  for (const material of [
    input + input, input + 'function other() { return 4; }',
    input.replace('return n;', 'return (\n    n);'), '/*\n  return n;\n*/',
    'const label = \x60\n  return n;\n\x60', input.replace('n;', 'n * ;')
  ]) assert(!hasUniqueReturnLine('a.js', envelope(material), stamp(material)))
  for (const options of [{source:'b.js'}, {pages:2}, {material:undefined}])
    assert(!hasUniqueReturnLine('a.js', envelope(input, options), stamp(input)))
  assert(!hasUniqueReturnLine('a.js', envelope(input), stamp(input + ' ')))
  pass('Only unambiguous complete source reads with verified bytes qualify for a single-line hint')
  const f = await fixture('shape-correction', input, instruction)
  assert((await f.read()).ok)
  const tool = f.tools()[0]
  assert.equal(tool.parameters.properties.replacements.maxItems, 1)
  assert.match(tool.description, /one return line/)
  const properties = tool.parameters.properties.replacements.items.properties
  assert.match(tool.description, /original expression already meets/)
  assert.match(tool.description, /when that suffices/)
  assert.match(properties.new_str.description, /只补缺失/)
  assert(!JSON.stringify(properties).includes('return n;'))
  // A useful expression can call the same function twice. This is advice
  // to the model and must never rewrite or ban valid candidate operations.
  assert(onlyReturnExpressionChanged('a.js', input, input.replace('return n;', 'return f(f(n));')))
  assert(onlyReturnExpressionChanged('a.js', input, input.replace('return n;', "return n.replace(/[0-9]/g, '*');")))
  assert(onlyReturnExpressionChanged('a.js', input, input.replace('return n;', "return n == null ? '' : String(n);")))
  for (const { pattern } of [properties.old_str, properties.new_str]) {
    assert(pattern && new RegExp(pattern).test('  return value;'))
    assert(!new RegExp(pattern).test('  return value;\n}'))
  }
  assert(!JSON.stringify(tool).includes('public API'))
  pass('Only the line shape reaches the tool metadata, never source text')
  const split = await fixture('shape-split', input, instruction)
  assert((await split.read()).ok)
  const pair = {replacements: [{old_str:'  return n; // public API\r\n}', new_str:'  return n + 7; // public API\r\n}'}]}
  const misaligned = await split.write('a.js', pair)
  assert(!misaligned.ok && !misaligned.effectStatus)
  assert.match(misaligned.output, /重试一次/)
  assert.equal(split.disk(), input)
  assert.equal((await split.write('a.js', ok)).effectStatus, 'confirmed')
  assert.equal(split.receipt().failed, 1)
  assert.equal(split.receipt().confirmed, 1)
  pass('A two-line fragment has no effect and permits one correction on the same verified source')
  const duplicate = await fixture('shape-duplicate', input + input, instruction)
  assert((await duplicate.read()).ok)
  assert(!duplicate.tools()[0].parameters.properties.replacements.items.properties.old_str.pattern)
  assert(!(await duplicate.write('a.js', pair)).ok)
  assert.deepEqual(duplicate.tools(), [])
  assert.equal(duplicate.disk(), input + input)
  pass('Ambiguous targets do not get the hint or the short-fragment retry')
  const blocked = await f.write('a.js', oversized)
  assert(!blocked.ok && !blocked.effectStatus)
  assert.match(blocked.output, /重试一次/)
  assert.equal(f.disk(), input)
  assert.equal(f.receipt().failed, 1)
  assert.equal(f.receipt().confirmed, 0)
  assert(!fs.existsSync(path.join(f.cwd, '.caogen', 'tmp', 'backup')))
  assert.deepEqual(f.tools()[0].parameters.properties.file_path.enum, ['a.js'])
  pass('A multiline edit is blocked before backup or effect and correction stays on the same file')
  for (const name of ['a.js', 'b.js']) {
    if (name === 'b.js') assert((await f.read(name)).ok)
    assert.equal((await f.write(name, ok)).effectStatus, 'confirmed')
    assert.equal(f.disk(name), input.replace('return n;', 'return 2 * n;'))
    assert(f.runtime.rereadInstructions().includes(JSON.stringify({path:name})))
    assert.equal(f.tools()[0].name, 'read_file')
    assert.notEqual(f.runtime.fileReplyProblem(), undefined)
    assert((await f.read(name)).ok)
  }
  assert(!f.runtime.rereadInstructions().includes('read_file'))
  pass('All writes including the last one prompt for the exact pending readback, then stop')
  assert.equal(f.runtime.fileReplyProblem(), undefined)
  assert.equal(f.receipt().confirmed, 2)
  assert.equal(f.receipt().failed, 1)
  assert(f.receipt().outputs.every(r => r.readback === 'same'))
  pass('Corrected write and second file both require exact readbacks while the error remains visible')
  const stop = await fixture('shape-stop', input, instruction)
  assert((await stop.read()).ok)
  assert(!(await stop.write('a.js', oversized)).ok)
  const second = await stop.write('a.js', proposal('  throw n; // public API'))
  assert(!second.ok && !second.effectStatus)
  assert.deepEqual(stop.tools(), [])
  assert.equal(stop.receipt().failed, 2)
  assert.equal(stop.disk(), input)
  pass('A second malformed edit stops this turn')
  const changed = await fixture('shape-concurrent', input, instruction)
  assert((await changed.read()).ok)
  assert(!(await changed.write('a.js', oversized)).ok)
  fs.appendFileSync(path.join(changed.cwd, 'a.js'), '// human\n')
  assert(!(await changed.write('a.js', ok)).ok)
  assert.equal(changed.disk(), input + '// human\n')
  assert.deepEqual(changed.tools(), [])
  pass('A later human edit prevents correction against stale bytes')
  const revoked = await fixture('shape-revoked', input, instruction)
  assert((await revoked.read()).ok)
  assert(!(await revoked.write('a.js', oversized)).ok)
  revoked.revoke()
  assert(!(await revoked.write('a.js', ok)).ok)
  assert.equal(revoked.disk(), input)
  assert.deepEqual(revoked.tools(), [])
  pass('A revoked write permission cannot be restored by the correction allowance')
  const ordinary = await fixture('shape-normal', input, '依次修改 a.js 和 b.js。每个文件改后读回。')
  assert((await ordinary.read()).ok)
  assert.equal((await ordinary.write('a.js', { replacements: [
    { old_str: input, new_str: input.replace('return n;', 'const x = n; \r\n  return x;') }
  ] })).effectStatus, 'confirmed')
  pass('A normal edit without an explicit expression-only request still accepts multiple lines')
  const sources = ['src/main/agent/code-edit-review.ts', 'src/main/agent/return-expression-review.ts', 'src/main/native-tool-runtime.ts',
    'scripts/code-edit-review-required.cjs', 'scripts/return-expression-review-required.cjs']
  const fingerprints = Object.fromEntries(sources.map(file => [file, hash(path.join(__dirname, '..', file))]))
  if (process.argv[2]) fs.writeFileSync(process.argv[2], JSON.stringify({ createdAt: new Date().toISOString(),
    scope: 'Offline Node fixture with real file runtime and temporary data', fingerprints, cases, passed: cases.length }, null, 2) + '\n', { flag: 'wx' })
  console.log('PASS', cases.length)
}
main().catch(error => { console.error(error); process.exitCode = 1 })
