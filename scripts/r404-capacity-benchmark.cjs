'use strict'
// Re-run the original R403 workloads unchanged. All fixtures and results live
// below a fresh directory. No Electron, network, child model or agent tools.
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const { createHash } = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const root = path.join(__dirname, '..')
const base = '35bf3d6bed863d156edeca05fb42afaf7f6540ac'
const archive = 'handoff/eastgenesis-r4-20261230/'
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const original = file => execFileSync('git', ['cat-file', 'blob', base + ':' + file],
  { cwd: root, windowsHide: true, maxBuffer: 8 * 1024 * 1024 })
const out = path.join(root, 'test-results', 'r404-capacity')
fs.mkdirSync(out, { recursive: true })
const dir = fs.mkdtempSync(path.join(out, 'run-'))
const read = name => JSON.parse(fs.readFileSync(path.join(dir, name + '.json'), 'utf8'))
for (const name of ['bench.cjs', 'rolling.cjs', 'fairness.cjs', 'held-sibling.cjs', 'backlog.cjs',
  'rotate4.cjs', 'rotate4-matrix.cjs', 'rotate4-files.json', 'rotate4.patch']) {
  fs.writeFileSync(path.join(dir, name), original(archive + 'parallel/bench/' + name), { flag: 'wx' })
}
const pins = read('rotate4-files')
const manifest = original(archive + 'history/r403/verified/manifest.json')
assert.equal(hash(manifest), pins.manifest)
const baseline = JSON.parse(manifest)
for (const [label, side] of [['eg4-r403-build', 'before'], ['eg4-rotate4-addon', 'after']]) {
  const write = (name, bytes) => {
    const dest = path.join(dir, label, name)
    fs.mkdirSync(path.dirname(dest), { recursive: true })
    fs.writeFileSync(dest, bytes, { flag: 'wx' })
  }
  // The runner uses this as the base manifest. Patch pins supply the two deltas.
  write('manifest.json', manifest)
  write('package.json', original('package.json'))
  for (const file of ['src/main/agent/dag-scheduler.ts', 'src/shared/agent-capacity-policy.ts',
    ...pins.changed.map(entry => entry.file)]) {
    const bytes = side === 'before' ? original(file) : fs.readFileSync(path.join(root, file))
    const expected = pins.changed.find(entry => entry.file === file)?.[side] ?? baseline.files[file]
    assert.equal(hash(bytes), expected, 'Out-of-scope input for this comparison: ' + file)
    write(file, bytes)
  }
}
for (const job of ['held-sibling', 'rolling', 'fairness', 'matrix', 'backlog', 'bench']) {
  const args = job === 'matrix' ? ['rotate4-matrix.cjs', job] : ['rotate4.cjs', job, 'check-' + job, '21']
  execFileSync(process.execPath, args, { cwd: dir, windowsHide: true, stdio: 'inherit', timeout: 240000,
    env: { ...process.env, TEMP: dir, TMP: dir, TMPDIR: dir } })
}
const paired = read('check-held-sibling').rows
assert.equal(paired.length, 18)
assert(paired.every(r => r.second.waitedCompletions <= r.first.waitedCompletions))
const matrix = read('matrix').rows
assert.equal(matrix.length, 96)
assert(matrix.every(r => r.second.beforeRelease === (r.held.length < 3)))
const results = Object.values(read('check-bench').results)
assert.equal(results.length, 11)
for (const { summary } of results) {
  for (const side of ['first', 'second']) {
    const s = summary[side]
    assert.equal(s.completeMs.count, 21)
    assert.equal(s.successful + s.controlledFailures, s.expected)
    assert.equal(s.missing + s.repeated + s.violations + s.incompleteGraphs, 0)
    assert(s.parentPeak <= 3 && s.peak <= 6 && s.ownerPeak <= 2)
  }
}
console.log('PASS. Raw comparison at', path.relative(root, dir))
