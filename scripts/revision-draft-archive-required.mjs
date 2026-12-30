// node scripts/revision-draft-archive-required.mjs [new-report.json]
// Use the actual writer, replacement operation and in-memory archive. Synthetic data only.
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { createRequire, Module } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import initSqlJs from 'sql.js'
import 'tsx/cjs'

const root = mkdtempSync(join(tmpdir(), 'eg-revision-archive-'))
const require = createRequire(import.meta.url)
const load = Module._load
Module._load = function (name, ...args) {
  if (name === 'electron') return { app: { getPath: () => root } }
  return load.call(this, name, ...args)
}
const { TranscriptWriter, safeRevisionText } = require('../src/main/transcript.ts')
const { archiveConversationLedgerEntries: archive, selectRevertedRevisionText: read,
  interruptedRevisionBase, verifyConversationLedgerArchive: verify } = require('../src/main/task/conversation-ledger-store.ts')
Module._load = load
const SQL = await initSqlJs()
const db = new SQL.Database()
const id = { sdkSessionId: 'local', currentSessionId: 'session', projectId: 'one', sourceCwd: root,
  model: 'stub', providerId: 'offline', createdAt: 1000 }
const writer = new TranscriptWriter(id.sdkSessionId)
const checks = []
const test = (label, actual, expected) => {
  assert.deepEqual(actual, expected, label)
  checks.push(label)
}
function original(key) {
  writer.next({ kind: 'user-message', messageId: key, text: 'question-' + key })
  writer.next({ kind: 'assistant-message', blocks: [{ type: 'text', text: 'answer-' + key }] })
  writer.next({ kind: 'checkpoint', scope: 'chat', messageId: 'chat:' + key, userMessageId: key })
}
const save = (reason = 'checkpoint_restore') => archive(db, id, writer.readAll(), reason)
function edit(key, replacement, text) {
  const checkpoint = 'chat:' + key
  const revert = writer.captureChatRevision(checkpoint, replacement)
  const restore = { kind: 'checkpoint-restore', mode: 'chat', filesChanged: [], messageId: checkpoint }
  assert(writer.restore(checkpoint, restore).plan.ok)
  writer.next({ kind: 'user-message', messageId: replacement, text })
  writer.next({ kind: 'hook-event', event: 'conversation-ledger-replay' })
  save()
  return () => {
    assert(revert())
    assert(!revert())
    writer.next({ ...restore, messageId: 'chat:' + replacement, revertedRevision: true })
    save()
  }
}
original('a')
original('b')
save('initial')
const lookup = (key = 'b', identity = id, cur = writer.readAll()) => read(db, identity, cur, 'chat:' + key)
test('no marker', lookup(), null)
const revert = edit('b', 'failed', '改稿一\n保留第二行')
test('in progress', lookup(), null)
revert()
const current = writer.readAll()
const snapshot = verify(db)
test('exact text and line breaks', lookup(), '改稿一\n保留第二行')
test('different question', lookup('a'), null)
test('missing question', lookup('z'), null)
test('different current session', lookup('b', { ...id, currentSessionId: 'other' }), null)
test('different SDK session', lookup('b', { ...id, sdkSessionId: 'other' }), null)
assert.throws(() => lookup('b', { ...id, projectId: 'other' }), /ownership/)
checks.push('different project')
test('missing tail', lookup('b', id, current.slice(0, -1)), null)
const fake = structuredClone(current)
fake.at(-1).event.messageId = 'chat:other'
test('edited marker', lookup('b', id, fake), null)
test('read does not mutate archive', verify(db), snapshot)
test('read does not mutate transcript', writer.readAll(), current)
function damaged(label, sql) {
  db.run('SAVEPOINT damage')
  try {
    db.run(sql)
    assert.equal(db.getRowsModified(), 1)
    let result
    try { result = lookup() } catch (err) {
      assert.match(err.message, /Conversation Ledger/)
      result = null
    }
    test(label, result, null)
  } finally {
    db.run('ROLLBACK TO damage')
    db.run('RELEASE damage')
  }
}
damaged('corrupt archived text', "UPDATE conversation_ledger_events SET payload = '{}' WHERE generation = 2 AND kind = 'user-message' AND seq > 3")
damaged('missing marker generation link', "UPDATE conversation_ledger_generations SET supersedes_generation = 1 WHERE generation = 3")
damaged('not an edit', "UPDATE conversation_ledger_generations SET rewrite_reason = 'source_rewrite' WHERE generation = 2")
damaged('damaged archive head', "UPDATE conversation_ledger_generations SET archive_head_digest = 'wrong' WHERE generation = 2")
damaged('damaged marker head', "UPDATE conversation_ledger_generations SET archive_head_digest = 'wrong' WHERE generation = 3")
damaged('different original version', "UPDATE conversation_ledger_generations SET ledger_head_digest = 'wrong' WHERE generation = 1")
const user = { kind: 'user-message', messageId: 'u', text: 'replacement' }
const text = (...events) => safeRevisionText(events.map((event, i) => ({ seq: i + 1, event })), 'chat:u', 3)
for (const kind of ['tool-start', 'tool-result', 'permission-request', 'permission-resolved',
  'turn-result', 'subagent-result', 'task-dag-update', 'checkpoint-restore']) test(kind, text(user, { kind }), null)
test('tool block', text(user, { kind: 'assistant-message', blocks: [{ type: 'tool_use' }] }), null)
test('other hook', text(user, { kind: 'hook-event', event: 'other' }), null)
test('two inputs', text(user, user), null)
test('wrong input id', text({ ...user, messageId: 'v' }), null)
test('attachment', text({ ...user, attachments: [{}] }), null)
test('past marker', text(user, { kind: 'status' }, { kind: 'status' }), null)
edit('b', 'second', '第二次')()
test('most recent failed rewrite', lookup(), '第二次')
original('c')
save('append')
edit('c', 'third', '另一条')()
test('later rollback keeps older marker identity', lookup(), '第二次')
test('later question', lookup('c'), '另一条')
edit('c', 'same', 'question-c')()
test('regenerate same question', lookup('c'), null)
edit('b', 'success', 'accepted')
writer.next({ kind: 'assistant-message', blocks: [{ type: 'text', text: 'success' }] })
writer.next({ kind: 'checkpoint', scope: 'chat', messageId: 'chat:success', userMessageId: 'success' })
save('append')
test('consumed checkpoint', lookup(), null)
test('new checkpoint', lookup('success'), null)
test('stale old transcript cannot resurrect a draft', lookup('b', id, current), null)
function crashCase(name, { extra, ordinary, incoming = {}, late, wrongOwner } = {}) {
  const identity = { ...id, sdkSessionId: 'cut-' + name }
  const tx = new TranscriptWriter(identity.sdkSessionId)
  tx.next({ kind: 'status', status: 'idle' })
  tx.next({ kind: 'user-message', messageId: 'base', text: 'Original' })
  tx.next({ kind: 'assistant-message', blocks: [{ type: 'text', text: 'Original reply' }] })
  tx.next({ kind: 'checkpoint', messageId: 'chat:base', userMessageId: 'base', scope: 'chat' })
  const previousHead = archive(db, identity, tx.readAll(), 'initial').ledgerHeadDigest
  const pendingRevision = { previousHead, messageId: 'new', sessionId: id.currentSessionId, ...incoming }
  tx.restore('chat:base', { kind: 'checkpoint-restore', messageId: 'chat:base', mode: 'chat', filesChanged: [],
    ...(!ordinary && { pendingRevision }) })
  tx.next({ kind: 'user-message', messageId: 'new', text: 'Try again' })
  tx.next({ kind: 'status', status: 'running' })
  if (extra) tx.next(extra)
  const head = archive(db, identity, tx.readAll(), 'checkpoint_restore').ledgerHeadDigest
  const prior = interruptedRevisionBase(db, identity, head)
  assert(prior)
  if (late) tx.next({ kind: 'turn-result', isError: false })
  const resume = new TranscriptWriter(identity.sdkSessionId)
  const unchanged = resume.readAll()
  const accepted = resume.restoreInterruptedRevision(wrongOwner ? 'other' : identity.currentSessionId, head, prior)
  if (name !== 'recover') {
    test('reject interrupted edit / ' + name, accepted, false)
    test('kept transcript / ' + name, resume.readAll(), unchanged)
    return
  }
  test('recovered interrupted edit', accepted, true)
  const restored = resume.readAll()
  test('interrupted original', restored.slice(0, -1), prior)
  test('one atomic marker', restored.at(-1).event.interruptedRevision, true)
  test('monotonic cursor', restored.at(-1).seq > unchanged.at(-1).seq, true)
  archive(db, identity, restored, 'checkpoint_restore')
  test('crash draft', read(db, identity, restored, 'chat:base'), 'Try again')
  test('second restart is idempotent', resume.restoreInterruptedRevision(id.currentSessionId, head, prior), false)
}
crashCase('recover')
crashCase('rewind', { ordinary: true })
crashCase('other', { wrongOwner: true })
crashCase('wrong-previous', { incoming: { previousHead: 'wrong' } })
crashCase('wrong-msg', { incoming: { messageId: 'other' } })
crashCase('after-read', { late: true })
for (const kind of ['tool-start', 'tool-result', 'permission-request', 'turn-result', 'task-dag-update']) {
  crashCase(kind, { extra: { kind, request: { requestId: 'test' } } })
}
test('verified after all reads', verify(db).valid, true)
db.close()
if (process.argv[2]) writeFileSync(process.argv[2], JSON.stringify({ checks }, null, 2) + '\n', { flag: 'wx' })
console.log('revision draft archive:', checks.length, 'passed')
