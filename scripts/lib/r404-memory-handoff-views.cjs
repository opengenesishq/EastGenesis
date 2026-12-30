'use strict'
// Independent controls for the model view. No synthetic text may be removed
// by value, even when a human observation and a memory contain identical text.
const assert = require('node:assert/strict')
module.exports = function views() {
  const { sessionModelHandoffPrompt, assertSessionModelHandoff } = require('../../src/main/agent/session-model-handoff')
  const { projectAggregateDigest: digest } = require('../../src/main/project-aggregate/codec')
  const { buildProviderNeutralContextDigest } = require('../../src/main/task/provider-neutral-context')
  const meta = { id: 'field', workspaceId: 'east', goalId: 'map', workItemId: 'locate' }
  const shared = 'The note quotes “approved_memory” and the original reading Driftwood07.'
  const human = { id: 'observation', source: 'human_evidence', sourceDigest: digest(shared), text: shared, actor: 'human' }
  const approved = { ...human, source: 'approved_memory', id: 'remembered', version: 1 }
  const privateOnly = { ...approved, id: 'stored', text: 'TASK-MEMORY-ONLY-H51' }
  const seal = facts => {
    const body = { schemaVersion: 1, format: 'caogen.session-model-handoff.v1', createdAt: 1,
      scope: { sessionId: meta.id, level: 'work_item', workspaceId: meta.workspaceId, goalId: meta.goalId, workItemId: meta.workItemId },
      transcript: { boundarySeq: 0, entryCount: 0, sourceDigest: digest([]), contextDigest: buildProviderNeutralContextDigest({ entries: [] }) },
      goal: { id: meta.goalId, title: 'Human note', objective: shared }, workItems: [], facts, artifacts: [], failures: [],
      omitted: { workItems: 0, facts: 2, artifacts: 0, failures: 0 } }
    return { ...body, digest: digest(body) }
  }
  const source = seal([approved, human, privateOnly])
  const prompt = (value = source, owner = meta) => sessionModelHandoffPrompt(value, owner, [])
  const extract = value => JSON.parse(prompt(value).split('\n').at(-2))
  const checks = []
  const check = (name, fn) => {
    try { fn(); checks.push({ name, ok: true }) }
    catch (error) { checks.push({ name, ok: false, detail: error.message.slice(0, 180) }) }
  }
  check('approved text not retained by value', () => assert.deepEqual(extract().facts, [human]))
  check('storage-only text excluded', () => assert.ok(!prompt().includes(privateOnly.text)))
  check('identical human fact and goal retained', () => assert.equal(prompt().split(shared).length - 1, 2))
  check('previously omitted facts still counted', () => assert.equal(extract().omitted.facts, 4))
  check('human attribution retained', () => assert.deepEqual(extract().facts.find(f => f.id === human.id), human))
  check('local source retains original digest and entries', () => {
    const frozen = structuredClone(source)
    prompt()
    assert.deepEqual(source, frozen)
    assertSessionModelHandoff(source, meta, [])
  })
  check('derived view does not claim original signature', () => {
    const output = extract()
    assert.equal(output.sourceHandoffDigest, source.digest)
    assert.equal(output.digest, undefined)
    assert.notEqual(output.format, source.format)
    assert.throws(() => assertSessionModelHandoff(output, meta, []))
  })
  check('no memory preserves original serialized snapshot', () => {
    const original = seal([human])
    assert.deepEqual(extract(original), original)
  })
  check('missing source cannot act as human evidence', () => {
    assert.deepEqual(extract(seal([{ ...privateOnly, source: 'unknown' }, human])).facts, [human])
  })
  check('tamper before withholding must reject', () => {
    const tampered = structuredClone(source)
    tampered.facts[0].text += 'altered'
    assert.throws(() => prompt(tampered), error => error.name === 'ModelContextHandoffError')
  })
  check('mismatched owner cannot receive a derived view', () => {
    assert.throws(() => prompt(source, { ...meta, workspaceId: 'west' }), error => error.name === 'ModelContextHandoffError')
  })
  check('absent handoff remains empty', () => assert.equal(sessionModelHandoffPrompt(undefined, meta, []), ''))
  return checks
}
