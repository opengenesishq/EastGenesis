'use strict'
// Run from an isolated, already built copy. Each protocol uses a separate
// output directory and the Electron harness creates a new profile per case.
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const output = path.resolve(process.argv[2])
const protocols = ['chat','responses','anthropic']
const entry = 'scripts/context-pending-loopback-required.cjs'
const mode = process.argv[3]||'--r4'
assert(['--r4','--challenge','--original'].includes(mode))
assert(fs.existsSync('out/main/desktop.js') && fs.existsSync(entry))
fs.mkdirSync(output)
async function run(protocol) {
  const dir = path.join(output,protocol)
  const child = spawn(process.execPath,[entry,dir,...(mode==='--original'?[]:[mode]),protocol],{windowsHide:true,stdio:'inherit'})
  const [code,signal] = await require('node:events').once(child,'exit')
  const rows = JSON.parse(fs.readFileSync(path.join(dir,'results.json'),'utf8'))
  return {protocol,code,signal,rows}
}
Promise.all(protocols.map(run)).then(runs=>{
  const all=runs.flatMap(run=>run.rows)
  fs.writeFileSync(path.join(output,'results.json'),JSON.stringify(all,null,2)+'\n')
  fs.writeFileSync(path.join(output,'commands.json'),JSON.stringify(runs.map(({rows,...rest})=>rest),null,2)+'\n')
  for(const {protocol,code,signal,rows} of runs) {
    assert.equal(code,0)
    assert.equal(signal,null)
    assert.equal(rows.length,mode==='--original'?16:6)
    assert.equal(new Set(rows.map(row=>row.key)).size,rows.length)
    assert(rows.every(row=>row.protocol===protocol&&row.stage==='passed'))
    if(mode==='--challenge')assert(rows.every(row=>row.rejectedWrite&&row.chosen?.reopened))
  }
  console.log(all.length+' scenarios passed')
}).catch(error=>{console.error(error.message);process.exitCode=1})
