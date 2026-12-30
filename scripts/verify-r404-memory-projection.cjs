'use strict'
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { createHash } = require('node:crypto')
const { join } = require('node:path')
const firstProbe = process.argv.includes('--initial')
const offline = require('./lib/r404-context-recovery.cjs')('memory-projection')
const { root } = offline
process.env.CAOGEN_HOME = root
process.env.CAOGEN_MEMORY_DIR = join(root, 'memory')
process.env.CAOGEN_LEARNING_DIR = join(root, 'learning')
for (const key of ['OPENAI_API_KEY', 'OPENAI_BASE_URL', 'ANTHROPIC_API_KEY', 'ANTHROPIC_BASE_URL',
  'CAOGEN_TEMPORARY_PROFILE_ID']) delete process.env[key]
require('tsx/esm/api').register()
const token = 'synthetic-harbor-fixture-only'
const protectedStorage = {
  isEncryptionAvailable: () => true, getSelectedStorageBackend: () => 'fixture',
  encryptString(value) { assert.equal(value, token); return Buffer.from('fixture') },
  decryptString(value) { assert.equal(value.toString(), 'fixture'); return token }
}
const vault = require.resolve('../src/main/security/protected-storage-runtime')
require.cache[vault] = { id: vault, filename: vault, loaded: true, exports: { protectedStorage } }
const { memoryFreeResponseChain, hasLegacyMemorySummary } = require('../src/main/memory/memory-context-projection')
const { contextPackPath, persistContextPack, restoreContextPack } = require('../src/main/agent/context-pack-persistence')
const { taskRuntimeRegistry } = require('../src/main/task/task-runtime-registry')
const { buildTaskSnapshot, saveTaskSnapshot } = require('../src/main/task/task-snapshot')
const { getSettings } = require('../src/main/settings')
const { createProvider } = require('../src/main/providers')
const { OpenAIEngine } = require('../src/main/openaiEngine')
const { AnthropicEngine } = require('../src/main/anthropicEngine')
const { addMemory } = require('../src/main/memory/memory-manager')
const files = require('../src/main/attachmentOps')
const { assertNativeRequestContext } = require('../src/main/model/native-request-cost')
const { readTranscriptEntriesStrict, verifyConversationLedgerEntries } = require('../src/main/transcript')
require('../src/main/providerHealth').configureProviderHealthDir(root)
const checks = [], sends = []
const check = async (name, fn) => {
  try { await fn(); checks.push({ name, ok: true }) }
  catch (e) { checks.push({ name, ok: false, message: String(e.message).slice(0, 200),
    line: e.stack.split('\n').find(s => s.includes(__filename))?.trim() }) }
}
const receipt = (seq, history, memory = false, status = 200) => ({
  seq, event: { kind: 'hook-event', event: 'outbound-response',
    outboundResponse: { phase: 'turn', history, status, sources: memory ? ['memory_context'] : ['user_prompt'] } }
})
async function chainChecks() {
  const clean = 'excluded-v1', root = receipt(2, 'none'), local = receipt(5, 'local_replay')
  const old = receipt(2, 'none', true), tail = receipt(5, 'server_reference')
  const summary = receipt(4, 'inline', true)
  summary.event.outboundResponse.phase = 'summary'
  const malformed = receipt(5, 'none')
  delete malformed.event.outboundResponse.sources
  const empty = receipt(5, 'none')
  empty.event.outboundResponse.sources = []
  const user = { seq: 3, event: { kind: 'user-message', text: 'memory_context' } }
  const cases = [
    ['legacy complete chain', [root, tail], 2, undefined, true],
    ['clean local replay after older memory', [old, local], 1, clean, true],
    ['missing legacy receipt', [], 1, undefined, false],
    ['unobserved direct clean context', [], 1, clean, true],
    ['missing multi-step receipts', [], 2, clean, false],
    ['current turn missing after older receipt', [root], 1, clean, false],
    ['older memory and clean tail', [old, tail], 2, undefined, false],
    ['clean marker cannot override older memory', [old, tail], 2, clean, false],
    ['old cursor root missing', [tail], 2, undefined, false],
    ['chain gap', [root, tail], 3, clean, false],
    ['wrong generation', [root, tail], 1, clean, false],
    ['unrelated root', [root, local], 2, clean, false],
    ['unknown source', [malformed], 1, clean, false],
    ['empty source declaration', [empty], 1, clean, false],
    ['malformed status', [receipt(5, 'none', false, '200')], 1, clean, false],
    ['wrong protocol', [receipt(5, 'inline')], 1, clean, false],
    ['intermediate tool cursor never restored', [local], 1, 'transient-v1', false],
    ['unknown marker never restored', [local], 1, 'unrecognized', false],
    ['marker does not override current memory', [receipt(5, 'none', true)], 1, clean, false],
    ['quoted audit name is user text', [root, user, tail], 2, clean, true],
    ['failed request not a cursor parent', [root, receipt(4, 'none', true, 429), tail], 2, clean, true],
    ['summary response not a cursor parent', [root, summary, tail], 2, clean, true]
  ]
  for (const [name, entries, generation, memoryProjection, expected] of cases) await check(name, () => {
    assert.equal(memoryFreeResponseChain(entries, { generation, memoryProjection }, 3, 6), expected)
  })
}
async function packChecks() {
  const body = { sourceMessageCount: 2, boundarySeq: 3, summary: 'Inventory summary.', recent: [] }
  await check('legacy summary before memory stays usable', () => {
    persistContextPack(root, 'old', body)
    const pack = restoreContextPack(root, 'old')
    assert.equal(hasLegacyMemorySummary([receipt(2, 'none'), receipt(4, 'none', true)], pack), false)
    assert.equal(hasLegacyMemorySummary([receipt(2, 'none', true), receipt(4, 'none')], pack), true)
    const incomplete = receipt(2, 'none')
    for (const invalid of [{}, [], undefined]) {
      incomplete.event.outboundResponse.sources = invalid
      assert.equal(hasLegacyMemorySummary([incomplete], pack), true)
    }
  })
  await check('old checksum cannot certify exclusion by adding a field', () => {
    const id = 'changed'
    const prior = persistContextPack(root, id, body)
    fs.writeFileSync(contextPackPath(root, id), JSON.stringify({ ...prior, memoryProjection: 'excluded-v1' }))
    assert.throws(() => restoreContextPack(root, id), /摘要不匹配/)
  })
  await check('unknown projection fails even with matching checksum', () => {
    persistContextPack(root, 'unknown', { ...body, memoryProjection: 'future' })
    assert.throws(() => restoreContextPack(root, 'unknown'), /格式无效/)
  })
  await check('new clean summary remains reusable after a memory turn', () => {
    persistContextPack(root, 'clean', { ...body, memoryProjection: 'excluded-v1' })
    assert.equal(hasLegacyMemorySummary([receipt(2, 'none', true)], restoreContextPack(root, 'clean')), false)
  })
}
const stream = require('./lib/r404-memory-stream.cjs')
const image = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
const memoryOnly = 'RETRIEVED_4W_X8', copied = 'USER_EXAMPLE_9B', fromDocument = 'PAPER_84B_D',
  toolBody = 'OBSERVATION_4N6D', model = 'harbor-model'
async function exchanges(protocol) {
  const id = 'current-' + protocol
  const supplied = await files.saveImageAttachmentBytes(Buffer.from(image, 'base64'),
    files.sessionImageAttachmentsRoot(root, id), { mime: 'image/png' })
  const document = await files.persistPreparedDocumentAttachment(
    await files.prepareDocumentAttachmentFile(join(root, 'notes.md'), root), files.sessionImageAttachmentsRoot(root, id))
  assert.ok(supplied.ok && document.ok)
  const anthropic = protocol === 'anthropic'
  const provider = createProvider({ name: id, baseUrl: 'http://127.0.0.1:1/v1', engine: anthropic ? 'anthropic' : 'openai',
    ...(anthropic ? { token } : { authMode: 'none', openaiProtocol: protocol }), models: [model],
    advancedConfig: { schemaVersion: 1, runtime: { maxOutputTokens: 1000 },
      modelProfiles: [{ model, contextWindow: 64000, capabilities: ['text', 'tools', 'vision', 'coding'] }] } })
  const meta = { id, sdkSessionId: id, providerId: provider.id, model, engine: provider.engine, title: id, createdAt: Date.now(),
    cwd: root, routingScope: 'fixed', taskStrategy: 'execute', permissionMode: 'default', status: 'idle', costUsd: 0,
    contextTokens: 0, usage: { input: 0, output: 0, cacheRead: 0, cacheCreation: 0 }, digitalWorkerBinding: { kind: 'unscoped' } }
  const run = { schemaVersion: 1, id: 'run-' + id, sessionId: id, taskId: id, status: 'executing', revision: 1, attempt: 1,
    recoveryCount: 0, createdAt: meta.createdAt, updatedAt: meta.createdAt, steps: [], toolExecutions: [], effects: [],
    digitalWorkerBinding: meta.digitalWorkerBinding }
  await saveTaskSnapshot(buildTaskSnapshot({ meta, run, transcript: [], lastSeq: 0, eventCount: 0, reason: 'created' }), root)
  taskRuntimeRegistry.set(id, run)
  const events = [], requests = [], executions = []
  const engine = new (anthropic ? AnthropicEngine : OpenAIEngine)(meta, event => events.push(event))
  engine.emitSyntheticEvent({ kind: 'init', sdkSessionId: id, model })
  const call = { name: 'read_file', id: 'read_harbor_56', input: { path: 'fact.txt' } }
  engine.nativeToolRuntime.executeToolWithPermission = async (name, args) => {
    executions.push({ name, args })
    assert.equal(name, call.name)
    assert.equal(args.path, call.input.path)
    return { ok: true, output: fs.readFileSync(join(root, 'fact.txt'), 'utf8') }
  }
  const deny = global.fetch
  global.fetch = async (url, init) => {
    assert.equal(new URL(url).origin, 'http://127.0.0.1:1')
    const body = JSON.parse(init.body)
    assertNativeRequestContext(body, 64000)
    const index = requests.length
    requests.push(body)
    assert.ok(index < 3)
    return stream(protocol, 'resp_probe_' + index, 'The observation was recorded.', index === 0 ? call : undefined)
  }
  try {
    const send = async (name, text, images, documents) => {
      const start = events.length
      assert.equal(engine.send({ messageId: id + '-' + name, text, images, documents }), true)
      await engine.activeTurn
      const turns = events.slice(start).filter(event => event.kind === 'turn-result')
      assert.equal(turns.length, 1)
      assert.equal(turns[0].isError, false, turns[0].resultText)
    }
    await send('first', 'Read fact.txt for the inventory. I copied the example ' + copied + '.', [supplied], [document])
    assert.equal(requests.length, 2)
    assert.equal(executions.length, 1)
    const [first, next] = requests.map(body => JSON.stringify(body))
    assert.ok(first.includes(memoryOnly) && first.includes(image) && first.includes(fromDocument))
    assert.equal(first.split(copied).length, 3)
    assert.ok(next.includes(toolBody) && next.includes(call.id))
    if (protocol === 'responses') {
      assert.equal(requests[1].previous_response_id, 'resp_probe_0')
      assert.ok(!meta.responsesContext && !engine.lastResponseId && engine.responsesReplayRequired)
    } else {
      assert.ok(next.includes(memoryOnly) && next.includes(image) && next.includes(fromDocument))
    }
    meta.memoryOverrides = { useSharedMemory: false }
    await send('next', 'Review the observation already on record.', [], [])
    assert.equal(requests.length, 3)
    assert.equal(executions.length, 1)
    const follow = JSON.stringify(requests[2])
    assert.equal(follow.includes(memoryOnly), false)
    assert.equal(follow.split(copied).length, 2)
    if (firstProbe || protocol !== 'responses') assert.ok(follow.includes(toolBody) && follow.includes(call.id))
    if (protocol === 'responses') {
      // The first probe wrongly expected tool bytes on a new local replay.
      // Match provider-context-boundary-required and verify the exact receipt.
      const digest = createHash('sha256').update(toolBody).digest('hex')
      assert.ok(follow.includes('[tool_result id=' + call.id + ' error=false content_omitted=true chars=' + toolBody.length + ' sha256=' + digest + ']'))
      assert.equal(follow.split('tool_call id=' + call.id).length, 2)
      for (const raw of [toolBody, image, fromDocument]) assert.equal(follow.includes(raw), false)
      assert.equal(requests[2].previous_response_id, undefined)
      assert.equal(meta.responsesContext.memoryProjection, 'excluded-v1')
    } else assert.ok(follow.includes(fromDocument) && follow.includes(image))
    const entries = readTranscriptEntriesStrict(id)
    assert.ok(verifyConversationLedgerEntries(entries).valid)
    assert.equal(JSON.stringify(entries).includes(memoryOnly), false)
    assert.equal(entries.filter(e => e.event.kind === 'tool-result').length, 1)
  } finally {
    global.fetch = deny
    sends.push({ protocol, requests: requests.length, reads: executions.length })
  }
}

async function main() {
  getSettings().autoSkillLearningEnabled = false
  getSettings().memoryPreferences = { useSharedMemory: true, contributeSharedMemory: true }
  fs.writeFileSync(join(root, 'fact.txt'), toolBody, { flag: 'wx' })
  fs.writeFileSync(join(root, 'notes.md'), fromDocument, { flag: 'wx' })
  fs.writeFileSync(join(root, 'caogen.md'), 'Isolated attachment test.', { flag: 'wx' })
  await addMemory(join(root, 'memory'), { layer: 'user', source: 'fixture', title: 'Inventory', body: memoryOnly + '\n' + copied })
  await chainChecks()
  await packChecks()
  for (const protocol of ['chat', 'responses', 'anthropic']) await check(protocol + ' interleaved tools and image', () => exchanges(protocol))
  offline.verify()
  const failed = checks.filter(row => !row.ok)
  const result = { suite: 'r404-memory-projection', root, firstProbe, total: checks.length, passed: checks.length - failed.length,
    network: offline.network(), sends, failed }
  fs.writeFileSync(join(root, 'checks.json'), JSON.stringify(checks, null, 2), { flag: 'wx' })
  console.log(JSON.stringify(result, null, 2))
  if (checks.length !== 29 || failed.length) process.exitCode = 1
}
main().catch(e => { console.error(e); process.exitCode = 1 })
