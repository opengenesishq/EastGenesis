// Create a shareable record from a complete local development run. No log
// content, directories, user names, requests, secrets or images are exported.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { sha256 } from './source.mjs'
import { fullOptions as options, labelsHash, lockPath } from './plan-lock.mjs'

const repo = resolve(fileURLToPath(new URL('../../', import.meta.url)))
const [id, action, ...rest] = process.argv.slice(2)
assert(/^run-[a-zA-Z0-9]{6}$/.test(id), 'Supply a run ID from test-results/r404')
assert(!rest.length && [undefined, '--write', '--test'].includes(action))
const folder = join(repo, 'test-results/r404', id)
const source = JSON.parse(readFileSync(join(folder, 'results.json'), 'utf8'))
const git = (...args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8', windowsHide: true })
const checked = new Map()
const first = '23afb66e91a0da53db63039d9360933dc02de528'
const locks = new Map([[first, { schema: 1, checks: 90, labels: 'af228a470b566e4784da90f8e6b228662c8a561826d6ef8fbcde0bdeca9aad08' }]])
function checkPlan(commit, jobs) {
  assert.match(commit, /^[0-9a-f]{40}$/)
  if (!locks.has(commit)) locks.set(commit, JSON.parse(git('cat-file', 'blob', commit + ':' + lockPath)))
  const lock = locks.get(commit)
  assert.equal(lock.schema, 1)
  assert.equal(jobs.length, lock.checks)
  assert.equal(labelsHash(jobs), lock.labels)
  assert.equal(new Set(jobs.map(job => job.id)).size, jobs.length)
  for (const { id, group } of jobs) {
    assert.match(id, /^[a-z0-9][a-z0-9_-]+(?:\.spec)?$/)
    assert.match(group, /^[a-z0-9][a-z0-9_-]+$/)
  }
}
function verifySource(commit, files) {
  if (!checked.has(commit)) {
    const python = process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3')
    checked.set(commit, execFileSync(python, ['-I', '-S', '-B', '-X', 'utf8', 'scripts/r404/source_digest.py', commit, String(files)],
      { cwd: repo, encoding: 'utf8', windowsHide: true }).trim())
  }
  return checked.get(commit)
}

function receipt(data) {
  assert(data.schema === 1 && data.scope === 'snapshot' && data.passed === true && data.sourceRechecked === true)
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
  assert(data.steps[0]?.id === 'install-offline' && data.steps[0].group === 'setup')
  const jobs = data.steps.map((step) => {
    const { id, group } = step
    assert((commit === first || step.complete === true) && step.exit === 0 && step.signal === null &&
      !step.error && step.passed === true, 'Invalid step ' + id)
    assert(Number.isSafeInteger(step.elapsedMs) && step.elapsedMs >= 0)
    const logSha256 = sha256(readFileSync(join(folder, id + '.log')))
    assert.equal(logSha256, step.logSha256, 'Log changed: ' + id)
    return { id, group, exit: step.exit, elapsedMs: step.elapsedMs, logSha256 }
  })
  return { schema: 1, scope: 'offline-development', releaseApproved: false,
    source: { commit, tree, files, sha256: digest }, sourceRechecked: true,
    platform: data.platform, arch: data.arch, node: data.node, started: data.started, finished: data.finished,
    setup: jobs[0], checks: jobs.slice(1) }
}

const value = receipt(source)
const filename = value.source.commit.slice(0, 12) + '.json'
if (action === '--write') {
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
    d => { d.steps[1].id = d.plan[0] = '../other' }
  ]
  if (source.source.commit !== first) changes.push(d => { d.steps[2].complete = false })
  for (const change of changes) {
    const copy = structuredClone(source)
    change(copy)
    assert.throws(() => receipt(copy))
  }
  console.log('Rejected', changes.length, 'inconsistent records')
}
console.log(filename, value.checks.length, 'checks verified, plus offline install')
