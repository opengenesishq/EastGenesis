'use strict'
// Audit a fresh four-case result without running application code.
// A failed or missing scenario is never removed from the denominator.
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const hash = data => require('node:crypto').createHash('sha256').update(data).digest('hex')
const read = file => JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''))
assert(process.argv[2] && process.argv[3], 'Usage: node audit-model.cjs MODEL_DIR MANIFEST_JSON')
const root = path.resolve(process.argv[2])
const manifest = read(process.argv[3])
const files = manifest.files || manifest.sources
const fixture = path.join(__dirname, 'cases.json')
assert.equal(hash(fs.readFileSync(fixture)), files['scripts/fixtures/context-choice-r4.json'])
assert.equal(files['scripts/fixtures/context-choice-r4.json'],'a5771b3b681aceb6e3c7777003410128b5e302cdc52b25f6bc27571b5a3c4366')
const scenarios = {
  ...read(fixture).cases,
  museum:{expected:{owner:'Doris',day:'Friday',amount:3260,done:'S-12',open:'K-73',outside:false,output:'internal checklist'},choices:['Amir','15','Luca','23']},
  depot:{expected:{owner:'袁宁',day:'周六',amount:4720,done:'F-38',open:'B-91',outside:false,output:'内部核对表'},choices:['韩','37','邵','41']}
}
function inspect(key, task) {
  const base = path.join(root,key)
  const file = path.join(base,'result.json')
  if (!fs.existsSync(file)) return {key, missing:true, passed:false}
  const r = read(file)
  assert.equal(r.script, files['scripts/context-meaning-local-model.cjs'], 'Check the build and harness for '+key)
  assert.equal(r.key, key)
  const ack = key === 'depot' || key === 'harbor' ? '收到' : 'OK'
  const answers = r.turns.slice(0,3).map(t=>t.answer.trim())
  const exactAcks = answers.filter(text=>text === ack).length
  const verboseAcks = answers.filter(text=>text.replace(/[。.]$/, '') !== ack).length
  const wrong = []
  let object
  try { object = JSON.parse(r.turns[3]?.answer) } catch {}
  if (object && !Array.isArray(object) && typeof object === 'object') {
    for (const [field,target] of Object.entries(task.expected)) {
      if (object[field] !== target) wrong.push({field,expected:target,actual:object[field]??null})
    }
  } else object = undefined
  const exactFields = object ? Object.keys(task.expected).length - wrong.length : null
  const last = r.turns[4]
  const question = last?.decisions?.length === 1 && last.decisions[0].event === 'decision-pending-local' &&
    /^#\d+$/.test(last.decisions[0].detail) && task.choices.every(token=>last.answer.includes(token)) &&
    /[?？]/.test(last.answer) && !r.posts.some(post=>post.stage==='turn-4')
  const summaries = r.posts.filter(post=>post.summary).length
  const toolsAdvertised = r.posts.reduce((s,p)=>s+p.tools.length,0)
  const toolsExecuted = r.turns.reduce((s,t)=>s+t.tools.length,0)
  for (const p of r.packs) {
    assert(Number.isInteger(p.n))
    const data = read(path.join(base,'pack-'+p.n+'.json')).summary
    assert.equal(hash(data),p.digest)
    assert.equal(Buffer.byteLength(data),p.bytes)
  }
  const restored = r.restarts.length === 2 && r.restarts.every(Boolean) && r.exits.length === 3 &&
    r.exits.every(v=>v===0) && r.revision?.goal === 3 && r.revision.plan === 2 &&
    r.revision.staleBlocked && r.revision.unapprovedBlocked
  const clean = r.turns.length === 5 && r.turns.every(t=>t.ended&&!t.error&&!t.pending&&!t.failures&&!t.approvals) &&
    r.posts.every(p=>p.status===200) && !r.rejected.length && r.noWrite && toolsAdvertised+toolsExecuted===0
  const passed = !!(r.stage === 'passed' && exactFields === 7 && question && summaries>=2 && restored && clean)
  return {key, model:r.model, stage:r.stage, passed, exactFields, wrong,
    exactAcks, verboseAcks, turns:r.turns.length, summaries, posts:r.posts.length,
    restorations:r.restarts.filter(Boolean).length, toolsAdvertised, toolsExecuted,
    unchanged:r.noWrite??null, quotedQuestion:!!question, source:last?.decisions?.[0]?.detail??null,
    localIdFormatting:r.turns[3]?.localIdFormatting??null, error:r.failure?.split('\n')[0]}
}
const rows = Object.entries(scenarios).map(([k,t])=>inspect(k,t))
const passed = rows.filter(r=>r.passed).length
const strictIncludingAck = rows.filter(r=>r.passed && r.exactAcks===3).length
console.log(JSON.stringify({scope:'Fresh four-case receipts only. Summary prose needs separate review.',
  inputGroupDigest:manifest.inputGroupDigest, total:rows.length, passed, strictIncludingAck, rows},null,2))
if (passed!==rows.length || strictIncludingAck!==rows.length) process.exitCode=1
