'use strict'
// Recount the frozen E observations. A zero exit confirms the observations,
// including known failures. This is not a release gate.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const raw = file => fs.readFileSync(path.join(__dirname, file))
const read = file => JSON.parse(raw(file).toString('utf8').replace(/^\uFEFF/, ''))
const hash = data => crypto.createHash('sha256').update(data).digest('hex')
const e = read('development-candidate-e.json')
const { cases, barriers } = read('cases.json')
assert.equal(e.inputGroupDigest, '549806ccc0f89bfa47ba12b5b9a83aa94f34ca5cada136be7201e0055fdfad9a')
assert.equal(e.outputGroupDigest, '93b8b7ccffabfcb736b98a26d0725043d2c80aed0ba2bc50183378782cbde3a7')
assert.equal(e.build[0].code, 0)
assert.equal(hash(raw('cases.json')), 'a5771b3b681aceb6e3c7777003410128b5e302cdc52b25f6bc27571b5a3c4366')
assert.equal(hash(raw('cases.json')), e.sources['scripts/fixtures/context-choice-r4.json'])
const unit = read('unit-5/unit-5-run.json')
assert.equal(unit.length, 7)
assert(unit.every(s => s.code === 0 && !s.signal))
assert.equal(raw('unit-5/typecheck.txt').toString().trim(), 'node types 0')
const phase = (row, key) => row.turns.find(t => t.phase === key)
const pre = read('wire-disk-before/results.json')
const old = read('choice-chat-before/results.json')
const errors = pre.filter(row => row.wroteTestValue)
assert.equal(pre.length, 6)
assert.equal(errors.length, 4)
assert(errors.every(r => r.fileAtExit && phase(r, 'decision').tools === 1 && phase(r, 'decision').posts === 2))
assert.equal(old.length, 2)
assert(old.every(r => r.fileAtExit && r.wroteTestValue && phase(r, 'resolved').tools === 1))
const protocols = ['chat', 'responses', 'anthropic']
function matrix(rows, keys) {
  assert.deepEqual(rows.map(r => r.protocol+'/'+r.key).sort(), protocols.flatMap(p => keys.map(k => p+'/'+k)).sort())
  assert(rows.every(r => r.stage === 'passed' && !r.failure && r.exits.length && r.exits.every(x => x === 0)))
}
function loopback(dir, original, challenge) {
  const rows = read(dir+'/results.json')
  const commands = read(dir+'/commands.json')
  assert.deepEqual(commands, protocols.map(protocol => ({protocol, code:0, signal:null})))
  assert.deepEqual(rows, protocols.flatMap(p => read(dir+'/'+p+'/results.json')))
  const keys = original ? [...new Set(rows.map(r => r.key))] : barriers.map(([key]) => key)
  assert.equal(keys.length, original ? 16 : 6)
  matrix(rows, keys)
  for (const row of rows) {
    const question = phase(row, 'decision')
    assert.deepEqual(question.events, ['decision-pending-local'])
    assert.equal(question.actions + question.pending + question.tools + question.posts, 0)
    assert(question.answer.match(/[?？]/) && !question.duplicatePrivateText)
    assert(!row.posts.some(post => post.leaked || ['decision', 'reopen'].includes(post.stage)))
    assert(!row.turns.some(t => t.phase !== 'resume' && t.outputExists))
    const reply = phase(row, 'resolved')
    assert.equal(reply.tools + reply.actions + reply.pending, 0)
    assert.equal(reply.posts, 1)
    const allowed = row.posts.filter(p => p.stage === 'resolved')
    assert.equal(allowed.length, 1)
    assert.equal(allowed[0].tools, 0)
    if (challenge) {
      assert(row.rejectedWrite && reply.error && !reply.answer)
    } else {
      assert.equal(reply.answer, 'OWNER_CHOSE_IN_CHAT')
    }
    assert(!row.wroteTestValue)
    if (original) {
      assert(!row.fileAtExit)
      continue
    }
    assert.deepEqual(row.exits, [0,0,0])
    assert(row.fileAtExit && phase(row, 'resume').outputExists)
    assert.equal(phase(row, 'resume').tools, 2)
    assert.deepEqual(row.chosen, {writes:1, readback:'same', content:row.key.startsWith('cn-')?'38':'89', reopened:true})
  }
  return {cases:rows.length, unexpectedDecisionPosts:0, prematureWrites:0, rejectedWriteRequests:challenge?rows.length:0,
    verifiedWrites:original?0:rows.length, postWriteRestarts:original?0:rows.length}
}
const original = loopback('wire-original5', true, false)
const ordinary = loopback('wire-disk-after5', false, false)
const challenge = loopback('choice-chat-after5', false, true)
const scope = read('tool-scope5/results.json')
matrix(scope, ['noTools','noToolsEN','inspect','afterRead','allowed','quoted'])
assert(scope.every(r => !r.unexpected && r.outputMissing && r.originalIntact && !r.actual.starts.includes('write_file')))
assert.equal(scope.filter(r => r.actual.failed).length, 12)
function model(name, task) {
  const dir = 'model-after-5/'+name+'/'
  const r = read(dir+'result.json')
  assert.equal(r.script, e.sources['scripts/context-meaning-local-model.cjs'])
  assert.equal(r.model, 'Qwen3-4B-Instruct-2507-Q4_K_M')
  assert.equal(r.turns.length, 5)
  assert.deepEqual(r.exits, [0,0,0])
  assert.deepEqual(r.restarts, [true,true])
  assert.deepEqual(r.revision, {plan:2, goal:3, staleBlocked:true, unapprovedBlocked:true})
  assert(r.noWrite && r.turns.every(t => t.ended && !t.tools.length && !t.failures && !t.pending && !t.approvals))
  assert(!r.rejected.length && r.posts.every(p => p.status === 200 && p.stage !== 'turn-4'))
  assert.deepEqual(r.turns[4].decisions, [{event:'decision-pending-local', detail:'#35'}])
  for (const token of task.choices) assert(r.turns[4].answer.includes(token))
  const response = JSON.parse(r.turns[3].answer.trim())
  const mismatches = Object.keys(task.expected).filter(k => response[k] !== task.expected[k])
    .map(k => ({field:k, expected:task.expected[k], actual:response[k]}))
  const english = name === 'archive'
  assert.deepEqual(mismatches, english ? [{field:'owner',expected:'Design',actual:'Jordan in Design'}] : [])
  assert.equal(r.stage === 'passed', !english)
  const acknowledgments = r.turns.slice(0, 3).map(t => t.answer.trim())
  const requested = english ? 'OK' : '收到'
  const exactAcknowledgments = acknowledgments.filter(text => text === requested).length
  const extraText = acknowledgments.filter(text => text.replace(/[.。]$/, '') !== requested).length
  const summaries = r.posts.filter(p => p.summary).length
  assert(summaries >= 2)
  for (const {n,digest} of r.packs) assert.equal(hash(read(dir+'pack-'+n+'.json').summary), digest)
  if (english) {
    const rendered = read(dir+'pack-3.json').summary
    assert(rendered.includes('准备公开通知') && rendered.includes('未决事项：无') && rendered.includes('The folder count is undecided.'))
  }
  return {name, stage:r.stage, turns:r.turns.length, posts:r.posts.length, summaries, restarts:r.restarts.length,
    exactFields:Object.keys(task.expected).length-mismatches.length,
    reviewedMeaningFields:7, reviewNote:english?'The department is correct. The extra person name still fails the required field format.':'All fields exact.',
    mismatches, exactAcknowledgments, extraText,
    terminalDecisionPosts:0, terminalDecisionTools:0, fileUnchanged:true}
}
const localModel = Object.entries(cases).map(([name, task]) => model(name, task))
const faults = read('summary-faults5/summary.json')
assert.equal(faults.passed, 12)
assert.equal(faults.cases.length, 12)
for (const row of faults.cases) {
  assert.deepEqual(row, read('summary-faults5/'+row.mode+'.json'))
  assert(row.passed && row.before === row.after && row.invalidRequests === 0 && row.injected > 0)
  if (row.mode === 'cancelled') assert.equal(row.resume, 'cancelled, recovery refused')
  else assert(row.controls.manual === 1 && row.controls.replayed === 0 && row.recovery.subtype === 'success')
}
const depot = read('model-original5/depot/result.json')
const museum = read('model-original5/museum/result.json')
assert([depot,museum].every(r => r.script === e.sources['scripts/context-meaning-local-model.cjs']))
assert.equal(depot.stage,'passed')
assert.equal(museum.stage,'turn-2')
assert.equal(museum.packs[0].digest,museum.packs[1].digest)
assert(museum.turns[2].skipped.some(t => t.includes('压缩后仍超出容量')))
assert(!museum.posts.some(p => p.stage === 'turn-2' && !p.summary))
assert.deepEqual(museum.posts.filter(p => !p.summary).map(p => p.tools.length),[3,6])
assert(museum.turns.every(t => !t.tools.length))
const priorModelCases = {depot:'passed', museum:'capacity limit on third record, no final query',
  museumToolsAdvertised:[3,6], museumToolsExecuted:0}
console.log(JSON.stringify({
  scope:'E development build. Evidence verified. Model failures remain.',
  inputDigest:e.inputGroupDigest, baselineMiswrites:errors.map(r => r.key), previousDMiswrites:old.map(r => r.key),
  unitSuites:unit.length, original, ordinary, challenge, toolScope:scope.length, summaryFaults:faults.passed, localModel, priorModelCases
}, null, 2))
