// Create a shareable record from a complete local development run. No log
// content, directories, user names, requests, secrets or images are exported.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { sha256 } from './source.mjs'
import { hasCompletion } from './completion.mjs'
import { fullOptions as options, labelsHash, lockPath, runnerFiles, verifyLabels } from './plan-lock.mjs'

const repo = resolve(fileURLToPath(new URL('../../', import.meta.url)))
const [id, action, ...rest] = process.argv.slice(2)
assert(/^run-[a-zA-Z0-9]{6}$/.test(id), 'Supply a run ID from test-results/r404')
assert(!rest.length && [undefined, '--write', '--write-failure', '--test', '--compare'].includes(action))
const folder = join(repo, 'test-results/r404', id)
const source = JSON.parse(readFileSync(join(folder, 'results.json'), 'utf8'))
const failure = action === '--write-failure' || (action === '--compare' && source.passed === false)
const git = (...args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8', windowsHide: true })
const checked = new Map()
const first = '23afb66e91a0da53db63039d9360933dc02de528'
const locks = new Map([[first, { schema: 1, checks: 90, labels: 'af228a470b566e4784da90f8e6b228662c8a561826d6ef8fbcde0bdeca9aad08' }]])
function checkPlan(commit, jobs) {
  assert.match(commit, /^[0-9a-f]{40}$/)
  if (!locks.has(commit)) {
    const saved = JSON.parse(git('cat-file', 'blob', commit + ':' + lockPath))
    assert.deepEqual(Object.keys(saved.runner).sort(), [...runnerFiles].sort(), 'Unexpected runner file list')
    assert.match(saved.commands, /^[0-9a-f]{64}$/)
    for (const filename of runnerFiles) {
      const blob = execFileSync('git', ['cat-file', 'blob', commit + ':' + filename], { cwd: repo, windowsHide: true })
      assert.equal(sha256(blob), saved.runner[filename], 'Runner does not match the locked commit: ' + filename)
    }
    locks.set(commit, saved)
  }
  const lock = locks.get(commit)
  assert.equal(lock.schema, 1)
  assert.equal(jobs.length, lock.checks)
  assert.equal(labelsHash(jobs), lock.labels)
  verifyLabels(jobs)
}
function verifySource(commit, files) {
  if (!checked.has(commit)) {
    const python = process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3')
    checked.set(commit, execFileSync(python, ['-I', '-S', '-B', '-X', 'utf8', 'scripts/r404/source_digest.py', commit, String(files)],
      { cwd: repo, encoding: 'utf8', windowsHide: true }).trim())
  }
  return checked.get(commit)
}

const readLog = id => readFileSync(join(folder, id + '.log'))
function verifyLog(commit, step, bytes) {
  const logSha256 = sha256(bytes)
  assert.equal(logSha256, step.logSha256, 'Log changed: ' + step.id)
  if (commit !== first && step.passed) {
    assert.equal(step.complete, true, 'Missing completion flag: ' + step.id)
    assert.ok(hasCompletion(step.id, bytes), 'Log missing terminal evidence: ' + step.id)
  }
  return logSha256
}

function receipt(data, getBytes = readLog) {
  assert(data.schema === 1 && data.scope === 'snapshot' && data.passed === !failure && data.sourceRechecked === true)
  assert.deepEqual(data.options, options)
  const plan = data.steps.slice(1)
  checkPlan(data.source.commit, plan)
  assert.deepEqual(data.plan, plan.map(x => x.id))
  assert.equal(new Date(data.started).toISOString(), data.started)
  assert.equal(new Date(data.finished).toISOString(), data.finished)
  assert(data.finished > data.started)
  const { commit, tree, files, sha256: digest } = data.source
  assert.match(commit, /^[0-9a-f]{40}$/)
  assert.match(digest, /^[0-9a-f]{64}$/)
  assert.equal(git('rev-parse', '--verify', commit + '^{tree}').trim(), tree)
  assert.equal(git('ls-tree', '-rz', '--name-only', commit).split('\0').length - 1, files)
  assert.equal(verifySource(commit, files), digest, 'Source digest does not match Git objects')
  assert.match(data.node, /^v\d+\.\d+\.\d+$/)
  for (const value of [data.arch, data.platform]) assert.match(value, /^[a-z0-9_-]{1,16}$/)
  assert(data.steps[0]?.id === 'install-offline' && data.steps[0].group === 'setup' && data.steps[0].passed === true)
  assert.equal(data.steps.some(step => step.passed === false), failure, 'Summary disagrees with the recorded outcome')
  const jobs = data.steps.map((step) => {
    const { id, group } = step
    assert(step.exit === null || Number.isSafeInteger(step.exit))
    assert(step.signal === null || typeof step.signal === 'string' && /^SIG[A-Z]{2,14}$/.test(step.signal))
    assert(step.error === undefined || typeof step.error === 'string' && /^[A-Z_]{2,24}$/.test(step.error))
    if (commit !== first) assert.equal(typeof step.complete, 'boolean')
    const successful = (commit === first || step.complete) && step.exit === 0 && step.signal === null && !step.error
    assert.equal(step.passed, successful, 'Invalid step ' + id)
    assert(Number.isSafeInteger(step.elapsedMs) && step.elapsedMs >= 0)
    const logSha256 = verifyLog(commit, step, getBytes(id))
    return { id, group, exit: step.exit, elapsedMs: step.elapsedMs, logSha256,
      ...(!step.passed ? { passed: false, signal: step.signal, error: step.error } : {}) }
  })
  // Individual elapsed times round to milliseconds and do not include the
  // export, source verification or time spent between serial jobs.
  const total = jobs.reduce((sum, step) => sum + step.elapsedMs, 0)
  assert(total <= Date.parse(data.finished) - Date.parse(data.started) + jobs.length, 'Steps exceed run duration')
  return { schema: 1, scope: failure ? 'offline-development-failed' : 'offline-development', releaseApproved: false,
    ...(failure ? { passed: false, failures: data.steps.filter(x => !x.passed).map(x => x.id) } : {}),
    source: { commit, tree, files, sha256: digest }, sourceRechecked: true,
    platform: data.platform, arch: data.arch, node: data.node, started: data.started, finished: data.finished,
    setup: jobs[0], checks: jobs.slice(1) }
}

const value = receipt(source)
const filename = value.source.commit.slice(0, 12) + (failure ? '.failed.json' : '.json')
if (action === '--compare') {
  // Regenerate from local logs and Git without rewriting the original receipt.
  const saved = JSON.parse(readFileSync(join(repo, 'docs/r404/runs', filename), 'utf8'))
  assert.deepEqual(JSON.parse(JSON.stringify(value)), saved, 'Local evidence differs from ' + filename)
  console.log('Verified saved receipt', filename)
} else if (action === '--write' || action === '--write-failure') {
  const target = join(repo, 'docs/r404/runs')
  mkdirSync(target, { recursive: true })
  writeFileSync(join(target, filename), JSON.stringify(value, null, 2) + '\n', { flag: 'wx' })
} else if (action === '--test') {
  const changes = [
    d => { d.scope = 'working-tree' }, d => { d.passed = false }, d => { d.options.browser = false },
    d => { d.sourceRechecked = false }, d => { d.source.files-- }, d => { d.source.tree = '0'.repeat(40) },
    d => { d.source.sha256 = '0'.repeat(64) }, d => { d.plan.pop() }, d => { d.steps.pop() }, d => { d.steps[2] = d.steps[3] },
    d => { d.steps[1].exit = 1 }, d => { d.steps[0].error = 'ETIMEDOUT' },
    d => { d.steps.at(-1).signal = 'SIGTERM' }, d => { d.steps[4].logSha256 = '0'.repeat(64) },
    d => { d.steps[0].group = 'context' }, d => { d.steps.at(-1).group = 'setup' },
    d => { d.steps.pop(); d.plan.pop() },
    d => { d.steps[1].id = d.plan[0] = '../other' },
    d => { d.steps[1].passed = false }, d => { d.steps[2].elapsedMs = Number.MAX_SAFE_INTEGER },
    d => { d.steps[1].error = 'private data' }
  ]
  if (source.source.commit !== first) changes.push(d => { d.steps[2].complete = false })
  for (const change of changes) {
    const copy = structuredClone(source)
    change(copy)
    assert.throws(() => receipt(copy))
  }
  let cases = changes.length
  if (source.source.commit !== first) {
    const target = 'session-follow-up-required'
    for (const bytes of [Buffer.from('PASS first\nPASS second\nPASS third\n'), Buffer.from('session-follow-up: 8/8 passed\n')]) {
      const copy = structuredClone(source)
      const step = copy.steps.find(x => x.id === target)
      assert.ok(step)
      step.logSha256 = sha256(bytes)
      assert.throws(() => receipt(copy, id => id === target ? bytes : readLog(id)), /missing terminal evidence/)
      cases++
    }
  }
  console.log('Rejected', cases, 'inconsistent records')
}
console.log(filename, value.checks.length, failure ? 'checks recorded, failed run' : 'checks verified, plus offline install')
