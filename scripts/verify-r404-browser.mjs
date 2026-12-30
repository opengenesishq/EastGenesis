// Offline, real renderer components. Headless shell is mandatory so even
// accidental selection of the user's installed browser cannot open a window.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const timeout = 180_000
assert(process.env.EG_CHROME, 'Set EG_CHROME to a local chrome-headless-shell executable')
const shell = realpathSync(process.env.EG_CHROME)
assert.match(basename(shell), /^chrome-headless-shell(?:\.exe)?$/i)
const suite = {
  expiry: ['desktop-preview-expiry-required.mjs', 68],
  keyboard: ['desktop-assist-keyboard-required.mjs', 100],
  knowledge: ['title-privacy.mjs', 44],
  charges: ['verify-r404-charges-ui.mjs', 64],
  rotate: ['rotate.mjs', 108],
  transitions: ['verify-r404-desktop-keyboard.mjs', 54]
}
const selected = process.argv.slice(2)
const jobs = selected.length ? selected : Object.keys(suite)
assert.equal(new Set(jobs).size, jobs.length)
for (const job of jobs) assert(Object.hasOwn(suite,job), 'Unknown check: ' + job)
const folder = join(root, 'test-results/r404-browser')
mkdirSync(folder, {recursive:true})
const run = mkdtempSync(join(folder,'run-'))
const summary = []
console.log('Evidence',run)
function verify(job) {
  const [file, count] = suite[job]
  const output = join(run,job)
  const home = join(run,job+'-tmp')
  const temp = join(home,'temp')
  const local = join(home,'local')
  const roaming = join(home,'roaming')
  mkdirSync(home)
  for (const dir of [temp,local,roaming]) mkdirSync(dir)
  let cwd = root
  let input
  const args = [join(root,'scripts',file),output]
  if (job === 'knowledge') {
    // The archived probe uses repo-root imports. Feed its verified bytes to
    // Node from this directory, without modifying or copying the probe.
    input = readFileSync(join(root,'handoff/eastgenesis-r4-20261230/ui-probes/knowledge',file))
    assert.equal(createHash('sha256').update(input).digest('hex'),'7eb30d1020ea367e879658fd2e2d4fe89b3078434ac6a66eee316a1c6f5ad7cf')
    args.splice(0,1,'--import','tsx','--input-type=module','-')
  } else if (job === 'rotate') {
    // The frozen script imports ../scripts from its module URL. Run its exact
    // bytes from scripts without altering the normal 100 keyboard assertions.
    cwd = join(root,'scripts')
    input = readFileSync(join(root,'handoff/eastgenesis-r4-20261230/ui-probes/keyboard/r403',file))
    assert.equal(createHash('sha256').update(input).digest('hex'),'6d5555e15914336c27889ad1c120f912964b6dd7b5aef7072a3b3608d85636c3')
    args.splice(0,1,'--input-type=module','-')
  }
  execFileSync(process.execPath,args,{cwd,windowsHide:true,timeout,input,
    stdio:['pipe','inherit','inherit'],env:{...process.env,EG_CHROME:shell,HOME:home,USERPROFILE:home,
      EG_RENDERER_DEADLINE_MS:String(Date.now()+timeout),
      APPDATA:roaming,LOCALAPPDATA:local,TMP:temp,TEMP:temp,TMPDIR:temp,ELECTRON_OVERRIDE_DIST_PATH:temp}})
  const report = JSON.parse(readFileSync(join(output,'results.json'),'utf8'))
  assert.equal(report.passed,true)
  assert.ok(report.shutdown?.ok && report.shutdown.owned && report.shutdown.exited &&
    report.shutdown.exitCode === 0 && !report.shutdown.forced,'Incomplete fixture shutdown')
  assert.deepEqual([report.errors,report.requests,report.forbidden],[[],[],[]])
  assert(report.checks.length && report.checks.every(c=>c.ok))
  if (count) assert.equal(report.checks.length,count)
  summary.push({job,browser:report.browser,checks:report.checks.length})
}
for (const job of jobs) {
  const started = Date.now()
  try {
    verify(job)
  } catch (error) {
    const failed = {
      job, passed:false, elapsedMs:Date.now()-started, code:error.code || 'CHECK_FAILED',
      status:error.status, signal:error.signal, completed:summary
    }
    writeFileSync(join(run,'failure.json'),JSON.stringify(failed,null,2)+'\n',{flag:'wx'})
    throw error
  }
}
writeFileSync(join(run,'summary.json'),JSON.stringify(summary,null,2)+'\n',{flag:'wx'})
console.log(summary)
