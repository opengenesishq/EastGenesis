'use strict'
// Module-level negative controls, separate from the frozen 18-request comparison.
const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
module.exports = function controls(recover) {
  const checks = []
  const check = (name, fn) => {
    try { fn(); checks.push({ name, ok: true }) }
    catch (error) { checks.push({ name, ok: false, detail: error.message.slice(0, 150) }) }
  }
  const row = (...events) => events.flat().map((event, n) => ({ seq: n + 1, event }))
  const user = (text, messageId = 'same', fields = {}) => ({ kind: 'user-message', messageId, text, ...fields })
  const answer = text => ({ kind: 'assistant-message', blocks: [{ type: 'text', text }] })
  const result = (subtype = 'success') => ({ kind: 'turn-result', messageId: 'same', isError: subtype !== 'success', subtype })
  const observe = { kind: 'hook-event', event: 'local-telemetry', detail: 'never-project-this-observation' }
  const noise = Array(1024).fill(observe)
  const call = { kind: 'assistant-message', blocks: [{ type: 'tool_use', id: 'file7', name: 'inspect', input: { path: 'note.md' } }] }
  const tool = { kind: 'tool-result', toolUseId: 'file7', content: 'raw-tool-observation', isError: false }
  const previous = [user('morning allotment'), answer('still provisional'), result()]
  const recent = [user('afternoon correction'), answer('updated slot'), result()]
  const current = user('fresh question')
  const data = (...events) => recover({}, row(...events), 'same', false)
  const text = (...events) => data(...events).replay?.text || ''
  const required = (value, expected) => expected.forEach(literal => assert.ok(value.includes(literal), 'missing ' + literal))
  const absent = (value, expected) => expected.forEach(literal => assert.ok(!value.includes(literal), 'unexpected ' + literal))
  check('empty history', () => assert.equal(data(current).replay, null))
  check('same ID, historical originals survive', () => {
    const value = text(previous, noise, recent, current)
    required(value, ['morning allotment', 'afternoon correction'])
    absent(value, ['fresh question', observe.detail])
  })
  check('cursor retry excludes only live inputs', () => {
    const { replay } = recover({}, row(previous, noise, recent, current, call, tool), 'same', true)
    required(replay.text, ['morning allotment', 'afternoon correction'])
    absent(replay.text, ['fresh question', 'file7', tool.content])
  })
  check('partial answer after interruption is not a final answer', () => {
    const value = text(user('stop here'), noise, answer('not a committed result'), result('interrupted'), current)
    required(value, ['stop here', 'turn_status: interrupted'])
    absent(value, ['not a committed result'])
  })
  check('failed partial answer is hidden', () => {
    const value = text(user('failed attempt'), noise, answer('still streaming'), result('error'), recent, current)
    required(value, ['failed attempt', 'turn_status: incomplete', 'afternoon correction'])
    absent(value, ['still streaming'])
  })
  check('local-only messages remain local', () => {
    const value = text(previous, { ...user('private prompt'), localOnly: true }, noise,
      { ...answer('private answer'), localOnly: true }, { ...result(), localOnly: true }, current)
    required(value, ['morning allotment'])
    absent(value, ['private prompt', 'private answer'])
  })
  check('cancelled draft and successful retry share an ID', () => {
    const value = text(user('unsent draft'), noise, result('routing-blocked'), recent, current)
    required(value, ['afternoon correction'])
    absent(value, ['unsent draft'])
  })
  check('tool pair restored as digest without output bytes', () => {
    const value = text(user('inspect prior work'), call, noise, tool, result(), current)
    required(value, ['inspect prior work', '[assistant tool_call id=file7 name=inspect]', '[tool_result id=file7',
      createHash('sha256').update(tool.content).digest('hex')])
    absent(value, [tool.content])
  })
  check('permission and tool evidence precede a routing error', () => {
    const value = text(user('check work'), { kind: 'tool-start', toolUseId: 'file7', name: 'inspect' },
      { kind: 'permission-request', request: { requestId: 'p82', toolName: 'inspect' } },
      noise, { kind: 'permission-resolved', requestId: 'p82', behavior: 'deny' }, result('routing-blocked'), current)
    required(value, ['check work', '[permission_request id=p82]', '[permission request=p82] deny'])
  })
  check('attachments carry references, not payloads', () => {
    const picture = { hash: 'e'.repeat(64), mime: 'image/png', bytes: 7643221 }
    Object.defineProperty(picture, 'data', { get() { throw Error('image bytes accessed') }, enumerable: true })
    const value = text(user('see the mark', 'same', { attachments: [picture] }), result(), noise, current)
    required(value, ['see the mark', picture.hash + ':image/png:7643221'])
  })
  check('checkpoint and compression events remain visible', () => {
    const value = text(previous, { kind: 'checkpoint', messageId: 'note-51' },
      { kind: 'checkpoint-restore', mode: 'files', messageId: 'note-51' },
      { kind: 'hook-event', event: 'context-compressed', detail: 'compressed-note47' }, noise, recent, current)
    required(value, ['[checkpoint] note-51', '[checkpoint_restore mode=files] note-51', 'compressed-note47'])
  })
  check('exactly 1000 significant events', () => {
    const { history, replay } = data(Array.from({ length: 333 }, () => previous).flat(), noise, current)
    assert.equal(history.length, 1000)
    assert.equal(replay.text.split('morning allotment').length - 1, 333)
    assert.equal(replay.omissions, undefined)
  })
  check('semantic overflow discards partial first turn and warns', () => {
    const { history, replay } = data([user('detached question'), answer('orphan answer'), result()],
      Array.from({ length: 332 }, () => previous).flat(), [user('rare ending'), result()], current)
    assert.ok(history.length <= 1000)
    assert.equal(history[0].event.kind, 'user-message')
    required(replay.text, ['rare ending', 'Incomplete history'])
    absent(replay.text, ['detached question', 'orphan answer'])
    assert.ok(replay.omissions)
  })
  check('single oversized prior turn cannot leave an orphan reply', () => {
    const { history, replay } = data(user('very long turn'), Array(1001).fill(answer('orphan segment')), result(), current)
    assert.ok(history.length <= 1000)
    required(replay.text, ['Incomplete history'])
    absent(replay.text, ['orphan segment', 'fresh question'])
  })
  check('original character limits remain active', () => {
    const value = text(user('A'.repeat(4010) + 'excess suffix'), result(), noise, current)
    required(value, ['[truncated]', 'Incomplete history'])
    absent(value, ['excess suffix'])
  })
  check('large observer history requires no access to nested data', () => {
    const inert = { kind: 'meta' }
    Object.defineProperty(inert, 'meta', { get() { throw Error('unneeded metadata read') }, enumerable: true })
    const records = row(previous, Array(100000).fill(inert), current)
    const { history, replay } = recover({}, records, 'same', false)
    assert.ok(history.length <= 1000)
    required(replay.text, ['morning allotment'])
    assert.equal(records.length, 100004)
  })
  check('cross-engine validation cannot be bypassed by filtering', () => {
    const meta = { engine: 'openai', runtimeContinuation: { fromEngine: 'anthropic', toEngine: 'openai', state: 'committed',
      createdAt: 1, providerId: 'local', model: 'local', boundarySeq: 1027, contextDigest: 'sha256:' + 'a'.repeat(64) } }
    assert.throws(() => recover(meta, row(previous, noise, current), 'same', false))
  })
  // Separate valid-identity controls. The malformed record above must remain
  // rejected too, but cannot prove preservation of the 900-event boundary.
  const continuation = { schemaVersion: 1, id: 'harbor-transition', fromEngine: 'anthropic', toEngine: 'openai',
    state: 'committed', createdAt: 1, providerId: 'local', model: 'local' }
  check('well-formed transfer still enforces the raw boundary', () => {
    const entries = row(previous, noise, current)
    const meta = { engine: 'openai', runtimeContinuation: { ...continuation, boundarySeq: 1027,
      contextDigest: 'sha256:' + 'b'.repeat(64) } }
    assert.throws(() => recover(meta, entries, 'same', false),
      error => error.name === 'ModelContextHandoffError' && error.message.includes('超出完整重放范围'))
  })
  check('verified transfer preserves exact prefix and later events', () => {
    const { prepareRuntimeContinuationContext } = require('../../src/main/session-runtime-continuation-context')
    const entries = row(previous, noise, recent, current)
    const meta = { engine: 'openai', runtimeContinuation: { ...continuation, boundarySeq: 3,
      ...prepareRuntimeContinuationContext(entries.slice(0, 3)) } }
    const { history, replay } = recover(meta, entries, 'same', false)
    assert.equal(history.length, entries.length)
    required(replay.text, ['morning allotment', 'afternoon correction'])
    absent(replay.text, ['fresh question', observe.detail])
  })
  check('retry locates the live turn before cutting a dense event tail', () => {
    const { replay } = recover({}, row(previous, recent, current, noise, call, tool), 'same', true)
    required(replay.text, ['morning allotment', 'afternoon correction'])
    absent(replay.text, ['fresh question', 'file7', tool.content])
  })
  return checks
}
