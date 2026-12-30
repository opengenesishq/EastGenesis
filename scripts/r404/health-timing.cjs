'use strict'
// node --import tsx scripts/r404/health-timing.cjs
// Compare a burst of six completed calls. Use a fresh directory for each mode,
// alternate execution order, and verify all counters from disk after each burst.
const fs = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const assert = require('node:assert/strict')
const { configureProviderHealthDir, getHealth, recordSuccess, flushProviderHealth } = require('../../src/main/providerHealth.ts')
const top = fs.mkdtempSync(join(tmpdir(), 'eg-health-timing-'))
const quantile = (times, p) => {
  const sorted = [...times].sort((a,b) => a-b)
  return Math.round(sorted[Math.min(times.length-1,Math.floor(p*times.length))]*100)/100
}
const summary = values => ({ median:quantile(values,0.5), p95:quantile(values,0.95) })
const burst = 6, rounds = 12, warmup = 2
async function measure(count, history, length) {
  const names = Array.from({length:count},(_,i) => 'profile-'+i)
  const template = {version:1, providers:{}}
  for (const providerId of names) template.providers[providerId] = {
    providerId, successes:44, failures:history, circuitState:'closed',
    recentFailures:Array.from({length:history},() => ({
      at:Date.now(), kind:'network', label:'temporary', message:'x'.repeat(length), switchable:true
    }))
  }
  const runs = ['synchronous','background'].map(mode => {
    const dir = fs.mkdtempSync(join(top,'record-'))
    const file = join(dir,'provider-health.json')
    fs.writeFileSync(file,JSON.stringify(template))
    return {mode,dir,file,returned:[],saved:[]}
  })
  for (let i=0; i<rounds+warmup; i++) {
    for (const row of i%2 ? runs : [...runs].reverse()) {
      configureProviderHealthDir(row.dir,undefined,row.mode)
      getHealth(names[0])
      const start = performance.now()
      for (let j=0; j<burst; j++) recordSuccess(names[(i*burst+j)%names.length],i+1)
      const returned = performance.now()-start
      await flushProviderHealth()
      const saved = performance.now()-start
      if (i>=warmup) { row.returned.push(returned); row.saved.push(saved) }
      assert.equal(getHealth(names[0]).storageIssue,undefined)
      const records = JSON.parse(fs.readFileSync(row.file,'utf8')).providers
      assert.equal(Object.keys(records).length,count)
      assert.equal(Object.values(records).reduce((sum,v) => sum+v.successes,0),44*count+(i+1)*burst)
    }
  }
  return runs.map(row => ({mode:row.mode, count, history, length, bytes:fs.statSync(row.file).size,
    returnMs:summary(row.returned), savedMs:summary(row.saved)}))
}
async function main() {
  const results = [...await measure(24,4,180), ...await measure(80,12,370)]
  console.log(JSON.stringify({ rounds, warmup, burst, results }))
}
main().catch(error => { console.error(error); process.exitCode = 1 })
