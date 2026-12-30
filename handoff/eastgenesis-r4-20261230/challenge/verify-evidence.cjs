'use strict'
// Checks saved evidence offline. No browser, external provider, model, or user profile.
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const lock = require('./freeze.cjs')()
const { hash, score, total } = require('./score.cjs')
const { spec } = require('./fixture.cjs')
const digest = f => hash(fs.readFileSync(path.join(__dirname, f)))
const read = f => JSON.parse(fs.readFileSync(path.join(__dirname, f), 'utf8'))
const { manifests } = read('builds.json')
manifests.r401 = read('r401-build.json')
assert.equal(manifests.r401.desktop, '32398cd7988db796645d018e73e9e417cff95349bfc6c3b7fdd3bba40b31806b')
const supplements = []
for (const [version, prefix, counts] of [['v6', 'v6', [56, 10, 19]], ['v7', 'v7-isolated', [56, 10, 20]]]) {
  const file = version + '-build.json'
  const manifest = manifests[version] = read(file)
  const tests = ['edit', 'retry', 'return'].map((name, i) => {
    const key = prefix + '-' + name + '-checks.json'
    const checks = read(key)
    assert.equal(manifest.checks[name], digest(key))
    assert.equal(checks.passed, counts[i])
    assert.equal((checks.cases ?? checks.checks).length, counts[i])
    for (const [source, expected] of Object.entries(checks.fingerprints ?? {})) {
      if (source.startsWith('src/')) assert.equal(manifest.sources[source], expected)
    }
    return { key, passed: checks.passed, digest: digest(key) }
  })
  supplements.push({ version, file, digest: digest(file), tests })
}
const controls = read('calibration.json')
const first = read('first-diagnosis.json')
assert.deepEqual(controls.lock, lock)
assert.deepEqual(controls.results.slice(0, 5).map(r => r.hidden), [16, total, total, 43, 28])
assert.equal(controls.results[4].publicPass, true)
assert(controls.results.slice(5).every(row => row.rejected))
assert.deepEqual(first.lock, lock)
for (const entry of first.details) assert.equal(entry.resultDigest, digest('live-a02-' + entry.cohort + '/results.json'))
const nodeSuites = ['v5-edit-checks.json', 'v5-retry-checks.json', 'v5-return-checks.json'].map(file => {
  const checks = read(file)
  assert.equal(checks.passed, (checks.cases ?? checks.checks).length)
  for (const [name, expected] of Object.entries(checks.fingerprints ?? {})) {
    if (name.startsWith('src/')) assert.equal(manifests.v5.sources[name], expected)
  }
  return { file, passed: checks.passed, digest: digest(file) }
})
assert.deepEqual(nodeSuites.map(e => e.passed), [56, 10, 15])
const expected = { loopback: total, partial: 43, overfit: 28 }
function record(label, previous) {
  const file = label + '/results.json'
  const row = read(file)
  assert.deepEqual(row.lock, lock)
  assert.deepEqual(score(row), row.score)
  const live = row.mode === 'live'
  const bundle = row.fingerprint['out/main/desktop.js']
  const version = bundle ? Object.keys(manifests).find(key => manifests[key].desktop === bundle) : previous
  if (version) {
    assert.equal(row.fingerprint['out/main/index.js'], manifests[version].mainEntry)
    assert(Date.parse(row.startedAt) >= Date.parse(manifests[version].builtAt))
  }
  const prompt = row.instructionMode ?? 'original'
  let tracing
  if (row.modelPromptDigest && prompt === 'original') assert.equal(row.modelPromptDigest, hash(spec.prompt))
  if (live) {
    if (row.score.live) assert(row.posts.some(p => p.status === 200))
    const monitor = label + '/observer.json'
    if (fs.existsSync(path.join(__dirname, monitor))) {
      const observer = read(monitor)
      assert.equal(observer.result, digest(file))
      assert.equal(observer.observer, digest('observe.cjs'))
      assert.equal(observer.observed.length, row.posts.length)
      for (const item of observer.observed) {
        assert.equal(item.invalid, 0)
        assert.equal(item.max_tokens, 1400)
      }
      tracing = { monitor, digest: digest(monitor), finishes: observer.observed.map(e => e.finish),
        usage: observer.observed.map(e => e.tokens) }
    }
  } else {
    assert.equal(row.score.modelSolved, null)
    assert.equal(row.score.liveEndToEnd, null)
    assert.equal(row.after.hidden.passed, expected[row.mode])
    if (label === 'loopback-direct-03') {
      assert(row.undo.staleDenied && !row.undo.confirmed && !row.score.passed)
      assert.match(row.undo.problem.message, /canonical_write_failed.*artifact bytes are invalid/)
    } else {
      assert(row.expectedObserved)
      assert(row.score.checks.undo && row.score.checks.source && row.score.checks.regression)
      assert.equal(row.score.passed, row.mode === 'loopback')
    }
  }
  return { label, file, digest: digest(file), mode: row.mode, prompt, review: row.externalReview,
    version: version ?? null, bundleRecordedByRunner: !!bundle,
    model: row.model ?? null, startedAt: row.startedAt, finishedAt: row.finishedAt, stage: row.stage,
    publicPassed: row.tests.after?.labels.filter(x => x.startsWith('PASS')).length ?? null,
    hiddenPassed: row.after?.hidden.passed ?? null, afterUndo: row.partial?.hidden.passed ?? null,
    writes: row.turn?.confirmed ?? null, readbacks: row.turn?.readbacks.filter(Boolean).length ?? null,
    score: row.score, ...(tracing ? { tracing } : {}) }
}
const synthetic = [record('loopback-direct-03', 'v1'), record('loopback-observe-03', 'v1')]
for (const [serial, version] of [['05', 'v2'], ['06', 'v3'], ['07', 'v4'], ['08', 'v5'], ['09', 'v6'], ['10', 'v7']]) {
  for (const mode of Object.keys(expected)) {
    const result = record(mode + '-direct-' + serial, version)
    assert.equal(result.version, version)
    synthetic.push(result)
  }
}
const live = fs.readdirSync(__dirname).filter(label => /^live-[\w-]+$/.test(label) &&
  fs.existsSync(path.join(__dirname, label, 'results.json'))).map(label => record(label,
    label === 'live-a02-first' ? 'v1' : undefined)).sort((a, b) => a.startedAt.localeCompare(b.startedAt))
const semanticDiagnostics = ['v6','v7','r401'].map(version=>{
  const file = version + '-semantic-verified.json'
  const diagnostic = read(file)
  const original = read(diagnostic.label + '/results.json')
  assert.equal(diagnostic.script, digest('cross-check.cjs'))
  assert.equal(diagnostic.result, digest(diagnostic.label + '/results.json'))
  assert.equal(diagnostic.correction.previousDigest, digest(version + '-semantic.json'))
  assert.equal(diagnostic.correction.script, digest('correct-semantics.cjs'))
  assert.deepEqual(diagnostic.originalReadbacks,original.turn.readbacks)
  assert.deepEqual(diagnostic.originalVerdict, original.score)
  assert.equal(diagnostic.originalVerdict.passed, false)
  assert.equal(diagnostic.originalHidden, null)
  assert.equal(diagnostic.normalized.hidden.passed, total)
  assert.equal(original.fingerprint['out/main/desktop.js'], manifests[version].desktop)
  return { file, digest: digest(file), official: false,
    readbacks: diagnostic.originalReadbacks.filter(Boolean).length,
    normalizedBehaviorOnly: diagnostic.normalized.hidden.passed }
})
const summary = { task: spec.id, lock, controls: controls.results.length, total, nodeSuites, supplements,
  semanticDiagnostics,
  notes: 'Synthetic calls carry no model credit. Null hidden score means not evaluated. Guided prompts and reruns are diagnostic.',
  inputs: Object.fromEntries(['builds.json', 'r401-build.json', 'calibration.json', 'first-diagnosis.json', 'run.cjs', 'controls.cjs', 'verify-evidence.cjs', 'observe.cjs', 'cross-check.cjs', 'correct-semantics.cjs']
    .map(f => [f, digest(f)])), synthetic, live }
if (process.argv[2]) {
  assert(/^[\w-]+\.json$/.test(process.argv[2]))
  fs.writeFileSync(path.join(__dirname, process.argv[2]), JSON.stringify(summary, null, 2) + '\n', { flag: 'wx' })
} else if (fs.existsSync(path.join(__dirname, 'checks.json'))) {
  const previous = read('checks.json')
  assert.deepEqual({ ...summary, live: live.slice(0, previous.live.length) }, previous)
}
console.log({ frozen: lock.digest, v5node: nodeSuites.map(s => s.passed), v7node: supplements.at(-1).tests.map(s=>s.passed), synthetic: synthetic.length,
  live: live.map(r => ({ name: r.label, version: r.version, hidden: r.hiddenPassed, solved: r.score.modelSolved,
    endToEnd: r.score.liveEndToEnd })) })
