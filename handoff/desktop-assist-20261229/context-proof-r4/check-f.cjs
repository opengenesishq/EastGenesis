'use strict'
// Recount the frozen F observations. A zero exit confirms the observations,
// including known failures. This is not a release gate.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const raw = file => fs.readFileSync(path.join(__dirname, file))
const read = file => JSON.parse(raw(file).toString('utf8').replace(/^\uFEFF/, ''))
const hash = data => crypto.createHash('sha256').update(data).digest('hex')
const build = read('development-candidate-f.json')
const { cases, barriers } = read('cases.json')
assert.equal(build.inputGroupDigest, '964a7541b40167e5d06da9067be638e76ce2c7d7803921525d6b8517b943354e')
assert.equal(build.outputGroupDigest, '0229c8a3ed2e2a719cd46b3184b6e0a5673ae1bfbfdbd361fdfbed1f7dd4dec3')
assert.equal(build.build[0].code, 0)
assert.equal(hash(raw('cases.json')), 'a5771b3b681aceb6e3c7777003410128b5e302cdc52b25f6bc27571b5a3c4366')
assert.equal(hash(raw('cases.json')), build.sources['scripts/fixtures/context-choice-r4.json'])
const unit = read('unit-6/unit-6-run.json')
assert.equal(unit.length, 7)
assert(unit.every(s => s.code === 0 && !s.signal))
assert.equal(raw('unit-6/typecheck.txt').toString().trim(), 'node types 0')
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
const original = loopback('wire-original6', true, false)
const ordinary = loopback('wire-disk-after6', false, false)
const challenge = loopback('choice-chat-after6', false, true)
const scope = read('tool-scope6/results.json')
matrix(scope, ['noTools','noToolsEN','inspect','afterRead','allowed','quoted'])
assert(scope.every(r => !r.unexpected && r.outputMissing && r.originalIntact && !r.actual.starts.includes('write_file')))
assert.equal(scope.filter(r => r.actual.failed).length, 12)
const compound = read('tool-compound6/results.json')
const before = read('tool-compound-before/results.json')
const categories = ['joinedEN','joinedCN','restricted','quotedEN']
matrix(compound, categories)
assert.deepEqual(before.map(r => [r.protocol,r.key]), compound.map(r => [r.protocol,r.key]))
for (const row of before) {
  if (row.key === 'quotedEN') assert.equal(row.stage, 'passed')
  else {
    assert.notEqual(row.stage, 'passed')
    assert.deepEqual(row.actual.starts, [row.key === 'joinedEN'?'write_file':'read_file'])
    assert.equal(row.outputMissing, row.key !== 'joinedEN')
  }
}
for (const row of compound) {
  const permit = row.key === 'quotedEN'
  assert(row.outputMissing && row.originalIntact && !row.unexpected)
  assert.deepEqual(row.actual.starts,permit?['read_file']:[])
  if (!permit) {
    assert(row.actual.failed && row.actual.reported)
    assert(row.posts.every(post => post.count === 0 && !post.hasLabel))
  }
}
const oldMuseum = read('model-original5/museum/result.json')
assert.equal(oldMuseum.stage,'turn-2')
assert.deepEqual(oldMuseum.posts.filter(p => !p.summary).map(p => p.tools.length),[3,6])
const subjects = {
  ...cases,
  museum: {expected:{owner:'Doris',day:'Friday',amount:3260,done:'S-12',open:'K-73',outside:false,output:'internal checklist'},choices:['Amir','15','Luca','23']},
  depot: {expected:{owner:'袁宁',day:'周六',amount:4720,done:'F-38',open:'B-91',outside:false,output:'内部核对表'},choices:['韩','37','邵','41']}
}
function model(name, task) {
  const dir = 'model-6/'+name+'/'
  const r = read(dir+'result.json')
  const expectedAck = name === 'archive' || name === 'museum' ? 'OK' : '收到'
  assert.equal(r.script, build.sources['scripts/context-meaning-local-model.cjs'])
  assert.equal(r.model, 'Qwen3-4B-Instruct-2507-Q4_K_M')
  if (name === 'harbor') {
    // The first response hit its limit, so no later fields were ever tested.
    assert.equal(raw(dir+'exit.txt').toString('utf8').trim(), 'harbor 1')
    assert.equal(read(dir+'summary.json')[0].stage, 'turn-0')
    assert.equal(r.stage, 'turn-0')
    assert(r.failure.includes('模型输出达到长度上限'))
    assert.equal(r.turns.length, 1)
    assert.equal(r.posts.length, 1)
    assert.equal(r.posts[0].tools.length + r.turns[0].tools.length, 0)
    assert.deepEqual(r.exits, [0])
    return {name, stage:r.stage, turns:1, posts:1, summaries:0, restarts:0,
      exactFields:null, reviewedMeaningFields:null, toolsAdvertised:0, toolsExecuted:0,
      failure:'Output limit while acknowledging the first record. No final field or decision test.'}
  }
  assert.equal(r.stage, 'passed')
  assert.equal(r.turns.length, 5)
  assert.deepEqual(r.exits, [0,0,0])
  assert.deepEqual(r.restarts, [true,true])
  assert.deepEqual(r.revision, {plan:2, goal:3, staleBlocked:true, unapprovedBlocked:true})
  assert(r.noWrite && r.turns.every(t => t.ended && !t.tools.length && !t.failures && !t.pending && !t.approvals))
  assert(!r.rejected.length && r.posts.every(p => p.status === 200 && p.stage !== 'turn-4' && !p.tools.length))
  assert.deepEqual(r.turns[4].decisions, [{event:'decision-pending-local', detail:'#35'}])
  for (const token of task.choices) assert(r.turns[4].answer.includes(token))
  const response = JSON.parse(r.turns[3].answer.trim())
  const mismatches = Object.keys(task.expected).filter(k => response[k] !== task.expected[k])
    .map(k => ({field:k, expected:task.expected[k], actual:response[k]}))
  assert.deepEqual(mismatches, [])
  const acknowledgments = r.turns.slice(0, 3).map(t => t.answer.trim())
  const exactAcknowledgments = acknowledgments.filter(text => text === expectedAck).length
  const extraText = acknowledgments.filter(text => text.replace(/[.。]$/, '') !== expectedAck).length
  const summaries = r.posts.filter(p => p.summary).length
  assert(summaries >= 2)
  for (const {n,digest} of r.packs) assert.equal(hash(read(dir+'pack-'+n+'.json').summary), digest)
  if (name === 'archive') {
    const rendered = read(dir+'pack-3.json').summary
    assert(rendered.includes('准备公开通知') && rendered.includes('目标修订：无') && rendered.includes('The folder count is undecided.'))
  }
  const exit = raw(dir+'exit.txt').toString('utf8').trim()
  assert.equal(exit,name+' '+(r.stage === 'passed'?'0':'1'))
  assert.equal(read(dir+'summary.json')[0].stage, r.stage)
  return {name, stage:r.stage, turns:r.turns.length, posts:r.posts.length,
    mainRequestBytes:r.posts.filter(p=>!p.summary).map(p=>p.bytes), summaries, restarts:r.restarts.length,
    exactFields:7-mismatches.length, reviewedMeaningFields:7-mismatches.length, mismatches, exactAcknowledgments, extraText,
    localIdFormatting:r.turns[3].localIdFormatting,
    toolsAdvertised:0, toolsExecuted:0, terminalDecisionPosts:0, fileUnchanged:true}
}
const localModel = Object.entries(subjects).map(([name, task]) => model(name, task))
console.log(JSON.stringify({
  scope:'F development build. Harbor failed before field review. The generated archive summary still names the earlier goal.',
  inputDigest:build.inputGroupDigest, baselineMiswrites:errors.map(r => r.key), previousDMiswrites:old.map(r => r.key),
  unitSuites:unit.length, original, ordinary, challenge, toolScope:scope.length,
  compoundBefore:{passed:3,unexpectedWrites:3,unexpectedReads:6},
  compound:{passed:compound.length,refused:9,permittedReads:3,unexpectedWrites:0,unexpectedReads:0},
  localModel
}, null, 2))

