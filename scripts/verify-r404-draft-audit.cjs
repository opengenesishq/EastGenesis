'use strict'
// Run the unchanged engine matrix and independently link refusal receipts,
// persisted model attempts and budget reservations in that temporary profile.
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const { join, dirname } = require('node:path')
const { DatabaseSync } = require('node:sqlite')
const test = join(__dirname,'verify-r404-draft-continuation.cjs')
const raw = execFileSync(process.execPath,[test],{encoding:'utf8',windowsHide:true,timeout:480000})
const result = JSON.parse(raw.trim().split('\n').at(-1))
assert.equal(result.suite,'r404-draft-continuation')
assert.equal(result.passed,160)
assert.equal(result.checks,160)
assert.equal(result.blocked+result.drafts+result.network,0)
assert.deepEqual(result.unknown,[])
assert.deepEqual(result.failures,[])
assert.match(result.caseDir,/^context-draft-continuation-[A-Za-z0-9_-]{6}$/)
const base = fs.realpathSync(join(__dirname,'..','tmp','r404'))
const profile = fs.realpathSync(join(base,result.caseDir))
assert.equal(dirname(profile),base)
function file(...parts) {
  const path = join(profile,...parts)
  assert.equal(fs.realpathSync(path),path)
  assert.ok(fs.lstatSync(path).isFile())
  return path
}
const ledger = JSON.parse(fs.readFileSync(file('request-budget-reservations.json'),'utf8'))
const seen = new Set()
const db = new DatabaseSync(file('task-snapshots.db'),{readOnly:true})
try {
  const cancellation = db.prepare('SELECT * FROM model_attempts WHERE id=?')
  for(const [from,to] of [['chat','anthropic'],['responses','anthropic'],['anthropic','chat'],['anthropic','responses']]) {
    for(const variant of ['tool','text']) {
      const id = 'draft-'+from+'-'+to+'-'+variant
      const log = fs.readFileSync(file('transcripts',id+'.jsonl'),'utf8').trim().split(/\r?\n/).map(row=>JSON.parse(row).event)
      const ref = log.filter(event=>event.kind==='turn-result'&&event.cancelledAttemptId)
      assert.equal(ref.length,1)
      const receipt = ref[0]
      assert.equal(receipt.subtype,'routing-blocked')
      const last = log.indexOf(receipt)
      const first = log.slice(0,last).findLastIndex(event=>event.kind==='user-message')
      assert.equal(log[first].messageId,receipt.messageId)
      assert.equal(log[first].text,'NOT_SENT_91')
      assert.ok(!log.slice(first,last).some(e=>e.event==='outbound-response'||e.kind==='tool-start'))
      const row = cancellation.get(receipt.cancelledAttemptId)
      assert.ok(row && !seen.has(row.id))
      seen.add(row.id)
      assert.equal(row.run_id,'run-'+id+'-1')
      assert.equal(row.status,'cancelled')
      assert.equal(row.outcome,'cancelled')
      assert.equal(row.cost_usd,0)
      assert.ok(row.completion_command_id)
      assert.equal(row.failover_from_attempt_id,null)
      const bills = ledger.reservations.filter(item=>item.id==='model:'+row.id)
      assert.equal(bills.length,1)
      assert.equal(bills[0].providerId,row.provider_id)
      assert.equal(bills[0].status,'released')
      assert.equal(bills[0].actualUsd,0)
    }
  }
  assert.equal(seen.size,8)
  assert.equal(db.prepare("SELECT count(*) AS n FROM model_attempts WHERE status='cancelled'").get().n,8)
  assert.equal(ledger.reservations.filter(row=>row.status==='released').length,8)
} finally { db.close() }
console.log(JSON.stringify({...result,suite:'r404-draft-audit',linkedReceipts:seen.size}))
