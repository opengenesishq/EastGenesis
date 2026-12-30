// Local renderer only. No installed Chrome fallback, Electron, model, or OS input.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const sha = data => createHash('sha256').update(data).digest('hex')
const timeout = 180_000
const helper = new URL('./fixtures/desktop-renderer-lifecycle.mjs', import.meta.url).href

function adaptPress(work, out) {
  const source = readFileSync(join(root, 'scripts/plan-budget-press-required.cjs'), 'utf8')
  const raw = sha(source)
  assert.equal(raw, '2135f893fdc036769a30ccdeb075fa5e39d5771e0ce9fe4d95b7e656bd62aefb')
  const original = source.slice(source.indexOf('    const frame ='), source.indexOf('  } finally { await browser.close() }'))
  assert.ok(original.length > 6000)
  const run = source
    .replace("const root = path.resolve(__dirname, '..')", 'const root = process.cwd()')
    .replace(/  const executablePath = \[process\.env\.CHROME_PATH,[\s\S]*?  assert.ok\(executablePath,/,
      '  const executablePath = process.env.EG_CHROME\n  let page\n  assert.ok(executablePath,')
    .replace('    const page = await browser.newPage()', '    page = await browser.newPage()')
    .replace('    await page.setRequestInterception(true)', '    await page.setOfflineMode(true)\n    await page.setRequestInterception(true)')
    .replace("    args: ['--disable-background-networking'", "    pipe: true, args: ['--disable-gpu','--disable-breakpad','--disable-background-networking'")
    .replace('await browser.close()', [
      'const {closeRendererFixture}=await import(' + JSON.stringify(helper) + ')',
      'const left=Math.max(1, Number(process.env.EG_RENDERER_DEADLINE_MS)-Date.now()-5000)',
      'report.shutdown=await closeRendererFixture(browser,page,executablePath,left)',
      'assert.ok(report.shutdown.ok)'
    ].join('\n'))
  assert.ok(run.includes(original) && !run.includes('chrome.exe') && run.includes('pipe: true') && run.includes('setOfflineMode(true)'))
  const staged = join(work, 'press.cjs')
  writeFileSync(staged, run, { flag: 'wx' })
  writeFileSync(join(work, 'adapter.json'), JSON.stringify({ raw, staged: sha(run), assertions: sha(original) }, null, 2) + '\n', { flag: 'wx' })
  return [staged, out]
}
function pressResults(r) {
  assert.deepEqual(r.problems, [])
  assert.deepEqual(r.heldEnter, [['approve', 1]])
  assert.deepEqual([r.presses.length, r.keyboard.length], [31, 14])
  assert.ok(r.presses.every(item => item.correct) && r.keyboard.every(item => item.correct))
  const cancelled = r.presses.filter(p => p.expected === null).length
  assert.equal(cancelled, 13)
  return { presses: r.presses.length, cancelled, keyboard: r.keyboard.length, heldEnter: r.heldEnter.length }
}

assert.ok(process.env.EG_CHROME, 'Set EG_CHROME to a local chrome-headless-shell')
const shell = realpathSync(process.env.EG_CHROME)
assert.match(basename(shell), /^chrome-headless-shell(?:\.exe)?$/i)
const requested = process.argv.slice(2)
const baseline = requested[0] === '--baseline'
if (baseline) { requested.shift(); assert.deepEqual(requested, ['shared']) }
const jobs = requested.length ? requested : ['press', 'shared']
assert.ok(jobs.every(j => ['press', 'shared'].includes(j)) && new Set(jobs).size === jobs.length)
const tmp = join(root, 'tmp/r404')
mkdirSync(tmp, { recursive: true })
const run = mkdtempSync(join(tmp, 'plan-'))
console.log('Evidence', run)
const completed = []
for (const job of jobs) {
  const work = join(run, job)
  const out = join(work, 'evidence'), home = join(work, 'home'), temp = join(work, 'temp')
  for (const path of [work, out, home, temp]) mkdirSync(path)
  try {
    const args = job === 'press' ? adaptPress(work, out) :
      [join(root, 'scripts/verify-r404-plan-worker.mjs'), out, ...(baseline ? ['--baseline'] : [])]
    execFileSync(process.execPath, args, {
      cwd: root, stdio: 'inherit', timeout, windowsHide: true, env: {
        ...process.env, GOMAXPROCS: '1', HOME: home, USERPROFILE: home, LOCALAPPDATA: home, APPDATA: home,
        TMP: temp, TEMP: temp, TMPDIR: temp, ELECTRON_OVERRIDE_DIST_PATH: temp, EG_CHROME: shell,
        EG_RENDERER_DEADLINE_MS: String(Date.now() + timeout), GIT_NO_LAZY_FETCH: '1', GIT_TERMINAL_PROMPT: '0',
        TSX_DISABLE_CACHE: '1'
      }
    })
    const report = JSON.parse(readFileSync(join(out, 'report.json'), 'utf8'))
    const s = report.shutdown
    assert.ok(s?.ok && s.owned && s.exited && s.exitCode === 0 && !s.forced)
    const results = job === 'press' ? pressResults(report) : report.results
    assert.ok(results)
    if (job === 'shared') {
      assert.deepEqual(results, { passed: 86, total: 86, cases: 35 })
      assert.deepEqual([report.problems, report.requests, report.blocked], [[], [], []])
      assert.ok(report.checks.length === results.total && report.checks.every(c => c.ok))
      if (!baseline) {
        assert.deepEqual(report.reviews?.length, 14)
        completed.push({ job: 'review', passed: report.reviews.length })
      }
    }
    completed.push({ job, browser: report.browser, ...results })
  } catch (error) {
    writeFileSync(join(run, 'failure.json'), JSON.stringify({ job, completed, passed: false,
      status: error.status, code: error.code || 'CHECK_FAILED', signal: error.signal, message: error.message }, null, 2) + '\n', { flag: 'wx' })
    throw error
  }
}
writeFileSync(join(run, 'summary.json'), JSON.stringify(completed, null, 2) + '\n', { flag: 'wx' })
console.log(completed)
