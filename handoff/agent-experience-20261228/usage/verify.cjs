'use strict'
// Assert scope, pass counts, screenshots and source fingerprints in the evidence bundle.
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const assert = require('node:assert/strict')
const file = name => path.resolve(__dirname,name)
const read = name => fs.readFileSync(file(name),'utf8')
const json = name => JSON.parse(read(name))
const report = json('checks-frozen/validation.json')
assert.equal(report.passed, true)
assert.deepEqual(report.runs.map(r=>r.name), ['usage','stream','receipt','context-pack','context-projection','tsc-node','tsc-web','build'])
assert(report.runs.every(run=>run.exit === 0))
assert.equal(Object.keys(report.hashes).length,24)
const changed = Object.entries(report.hashes).filter(([p, digest]) =>
  crypto.createHash('sha256').update(fs.readFileSync(file('../../../'+p))).digest('hex') !== digest
).map(([p])=>p)
const usage = json('checks-frozen/usage.json')
assert.deepEqual([usage.passed, usage.attempts, usage.events, usage.attemptedNetworkCalls],[134,24,48,0])
assert.equal(usage.checks.length, usage.passed)
assert.match(read('checks-frozen/stream.log'), /pass 65\s/)
assert.match(read('checks-frozen/stream.log'), /fail 0\s/)
assert.match(read('checks-frozen/receipt.log'), /6\/6/)
const context = json('checks-frozen/context-pack.json')
assert.deepEqual([context.status, context.readOutput.summaryRestored, context.requestOutput.checks.length], ['passed',true,19])
const projection = json('checks-frozen/projection/results.json')
assert.deepEqual([projection.passed,projection.checks.length,projection.network],[true,94,0])
for (const [name,n] of [['ui-run-frozen',107],['ui-protocol-frozen',65]]) {
  const r=json(name+'/report.json')
  assert.deepEqual(r.summary, {checks:n,failed:0})
  assert.equal(r.checks.length,n)
  assert(r.checks.every(check=>check.pass))
  assert(!r.observations.requests.length && !r.observations.errors.length)
}
const contrast = json('ui-protocol-frozen/report.json').contrast
assert.equal(contrast.length,3)
assert(contrast.every(row=>row.ratio >=4.5))
const references = Array.from(read('README.md').matchAll(/\]\(([^)]+)\)/g),m=>m[1])
for(const link of references) assert(fs.existsSync(file(link)),link)
console.log(JSON.stringify({runs:report.runs.length, files:Object.keys(report.hashes).length, changed,
  contrast:contrast.map(row=>row.ratio.toFixed(2)), links:references.length}))
if (changed.length) process.exitCode = 1
