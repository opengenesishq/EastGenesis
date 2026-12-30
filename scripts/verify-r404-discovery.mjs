// Serial, isolated renderer probes. No installed browser, Electron or real service.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { stageLayout, inspectLayout } from './verify-r404-discovery-layout.mjs'
import { archived } from './verify-r404-discovery-archive.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const timeout = 180_000
assert.ok(process.env.EG_CHROME, 'Set EG_CHROME to a local chrome-headless-shell')
const shell = realpathSync(process.env.EG_CHROME)
assert.match(basename(shell), /^chrome-headless-shell(?:\.exe)?$/i)
function component(job, count) {
  return {
    stage: (root, work) => [join(root, 'scripts/verify-r404-discovery-worker.mjs'), join(work, 'evidence'), job,
      ...(baseline ? ['--baseline'] : [])],
    inspect(s) {
      assert.equal(s.passed, true)
      assert.equal(s.checks.length, count)
      return { scenarios: s.samples.length, baseline: s.baseline }
    }
  }
}
const suite = { layout: { stage: stageLayout, inspect: inspectLayout }, filters: component('filters', 112),
  find: archived('find'), history: archived('history'), tall: archived('tall'), translated: component('translated', 92) }
const requested = process.argv.slice(2)
const baseline = requested[0] === '--baseline'
if (baseline) {
  requested.shift()
  assert.deepEqual(requested, ['translated'])
}
const jobs = requested.length ? requested : Object.keys(suite)
assert.equal(new Set(jobs).size, jobs.length)
for (const job of jobs) assert.ok(Object.hasOwn(suite, job), 'Unknown job ' + job)
const base = join(root, 'tmp/r404')
mkdirSync(base, { recursive: true })
const run = mkdtempSync(join(base, 'discovery-'))
console.log('Evidence', run)
const completed = []
for (const job of jobs) {
  const work = join(run, job)
  const tmp = join(work, 'temp')
  const home = join(work, 'home')
  mkdirSync(work)
  mkdirSync(tmp)
  mkdirSync(home)
  try {
    const args = suite[job].stage(root, work)
    execFileSync(process.execPath, args, { cwd: root, timeout, windowsHide: true, stdio: 'inherit', env: {
      ...process.env, HOME: home, USERPROFILE: home, LOCALAPPDATA: home, APPDATA: home, TMP: tmp, TEMP: tmp, TMPDIR: tmp,
      EG_RENDERER_DEADLINE_MS: String(Date.now() + timeout), GOMAXPROCS: '1', ELECTRON_OVERRIDE_DIST_PATH: tmp, EG_CHROME: shell
    } })
    const s = JSON.parse(readFileSync(join(work, 'evidence/results.json'), 'utf8'))
    assert.deepEqual([s.errors, s.requests, s.forbidden], [[], [], []])
    assert.ok(s.shutdown?.ok && s.shutdown.owned && s.shutdown.exited && s.shutdown.exitCode === 0 && !s.shutdown.forced)
    assert.ok(s.checks.length > 0 && s.checks.every(c => c.ok))
    const details = suite[job].inspect(s)
    completed.push({ job, browser: s.browser, checks: s.checks.length, ...details })
  } catch (error) {
    writeFileSync(join(run, 'failure.json'), JSON.stringify({ job, completed, passed: false,
      code: error.code || 'CHECK_FAILED', status: error.status, signal: error.signal, message: error.message }, null, 2) + '\n', { flag: 'wx' })
    throw error
  }
}
writeFileSync(join(run, 'summary.json'), JSON.stringify(completed, null, 2) + '\n', { flag: 'wx' })
console.log(completed)
