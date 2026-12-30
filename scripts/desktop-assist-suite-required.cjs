'use strict'
// Serial by design. Fixtures are real UI Automation windows with independent
// temporary profiles. They must not compete with each other for the foreground.
const { spawnSync } = require('node:child_process')
const { mkdirSync, readFileSync, writeFileSync, existsSync } = require('node:fs')
const { join, resolve } = require('node:path')
const assert = require('node:assert/strict')
const modes = [
  'consent','approve','reject','stop','midstop','revoke','scope','guide','uncertain',
  'deny-tool','deny-read','deny-live','provider-live','provider-before',
  'escape','invalid','stale','guide-write','media','follow','moved','layout',
  'guide-practice','guide-cancel','guide-closed','guide-revoke','guide-timeout',
  'responses','anthropic'
]
const folder = resolve(process.argv[2] || join('test-results','desktop-suite',new Date().toISOString().replaceAll(':','-')))
assert(!existsSync(folder),'Use a fresh evidence directory')
const selected = process.argv.length > 3 ? process.argv.slice(3) : modes
assert(new Set(selected).size === selected.length && selected.every(mode=>modes.includes(mode)))
mkdirSync(folder, {recursive:true})
const results = []
for(const mode of selected) {
  const dir = join(folder,mode)
  const run = spawnSync(process.execPath,[join(__dirname,'desktop-assist-loopback-required.cjs'),mode,dir],
    {encoding:'utf8',windowsHide:true,timeout:240000})
  const file = join(dir,'result.json')
  const record = existsSync(file) ? JSON.parse(readFileSync(file,'utf8')) : {}
  const ok = run.status === 0 && record.stage === 'passed' && record.unexpected === 0
  if(!ok) process.exitCode = 1
  const row = { mode, passed:ok, status:run.status, stage:record.stage, ms:record.ms, posts:record.posts?.length,
    approvals:record.approvals?.length, failure:record.failure || run.error?.code }
  if(!ok) writeFileSync(join(folder,mode+'-error.txt'),(run.stderr||'').slice(-2500))
  results.push(row)
  console.log(JSON.stringify(row))
  writeFileSync(join(folder,'summary.json'),JSON.stringify(results,null,2)+'\n')
}
console.log(JSON.stringify({passed:results.filter(r=>r.passed).length,total:results.length}))
