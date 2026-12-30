'use strict'
const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')

// Direct checks for a replay whose active turn was retained, cut off for a
// stateless cursor retry, or followed by a tool exchange. No stored fixtures.
module.exports = function replayIdentities() {
  const { runtimeConversationReplay } = require('../../src/main/session-runtime-continuation-context')
  const { buildPortableConversationReplay } = require('../../src/main/conversation-ledger-replay')
  const hash = text => createHash('sha256').update(text).digest('hex')
  const meta = { engine: 'openai' }
  const user = (text, messageId = 'retry') => ({ kind: 'user-message', messageId, text })
  const answer = text => ({ kind: 'assistant-message', blocks: [{ type: 'text', text }] })
  const done = { kind: 'turn-result', isError: false }
  const tool = id => [
    { kind: 'assistant-message', blocks: [{ type: 'tool_use', id, name: 'read_file', input: { path: 'letter.txt' } }] },
    { kind: 'tool-start', toolUseId: id, name: 'read_file' },
    { kind: 'tool-result', toolUseId: id, isError: false, content: 'Raw statement ' + id }
  ]
  const input = 'Retain the previous edition. Do not distribute.'
  const current = 'Continue reviewing.'
  const previous = [user(input), answer('Archived.'), done]
  const rows = events => events.map((event, i) => ({
    seq: (i + 1) * 7, event, digest: 'sha256:' + hash(JSON.stringify([i, event]))
  }))
  const checks = []
  function check(name, run) {
    try { run(); checks.push({ name, ok: true }) }
    catch (error) { checks.push({ name, ok: false, detail: String(error.message).slice(0, 240) }) }
  }
  function replay(events, exact, id = 'retry') {
    const ledger = rows(events)
    const original = structuredClone(ledger)
    const seen = []
    const body = runtimeConversationReplay(meta, ledger, id, value => seen.push(value))
    assert.deepEqual(ledger, original)
    assert.deepEqual(seen, exact.map(i => ledger[i].digest))
    assert.deepEqual(runtimeConversationReplay(meta, ledger, id), body)
    return body
  }
  const copies = (text, value) => text.split(value).length - 1
  check('prior same ID, active present', () => {
    const body = replay([...previous, user(current)], [0]).text
    assert.equal(copies(body, input), 1)
    assert.ok(body.includes('Archived.') && !body.includes(current))
  })
  check('prior same ID, cursor prefix only', () => {
    assert.equal(copies(replay(previous, [0]).text, input), 1)
  })
  check('multiple identical completed texts and current', () => {
    assert.equal(copies(replay([...previous, ...previous, user(input)], [0, 3]).text, input), 2)
  })
  check('different completed texts and active', () => {
    const body = replay([...previous, user('先只保存为草案。'), answer('已知悉。'), done, user(current)], [0, 3]).text
    assert.ok(body.indexOf(input) < body.indexOf('先只保存为草案。') && !body.includes(current))
  })
  check('completed reply after active was sliced off', () => {
    const body = replay([...previous, user('More notes.', 'other'), answer('Received.'), done], [0, 3]).text
    assert.ok(body.includes(input) && body.includes('More notes.'))
  })
  check('current ID unmatched in supplied tail', () => {
    assert.ok(replay([...previous, user('A later task.', 'other')], [0, 3]).text.includes('A later task.'))
  })
  check('fresh current ID', () => {
    assert.ok(!replay([...previous, user(current, 'new')], [0], 'new').text.includes(current))
  })
  check('current only', () => assert.equal(replay([user(current)], []), null))
  check('assistant repeats the active user literal', () => {
    const body = replay([user(input), answer(current), done, user(current)], [0]).text
    assert.ok(body.includes('[assistant]\n' + current) && copies(body, current) === 1)
  })
  check('both completed and active tool receipts remain paired', () => {
    const body = replay([user(input), ...tool('old'), answer('Done.'), done, user(current), ...tool('new')], [0]).text
    for (const id of ['old', 'new']) {
      const raw = 'Raw statement ' + id
      const call = '[assistant tool_call id=' + id + ' name=read_file]'
      const result = '[tool_result id=' + id + ' error=false content_omitted=true chars=' + raw.length + ' sha256=' + hash(raw) + ']'
      assert.ok(copies(body, call) === 1 && copies(body, result) === 1 && body.indexOf(call) < body.indexOf(result))
      assert.ok(!body.includes(raw))
    }
    assert.ok(!body.includes(current))
  })
  check('local-only exchange remains hidden', () => {
    const local = [user('Local note.'), answer('Local reply.'), done].map(e => ({ ...e, localOnly: true }))
    const body = replay([...previous, ...local, user(current)], [0]).text
    assert.doesNotMatch(body, /Local note|Local reply/)
  })
  check('interrupted turn has no false final answer', () => {
    for (const [subtype, state] of [['interrupted', 'interrupted'], ['error', 'incomplete']]) {
      const incomplete = [...previous, user('Additional question.'), answer('Unfinished.'),
        { kind: 'turn-result', isError: true, subtype }]
      const annotated = 'Additional question.\n[turn_status: ' + state + ', no final answer]'
      const body = replay([...incomplete, user(current)], [0]).text
      assert.ok(body.includes(annotated) && !body.includes('Unfinished.'))
      // Exactly the same text can be a later user's own quotation. Only
      // the authored occurrence, never the generated status, proves origin.
      const quoted = replay([...incomplete, user(annotated), answer('Read the note.'), done, user(current)], [0, 6])
      assert.equal(copies(quoted.text, annotated), 2)
    }
  })
  check('clipped old user is never attested as exact', () => {
    const body = replay([user('q'.repeat(4001)), answer('Received.'), done, user(current)], [])
    assert.deepEqual(body.omissions.clippedUserSeqs, [7])
    assert.ok(body.text.includes('[truncated]'))
  })
  check('same IDs do not relax the history budget', () => {
    const events = Array.from({ length: 23 }, (_, i) => [user('Note ' + i + ' ' + 'z'.repeat(3200)), answer('OK'), done]).flat()
    const ledger = rows([...events, user(current)])
    const exact = []
    const body = runtimeConversationReplay(meta, ledger, 'retry', digest => exact.push(digest))
    assert.ok(body.omissions.turns > 0 && exact.length > 0 && body.omissions.turns + exact.length === 23)
    assert.deepEqual(exact, ledger.filter(r => r.event.kind === 'user-message').slice(body.omissions.turns, -1).map(r => r.digest))
    assert.ok(body.text.includes('Note 22 ') && !body.text.includes('Note 0 ') && !body.text.includes(current))
  })
  check('no active ID means no exclusion', () => {
    assert.equal(copies(runtimeConversationReplay(meta, rows(previous)).text, input), 1)
  })
  check('older caller still uses unqualified ID', () => {
    const text = buildPortableConversationReplay(rows([...previous, user(current)]), 'retry').text
    assert.ok(text.includes('Archived.') && !text.includes(input) && !text.includes(current))
  })
  check('unsequenced unique current ID', () => {
    const events = [...previous, user(current, 'new')].map(event => ({ event }))
    const text = runtimeConversationReplay(meta, events, 'new').text
    assert.ok(text.includes(input) && !text.includes(current))
  })
  return checks
}
