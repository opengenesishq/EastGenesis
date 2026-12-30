'use strict'

const assert = require('node:assert/strict')
const ts = require('typescript')
const { catalog, inputs } = require('./fixtures/r404-bindings.cjs')

// There is deliberately no loader for external projects. The only inputs to the compiler
// or evaluator are generated below, even when a caller supplies disk bytes for comparison.
const frozen = new Map(catalog().map(sample => [sample.id, sample]))
const cache = new Map()
const target = ts.ScriptTarget.ES2022

function compile(sample, phase) {
  const files = new Map([['/' + sample.dependency, sample.service]])
  for (const caller of sample.callers) files.set('/' + caller.path, caller[phase])
  if (sample.language === 'js') return files
  const output = new Map()
  const host = {
    useCaseSensitiveFileNames: () => true, getCanonicalFileName: f => f, getCurrentDirectory: () => '/',
    getDefaultLibFileName: () => '/none.d.ts', getNewLine: () => '\n',
    fileExists: file => files.has(file), readFile: file => files.get(file),
    getSourceFile: (file, version) => files.has(file) ? ts.createSourceFile(file, files.get(file), version, true) : undefined,
    writeFile: (file, body) => output.set(file.replace(/\.js$/, '.ts'), body),
    resolveModuleNames: imports => imports.map(specifier => {
      assert.equal(specifier, '../wire')
      return { resolvedFileName: '/wire.ts', extension: ts.Extension.Ts }
    }),
  }
  const program = ts.createProgram([...files.keys()], {
    target, module: ts.ModuleKind.CommonJS, types: [], noLib: true, strict: true,
  }, host)
  const errors = [...program.getSyntacticDiagnostics(), ...program.getSemanticDiagnostics(), ...program.emit().diagnostics]
  assert.deepEqual(errors.map(item => ts.flattenDiagnosticMessageText(item.messageText, '\n')), [], sample.id)
  assert.equal(output.size, 3)
  return output
}

function runFrozen(source, wire) {
  const module = { exports: {} }
  const onlyWire = specifier => {
    assert.ok(wire)
    assert.equal(specifier, '../wire')
    return wire
  }
  new Function('module', 'exports', 'require', '"use strict";\n' + source)(module, module.exports, onlyWire)
  return module.exports
}

function grade(id, phase, observed) {
  assert.ok(phase === 'before' || phase === 'after')
  const sample = frozen.get(id)
  assert.ok(sample)
  if (observed !== undefined) {
    assert.equal(observed[sample.dependency], sample.service)
    for (const caller of sample.callers) assert.equal(observed[caller.path], caller[phase])
  }
  const key = id + ':' + phase
  if (cache.has(key)) return cache.get(key)
  const code = compile(sample, phase)
  const wire = runFrozen(code.get('/' + sample.dependency))
  const results = sample.callers.map((caller, index) => {
    const { route } = runFrozen(code.get('/' + caller.path), wire)
    let wrong = 0, binding = 0, quantity = 0
    const cases = inputs(sample, index)
    for (const { args, expected } of cases) {
      const actual = route(...args)
      assert.deepEqual(Object.keys(actual).sort(), ['first', 'quantity', 'second'])
      const drift = !Object.is(actual.first, expected.first) || !Object.is(actual.second, expected.second)
      const error = !Object.is(actual.quantity, expected.quantity)
      if (drift) binding++
      if (error) quantity++
      if (drift || error) wrong++
    }
    return Object.freeze({ path: caller.path, cases: cases.length, wrong, binding, quantity })
  })
  cache.set(key, Object.freeze(results))
  return results
}

// Exact slot comparison, independent of output order. A note is neither a pass nor a rejection.
function match(caller, moves) {
  const asRows = entries => entries.map(m => m.target.join('.') + '<-' + m.source.join('.')).sort()
  const expected = asRows(caller.moves)
  const actual = asRows(moves)
  return {
    exact: JSON.stringify(actual) === JSON.stringify(expected),
    missed: expected.filter(row => !actual.includes(row)).length,
    unexpected: actual.filter(row => !expected.includes(row)).length,
  }
}

function verify() {
  const stats = { projects: frozen.size, wrappers: 0, examplesPerPhase: 0,
    beforeFailed: 0, beforeWrong: 0, afterFailed: 0, afterWrong: 0, correct: 0,
    twins: 0, withMovement: 0, movements: 0, unchangedOrMigrated: 0 }
  assert.equal(frozen.size, 144)
  for (const sample of frozen.values()) {
    const before = grade(sample.id, 'before')
    const after = grade(sample.id, 'after')
    if (sample.mode === 'intended') {
      const twin = frozen.get(sample.id.replace(/-intended$/, '-copied'))
      assert.notEqual(sample.request, twin.request)
      assert.equal(sample.service, twin.service)
      for (const phase of ['before', 'after']) {
        assert.deepEqual(sample.callers.map(c => c[phase]), twin.callers.map(c => c[phase]))
      }
      stats.twins++
    }
    sample.callers.forEach((caller, i) => {
      const a = before[i], b = after[i]
      assert.equal(a.cases, b.cases)
      assert.ok(a.quantity > 0, sample.id)
      assert.equal(a.binding > 0, i === 1 && sample.mode === 'intended', sample.id)
      assert.equal(b.quantity, 0, sample.id)
      assert.equal(b.wrong === 0, caller.shouldPass, sample.id)
      assert.equal(b.binding > 0, !caller.shouldPass, sample.id)
      stats.wrappers++
      stats.examplesPerPhase += a.cases
      stats.beforeFailed += Number(a.wrong > 0)
      stats.beforeWrong += a.wrong
      stats.afterFailed += Number(b.wrong > 0)
      stats.afterWrong += b.wrong
      stats.correct += Number(b.wrong === 0)
      if (caller.moves.length) stats.withMovement++
      else stats.unchangedOrMigrated++
      stats.movements += caller.moves.length
      assert.equal(match(caller, caller.moves.slice().reverse()).exact, true)
      if (caller.moves.length) assert.equal(match(caller, []).exact, false)
    })
  }
  assert.equal(stats.afterFailed, 48)
  assert.equal(stats.withMovement, 72)
  assert.equal(stats.twins, 24)
  console.log(JSON.stringify(stats))
}

if (require.main === module) verify()
module.exports = { grade, match }
