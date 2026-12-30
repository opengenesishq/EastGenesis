'use strict'
// Supplement to the six migration cases: distinguish a workflow-bearing
// legacy chain from an ordinary one. No desktop or transport is needed.
const assert = require('node:assert/strict')
const fs = require('node:fs')

module.exports = function guards(root) {
  const { memoryFreeResponseChain, hasLegacyMemorySummary } = require('../../src/main/memory/memory-context-projection')
  const { contextPackPath, persistContextPack, restoreContextPack } = require('../../src/main/agent/context-pack-persistence')
  const checks = []
  const check = (name, fn) => {
    try { fn(); checks.push({ name, ok: true }) }
    catch (error) { checks.push({ name, ok: false, detail: error.message.slice(0, 180) }) }
  }
  const legacy = 'excluded-v1', clean = 'excluded-v2'
  const workflow = ['user_prompt', 'workflow_context'], plain = ['user_prompt']
  const receipt = (seq, sources = workflow, history = 'none', status = 200) => ({
    seq, event: { kind: 'hook-event', event: 'outbound-response', outboundResponse: { phase: 'turn', status, history, sources } }
  })
  const pack = { sourceMessageCount: 3, boundarySeq: 6, summary: 'A synthetic note.', recent: [], memoryProjection: legacy }
  const old = (events, input = pack, ...extra) => hasLegacyMemorySummary(events, input, ...extra)
  check('ordinary legacy pack', () => assert.equal(old([receipt(3, plain)]), false))
  check('old workflow pack', () => assert.equal(old([receipt(3)]), true))
  check('later workflow cannot taint earlier pack', () => assert.equal(old([receipt(7)]), false))
  check('early workflow remains after later ordinary turn', () => assert.equal(old([receipt(2), receipt(5, plain)]), true))
  check('legacy receipt with empty sources', () => assert.equal(old([receipt(4, [])]), true))
  check('old direct memory exclusion still honored', () => assert.equal(old([receipt(3, ['memory_context'])]), false))
  check('missing version cannot certify direct recall', () => assert.equal(old([receipt(3, ['memory_context'])],
    { ...pack, memoryProjection: undefined }), true))
  check('clean workflow pack roundtrip', () => {
    persistContextPack(root, 'fresh-pack', { ...pack, memoryProjection: clean })
    const restored = restoreContextPack(root, 'fresh-pack')
    assert.equal(restored.memoryProjection, clean)
    assert.equal(old([receipt(3)], restored), false)
  })
  check('adding the new pack marker to old bytes is not sufficient', () => {
    const obsolete = persistContextPack(root, 'mutated-pack', pack)
    fs.writeFileSync(contextPackPath(root, 'mutated-pack'), JSON.stringify({ ...obsolete, memoryProjection: clean }))
    assert.throws(() => restoreContextPack(root, 'mutated-pack'))
  })
  check('future version rejected', () => {
    persistContextPack(root, 'unknown-pack', { ...pack, memoryProjection: 'unknown' })
    assert.throws(() => restoreContextPack(root, 'unknown-pack'))
  })
  const cursor = { protocol: 'responses', providerId: 'notebook', model: 'field', keyId: 'slot',
    connectionIdentity: { generationId: 'generation-a', revision: 2 }, generation: 1,
    userMessageId: 'input', responseId: 'response', updatedAt: 100, memoryProjection: clean }
  const event = (overrides = {}, seq = 5) => ({ seq, event: { kind: 'meta', meta: { id: 'notebook-task',
    responsesContext: { ...cursor, ...overrides } } } })
  const eligible = (events, overrides) => memoryFreeResponseChain(events, { ...cursor, ...overrides }, 3, 7,
    { requireAudit: true, sessionId: 'notebook-task' })
  check('ordinary legacy cursor', () => assert.equal(eligible([receipt(4, plain)], { memoryProjection: legacy }), true))
  check('old workflow cursor', () => assert.equal(eligible([receipt(4)], { memoryProjection: legacy }), false))
  check('workflow under legacy chain', () => assert.equal(eligible([receipt(1), receipt(4, plain, 'server_reference')],
    { memoryProjection: legacy, generation: 2 }), false))
  check('new cursor with recorded identity', () => assert.equal(eligible([receipt(4), event()]), true))
  check('new marker alone cannot bless an old cursor', () => assert.equal(eligible([receipt(4), event({ memoryProjection: legacy })]), false))
  check('direct recall overrides even a new marker', () => assert.equal(eligible([receipt(4, [...workflow, 'memory_context']), event()]), false))
  check('gap in a new chain', () => assert.equal(eligible([receipt(4, workflow, 'server_reference'), event({ generation: 2 })],
    { generation: 2 }), false))
  check('unrecognized cursor marker', () => assert.equal(eligible([receipt(4), event()], { memoryProjection: 'unchecked' }), false))
  check('old pack with no durable audit cannot establish provenance', () =>
    assert.equal(old([], pack, { requireAudit: true }), true))
  check('old durable cursor with no receipt', () => assert.equal(eligible([], { memoryProjection: legacy }), false))
  check('marker for a different response', () => assert.equal(eligible([receipt(4), event({ responseId: 'other' })]), false))
  check('marker for a different account', () => assert.equal(eligible([receipt(4), event({ keyId: 'different' })]), false))
  check('marker for a different connection revision', () => assert.equal(eligible([receipt(4),
    event({ connectionIdentity: { ...cursor.connectionIdentity, revision: 1 } })]), false))
  check('marker for another session', () => {
    const foreign = event()
    foreign.event.meta.id = 'different-task'
    assert.equal(eligible([receipt(4), foreign]), false)
  })
  const earlier = { responseId: 'prior', userMessageId: 'older', updatedAt: 90 }
  const later = [receipt(4, workflow, 'server_reference'), event({ generation: 2 })]
  check('legacy workflow parent cannot be upgraded by a later marker', () => assert.equal(eligible([
    receipt(1), event({ ...earlier, memoryProjection: legacy }, 2), ...later], { generation: 2 }), false))
  check('verified generations can continue together', () => assert.equal(eligible([
    receipt(1), event(earlier, 2), ...later], { generation: 2 }), true))
  return checks
}
