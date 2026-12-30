// From the project root, run "node test-results/phase2-review-20261224/release-replay.cjs".
// Reuse the project's 24 isolated checks. Keep the old evidence and dist untouched.
'use strict'
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const {spawnSync} = require('node:child_process')
const base = 'test-results/p0-review-20261217/ledger-next'
const sandbox = fs.mkdtempSync(path.join(os.tmpdir(),'eg-release-review-'))
try {
  const src = fs.readFileSync(path.join(base,'recheck.cjs'),'utf8')
  const anchor = "const source = path.resolve(__dirname,'../../..')"
  if(src.split(anchor).length !== 2) throw Error('Check the root of the historical fixture')
  fs.writeFileSync(path.join(sandbox,'recheck.cjs'),src.replace(anchor,'const source = process.cwd()'))
  fs.copyFileSync(path.join(base,'mock-signing.cjs'),path.join(sandbox,'mock-signing.cjs'))
  for(const dep of ['js-yaml','argparse']) {
    fs.cpSync(path.resolve('node_modules',dep),path.join(sandbox,'node_modules',dep),{recursive:true})
  }
  const run = spawnSync(process.execPath,[path.join(sandbox,'recheck.cjs')],{encoding:'utf8',windowsHide:true})
  if(run.error) throw run.error
  if(run.stderr) process.stderr.write(run.stderr)
  const raw = JSON.parse(fs.readFileSync(path.join(sandbox,'results.json'),'utf8'))
  if(raw.checks.length !== 24 || raw.checks.some(t=>t.observed!==0 && t.observed!==1)) throw Error('Incomplete fixture run')
  const checks = raw.checks.map(({name,expected,observed,correct})=>({name,expected,observed,correct}))
  const report = {synthetic:true,releaseClaim:false,date:raw.created.slice(0,10),basedOn:base+'/recheck.cjs',
    scope:raw.scope,sourceHash:raw.sourceHash,checks}
  console.log(JSON.stringify(report,null,2))
  process.exitCode = run.status === 0 && checks.every(c=>c.correct) ? 0 : 1
} catch(error) {
  console.error(error)
  process.exitCode=2
}
