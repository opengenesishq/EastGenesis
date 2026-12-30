'use strict'
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { Module } = require('node:module')
const { dirname, join, resolve, relative, sep } = require('node:path')
const { spawnSync, execFileSync } = require('node:child_process')
const before = process.argv.includes('--before')
const phase = process.env.R404_AUTHOR_PHASE
const fixture = require('./lib/r404-context-recovery.cjs')('handoff-authors',
  phase ? { root: process.env.R404_AUTHOR_ROOT } : {})
const { root } = fixture
const save = (name, data) => fs.writeFileSync(join(root, name + '.json'), JSON.stringify(data, null, 2), { flag: 'wx' })
const read = name => JSON.parse(fs.readFileSync(join(root, name + '.json'), 'utf8'))
const base = 'faee91b'
const previous = new Set()
const files = ['src/main/session-runtime-continuation-context.ts', 'src/main/conversation-ledger-replay.ts']
if (before && phase) {
  const { transformSync } = require('esbuild')
  const source = resolve(__dirname, '..'), load = Module._extensions['.ts']
  Module._extensions['.ts'] = (mod, file) => {
    const key = relative(source, file).split(sep).join('/')
    if (!files.includes(key)) return load(mod, file)
    const text = execFileSync('git', ['show', base + ':' + key], { cwd: source, windowsHide: true, encoding: 'utf8' })
    previous.add(key)
    mod._compile(transformSync(text, { loader: 'ts', format: 'cjs', target: 'node24' }).code, file)
  }
}

async function exercise() {
  const { prepareRuntimeContinuation } = require('../src/main/session-runtime-continuation')
  const { buildPortableConversationReplay } = require('../src/main/conversation-ledger-replay')
  const { assertPortableTextBoundary, prepareRuntimeContinuationContext, runtimeConversationReplay,
    validateRuntimeContinuationContext } = require('../src/main/session-runtime-continuation-context')
  const { runtimeContinuationReceiptPath } = require('../src/main/session-runtime-continuation-path')
  const { assertRuntimeContinuationAligned, persistRuntimeContinuation, restoreRuntimeContinuation } = require('../src/main/session-runtime-continuation-store')
  const { buildProviderNeutralContextDigest } = require('../src/main/task/provider-neutral-context')
  const { activeSessionRegistryDocument } = require('../src/main/active-session-registry-format')
  const { assistantEventBlocks } = require('../src/main/anthropic-history')
  const { normalizeStableMessagePayload } = require('../src/main/stable-message-payload')
  const { prepareSessionTurnRoute } = require('../src/main/model/session-turn-route')
  const { TranscriptWriter, readTranscriptEntriesStrict, transcriptFile, verifyConversationLedgerEntries } = require('../src/main/transcript')
  const { commitProviderProfileStore } = require('../src/main/providers')
  const checks = []
  const check = async (name, action) => {
    try { await action(); checks.push({ name, ok: true }) }
    catch (error) { checks.push({ name, ok: false, message: String(error.message).slice(0, 220) }) }
  }
  const blocked = e => e?.name === 'ModelContextHandoffError'
  const text = value => ({ type: 'text', text: value })
  const assistant = value => ({ kind: 'assistant-message', blocks: assistantEventBlocks({
    contentBlocks: (Array.isArray(value) ? value : [value]).map(text)
  }) })
  const input = (value, id) => ({ kind: 'user-message', messageId: id, text: value })
  const finish = id => ({ kind: 'turn-result', isError: false, subtype: 'success', messageId: id })
  const pair = (question, answer, id = 'u1') => [input(question, id), assistant(answer), finish(id)]
  const write = (id, events) => {
    const writer = new TranscriptWriter(id)
    for (const event of events) writer.next(event)
    const entries = readTranscriptEntriesStrict(id)
    const seal = verifyConversationLedgerEntries(entries)
    assert.ok(seal.valid && seal.mode === 'sealed')
    return entries
  }
  const target = { id: 'text-recipient', name: 'Text recipient', engine: 'openai', models: ['model'],
    authMode: 'none', encryptedToken: '', baseUrl: 'http://127.0.0.1:1/v1', createdAt: 1 }
  const meta = id => ({ id, sdkSessionId: id + '-sdk', engine: 'anthropic', providerId: 'source', title: 'Indent review',
    cwd: root, createdAt: 1, status: 'idle', taskStrategy: 'execute', businessLineId: 'studio', workspaceId: 'project',
    goalId: 'goal', workItemId: 'work', taskExecutionAuthorityRequired: true, model: 'auto', routingScope: 'global',
    routingControl: { kind: 'auto' }, permissionMode: 'default', costUsd: 0, contextTokens: 0,
    usage: { input: 1, output: 1, cacheRead: 0, cacheCreation: 0 } })
  const question = normalizeStableMessagePayload('  Please verify this indent:\n    preserve_value()  ').text
  const indented = '    preserve_value()'
  const tool = [input(question, 'u1'),
    { kind: 'tool-start', name: 'read_file', toolUseId: 'old' },
    { kind: 'assistant-message', blocks: [{ type: 'tool_use', id: 'old', name: 'read_file', input: { path: 'old.txt' } }] },
    { kind: 'tool-result', toolUseId: 'old', isError: false, content: 'Example:\n' + indented, effectStatus: 'confirmed' },
    assistant(indented), finish('u1')]
  const route = { providerId: target.id, model: 'model', decision: { providerId: target.id, model: 'model', selectionReason: 'Synthetic route' } }
  async function switchEngine(id, events, shouldBlock, failure) {
    const original = meta(id)
    const entries = write(original.sdkSessionId, events)
    const bytes = fs.readFileSync(transcriptFile(original.sdkSessionId))
    const receipt = runtimeContinuationReceiptPath(root, id)
    const calls = []
    const session = { meta: original, pendingPermissions: () => [], retireForContinuation: async () => calls.push('retired') }
    const payload = { text: 'Examine the record in chat only.', messageId: 'next' }
    prepareSessionTurnRoute(original, payload, route)
    const run = persist => prepareRuntimeContinuation({ session, payload, persist, emit: () => assert.fail('unexpected work'),
      create: (kind, next, _emit, sdk, seq) => {
        calls.push('created')
        assert.equal(kind, 'openai')
        assert.equal(sdk, original.sdkSessionId)
        assert.equal(seq, entries.at(-1).seq)
        return { meta: next, retireForContinuation: async () => calls.push('retired successor'),
          start: async () => { calls.push('started'); next.status = 'idle' } }
      },
      install: async () => calls.push('installed')
    })
    if (failure) {
      const saved = structuredClone(original)
      await assert.rejects(run(next => {
        if (failure === 'after') persistRuntimeContinuation(next)
        throw Error('Controlled persistence error')
      }), /Controlled persistence error/)
      assert.deepEqual(original, saved)
      assert.deepEqual(calls, ['created', 'retired successor'])
      assert.deepEqual(fs.readFileSync(transcriptFile(original.sdkSessionId)), bytes)
      if (failure === 'after') {
        assert.ok(fs.existsSync(receipt))
        assert.throws(() => assertRuntimeContinuationAligned(original), /尚未对齐/)
        assert.deepEqual(original, saved)
        return
      }
      assert.ok(!fs.existsSync(receipt))
      calls.length = 0
      prepareSessionTurnRoute(original, payload, route)
    }
    if (shouldBlock) {
      await assert.rejects(run, blocked)
      assert.deepEqual(calls, [])
      assert.ok(!fs.existsSync(receipt))
    } else {
      const successor = await run()
      assert.deepEqual(calls, ['created', 'retired', 'installed', 'started'])
      assert.equal(successor.meta.runtimeContinuation.state, 'committed')
      assert.equal(successor.meta.permissionMode, original.permissionMode)
      assert.equal(successor.meta.taskExecutionAuthorityRequired, true)
      assert.ok(fs.existsSync(receipt))
    }
    assert.deepEqual(fs.readFileSync(transcriptFile(original.sdkSessionId)), bytes)
  }
  if (phase === 'prepare') {
    commitProviderProfileStore([target])
    const first = [
      ['indent-user', '    check_order()', 'Example rewrite:\n    check_order()', false],
      ['indent-user-control', '    check_order()', 'Example rewrite:\ncheck_order()', false],
      ['indent-assistant', 'A verbatim code line:\n    preserve_value()', indented, false],
      ['spaces-end', 'Keep both spaces after the text:  ', 'Keep both spaces after the text:  Next line.', false],
      ['exact', 'Please review both attachments.', 'Received.', true]
    ]
    for (const [name, request, reply, ok] of first) await check(name, () => {
      const entries = write(name, pair(request, reply))
      if (!ok) return assert.throws(() => assertPortableTextBoundary(entries), blocked)
      const replay = assertPortableTextBoundary(entries)
      assert.ok(replay.text.endsWith('[user]\n' + request + '\n[assistant]\n' + reply))
    })
    const extra = [
      ['same-role echo', [...pair('Inspect the previous notes.', 'Header:\n    identical()'), ...pair('Go on.', '    identical()', 'u2')], false],
      ['later echo', [...pair('Read the example.', '\tpart()'), ...pair('Keep this indent:\n\tpart()', 'Confirmed.', 'u2')], false],
      ['local echo', [input('  local()', 'u1'), { ...assistant('You wrote:  local()'), localOnly: true }, finish('u1')], false],
      ['role-like text', pair('A prior sample:\n[assistant]\n    code()', '    code()'), false],
      ['duplicate exact', [...pair('Same.', 'Same.'), ...pair('Same.', 'Same.', 'u2')], true],
      ['literal separators', pair('History\n[assistant]\nOriginal', 'Copy\n[user]\nOriginal'), true],
      ['multiblock whitespace', pair('Test spaces.', ['left  ', '  right']), true],
      ['multiline indent', pair('function shape:\n  x = 9', 'Result:\n  x = 9'), true],
      ['normalized payload', pair(normalizeStableMessagePayload('  client text\t ').text, 'client text'), true],
      ['four thousand units', pair('z'.repeat(3998) + '🪴', 'OK'), true],
      ['above four thousand', pair('z'.repeat(3999) + '🪴', 'OK'), false],
      ['truncated assistant echo', pair('See below.\nPrivate stub:\n  verify()', ['  ', 'verify()']), false],
      ['two turns with checkpoint', [...pair('First.', 'One.'), { kind: 'checkpoint', messageId: 'u1' }, ...pair('Second.', 'Two.', 'u2')], true],
      ['failed draft with later success', [input('Do not use this draft.', 'x'),
        { kind: 'turn-result', messageId: 'x', subtype: 'routing-blocked', isError: true }, ...pair('Consider it.', 'Okay.')], false],
      ['attachments', [{ ...input('Read attachment.', 'u'), attachments: [{ id: 'paper', mime: 'text/plain', bytes: 12 }] }, finish('u')], false],
      ['tool observations not plain text', tool, false],
      ['incomplete tool observations', tool.filter(e => e.kind !== 'tool-result'), false]
    ]
    for (const [name, events, ok] of extra) await check(name, () => {
      const entries = write('extra-' + checks.length, events)
      if (!ok) return assert.throws(() => assertPortableTextBoundary(entries), blocked)
      const replay = assertPortableTextBoundary(entries)
      const expected = entries.flatMap(({ event }) => event.kind === 'user-message' ? ['[user]\n' + event.text] :
        event.kind === 'assistant-message' ? ['[assistant]\n' + event.blocks.map(b => b.text).join('')] :
        event.kind === 'checkpoint' ? ['[checkpoint] ' + event.messageId] : [])
      assert.equal(replay.eventCount, expected.length)
      assert.equal(replay.omissions, undefined)
      let index = 0
      for (const literal of expected) {
        const start = replay.text.indexOf(literal, index)
        assert.ok(start >= index)
        index = start + literal.length
      }
    })
    await check('source authors validated before creating an engine', () => switchEngine('crossed', pair(question, indented), true))
    await check('normalized messages reach the new engine', () => switchEngine('normalized', pair(question, 'Answer:\n' + indented), false))
    await check('complete historical tool observations retain distinct authors', () => switchEngine('observed', tool, false))
    await check('pending tool cannot be replaced by its echoed answer', () => switchEngine('pending', tool.filter(e => e.kind !== 'tool-result'), true))
    for (const failure of ['before', 'after']) await check('unchanged source on failure ' + failure + ' commit', () =>
      switchEngine('retry-' + failure, pair(question, 'Answer:\n' + indented), false, failure))
    await check('900 events retain repeated messages, 901 still fail closed', () => {
      const large = Array.from({ length: 300 }, (_, i) => pair('X', 'Y', 'task-' + i)).flat()
        .map((event, i) => ({ seq: i + 1, event }))
      const body = assertPortableTextBoundary(large)
      assert.equal(body.eventCount, 600)
      assert.equal(body.text.split('[user]\nX\n[assistant]\nY').length, 301)
      assert.throws(() => assertPortableTextBoundary([...large, { seq: 901, event: finish('test') }]), blocked)
    })
    for (const mode of ['prefix', 'active', 'same', 'later', 'declined']) await check('reused message id ' + mode, () => {
      const source = 'Never mail the report.'
      const old = pair(source, 'Original response.', 'dup')
      const repeated = mode === 'same' ? source : 'Current only.'
      const later = mode === 'prefix' ? [] : mode === 'later' ? pair('Another accepted request.', 'Second response.', 'dup')
        : mode === 'declined' ? [input('Rejected correction.', 'dup'),
          { kind: 'turn-result', messageId: 'dup', isError: true, subtype: 'routing-blocked' }, input(repeated, 'dup')]
        : [input(repeated, 'dup')]
      const rows = write('duplicate-' + mode, [...old, ...later])
      const context = prepareRuntimeContinuationContext(rows.slice(0, old.length))
      const targetMeta = { engine: 'openai', runtimeContinuation: { ...context, schemaVersion: 1, id: 'reused', state: 'committed',
        boundarySeq: rows[old.length - 1].seq, providerId: target.id, model: 'model', fromEngine: 'anthropic',
        toEngine: 'openai', createdAt: 90 } }
      const actual = []
      const replay = runtimeConversationReplay(targetMeta, rows, 'dup', digest => actual.push(digest))
      assert.equal(replay.text.split(source).length, 2)
      assert.ok(replay.text.includes('Original response.'))
      assert.equal(replay.text.includes('Another accepted request.'), mode === 'later')
      assert.doesNotMatch(replay.text, /Rejected correction|Current only/)
      assert.deepEqual(actual, mode === 'later' ? [rows[0].digest, rows[old.length].digest] : [rows[0].digest])
      assert.deepEqual(runtimeConversationReplay(targetMeta, rows, 'dup'), replay)
    })
    const twins = write('ordered', [...pair('First instruction.', 'First reply.', 'x'),
      ...pair('Second instruction.', 'Second reply.', 'x'), input('Current question.', 'x')])
    const active = twins.at(-1).seq
    const replay = (id, seq) => buildPortableConversationReplay(twins, id, { currentMessageSeq: seq }).text
    await check('legacy callers still use the unqualified ID', () => {
      const body = buildPortableConversationReplay(twins, 'x').text
      assert.equal(body, replay('x', undefined))
      assert.doesNotMatch(body, /instruction|question/)
      assert.ok(body.includes('First reply.') && body.includes('Second reply.'))
    })
    await check('unsequenced legacy events with a unique current ID', () => {
      const events = [...pair('Previous record.', 'Still valid.'), input('Current question.', 'u2')]
      const body = buildPortableConversationReplay(events.map(event => ({ event })), 'u2').text
      assert.ok(body.includes('Previous record.') && body.includes('Still valid.') && !body.includes('Current question.'))
    })
    await check('only the active user is withheld, both answers stay paired', () => {
      const body = replay('x', active)
      assert.ok(body.endsWith('[user]\nFirst instruction.\n[assistant]\nFirst reply.\n\n[user]\nSecond instruction.\n[assistant]\nSecond reply.'))
      assert.equal(body, replay('x', active))
    })
    await check('neither a matching ID alone nor a matching sequence alone suffices', () => {
      const all = buildPortableConversationReplay(twins).text
      assert.equal(replay('x', active + 1), all)
      assert.equal(replay('y', active), all)
      assert.equal(replay(undefined, active), all)
    })
    await check('the current request can echo an answer without deleting the answer', () => {
      const events = write('same-answer', [...pair('Explain.', 'Recorded result.', 'x'), input('Recorded result.', 'x')])
      const body = buildPortableConversationReplay(events, 'x', { currentMessageSeq: events.at(-1).seq }).text
      assert.equal(body.split('Recorded result.').length, 2)
      assert.ok(body.endsWith('[user]\nExplain.\n[assistant]\nRecorded result.'))
    })
    await check('the old receipt is built without altering the conversation', () => {
      const origin = meta('legacy-echo')
      const entries = write(origin.sdkSessionId, pair(question, indented))
      const committed = { ...origin, engine: 'openai', providerId: target.id, modelRoutingDecision: route.decision,
        runtimeContinuation: { schemaVersion: 1, state: 'committed', id: 'legacy-example', fromEngine: 'anthropic', toEngine: 'openai',
          providerId: target.id, model: 'model', createdAt: 13, boundarySeq: entries.at(-1).seq,
          contextDigest: buildProviderNeutralContextDigest({ entries }) } }
      const path = runtimeContinuationReceiptPath(root, origin.id)
      fs.mkdirSync(dirname(path), { recursive: true })
      fs.writeFileSync(path, JSON.stringify(activeSessionRegistryDocument([committed])), { flag: 'wx' })
      assert.throws(() => validateRuntimeContinuationContext(committed, entries), blocked)
    })
  } else if (phase === 'restore') {
    for (const id of ['normalized', 'observed', 'retry-before', 'retry-after']) await check('restore ' + id, () => {
      const restored = meta(id)
      restoreRuntimeContinuation(restored)
      assert.equal(restored.engine, 'openai')
      const entries = readTranscriptEntriesStrict(restored.sdkSessionId)
      const replay = runtimeConversationReplay(restored, entries)
      if (id === 'observed') {
        assert.equal(restored.runtimeContinuation.contextMode, 'completed_tools_v1')
        assert.equal(prepareRuntimeContinuationContext(entries).contextMode, 'completed_tools_v1')
        const rows = JSON.parse(replay.text.split('\n').at(-1)).map(r => r.value)
        assert.equal(rows.find(r => r.kind === 'user-message').text, question)
        assert.equal(rows.find(r => r.kind === 'tool-result').content, 'Example:\n' + indented)
        assert.equal(rows.findLast(r => r.kind === 'assistant-message').blocks[0].text, indented)
      } else {
        assert.equal(restored.runtimeContinuation.contextMode, undefined)
        assert.ok(replay.text.endsWith('[user]\n' + question + '\n[assistant]\nAnswer:\n' + indented))
      }
    })
    await check('lossy legacy receipt does not change the active target or source files', () => {
      const origin = meta('legacy-echo'), prior = structuredClone(origin)
      const file = runtimeContinuationReceiptPath(root, origin.id)
      const record = fs.readFileSync(file)
      const ledger = fs.readFileSync(transcriptFile(origin.sdkSessionId))
      assert.throws(() => restoreRuntimeContinuation(origin), blocked)
      assert.throws(() => restoreRuntimeContinuation(origin), blocked)
      assert.deepEqual(origin, prior)
      assert.deepEqual(fs.readFileSync(file), record)
      assert.deepEqual(fs.readFileSync(transcriptFile(origin.sdkSessionId)), ledger)
    })
  } else throw Error('Unexpected fixture phase')
  fixture.verify()
  if (before) assert.deepEqual([...previous].sort(), files.sort())
  save(phase, { checks, network: fixture.network() })
}
function run() {
  const checks = []
  for (const pass of ['prepare', 'restore']) {
    const p = spawnSync(process.execPath, [__filename, ...(before ? ['--before'] : [])],
      { env: { ...process.env, R404_AUTHOR_PHASE: pass, R404_AUTHOR_ROOT: root }, timeout: 60000, windowsHide: true, encoding: 'utf8' })
    if (p.error) throw p.error
    assert.equal(p.status, 0, p.stderr.slice(0, 600))
    const rows = read(pass)
    assert.equal(rows.network, 0)
    checks.push(...rows.checks)
  }
  const failed = checks.filter(c => !c.ok)
  const result = { suite: 'r404-handoff-authors', root, revision: before ? base : 'worktree', processes: 2,
    passed: checks.length - failed.length, total: checks.length, network: fixture.network(), failed }
  save('results', result)
  console.log(JSON.stringify(result, null, 2))
  fixture.verify()
  if (checks.length !== 45 || failed.length) process.exitCode = 1
}
if (phase) exercise().catch(error => { console.error(error); process.exitCode = 1 })
else run()
