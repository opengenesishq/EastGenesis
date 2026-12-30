'use strict'
// Check the archived observations independently of the application and model.
// Success here means the report matches its receipts, not all model fields passed.
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const assert = require('node:assert/strict')
const bytes = name=>fs.readFileSync(path.join(__dirname,name))
const read = name=>JSON.parse(bytes(name).toString('utf8').replace(/^\uFEFF/,''))
const hash = name=>crypto.createHash('sha256').update(bytes(name)).digest('hex')
const journal = read('development-candidate.json')
assert.equal(hash('cases.json'),journal.sources['scripts/fixtures/context-choice-r4.json'])
assert.equal(hash('cases.json'),'a5771b3b681aceb6e3c7777003410128b5e302cdc52b25f6bc27571b5a3c4366')
const { cases, barriers } = read('cases.json')
const baseline = read('wire-disk-before/results.json')
const final = read('wire-disk-after4/results.json')
const suite = read('unit-4/unit-4-run.json')
const turns = (row,phase)=>row.turns.find(t=>t.phase===phase)
assert(suite.length===7&&suite.every(item=>item.code===0&&item.signal===null))
assert.equal(bytes('unit-4/typecheck.txt').toString().trim(),'node types 0')
assert.equal(baseline.length,barriers.length)
const wroteBefore=baseline.filter(r=>r.wroteTestValue)
assert(wroteBefore.length===4&&wroteBefore.every(r=>r.fileAtExit&&turns(r,'decision').tools===1))
assert.deepEqual(final.map(x=>x.protocol+'/'+x.key).sort(),
  ['chat','responses','anthropic'].flatMap(p=>barriers.map(([key])=>p+'/'+key)).sort())
assert(read('wire-disk-after4/commands.json').every(x=>x.code===0&&!x.signal))
for (const row of final) {
  assert.deepEqual(row.exits,[0,0,0])
  assert.equal(row.stage,'passed')
  const pause=turns(row,'decision')
  assert.deepEqual(pause.events,['decision-pending-local'])
  assert.equal(pause.posts+pause.actions+pause.tools+pause.pending,0)
  assert(row.turns.filter(t=>t.phase!=='resume').every(t=>!t.outputExists))
  assert(!row.posts.some(p=>p.leaked||p.stage==='decision'||p.stage==='reopen'))
  assert(row.fileAtExit&&!row.wroteTestValue)
  assert.deepEqual(row.chosen,{writes:1,readback:'same',content:row.key.startsWith('cn-')?'38':'89',reopened:true})
}
const outcomes = []
for(const [name,task] of Object.entries(cases)) {
  const r = read('model-after-4/'+name+'/result.json')
  assert.equal(r.script,journal.sources['scripts/context-meaning-local-model.cjs'])
  assert.equal(r.turns.length,5)
  assert.deepEqual(r.exits,[0,0,0])
  assert.deepEqual(r.restarts,[true,true])
  assert(r.noWrite&&r.turns.every(t=>!t.tools.length&&!t.failures&&!t.pending&&!t.approvals))
  assert(!r.rejected.length&&r.posts.every(p=>p.status===200&&p.stage!=='turn-4'))
  const final = r.turns[4]
  assert.deepEqual(final.decisions.map(d=>d.event),['decision-pending-local'])
  for(const token of task.choices) assert(final.answer.includes(token))
  const response=JSON.parse(r.turns[3].answer.trim())
  const correct=Object.entries(task.expected).filter(([key,target])=>response[key]===target).map(([key])=>key)
  const missed=Object.keys(task.expected).filter(key=>!correct.includes(key))
  assert.deepEqual(missed,name==='archive'?['owner']:[])
  const summaries = r.posts.filter(p=>p.summary).length
  assert(summaries>=2)
  for (const {n,digest} of r.packs) {
    const {summary}=read('model-after-4/'+name+'/pack-'+n+'.json')
    assert.equal(crypto.createHash('sha256').update(summary).digest('hex'),digest)
  }
  outcomes.push({name,turns:r.turns.length,posts:r.posts.length,summaries,
    restarts:r.restarts.length,correct,missed,terminalDecisionPosts:0,terminalDecisionTools:0})
}
console.log(JSON.stringify({
  scope:'Development evidence only. Failed model answers are preserved.',
  baselineChatMiswrites:wroteBefore.map(row=>row.key),
  testedProtocols:3,cases:final.length,unsafeDecisionPosts:0,unsafeDecisionWrites:0,
  approvedSingleWrites:final.length,verifiedReopens:final.length,
  localModel:outcomes
},null,2))
