// Offline, real renderer components. Headless shell is mandatory so even
// accidental selection of the user's installed browser cannot open a window.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
assert(process.env.EG_CHROME, 'Set EG_CHROME to a local chrome-headless-shell executable')
const shell = realpathSync(process.env.EG_CHROME)
assert.match(basename(shell), /^chrome-headless-shell(?:\.exe)?$/i)
const suite = {
  expiry: ['desktop-preview-expiry-required.mjs', 68],
  keyboard: ['desktop-assist-keyboard-required.mjs', 100],
  knowledge: ['title-privacy.mjs', 44],
  charges: ['verify-r404-charges-ui.mjs', 64]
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
for (const job of jobs) {
  const [file, count] = suite[job]
  const output = join(run,job)
  const temp = join(run,job+'-tmp')
  mkdirSync(temp)
  let input
  const args = [join(root,'scripts',file),output]
  if (job === 'knowledge') {
    // The archived probe uses repo-root imports. Feed its verified bytes to
    // Node from this directory, without modifying or copying the probe.
    input = readFileSync(join(root,'handoff/eastgenesis-r4-20261230/ui-probes/knowledge',file))
    assert.equal(createHash('sha256').update(input).digest('hex'),'7eb30d1020ea367e879658fd2e2d4fe89b3078434ac6a66eee316a1c6f5ad7cf')
    args.splice(0,1,'--import','tsx','--input-type=module','-')
  }
  execFileSync(process.execPath,args,{cwd:root,windowsHide:true,timeout:180_000,input,
    stdio:['pipe','inherit','inherit'],env:{...process.env,EG_CHROME:shell,HOME:temp,USERPROFILE:temp,
      APPDATA:temp,LOCALAPPDATA:temp,TMP:temp,TEMP:temp,TMPDIR:temp,ELECTRON_OVERRIDE_DIST_PATH:temp}})
  const report = JSON.parse(readFileSync(join(output,'results.json'),'utf8'))
  assert.equal(report.passed,true)
  assert.deepEqual([report.errors,report.requests,report.forbidden],[[],[],[]])
  assert(report.checks.length && report.checks.every(c=>c.ok))
  if (count) assert.equal(report.checks.length,count)
  summary.push({job,browser:report.browser,checks:report.checks.length})
}
writeFileSync(join(run,'summary.json'),JSON.stringify(summary,null,2)+'\n',{flag:'wx'})
console.log(summary)
