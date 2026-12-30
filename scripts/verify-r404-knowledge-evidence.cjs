// Run the archived questions, IPC/ledger checks and Python scorer byte for byte.
// No renderer is started. Only the fixture's 127.0.0.1 receipt collector runs.
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const { createHash } = require('node:crypto')
const { copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } = require('node:fs')
const { join, resolve } = require('node:path')

const root = resolve(__dirname, '..')
const lab = join(root, 'handoff/eastgenesis-r4-20261230/ui-probes/knowledge/evidence-lab')
const inputs = {
  'cases.json': 'e100b21250284fe1c118f7aabe2e7e2c92bdd37b0fa3fbe3505aec7a02e5d8c0',
  'run.cjs': 'd12aa230ef5421dc90087200eb6804782bc8b20db8c99d564458e47c458c4b3a',
  'score.py': '9a0d4b67668d6b18b8a4f6b0ce497883c0b4dc664d8292d10de7e2c5161856e4'
}
const results = join(root, 'test-results/r404-knowledge')
mkdirSync(results, { recursive: true })
const work = mkdtempSync(join(results, 'evidence-'))
for (const [name, expected] of Object.entries(inputs)) {
  const input = join(lab, name)
  assert.equal(createHash('sha256').update(readFileSync(input)).digest('hex'), expected, name)
  copyFileSync(input, join(work, name))
}

const options = { cwd: work, windowsHide: true, encoding: 'utf8', timeout: 120000 }
const flags = ['--require', join(__dirname, 'verify-r404-knowledge-offline.cjs'), '--import', 'tsx']
const original = join(root, 'scripts/knowledge-evidence-required.mjs')
const child = join(work, 'original')
mkdirSync(child)
let seeded
for (const phase of ['seed', 'reopen']) {
  // Only the original Node storage & connector fixture, never its browser driver.
  const actual = JSON.parse(execFileSync(process.execPath, [
    ...flags, original, '--knowledge-child', phase, child
  ], options))
  if (phase === 'seed') seeded = actual
  else assert.deepEqual(actual, seeded, 'cache, project and session replay changed across restart')
}
console.log('PASS original Node project, mock connector cache/refresh, session IPC, restart')

// The archived runner requires ./src relative to the product root but writes its
// synthetic data relative to cwd. Bind require without creating a source tree link.
const bootstrap = [
  "const load = require('node:module').createRequire(process.argv[1])",
  "const code = require('node:fs').readFileSync('run.cjs', 'utf8')",
  "require('node:vm').compileFunction(code, ['require'], { filename: 'run.cjs' })(load)"
].join('\n')
for (const phase of ['seed', 'reopen']) {
  process.stdout.write(execFileSync(process.execPath, [
    ...flags, '-e', bootstrap, join(root, 'package.json'), phase
  ], options))
}
const python = process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3')
const measurement = JSON.parse(execFileSync(python, [
  '-I', '-S', '-B', '-X', 'utf8', 'score.py', work
], options))
writeFileSync(join(work, 'measurement.json'), JSON.stringify({ inputs, measurement }, null, 2) + '\n')
console.log(JSON.stringify({ work, ...measurement }, null, 2))
assert.equal(measurement.questions, 24)
assert.ok(measurement.stableAcrossNodeRestart)
assert.equal(measurement.deniedCrossSessionPerProcess, 2)
for (const route of ['session', 'project']) {
  const score = measurement.scores[route]
  assert.equal(score.hitCount, 20, route + ' field recall')
  assert.equal(score.top1, 18, route + ' first citation')
  assert.equal(score.complete, 18, route + ' complete questions')
  assert.equal(score.emptyForNoAnswer, 6, route + ' unanswered questions')
  assert.equal(score.relevant, score.citations, route + ' unrelated citations')
  assert.equal(score.staleAny + score.replacedAny + score.foreignAny, 0, route + ' stale or foreign evidence')
}
