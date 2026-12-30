'use strict'
// Build genuine artifacts in one isolated process and recover in another.
// The transport is an in-process recorder. No endpoint ever receives data.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { join, dirname, basename } = require('node:path')
const { createHash } = require('node:crypto')
const { spawnSync, execFileSync } = require('node:child_process')
const os = require('node:os')
const { fixture, base, item, rows, score } = require('./fixtures/r404-memory-cache-score.cjs')
const stream = require('./lib/r404-memory-stream.cjs')
os.setPriority(0, os.constants.priority.PRIORITY_BELOW_NORMAL)
const phase = process.env.R404_MEMORY_CACHE_PHASE
const row = rows.find(r => r.id === process.env.R404_MEMORY_CACHE_ID)
const seed = phase === 'seed'
if (phase) assert.ok((seed || phase === 'resume') && row)
const offline = require('./lib/r404-context-recovery.cjs')('memory-cache', phase ? { root: process.env.R404_MEMORY_CACHE_ROOT } : {})
const { root } = offline
const before = process.argv.includes('--before')
const version = seed && row.rule.seed === 'legacy' ? fixture.legacy : before ? fixture.reader : 'current'
const cwd = join(root, 'field-station'), memory = join(root, 'memory')
Object.assign(process.env, { CAOGEN_HOME: root, CAOGEN_MEMORY_DIR: memory, CAOGEN_LEARNING_DIR: join(root, 'learning') })
for (const key of ['CAOGEN_TEMPORARY_PROFILE_ID', 'OPENAI_API_KEY', 'OPENAI_BASE_URL', 'ANTHROPIC_API_KEY', 'ANTHROPIC_BASE_URL']) {
  delete process.env[key]
}
const read = (name, base = root) => JSON.parse(fs.readFileSync(join(base, name + '.json'), 'utf8'))
const save = (name, data) => fs.writeFileSync(join(root, name + '.json'), JSON.stringify(data, null, 2), { flag: 'wx' })
const sha = raw => createHash('sha256').update(raw).digest('hex')
const frozen = {
  'r404-memory-handoff.json': fixture.baseFixture,
  'r404-memory-cache.json': '631c275d42c2c251e4f414c4956b7b65fef6d3e6c4e709802aaae40b0dcdbf94',
  'r404-memory-cache-score.cjs': '4119e3ae113d4ba4d4c66b1e769505c62c30675b77ec51ca49b8b1103e80df1f'
}
for (const [file, hash] of Object.entries(frozen)) {
  assert.equal(sha(fs.readFileSync(join(__dirname, 'fixtures', file), 'utf8').replace(/\r\n/g, '\n')), hash)
}

const moduleKeys = ['agent/session-model-handoff', 'openaiEngine', 'agent/context-pack-persistence',
  'memory/memory-context-projection'].map(file => 'src/main/' + file + '.ts')
const moduleHashes = {
  'src/main/agent/session-model-handoff.ts': version === fixture.legacy
    ? '581c6242364f43b484e4151ad2567159fc3e923a69b50849d40cc61e5a1bc1da'
    : '3631b012df3bbcb51a593a7ae68c07fbec9cecbee06418d1f2168b594740e51f',
  'src/main/openaiEngine.ts': '1ee582ad88ec829c5214c7cd01575c68e0ea5af29c5d03e7db95d18b870ab972',
  'src/main/agent/context-pack-persistence.ts': '84fc672bea83edbc6676ac9fe81b548b1b62e98554bae4afbefbbbc027778ff8',
  'src/main/memory/memory-context-projection.ts': 'c64afaa73158d86e76348dd6cbe069f626c284d3e38aea0c59b03301655fb52b'
}
const loaded = new Set()
function installBaseline() {
  const { Module } = require('node:module')
  const { transformSync } = require('esbuild')
  const repo = dirname(__dirname)
  const names = new Map(moduleKeys.map(key => [join(repo, key), key]))
  const original = Module._extensions['.ts']
  Module._extensions['.ts'] = (mod, file) => {
    const key = names.get(file)
    if (!key) return original(mod, file)
    const source = execFileSync('git', ['show', version + ':' + key], { cwd: repo, encoding: 'utf8', windowsHide: true })
    assert.equal(sha(source), moduleHashes[key], 'Unexpected historical module: ' + key)
    loaded.add(key)
    mod._compile(transformSync(source, { loader: 'ts', format: 'cjs', target: 'node24' }).code, file)
  }
}

async function collect() {
  require('tsx/esm/api').register()
  if (version !== 'current') installBaseline()
  const { id, protocol, rule } = row
  const { model, sourceModel } = base, profile = base.profiles[protocol]
  const { openProjectWorkspaceStore } = require('../src/main/project-workspace/store')
  const { openProjectWorkspaceCommandService } = require('../src/main/project-workspace/command-service')
  const { getSettings } = require('../src/main/settings')
  const { createProvider, getProvider } = require('../src/main/providers')
  require('../src/main/providerHealth').configureProviderHealthDir(root)
  const settings = getSettings()
  settings.autoSkillLearningEnabled = false
  settings.memoryPreferences = { useSharedMemory: true, contributeSharedMemory: true }
  const { OpenAIEngine } = require('../src/main/openaiEngine')
  const { sessionHistoryEntry } = require('../src/main/session-history-entry')
  const { listHistory, upsertHistory } = require('../src/main/history')
  const { readTranscriptEntriesStrict, verifyConversationLedgerEntries } = require('../src/main/transcript')
  const { assertNativeRequestContext } = require('../src/main/model/native-request-cost')
  const { taskRuntimeRegistry } = require('../src/main/task/task-runtime-registry')
  const { buildTaskSnapshot, saveTaskSnapshot, getTaskSnapshot, taskSnapshotsDbFile } = require('../src/main/task/task-snapshot')
  const { prepareSessionModelHandoff, assertSessionModelHandoff } = require('../src/main/agent/session-model-handoff')
  const { assertSessionModelChangeReady, sealSessionModelChange } = require('../src/main/session-model-change')
  const { restoreContextPack } = require('../src/main/agent/context-pack-persistence')
  const { createTrustedUserLearningDecision } = require('../src/main/learning/learning-security')
  const { proposeMemoryDraft, acceptMemoryDraft, deleteMemoryEntry, readProjectMemory } = require('../src/main/memoryStore')
  const projectId = id + '-project', goalId = projectId + '-goal', workItemId = id + '-work'
  const target = { projectRoot: cwd, projectId }
  const first = seed ? null : read('seed')
  let meta, providerId, original = first?.original
  if (seed) {
    fs.mkdirSync(cwd)
    fs.writeFileSync(join(cwd, 'caogen.md'), 'Local field notebook.', { flag: 'wx' })
    providerId = createProvider({
      name: profile.name, models: [sourceModel, model], baseUrl: profile.origin + '/v1',
      engine: 'openai', authMode: 'none', openaiProtocol: protocol,
      advancedConfig: { schemaVersion: 1, runtime: { maxOutputTokens: base.output, storeResponses: true },
        modelProfiles: [sourceModel, model].map(model => ({ model, contextWindow: base.window })) }
    }).id
    meta = { id, sdkSessionId: id, providerId, engine: 'openai', createdAt: Date.now(), title: base.title,
      cwd, taskStrategy: 'execute', permissionMode: 'default', costUsd: 0, digitalWorkerBinding: { kind: 'unscoped' },
      model: sourceModel, routingScope: 'fixed', status: 'idle', contextTokens: 0,
      usage: { input: 0, output: 0, cacheRead: 0, cacheCreation: 0 } }
    if (rule.handoff) {
      Object.assign(meta, { workspaceId: projectId, goalId, workItemId, businessLineId: 'studio' })
      const workspaces = await openProjectWorkspaceStore(root)
      const commands = await openProjectWorkspaceCommandService(root)
      await workspaces.createWorkspace({ id: projectId, name: base.title, kind: 'software' })
      await commands.createGoal({ id: goalId, projectId, title: base.title, objective: item.objective })
      await commands.createWorkItem({ id: workItemId, projectId, goalId, title: base.title })
      const actor = createTrustedUserLearningDecision('isolated-notebook')
      const draft = await proposeMemoryDraft(target, memory, { kind: 'note', title: item.title, source: 'notebook-fixture',
        body: item.body, reason: 'explicit isolated decision' })
      const approved = await acceptMemoryDraft(target, memory, draft.id, actor)
      const handoff = await prepareSessionModelHandoff(meta, undefined, root)
      meta.modelChange = sealSessionModelChange({ schemaVersion: 1, id: id + '-switch', state: 'committed',
        sessionId: id, projectId, goalId, workItemId, createdAt: Date.now(), handoff,
        from: { providerId, model: sourceModel, routingScope: 'fixed' }, to: { providerId, model, routingScope: 'fixed' } })
      const { createdAt, updatedAt, version: revision, digest } = approved
      original = { id: approved.id, digest, revision, handoffDigest: handoff.digest }
      const removed = await deleteMemoryEntry(target, memory, approved.id, actor,
        { status: 'active', createdAt, updatedAt, version: revision, digest })
      assert.ok(removed.deleted)
    }
    meta.model = model
  } else {
    const previous = await getTaskSnapshot(id, root), history = listHistory().find(entry => entry.id === id)
    assert.equal(previous.sessionId, id)
    assert.equal(history?.providerId, first.providerId)
    providerId = first.providerId
    meta = { ...previous.meta, ...history, status: 'idle' }
    assert.equal(meta.sdkSessionId, id)
    assert.equal(meta.model, model)
    if (rule.handoff) assert.equal(history.modelChange.digest, previous.meta.modelChange.digest)
    if (protocol === 'responses') assert.deepEqual(history.responsesContext, previous.meta.responsesContext)
  }
  const connection = getProvider(providerId).connectionIdentity
  if (!seed) assert.deepEqual(connection, first.connection)
  assertSessionModelChangeReady(meta)
  let verifiedHandoff = false
  if (meta.modelChange) {
    const { handoff } = meta.modelChange
    assertSessionModelHandoff(handoff, meta, readTranscriptEntriesStrict(id))
    verifiedHandoff = handoff.digest === original.handoffDigest && handoff.facts.some(fact =>
      fact.id === original.id && fact.source === 'approved_memory' && fact.sourceDigest === original.digest &&
      fact.version === original.revision && fact.text.includes(item.old))
  }
  const projectApproved = (await readProjectMemory(target, memory)).entries.length
  const cache = () => protocol === 'chat' ? restoreContextPack(root, id) : meta.responsesContext
  const opened = seed ? null : cache()
  const fingerprint = value => value && sha(JSON.stringify(value))
  const events = [], turns = []
  const engine = new OpenAIEngine(meta, event => events.push(event), seed ? undefined : id)
  if (seed) engine.emitSyntheticEvent({ kind: 'init', sdkSessionId: id, model })
  const prompt = index => index === 2 ? fixture.question : fixture.ask[index] +
    (protocol === 'chat' ? '\n' + (index ? 'y' : 'x').repeat(fixture.chatFill) : '')
  const saveSnapshot = run => {
    const transcript = readTranscriptEntriesStrict(id)
    return saveTaskSnapshot(buildTaskSnapshot({ meta, run, transcript, lastSeq: transcript.at(-1)?.seq ?? 0,
      lastEventId: transcript.at(-1)?.eventId, eventCount: transcript.length, reason: 'important-event' }), root)
  }
  const deny = global.fetch
  for (const index of seed ? [0, 1] : [2]) {
    const turn = { requests: [], audits: [], completed: false }
    turns.push(turn)
    const run = { schemaVersion: 1, id: id + '-run-' + index, taskId: id, sessionId: id, status: 'executing', revision: 1,
      attempt: 1, recoveryCount: 0, createdAt: Date.now(), updatedAt: Date.now(), steps: [], toolExecutions: [],
      effects: [], digitalWorkerBinding: meta.digitalWorkerBinding }
    taskRuntimeRegistry.set(id, run)
    await saveSnapshot(run)
    const start = events.length
    global.fetch = async (url, init) => {
      const body = JSON.parse(init.body)
      const request = { id: 'resp_' + id + '_' + index + '_' + turn.requests.length,
        url: String(url), wire: init.body, summary: !body.stream }
      turn.requests.push(request)
      assert.ok(turn.requests.length <= 12)
      assertNativeRequestContext(init.body, base.window)
      assert.equal(new URL(url).origin, profile.origin)
      if (request.summary) {
        assert.equal(protocol, 'chat')
        const input = body.messages.at(-1).content
        // No reference, sensitive or otherwise, is invented by the summarizer.
        const excerpts = [item.old, fixture.begin, fixture.later, fixture.quote].filter(value => input.includes(value))
        request.answer = [seed ? fixture.generated : fixture.laterSummary, ...excerpts].join(' ')
        return Response.json({ choices: [{ message: { role: 'assistant', content: request.answer }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 80, completion_tokens: 20, total_tokens: 100 } })
      }
      return stream(protocol, request.id, fixture.answer[index], undefined, model)
    }
    try {
      if (engine.send({ text: prompt(index), messageId: id + '-input-' + index, images: [], documents: [] })) await engine.activeTurn
    } catch (error) { turn.detail = String(error.stack).slice(0, 500) }
    finally { global.fetch = deny }
    const emitted = events.slice(start)
    const result = emitted.filter(event => event.kind === 'turn-result')
    turn.completed = result.length === 1 && !result[0].isError
    turn.audits = emitted.filter(e => e.event === 'outbound-response').map(e => e.outboundResponse)
    if (!turn.completed) turn.detail ??= String(result.at(-1)?.resultText ?? meta.lastError ?? 'No terminal record').slice(0, 240)
    const final = { ...run, revision: 2, status: turn.completed ? 'completed' : 'failed', completedAt: Date.now(), updatedAt: Date.now() }
    taskRuntimeRegistry.set(id, final)
    await saveSnapshot(final)
    upsertHistory(sessionHistoryEntry(meta))
  }
  const transcript = readTranscriptEntriesStrict(id)
  const integrity = verifyConversationLedgerEntries(transcript)
  const users = transcript.filter(entry => entry.event.kind === 'user-message').map(e => e.event.text)
  const replies = transcript.filter(entry => entry.event.kind === 'assistant-message').map(e =>
    e.event.blocks.filter(b => b.type === 'text').map(b => b.text).join('')).filter(Boolean)
  const expected = seed ? 2 : 3
  const originals = users.length === expected && replies.length === expected &&
    users.every((text, i) => text === prompt(i)) && replies.every((text, i) => text === fixture.answer[i])
  const saved = await getTaskSnapshot(id, root)
  const artifact = seed ? cache() : undefined
  const header = Buffer.alloc(16)
  const fd = fs.openSync(taskSnapshotsDbFile(root), 'r')
  try { fs.readSync(fd, header, 0, header.length, 0) } finally { fs.closeSync(fd) }
  offline.verify()
  if (version !== 'current') assert.deepEqual([...loaded].sort(), [...moduleKeys].sort())
  const evidence = { id, pid: process.pid, providerId, connection, original, projectApproved, verifiedHandoff, originals,
    seedVersion: seed ? version : first.seedVersion, version, turns, network: offline.network(),
    artifact, artifactDigest: fingerprint(artifact), openedDigest: fingerprint(opened),
    sameConnection: meta.providerId === providerId && meta.model === model && Boolean(connection),
    sealed: integrity.valid && integrity.mode === 'sealed',
    sqlite: header.toString() === 'SQLite format 3\u0000' && saved.sessionId === id && saved.conversationLedger.headDigest === integrity.headDigest }
  save(phase, evidence)
}

function main() {
  const pairs = [], evidence = []
  for (const target of rows) {
    const dir = fs.mkdtempSync(join(dirname(root), 'context-memory-cache-'))
    const pair = { id: target.id }
    for (const step of ['seed', 'resume']) {
      const child = spawnSync(process.execPath, [__filename, ...(before ? ['--before'] : [])], {
        windowsHide: true, encoding: 'utf8', timeout: 240000,
        env: { ...process.env, R404_MEMORY_CACHE_PHASE: step, R404_MEMORY_CACHE_ID: target.id, R404_MEMORY_CACHE_ROOT: dir }
      })
      if (child.error || child.status !== 0) {
        pair.detail = String(child.error || child.stderr.slice(-1200))
        console.error(target.id, step, pair.detail)
        process.exitCode = 1
        break
      }
      pair[step] = read(step, dir)
      assert.equal(pair[step].network, 0)
    }
    pairs.push(pair)
    const summarize = data => data?.turns.map(t => ({ detail: t.detail, completed: t.completed,
      requests: t.requests.map(request => ({ id: request.id, summary: request.summary,
        bytes: Buffer.byteLength(request.wire), digest: sha(request.wire),
        oldMarker: request.wire.includes(item.old), cursor: JSON.parse(request.wire).previous_response_id })) }))
    evidence.push({ id: pair.id, archive: basename(dir), detail: pair.detail, seed: summarize(pair.seed),
      resume: summarize(pair.resume), seedVersion: pair.seed?.seedVersion, version: pair.resume?.version,
      recordedAtSeed: pair.seed?.artifactDigest, recordedAtOpen: pair.resume?.openedDigest,
      projection: pair.seed?.artifact?.memoryProjection, network: [pair.seed?.network, pair.resume?.network] })
  }
  const findings = score(pairs)
  const count = outcome => findings.filter(f => f.verdict === outcome).length
  const summary = { suite: 'r404-memory-cache', version, root, total: findings.length, passed: count('pass'),
    failed: count('fail'), indeterminate: count('indeterminate') }
  save('results', { ...summary, frozen, evidence, findings })
  offline.verify()
  console.log(JSON.stringify(summary))
  if (summary.passed !== 6 || summary.total !== 6) {
    console.error(findings.filter(f => f.verdict !== 'pass'))
    process.exitCode = 1
  }
}

function guards() {
  if (before) installBaseline()
  const checks = require('./lib/r404-memory-cache-guards.cjs')(root)
  if (before) assert.deepEqual([...loaded].sort(), moduleKeys.slice(2).sort())
  offline.verify()
  const summary = { suite: 'r404-memory-cache-guards', version, root,
    total: checks.length, passed: checks.filter(t => t.ok).length, failed: checks.filter(t => !t.ok).map(t => t.name) }
  save('results', { ...summary, checks })
  console.log(JSON.stringify(summary))
  if (summary.passed !== 26 || summary.total !== 26) process.exitCode = 1
}
if (phase) collect().catch(error => { console.error(error); process.exitCode = 1 })
else if (process.argv.includes('--guards')) guards()
else main()
