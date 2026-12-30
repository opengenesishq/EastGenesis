'use strict'
// node --import tsx scripts/verify-r404-coding.cjs
// Use the existing temporary-file runtime and permission ledger. No model,
// GUI or project command is run. Proposed JavaScript is parsed as data only.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { join } = require('node:path')
const { createHash } = require('node:crypto')
const ts = require('typescript')
const { fixture } = require('./code-edit-review-required.cjs')
const { codeReviewRequest } = require('../src/main/agent/code-edit-review.ts')
const { onlyParametersRequested } = require('../src/main/agent/return-parameter-review.ts')
const { returnLineReview, inspectSingleReturn, returnReviewProblem } = require('../src/main/agent/return-expression-review.ts')
const { sameReturnSelection } = require('../src/main/agent/return-selector-review.ts')
const { FileTurnEvidence } = require('../src/main/agent/file-turn-receipt.ts')
const { updateSettings } = require('../src/main/settings.ts')
const hash = text => createHash('sha256').update(text).digest('hex')
const cases = []
const pass = label => cases.push(label)
const base = '依次修复 a.js 和 b.js。每个文件只改 return 后的一行表达式。仅使用当前函数的形参。改后读回。'
const material = 'function lookup(raw, previous) {\n  return raw || previous;\n}\n'
const edit = (after, before = 'raw || previous', fields = {}) =>
  ({ replacements: [{ old_str: '  return ' + before + ';', new_str: '  return ' + after + ';', ...fields }] })
const noBackup = f => assert(!fs.existsSync(join(f.cwd, '.caogen', 'tmp', 'backup')))
const noEffect = (reply, f, original) => {
  assert.equal(reply.ok, false)
  assert.equal(reply.effectStatus, undefined)
  assert.equal(reply.codeEdit, undefined)
  assert.equal(f.disk(), original)
  assert.equal(f.receipt().confirmed, 0)
  noBackup(f)
}

function tree(text, params = 'm,n,k', file = 'selection.ts', prefix = '') {
  const body = 'function local(' + params + ') {\n  ' + prefix + 'return ' + text + ';\n}'
  const ast = ts.createSourceFile(file, body, ts.ScriptTarget.Latest, true)
  assert.equal(ast.parseDiagnostics.length, 0)
  return ast.statements[0].body.statements.at(-1).expression
}

function selectors() {
  for (const [left, right] of [
    ['m || n', 'm ? m : n'], ['m && n', 'm ? n : m'], ['m ? n : k', '!m ? k : n'],
    ['m ?? n', 'm === null ? n : (m ?? n)'], ['m && (n || k)', '!m ? m : n ? n : k'],
    ['m === 3 ? n : m', '3 !== m ? m : n'], ['m === "" ? n : m', '"" === m ? n : m'],
    ['m ? true : false', '!!m'], ['m', '(m)'], ['m || true', 'm ? m : true'],
    ['m || n', 'm === null ? n : m || n'], ['m && n', 'm === false ? false : m && n'],
    ['(m ?? n) || k', '(m ?? n) ? (m ?? n) : k']
  ]) {
    assert.equal(sameReturnSelection(tree(left), tree(right)), true, right)
    pass('equivalent ' + right)
  }
  for (const [left, right] of [
    ['m || n', 'm ?? n'], ['m ?? n', 'm === null ? n : m'], ['m === "0" ? n : m', 'm === 0 ? n : m'],
    ['m', 'm === 0 ? 0 : m'], ['m ? n : k', 'm ? k : n'], ['m || n', 'm || k'],
    ['m && n', 'm || n'], ['m', 'm === null ? n : m'], ['m === true ? n : k', 'm ? n : k'],
    ['m === "" ? n : m', 'm || n'], ['m === 365 ? n : m', 'm === 366 ? n : m'],
    ['m ? n : k', 'm ? m : k'], ['m ? m : n', 'm ? m : k'], ['m && n', 'n && m']
  ]) {
    assert.equal(sameReturnSelection(tree(left), tree(right)), false, right)
    pass('distinguish ' + left + ' from ' + right)
  }
  for (const [id, expression] of [
    ['calls', 'm()'], ['member access', 'm.x'], ['computed keys', 'm[n]'], ['unbound', 'm || unrelated'],
    ['assignment', 'm=n'], ['arrays', '[m,n]'], ['objects', '({m,n})'], ['constructor', 'new m(n)'],
    ['callback', '() => m'], ['getter', '({ get x() { throw 1 } }).x'], ['invalid mix', 'm ?? n || k'],
    ['alias', 'm===n'], ['increment', 'm++'], ['comma', '(m,n)'], ['math', 'm + n'],
    ['deep', '!'.repeat(30)+'m'], ['large', 'm'.repeat(520)], ['coercion', 'm == null'],
    ['short-circuit call', 'true || m()'], ['unreachable getter', 'false ? m.x : n'],
    ['oversize domain', 'm===1||m===2||m===3||m===4||m===5||m===6||m===7||m===8']
  ]) {
    assert.equal(sameReturnSelection(tree(expression), tree(expression)), false, id)
    pass('no claim for ' + id)
  }
  for (const [id, params, file, prefix] of [
    ['duplicate', 'm,m'], ['default', 'm=3,n'], ['mutable default', 'm,n=(m=3)'],
    ['rest', '...m'], ['destructure', '{m},n'], ['many', 'm,n,k,q'],
    ['language', 'm,n', 'no.py'], ['reassignment', 'm,n', 'local.ts', 'm = n;\n  ']
  ]) {
    const expr = tree('m', params, file, prefix)
    assert.equal(sameReturnSelection(expr, expr), false, id)
    pass('no claim for binding ' + id)
  }
}

function sourceFacts() {
  const facts = source => {
    const page = JSON.stringify({ source: 'a.js', material: source })
    const result = returnLineReview('a.js', page, hash(source), {verified: 0, total: 2})
    assert(result)
    assert(Buffer.byteLength(result.output) - Buffer.byteLength(page) <= 400)
    assert.equal(JSON.parse(result.output).material, source)
    assert(!returnLineReview('b.js', page, hash(source)))
    assert(!returnLineReview('a.js', page, hash(source + ' ')))
    return JSON.parse(result.output).currentFunction
  }
  for (const [op, expected] of [['||', /falsy/], ['&&', /truthy/], ['??', /null or undefined/]]) {
    assert.match(facts(material.replace('||', op)).originalCondition, expected)
    pass('local condition ' + op)
  }
  const sample = (args, body) => 'function shape(' + args + ') {\n  ' + body + '\n}\n'
  for (const [id, args, body, expected] of [
    ['direct', 's', 'return s.trim();', true],
    ['default', 's="hidden"', 'return s.trim();', true],
    ['overwrite', 's, t=(s="hidden")', 'return s.trim();', false],
    ['shadow', 's', '{ const s="hidden";\n  return s.trim();\n}', false],
    ['catch', 's', 'try { throw "hidden" } catch (s) {\n  return s.trim();\n}', false],
    ['assignment', 's', 's="hidden";\n  return s.trim();', false],
    ['conditional', 's', 'if (s === null) s="hidden";\n  return s.trim();', false],
    ['destructuring', '{s}', 'return s.trim();', false],
    ['escape', '\\u0073', 'return s.trim();', false],
    ['mixed', 's', 'return s.trim().other();', false],
    ['comment', 's', 'return s.trim(); // hidden', true],
    ['unrelated', 'x', 'return s.trim();', false],
    ['optional', 's', 'return s?.trim();', false]
  ]) {
    const data = facts(sample(args, body))
    assert.equal(Boolean(data?.alreadyAppliedIfString?.length), expected, id)
    assert.doesNotMatch(JSON.stringify(data ?? {}), /hidden|shape/)
    pass('read facts ' + id)
  }
  assert.equal(facts(material.replace('return', 'raw=previous;\n  return')).originalCondition, undefined)
  pass('reassigned selectors have no derived condition')
}

async function runtime() {
  for (const [id, source] of [
    ['two-functions', 'function other(rule) { return rule; }\n'+material],
    ['paged', material+'// independent comment\r\n'.repeat(380)],
    ['bom', '\ufeff'+material.replaceAll('\n', '\r\n')]
  ]) {
    const f = await fixture('check-' + id, source, base)
    const inspect = async () => {
      const page = await f.read()
      assert(page.ok)
      const pages = JSON.parse(page.output).pages ?? 1
      if (id === 'paged') assert(pages > 1)
      for (let i = 2; i <= pages; i++) assert((await f.read('a.js', i)).ok)
    }
    await inspect()
    const fault = await f.write('a.js', edit('raw + rule'))
    noEffect(fault, f, source)
    assert.match(fault.output, /第 7 个位置.*重试一次/)
    assert.doesNotMatch(fault.output, /raw|previous|rule/)
    assert.deepEqual(f.tools()[0].parameters.properties.file_path.enum, ['a.js'])
    assert.equal((await f.write('a.js', edit('raw ?? previous'))).effectStatus, 'confirmed')
    assert.equal(f.disk(), source.replace('||', '??'))
    assert.deepEqual(f.receipt().codeReview, {verified:0, total:2})
    await inspect()
    assert.deepEqual(f.receipt().codeReview, {verified:1, total:2})
    assert.equal(f.receipt().failed, 1)
    pass('verified scope and one correction ' + id)
  }
  for (const [name, proposal, reason] of [
    ['other-file', edit('raw ?? previous', undefined, {file_path: 'b.js'}), /old_str/],
    ['mode', edit('raw ?? previous', undefined, {replace_all: true}), /old_str/],
    ['hidden-guard', edit('raw ?? previous', undefined, {readDigest: hash(material)}), /old_str/],
    ['illegal-mix', edit('raw ?? previous || raw'), /语法/],
    ['js-only', edit('raw as number'), /语法/]
  ]) {
    const f = await fixture('bad-' + name, material, base)
    assert((await f.read()).ok)
    const response = await f.write('a.js', proposal)
    noEffect(response, f, material)
    assert.match(response.output, reason)
    assert.equal(f.disk('b.js'), material)
    noEffect(await f.write('a.js', edit('unexpected')), f, material)
    assert.equal(f.receipt().failed, 2)
    assert.deepEqual(f.tools(), [])
    pass('invalid proposal and shared correction limit ' + name)
  }
  const firstFunction = 'function check(value, extra) {\n  return value;\n}'
  const secondFunction = 'function select(value, fallback) {\n  return value;\n}'
  const repeated = firstFunction + '\n' + secondFunction + '\n'
  const exact = await fixture('repeated-line', repeated, base)
  assert((await exact.read()).ok)
  assert.match(exact.tools()[0].description, /If the line repeats/)
  const changeIn = (body, key) => ({ replacements: [{ old_str: body, new_str: body.replace('return value;', 'return value ?? ' + key + ';') }] })
  noEffect(await exact.write('a.js', changeIn(secondFunction, 'extra')), exact, repeated)
  const corrected = await exact.write('a.js', changeIn(secondFunction, 'fallback'))
  assert.equal(corrected.codeEdit.line, 5)
  assert.equal(exact.disk(), firstFunction + '\n' + secondFunction.replace('return value;', 'return value ?? fallback;') + '\n')
  pass('exact context picks one of two repeated lines, bound to that function only')
  const near = await fixture('near-context', repeated, base)
  assert((await near.read()).ok)
  const replacement = changeIn(secondFunction, 'fallback')
  replacement.replacements[0].old_str = secondFunction.replace('value;', 'value ;')
  noEffect(await near.write('a.js', replacement), near, repeated)
  assert.deepEqual(near.tools(), [])
  pass('approximate match never qualifies as verified target context')
  const ordinary = await fixture('ordinary-replace', material, '依次修复 a.js 和 b.js。每个文件改后读回。')
  assert((await ordinary.read()).ok)
  const general = await ordinary.write('a.js', { ...edit('raw ?? previous'), dry_run: false })
  assert.equal(general.effectStatus, 'confirmed')
  assert.equal(general.codeEdit, undefined)
  assert.match(general.output, /Diff:/)
  pass('ordinary ordered replacement retains native explanation and diff')
  const original = 'function total(this: {rate:number}, raw: number[]) {\n  return raw;\n}\n'
  const scope = await fixture('receivers', {'src/receiver.ts': original})
  for (const [candidate, status] of [
    ['raw.map(x => this.rate * x)', 'valid'],
    ['raw.map(function (x) { return this.rate * x })', 'scope'],
    ['raw.map(x => x * external)', 'scope'],
    ['import("other")', 'scope'],
    ['import.meta.url', 'scope'],
    ['new.target', 'scope']
  ]) {
    const proposal = {file_path: 'src/receiver.ts', ...edit(candidate, 'raw')}
    const result = await inspectSingleReturn(scope.cwd, proposal, hash(original), false, true, true)
    assert.equal(result.kind, status)
    pass('receiver ' + candidate)
  }
  for (const candidate of ['value as number', 'value || fallback ?? 1']) {
    const replacements = [{ old_str: secondFunction, new_str: secondFunction.replace('return value;', 'return ' + candidate + ';') }]
    const result = await inspectSingleReturn(near.cwd, { file_path: 'a.js', replacements }, hash(repeated), false, false)
    assert.equal(result.kind, 'syntax')
    pass('syntax also checked in ordinary single-return mode ' + candidate)
  }
  const same = edit('raw ? raw : previous')
  for (const [id, request] of [
    ['neutral', base.replace('修复', '修改')], ['refactor', base + '等价重构，不改变逻辑。'],
    ['preserve', base + '请保持原有行为。'], ['ordinary', base.replace('仅使用当前函数的形参。','')]
  ]) {
    const f = await fixture('intent-' + id, material, request)
    assert((await f.read()).ok)
    const result = await f.write('a.js', same)
    assert.equal(result.effectStatus, 'confirmed')
    assert.equal(result.codeEdit.unchangedSelection, undefined)
    assert.equal(f.receipt().failed, 0)
    pass('no unnecessary correction ' + id)
  }
  for (const how of ['correct', 'retain', 'drift', 'revoked', 'malformed']) {
    const f = await fixture('selector-' + how, material, base)
    assert((await f.read()).ok)
    assert(!JSON.stringify(f.tools()).includes('previous'))
    const first = await f.write('a.js', same)
    noEffect(first, f, material)
    assert.match(first.output, /静态核对.*重试一次/)
    assert.equal(f.receipt().failed, 1)
    if (how === 'drift') fs.appendFileSync(join(f.cwd, 'a.js'), '// user change\n')
    if (how === 'revoked') f.revoke()
    const second = await f.write('a.js', how === 'retain' ? same : how === 'malformed'
      ? edit('external || previous') : edit('raw ?? previous'))
    if (['drift', 'revoked', 'malformed'].includes(how)) {
      assert(!second.ok)
      assert.equal(f.receipt().confirmed, 0)
      assert.equal(f.disk(), material + (how === 'drift' ? '// user change\n' : ''))
      noBackup(f)
      assert.deepEqual(f.tools(), [])
    } else {
      assert.equal(second.effectStatus, 'confirmed')
      assert.equal(second.codeEdit.unchangedSelection, how === 'retain' ? true : undefined)
      assert.equal(f.receipt().outputs[0].unchangedSelection, second.codeEdit.unchangedSelection)
      assert.equal(f.tools()[0].name, 'read_file')
      assert((await f.read()).ok)
      assert.equal(f.receipt().failed, 1)
      assert.match(f.runtime.fileReplyProblem(), /1\/2.*b\.js.*未运行测试/)
      assert((await f.read('b.js')).ok)
      assert.equal((await f.write('b.js',edit('raw ?? previous'))).effectStatus, 'confirmed')
      assert((await f.read('b.js')).ok)
      assert.equal(f.runtime.fileReplyProblem(), undefined)
      assert.equal(f.runtime.rereadInstructions().includes('静态检查'), how === 'retain')
      assert.deepEqual(f.receipt().codeReview, { verified: 2, total: 2 })
      assert(!JSON.stringify(f.receipt()).includes('previous'))
      f.runtime.beginFileTurn(base)
      assert.equal(f.receipt(), undefined)
    }
    pass('selector feedback ' + how)
  }
  const files = {'left/unit.js': material, 'right/unit.js': material}
  const pair = await fixture('same-name', files, base.replace('a.js 和 b.js', 'left/unit.js 和 right/unit.js'))
  assert((await pair.read('left/unit.js')).ok)
  const first = await pair.write('left/unit.js',edit('raw ?? previous'))
  assert.equal(first.codeEdit.source, 'left/unit.js')
  assert.match(pair.runtime.fileReplyProblem(), /0\/2.*尚未按要求完整读回/)
  assert((await pair.read('left/unit.js')).ok)
  assert((await pair.read('right/unit.js')).ok)
  updateSettings({language: 'en'})
  const fault = await pair.write('right/unit.js',edit('raw + unrelated'))
  assert(!fault.ok)
  assert.match(fault.output, /Position 7 .*retry once/)
  assert.doesNotMatch(fault.output, /raw|unrelated|previous/)
  updateSettings({language: 'zh'})
  assert.match(pair.runtime.fileReplyProblem(), /1\/2.*第 2 个文件（unit\.js）.*未运行测试/)
  updateSettings({language: 'en'})
  assert.match(pair.runtime.fileReplyProblem(), /1\/2.*File 2 \(unit\.js\).*No tests ran/)
  assert(!JSON.stringify(pair.receipt()).includes('right/'))
  pass('identical basenames remain distinct, bilingual partial progress')
}

function receipts() {
  const root = process.env.CAOGEN_USER_DATA_DIR
  const file = { kind: 'file_content', rootPath: root, relativePath: 'sub/a.js', expectedBytes: 15, expectedSha256: 'ab'.repeat(32) }
  const evidence = new FileTurnEvidence({cwd:root, path:file.relativePath, others:['sub/b.js']})
  const allowed = {ok:true, effectStatus:'confirmed', returnLine:2}
  const record = () => evidence.settle('search_replace', false, file, allowed)
  assert.equal(record().fingerprint, 'ab'.repeat(6))
  evidence.read(join(root, file.relativePath), file.expectedSha256, true)
  const first = evidence.receipt()
  assert.equal(first.codeReview.verified, 1)
  record()
  assert.equal(evidence.receipt().codeReview.verified, 0)
  evidence.read(join(root, file.relativePath), file.expectedSha256, false)
  assert.equal(evidence.receipt().codeReview.verified, 0)
  evidence.read(join(root, file.relativePath), 'ef'.repeat(32), true)
  assert.equal(evidence.receipt().codeReview.verified, 0)
  assert.equal(evidence.problem(), 'different')
  assert.equal(first.codeReview.verified, 1)
  pass('progress counts only the latest full matching read per distinct file')
  for (const [label, tool, preview, target, result] of [
    ['preview', 'search_replace', true, file, allowed],
    ['general edit', 'search_replace', false, file, {ok:true, effectStatus:'confirmed'}],
    ['wrong target', 'search_replace', false, {...file,relativePath:'other.js'}, allowed],
    ['unconfirmed', 'search_replace', false, file, {ok:true, effectStatus:'waiting_reconciliation'}],
    ['later error', 'search_replace', false, file, {ok:false,effectStatus:'confirmed'}],
    ['invalid hash', 'search_replace', false, {...file,expectedSha256:'x'}, allowed],
    ['wrong tool', 'write_file', false, file, allowed]
  ]) {
    assert.equal(evidence.settle(tool, preview, target, result), undefined)
    pass('no edit projection ' + label)
  }
}

;(async () => {
  for (const zh of [true, false]) {
    const valid = { kind: 'valid', line: 2 }
    for (const retry of [true, false]) {
      assert.equal(returnReviewProblem(valid, zh, retry), undefined)
      for (const kind of ['shape', 'syntax', 'scope', 'unverified'])
        assert(returnReviewProblem({ kind, position: 5 }, zh, retry))
      assert.equal(!!returnReviewProblem({ ...valid, sameSelection: true }, zh, retry), retry)
    }
    pass('diagnostic contract before and after retry ' + (zh ? 'zh' : 'en'))
  }
  for (const command of ['仅使用当前函数的参数。', '只能引用该函数的入参。', 'Only use this function’s parameters.', "Use only each function's parameters."]) {
    assert(onlyParametersRequested(command))
    pass('explicit parameters ' + command)
  }
  for (const command of ['只能使用参数。', '只用当前函数的参数和全局变量。', '“只能使用该函数参数”', 'Do not use only this function’s parameters.',
    "Use only each function's parameters and imports."]) {
    assert(!onlyParametersRequested(command))
    pass('no parameter restriction ' + command)
  }
  assert.equal(codeReviewRequest('Fix a.js and b.js in order. Read each file back.').repair, true)
  assert.equal(codeReviewRequest('Fix a.js and b.js in order. Read each file back. Preserve behavior.').repair, false)
  for (const qualifier of ['No behaviour change.', 'Keep the existing behavior.', 'No behavioral changes.'])
    assert.equal(codeReviewRequest('Fix a.js and b.js in order. Read each file back. ' + qualifier).repair, false)
  assert.equal(codeReviewRequest('只读，' + base), undefined)
  selectors()
  sourceFacts()
  receipts()
  await runtime()
  console.log(JSON.stringify({suite:'r404-coding', scope:'Offline AST and temporary file runtime', passed:cases.length, cases}))
})().catch(error => { console.error(error); process.exitCode = 1 })
