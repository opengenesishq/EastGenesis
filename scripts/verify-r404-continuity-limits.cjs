'use strict'

// Pure serialization. No provider, model, attachment reads, or app imports.
require('tsx/cjs')
const { buildPortableConversationReplay } = require('../src/main/conversation-ledger-replay.ts')
const checks = []
const user = text => ({ kind: 'user-message', text })
const assistant = text => ({ kind: 'assistant-message', blocks: [{ type: 'text', text }] })
const question = user('w'.repeat(3993)) // 4,000 including the role prefix
const answer = n => assistant('a'.repeat(n - '[assistant]\n'.length))
const entry = (event, i) => ({ seq: i + 1, event })
const warning = /incomplete history/i

function test(name, events, predicate) {
  const replay = buildPortableConversationReplay(events.map(entry))
  const { text, omissions } = replay
  // The three-line neutral header is outside the bounded historical content.
  const body = text.split('\n\n').slice(3).join('\n\n')
  const valid = text === text.toWellFormed() && text.length === replay.characters
  const expectedWarning = Boolean(omissions)
  const ok = Boolean(valid && warning.test(text) === expectedWarning && predicate(body, replay))
  checks.push({ name, ok, length: body.length, omissions, valid })
}

test('exact 16000 with unit separators', [question, answer(3997), answer(4000), answer(4000)],
  (body, replay) => body.length === 16000 && !replay.omissions)
test('16001 omits a whole earlier unit', [question, answer(3998), answer(4000), answer(4000)],
  (body, replay) => body.startsWith('[user]') && body.length <= 16000 && replay.omissions?.units === 1)
test('exact 48000 with turn separators', [user('a'.repeat(3971)), ...Array(11).fill(question)],
  (body, replay) => body.length === 48000 && !replay.omissions)
test('48001 omits the oldest turn', [user('a'.repeat(3972)), ...Array(11).fill(question)],
  (body, replay) => !body.includes('aaaaa') && body.length <= 48000 && replay.omissions?.turns === 1)
test('preserve a complete supplementary character at the boundary', [user('a'.repeat(3998) + '🌿')],
  (body, replay) => body.endsWith('🌿') && !replay.omissions)
test('do not split a supplementary character across the user boundary', [user('a'.repeat(3999) + '🌿')],
  (body, replay) => !body.includes('🌿') && replay.omissions?.clippedUserSeqs[0] === 1)
test('mark clipped assistant units, including split emoji', [user('lookup'), assistant('x'.repeat(3999) + '🪶')],
  (body, replay) => body.endsWith('[truncated]') && replay.omissions?.units === 1)
test('a literal marker is not a truncation signal', [user('lookup'), assistant('A literal example\n[truncated]')],
  (body, replay) => body.endsWith('[truncated]') && !replay.omissions)
const tool = { kind: 'assistant-message', blocks: [{ type: 'tool_use', id: 'observed', name: 'read_file',
  input: { path: 'x'.repeat(2800) } }] }
const result = { kind: 'tool-result', toolUseId: 'observed', content: 'PRIVATE_BYTES', isError: false }
test('signal truncated arguments and keep the observed result paired', [user('lookup'), tool, result],
  (body, replay) => body.includes('tool_call id=observed') && body.includes('tool_result id=observed') &&
    !body.includes('PRIVATE_BYTES') && replay.omissions?.units === 1)
test('do not count an omitted clipped tool pair twice', [question, tool, result, answer(4000), answer(4000), answer(3997)],
  (body, replay) => !body.includes('observed') && body.length === 16000 && replay.omissions?.units === 1)
test('signal an overlong historical compression notice', [{ kind: 'hook-event', event: 'context-compressed', detail: 'n'.repeat(1001) }],
  (body, replay) => body.endsWith('[truncated]') && replay.omissions?.units === 1)
test('oversized standalone routing metadata cannot bypass the first-unit bound',
  [{ kind: 'routing', providerId: 'offline', model: 'fixture', reason: 'x'.repeat(18_000) }],
  (body, replay) => body.length <= 16_000 && replay.omissions?.units === 1)
test('oversized attachment metadata cannot bypass the first-unit bound',
  [{ ...user('Keep this question.'), attachments: [{ id: 'z'.repeat(17_000), mime: 'text/plain', bytes: 1 }] }],
  (body, replay) => body.includes('Keep this question.') && body.length <= 16_000 && replay.attachmentCount === 1 &&
    replay.omissions?.units === 1)
const failed = checks.filter(check => !check.ok).map(check => check.name)
console.log(JSON.stringify({ suite: 'r404-continuity-limits', groups: checks.length, failed, checks }, null, 2))
if (failed.length) process.exitCode = 1
