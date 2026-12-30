'use strict'
// Run unchanged archived workload bodies against the post-rotate4 baseline
// and this lifecycle fix. All pins are checked before and after each workload.
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const { createHash } = require('node:crypto')
const { readFileSync, mkdirSync, mkdtempSync, writeFileSync } = require('node:fs')
const { join, relative } = require('node:path')
const esbuild = require('esbuild')
const root = join(__dirname, '..')
const r403 = '35bf3d6bed863d156edeca05fb42afaf7f6540ac'
const baseline = '23afb66e91a0da53db63039d9360933dc02de528'
const candidate = 'ffa704aad9035adc2aa96f1725538fbcdf4f82bbd7039b4f7b4792f12111b8da'
const archive = 'handoff/eastgenesis-r4-20261230/'
const digest = bytes => createHash('sha256').update(bytes).digest('hex')
const blob = (commit, path) => execFileSync('git', ['cat-file', 'blob', commit + ':' + path],
  { cwd: root, windowsHide: true, maxBuffer: 8 * 1024 * 1024 })
const archived = name => blob(r403, archive + 'parallel/bench/' + name)
const dag = 'src/main/agent/dag-scheduler.ts'
const policy = 'src/shared/agent-capacity-policy.ts'
const pins = JSON.parse(archived('rotate4-files.json'))
const manifest = blob(r403, archive + 'history/r403/verified/manifest.json')
assert.equal(digest(manifest), pins.manifest)
assert.equal(digest(archived('rotate4.patch')), pins.patch)
const original = JSON.parse(manifest)
assert.equal(original.inputGroupDigest, pins.base)
const baselinePins = { [dag]: original.files[dag], [policy]: original.files[policy] }
for (const entry of pins.changed) {
  assert.equal(entry.before, original.files[entry.file])
  assert.equal(digest(blob(r403, entry.file)), entry.before)
  baselinePins[entry.file] = entry.after
}
const cases = ['held-sibling', 'rolling', 'fairness', 'matrix', 'backlog', 'bench']
const suite = join(root, 'test-results', 'r404-parallel')

function runCase(job, dir) {
  global.fetch = require('node:net').Socket.prototype.connect = () => { throw Error('Network disabled') }
  const driver = archived(job === 'matrix' ? 'rotate4-matrix.cjs' : 'rotate4.cjs').toString()
  const program = archived((job === 'matrix' ? 'held-sibling' : job) + '.cjs').toString()
  const marker = job === 'matrix' ? 'async function measure(key,held,order,reverse)' : "if(kind==='backlog'||"
  const body = driver.slice(driver.indexOf(marker))
  assert(body.startsWith(marker))
  const stamp = { baseline, candidate, node: process.version, compiler: esbuild.version, script: digest(readFileSync(__filename)),
    originalDriver: digest(driver), driverBody: digest(body), workload: digest(program),
    first: baselinePins, second: { ...baselinePins, [dag]: candidate } }
  function load(side) {
    const read = file => {
      const bytes = side === 'first' ? blob(baseline, file) : readFileSync(join(root, file))
      assert.equal(digest(bytes), stamp[side][file], side + ' pin mismatch: ' + file)
      return bytes
    }
    const compile = (file, shared) => {
      const { code } = esbuild.transformSync(read(file).toString(), { target: 'node24', loader: 'ts', format: 'cjs' })
      const mod = { exports: {} }
      new Function('module', 'exports', 'require', code)(mod, mod.exports, id => {
        assert.equal(id, '../../shared/agent-capacity-policy')
        assert(shared)
        return shared
      })
      return mod.exports
    }
    read(pins.changed[1].file)
    const limits = compile(policy)
    assert.deepEqual([limits.MAX_ACTIVE_PRIMARY_AGENTS, limits.MAX_ACTIVE_CHILD_AGENTS,
      limits.MAX_ACTIVE_CHILD_AGENTS_PER_PRIMARY, limits.MAX_TASKS_PER_DAG], [3, 6, 2, 33])
    return { ...compile(pins.changed[0].file, limits), ...compile(dag, limits) }
  }
  const api = { first: load('first'), second: load('second') }
  const check = () => { load('first'); load('second'); return structuredClone(stamp) }
  const save = data => {
    check()
    writeFileSync(join(dir, job + '.json'), JSON.stringify(data, null, 2) + '\n', { flag: 'wx' })
  }
  // Only replace the loader. The archived scenario, timing and assertions
  // from the marker through the end of each runner are executed verbatim.
  const run = new Function('assert', 'require', 'process', 'api', 'stamp', 'save', 'check', 'kind', 'program', 'tag', 'rounds', body)
  run(assert, require, process, api, stamp, save, check, job, program, job, '21')
}

function runAll() {
  mkdirSync(suite, { recursive: true })
  const dir = mkdtempSync(join(suite, 'run-'))
  console.log('Evidence', relative(root, dir))
  for (const job of cases) {
    execFileSync(process.execPath, [__filename, job, dir], { cwd: root, windowsHide: true, timeout: 240000,
      env: { ...process.env, TEMP: dir, TMP: dir, TMPDIR: dir }, stdio: 'inherit' })
  }
  const read = name => JSON.parse(readFileSync(join(dir, name + '.json')))
  const held = read('held-sibling').rows
  assert.equal(held.length, 18)
  assert(held.every(r => r.second.waitedCompletions <= r.first.waitedCompletions))
  const matrix = read('matrix').rows
  assert.equal(matrix.length, 96)
  assert(matrix.every(r => r.second.beforeRelease === (r.held.length < 3)))
  const results = Object.values(read('bench').results)
  assert.equal(results.length, 11)
  const totals = {}
  for (const side of ['first', 'second']) {
    let ok = 0, failed = 0
    for (const { summary } of results) {
      const s = summary[side]
      assert.equal(s.completeMs.count, 21)
      assert.equal(s.successful + s.controlledFailures, s.expected)
      assert.equal(s.missing + s.repeated + s.violations + s.incompleteGraphs, 0)
      assert(s.parentPeak <= 3 && s.peak <= 6 && s.ownerPeak <= 2)
      ok += s.successful
      failed += s.controlledFailures
    }
    assert.deepEqual([ok, failed], [2562, 42])
    totals[side] = { ok, failed }
  }
  console.log(JSON.stringify({ suite: 'r404-parallel-load', baseline, candidate, totals, held: held.length, matrix: matrix.length }))
}
if (!process.argv[2]) runAll()
else {
  assert(cases.includes(process.argv[2]))
  assert.match(relative(suite, process.argv[3]), /^run-[a-zA-Z0-9]+$/)
  runCase(process.argv[2], process.argv[3])
}
