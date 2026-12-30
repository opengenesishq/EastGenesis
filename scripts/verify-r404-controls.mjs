// Execute the nine existing renderer checks in package order. The extra
// approval check is a renderer callback probe, independent of native dialogs.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { constants, setPriority } from 'node:os'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { auditControls } from './verify-r404-controls-audit.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const sha = text => createHash('sha256').update(text).digest('hex')
const helper = new URL('./fixtures/desktop-renderer-lifecycle.mjs', import.meta.url).href
const timeout = 180_000
const json = file => JSON.parse(readFileSync(file, 'utf8'))
const write = (file, data) => writeFileSync(file, JSON.stringify(data, null, 2) + '\n', { flag: 'wx' })
const checks = {
  inventory: ['desktop-control-inventory', 'c59aa82217884ddfa65285ac947155444d8c2868621f3f6f6bf36d85e734b9e8'],
  collapse: ['desktop-collapse-controls', '7f06e56a8c7cd282dec23df5db01d65e5c36563aff4cb7972b512c2c59679168', 29],
  buttons: ['desktop-button-controls', 'bac277c7b3975b2304d1e9695a0966cbd7b78baa41fc52220a8f777196897de5'],
  fields: ['design-system-fields', 'ba5ddfb69c69ea814cf40e48de37666c17fc925b2c55c5a765cba1cf05129ed3'],
  native: ['desktop-settings-controls', '05bfdfd3e6d733ca66474157d3e28188ddac94444d924ee678776cc7333088d7'],
  settings: ['desktop-settings-sections', '2b08abff762d505763c1ef77de59b4f724163a5fb202850736bb717d16e10a95', 118],
  forms: ['desktop-form-matrix', '21de3599042329a5a25a7829c985343d6ff502975773bfe3bc5b35353804f185', 29],
  tabs: ['desktop-view-tabs', '0c6aa710bc5ec637272877e8466a4eeb29f7f61cace2174c0fe7e9341455a39b', 60],
  lists: ['desktop-control-lists', '4837fb44834ba5e9f12674ebc471ca3f08ce96c3a1a39c8ff4075744b235dac8', 96],
  approval: ['eg-approval', 'e7c90c1078cc7e75483b010a25019d8dbb06953931811b4139a1119e3e6c0296']
}
const commands = json(join(root, 'package.json')).scripts['test:desktop-controls:required'].split(' && ')
assert.deepEqual(commands, Object.values(checks).slice(0, 9).map(([entry]) => 'node scripts/' + entry + '-required.mjs'))
const requested = process.argv.slice(2)
const jobs = requested.length ? requested : [...Object.keys(checks), 'dialogs']
const dialogs = job => job === 'dialogs' || job === 'original'
assert.ok(new Set(jobs).size === jobs.length && jobs.every(job => Object.hasOwn(checks, job) || dialogs(job)))
const shell = jobs.some(job => job !== 'inventory') ? realpathSync(process.env.EG_CHROME ?? '.') : ''
if (shell) assert.match(basename(shell), /^chrome-headless-shell(?:\.exe)?$/i, 'Set EG_CHROME to a local chrome-headless-shell')
setPriority(0, constants.priority.PRIORITY_BELOW_NORMAL)

// The standalone scripts predate the offline renderer helper. Adapt only
// resource resolution, the launch/transport and own-child shutdown in a copy.
function stage(job, work, out) {
  if (dialogs(job)) return [join(root, 'scripts/verify-r404-controls-dialogs.mjs'), out, job]
  const [entry, raw, count] = checks[job]
  const original = join(root, 'scripts', entry + '-required.mjs')
  const source = readFileSync(original, 'utf8')
  assert.equal(sha(source), raw, 'Original probe changed: ' + entry)
  const staged = join(work, 'probe.mjs')
  if (job === 'inventory' || count) {
    write(join(work, 'adapter.json'), { original: entry, raw, edits: [] })
    return [original, job === 'inventory' ? join(work, 'inventory.json') : out]
  }
  const start = source.indexOf('const browser = await puppeteer.launch({')
  const stop = source.indexOf('\n})', start)
  assert.ok(start > 0 && stop > start && stop - start < 700)
  const launch = [
    'const requests = []',
    'const browser = await puppeteer.launch({ executablePath: process.env.EG_CHROME, headless:true, pipe:true,',
    "  args: ['--disable-gpu','--disable-breakpad','--disable-background-networking','--disable-default-apps',",
    "    '--disable-sync','--no-first-run','--host-resolver-rules=MAP * ~NOTFOUND']"
  ].join('\n')
  const offline = [
    'await page.setOfflineMode(true)',
    'await page.setRequestInterception(true)',
    "page.on('request',r=>{ if (/^(data:|about:|blob:)/.test(r.url())) void r.continue()",
    "  else { requests.push(r.resourceType()); void r.abort() } })"
  ].join('\n')
  const close = [
    'const {closeRendererFixture} = await import(' + JSON.stringify(helper) + ')',
    'const left = Math.max(1,Number(process.env.EG_RENDERER_DEADLINE_MS)-Date.now()-5000)',
    'const shutdown = await closeRendererFixture(browser,undefined,process.env.EG_CHROME,left)',
    "const {writeFileSync:save} = await import('node:fs')",
    "save(new URL('./shutdown.json',import.meta.url),JSON.stringify({shutdown,requests}),{flag:'wx'})",
    'assert.deepEqual(requests,[]); assert.ok(shutdown.ok)'
  ].join('\n')
  const body = source.slice(stop).split('await page.setOfflineMode(true)')[1]?.split('await browser.close()')[0]
  const adapted = (source.slice(0, start) + launch + source.slice(stop))
    .replace("fileURLToPath(new URL('../', import.meta.url))", 'process.cwd()')
    .replace('await page.setOfflineMode(true)', offline)
    .replace('await browser.close()', close)
  assert.ok(body?.length > 2000 && adapted.includes(body) && adapted.includes(offline) && adapted.includes(close))
  assert.ok(!adapted.includes("channel: 'chrome'") && !adapted.includes('chrome.exe'))
  writeFileSync(staged, adapted, { flag: 'wx' })
  write(join(work, 'adapter.json'), { original: entry, raw, staged: sha(adapted), assertions: sha(body),
    edits: ['resolve renderer from project root', 'headless shell only over pipe', 'offline request audit', 'child exit receipt'] })
  return [staged, job === 'buttons' ? join(work, 'buttons.json') : out]
}
function exitReceipt(s) {
  assert.ok(s?.ok && s.owned && s.exited && s.exitCode === 0 && !s.forced, 'Expected normal owned child exit')
}
function inspect(job, work, out, stdout) {
  if (job === 'inventory') {
    const result = json(join(work, 'inventory.json'))
    assert.deepEqual(result.errors, [])
    const audit = auditControls(result)
    write(join(work, 'audit.json'), audit)
    return { ...result.totals, marked: result.allSites.length, files: Object.keys(result.counts).length,
      dialogs: audit.dialogs.totals, ...audit.sites.summary }
  }
  if (dialogs(job)) {
    const s = json(join(out, 'results.json'))
    exitReceipt(s.shutdown)
    assert.deepEqual([s.errors, s.requests, s.forbidden], [[], [], []])
    assert.ok(s.passed && s.score.total === 552 && (job === 'original' || s.score.matched === s.score.total))
    return { ...s.score, baselineOnly: job === 'original' }
  }
  const expected = checks[job][2]
  if (expected) {
    const s = json(join(out, 'results.json'))
    exitReceipt(s.shutdown)
    assert.deepEqual([s.errors, s.requests, s.forbidden], [[], [], []])
    assert.ok(s.passed && s.checks.length === expected && s.checks.every(c => c.ok))
    const summary = { checks: expected }
    if (job === 'settings') {
      summary.selects = s.selects.reduce((n, g) => n + g.fields.length, 0)
      summary.tabs = s.selects.length
      summary.sites = s.sites.length
      summary.buttons = s.buttons.reduce((n, g) => n + g.buttons.length, 0)
      assert.ok(summary.selects >= 68 && summary.tabs === 26 && summary.sites >= 43 && summary.buttons === 4 * summary.sites)
    }
    if (job === 'forms') {
      assert.ok(s.probes.length === 168 && s.errorsLinked.length === 8 && s.errorsLinked.every(Boolean))
      summary.probes = s.probes.length
    }
    return summary
  }
  const receipt = json(join(work, 'shutdown.json'))
  assert.deepEqual(receipt.requests, [])
  exitReceipt(receipt.shutdown)
  if (job === 'approval') {
    const record = JSON.parse(stdout.trim().split(/\r?\n/).at(-1))
    assert.ok(record.passed && record.events.length === 14)
    return { callbacks: record.events.length }
  }
  const files = { buttons: join(work, 'buttons.json'), native: join(out, 'desktop-settings-controls.json'), fields: join(out, 'fields.json') }
  const report = json(files[job])
  assert.deepEqual(report.errors, [])
  if (job === 'buttons') {
    assert.equal(report.cases.length, 8)
    assert.match(stdout, /PASS 8 theme\/density\/cascade cases, 15 actions/)
    return { combinations: report.cases.length, actions: 15 }
  }
  assert.equal(report.passed, true)
  if (job === 'fields') {
    assert.equal(report.frames.length, 40)
    return { combinations: report.frames.length }
  }
  assert.match(stdout, /PASS native settings form/)
  return { passed: true }
}

const tmp = join(root, 'tmp/r404')
mkdirSync(tmp, { recursive: true })
const run = mkdtempSync(join(tmp, 'controls-'))
console.log('Evidence', run)
const summary = []
for (const job of jobs) {
  const work = join(run, job), home = join(work, 'home'), temp = join(work, 'temp'), out = join(work, 'evidence')
  for (const folder of [work, home, temp]) mkdirSync(folder)
  try {
    const stdout = execFileSync(process.execPath, stage(job, work, out), { cwd: root, timeout, windowsHide: true,
      encoding: 'utf8', maxBuffer: 2_000_000, env: {
        ...process.env, GOMAXPROCS: '1', HOME: home, USERPROFILE: home, APPDATA: home, LOCALAPPDATA: home,
        TEMP: temp, TMP: temp, TMPDIR: temp, PUPPETEER_TMP_DIR: temp, EG_RENDERER_DEADLINE_MS: String(Date.now() + timeout),
        ELECTRON_OVERRIDE_DIST_PATH: temp, EG_CHROME: shell
      } })
    writeFileSync(join(work, 'stdout.txt'), stdout, { flag: 'wx' })
    const result = { job, ...inspect(job, work, out, stdout) }
    summary.push(result)
    console.log(result)
  } catch (error) {
    write(join(run, 'failure.json'), { job, summary, passed: false, status: error.status, code: error.code,
      signal: error.signal, error: String(error), stdout: String(error.stdout ?? ''), stderr: String(error.stderr ?? '') })
    throw error
  }
}
write(join(run, 'summary.json'), summary)
