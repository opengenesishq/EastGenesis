'use strict'
// No network, UI or host credentials. The seed and recovery process never overlap.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { join, basename, dirname } = require('node:path')
const { createHash } = require('node:crypto')
const { spawnSync, execFileSync } = require('node:child_process')
const os = require('node:os')
const { fixture, tasks: fixtures, score } = require('./fixtures/r404-memory-handoff-score.cjs')
const stream = require('./lib/r404-memory-stream.cjs')
const before = process.argv.includes('--before')
const phase = process.env.R404_HANDOFF_PHASE
const protocol = process.env.R404_HANDOFF_PROTOCOL
if (phase) {
  assert.ok(phase === 'live' || phase === 'resume')
  assert.ok(Object.hasOwn(fixture.profiles, protocol))
}
os.setPriority(0, os.constants.priority.PRIORITY_BELOW_NORMAL)
const offline = require('./lib/r404-context-recovery.cjs')('memory-handoff', phase ? { root: process.env.R404_HANDOFF_ROOT } : {})
const { root } = offline
const memory = join(root, 'memory'), cwd = join(root, 'estuary-room')
process.env.CAOGEN_HOME = root
process.env.CAOGEN_MEMORY_DIR = memory
process.env.CAOGEN_LEARNING_DIR = join(root, 'learning')
for (const key of ['CAOGEN_TEMPORARY_PROFILE_ID', 'OPENAI_API_KEY', 'OPENAI_BASE_URL', 'ANTHROPIC_API_KEY', 'ANTHROPIC_BASE_URL']) {
  delete process.env[key]
}
const read = (name, dir = root) => JSON.parse(fs.readFileSync(join(dir, name + '.json'), 'utf8'))
const save = (name, value) => fs.writeFileSync(join(root, name + '.json'), JSON.stringify(value, null, 2), { flag: 'wx' })
const sha = value => createHash('sha256').update(value).digest('hex')
const frozen = {
  'r404-memory-handoff.json': 'c9f59e598ec10631eb175ee33b3b59a6a4b3c8bb23adcb355a4cbc30a2c75981',
  'r404-memory-handoff-score.cjs': '4521c5edfdb40f3545726e8be4cf54c4846aad45b9407826123b8e66b670face'
}
for (const [file, hash] of Object.entries(frozen)) {
  assert.equal(sha(fs.readFileSync(join(__dirname, 'fixtures', file), 'utf8').replace(/\r\n/g, '\n')), hash)
}
const moduleKeys = ['src/main/agent/session-model-handoff.ts', 'src/main/openaiEngine.ts', 'src/main/anthropicEngine.ts']
const loaded = new Set()
function installBaseline() {
  const { Module } = require('node:module')
  const { transformSync } = require('esbuild')
  const repo = dirname(__dirname)
  const names = new Map(moduleKeys.map(key => [join(repo, key), key]))
  const previous = Module._extensions['.ts']
  Module._extensions['.ts'] = (mod, file) => {
    const key = names.get(file)
    if (!key) return previous(mod, file)
    const source = execFileSync('git', ['show', fixture.baseline + ':' + key], { cwd: repo, encoding: 'utf8', windowsHide: true })
    loaded.add(key)
    mod._compile(transformSync(source, { loader: 'ts', format: 'cjs', target: 'node24' }).code, file)
  }
}

async function collect() {
  require('tsx/esm/api').register()
  if (before) installBaseline()
  // Inert, owned renderer identity. Exercise the real IPC sender checks, task
  // scope and project verification, without opening a window or connecting.
  delete process.env.ELECTRON_RENDERER_URL
  const handlers = new Map()
  const senderFrame = { url: require('node:url').pathToFileURL(join(
    dirname(require.resolve('../src/main/ipc/workflow-ledger-handlers')), '../renderer/index.html')).href }
  const sender = { id: 1, mainFrame: senderFrame, isDestroyed: () => false, send: () => {} }
  Object.assign(require('electron'), {
    BrowserWindow: { getAllWindows: () => [{ webContents: sender, isDestroyed: () => false }] },
    ipcMain: { handle: (name, fn) => handlers.set(name, fn) }
  })
  const token = 'synthetic-' + sha(root + '-estuary')
  const vault = require.resolve('../src/main/security/protected-storage-runtime')
  const protectedStorage = {
    isEncryptionAvailable: () => true, getSelectedStorageBackend: () => 'fixture',
    encryptString(value) { assert.equal(value, token); return Buffer.from('fixture') },
    decryptString(value) { assert.equal(value.toString(), 'fixture'); return token }
  }
  require.cache[vault] = { id: vault, filename: vault, loaded: true, exports: { protectedStorage } }
  const { model, sourceModel } = fixture
  const { registerProjectMemoryIpc } = require('../src/main/ipc/memory-handlers')
  const { taskMemoryScope } = require('../src/main/memory/task-memory-scope')
  const { currentTaskMemoryPreferences } = require('../src/main/memory/memory-preferences')
  const { persistMemoryPreferences } = require('../src/main/memory/memory-preference-transaction')
  const { openProjectWorkspaceStore } = require('../src/main/project-workspace/store')
  const { openProjectWorkspaceCommandService } = require('../src/main/project-workspace/command-service')
  const { getSettings } = require('../src/main/settings')
  const { createProvider, getProvider } = require('../src/main/providers')
  require('../src/main/providerHealth').configureProviderHealthDir(root)
  const settings = getSettings()
  settings.autoSkillLearningEnabled = false
  settings.memoryPreferences = { useSharedMemory: true, contributeSharedMemory: true }
  const { OpenAIEngine } = require('../src/main/openaiEngine')
  const { AnthropicEngine } = require('../src/main/anthropicEngine')
  const { sessionHistoryEntry } = require('../src/main/session-history-entry')
  const { listHistory, upsertHistory } = require('../src/main/history')
  const { readTranscriptEntriesStrict, verifyConversationLedgerEntries } = require('../src/main/transcript')
  const { assertNativeRequestContext } = require('../src/main/model/native-request-cost')
  const { taskRuntimeRegistry } = require('../src/main/task/task-runtime-registry')
  const { buildTaskSnapshot, saveTaskSnapshot, getTaskSnapshot, taskSnapshotsDbFile } = require('../src/main/task/task-snapshot')
  const { writeActiveSessionRegistry } = require('../src/main/session-active-registry')
  const { prepareSessionModelHandoff, assertSessionModelHandoff } = require('../src/main/agent/session-model-handoff')
  const { assertSessionModelChangeReady, sealSessionModelChange } = require('../src/main/session-model-change')
  const sessions = new Map(), records = []
  const rows = fixtures.filter(row => row.protocol === protocol)
  const invoke = (name, ...args) => handlers.get('memory:' + name)({ senderFrame, sender }, ...args)
  registerProjectMemoryIpc({
    memoryRoot: () => memory, metaForSession: id => sessions.get(id)?.meta,
    taskScopeForSession: id => taskMemoryScope(sessions.get(id).meta, root),
    targetForSession(id) {
      const meta = sessions.get(id)?.meta
      return meta ? { projectRoot: meta.cwd, projectId: meta.workspaceId } : null
    }
  })
  await assert.rejects(async () => handlers.get('memory:read')({ senderFrame, sender: {} }, rows[0].id), /not trusted/u)
  const live = phase === 'live'
  const profile = fixture.profiles[protocol]
  const first = live ? null : read('live')
  let providerId = first?.providerId
  const active = () => writeActiveSessionRegistry([...sessions.values()].map(task => ({ ...task.meta })), true)
  const history = task => upsertHistory(sessionHistoryEntry(task.meta))
  const snapshot = async task => {
    const transcript = readTranscriptEntriesStrict(task.meta.id)
    return saveTaskSnapshot(buildTaskSnapshot({ meta: task.meta, run: task.run, transcript,
      lastSeq: transcript.at(-1)?.seq ?? 0, lastEventId: transcript.at(-1)?.eventId, eventCount: transcript.length,
      reason: transcript.length ? 'important-event' : 'created' }), root)
  }
  const preference = (task, enabled) => persistMemoryPreferences(root, task.meta, { useSharedMemory: enabled }, {
    current: () => sessions.get(task.meta.id)?.meta === task.meta, active,
    history: () => history(task), snapshot: () => snapshot(task)
  })
  const propose = (task, body, supersedes) => invoke('propose', task.meta.id, {
    kind: 'note', title: task.item.title, source: 'estuary-panel', body, reason: 'explicit fixture decision', supersedes })
  if (live) {
    fs.mkdirSync(cwd)
    fs.writeFileSync(join(cwd, 'caogen.md'), 'Isolated field notebook.', { flag: 'wx' })
    providerId = createProvider({
      name: profile.name, models: [sourceModel, model], baseUrl: profile.origin + '/v1',
      ...(protocol === 'anthropic' ? { engine: 'anthropic', authMode: 'api-key', token } :
        { engine: 'openai', authMode: 'none', openaiProtocol: protocol }),
      advancedConfig: { schemaVersion: 1, runtime: { maxOutputTokens: fixture.output, storeResponses: false },
        modelProfiles: [sourceModel, model].map(model => ({ model, contextWindow: fixture.window })) }
    }).id
  }
  const provider = getProvider(providerId)
  if (!live) assert.deepEqual(first.connection, provider.connectionIdentity)
  const workspaces = await openProjectWorkspaceStore(root)
  const commands = await openProjectWorkspaceCommandService(root)
  const baseline = {}
  for (const { id, item } of rows) {
    const projectId = id + '-project', goalId = projectId + '-goal', workItemId = id + '-work'
    const saved = live ? null : await getTaskSnapshot(id, root)
    const prior = live ? null : listHistory().find(entry => entry.id === id)
    const meta = live ? {
      id, sdkSessionId: id, providerId, engine: provider.engine, createdAt: Date.now(), title: fixture.title,
      cwd, taskStrategy: 'execute', permissionMode: 'default', costUsd: 0, digitalWorkerBinding: { kind: 'unscoped' },
      workspaceId: projectId, goalId, workItemId, businessLineId: 'studio', model: sourceModel, routingScope: 'fixed', status: 'idle',
      usage: { input: 0, output: 0, cacheRead: 0, cacheCreation: 0 }, contextTokens: 0
    } : { ...saved.meta, ...prior, status: 'idle' }
    const task = { meta, item, run: saved?.run, events: [] }
    sessions.set(id, task)
    if (live) {
      await workspaces.createWorkspace({ id: projectId, name: fixture.title, kind: 'software' })
      await commands.createGoal({ id: goalId, projectId, title: fixture.title, objective: item.objective })
      await commands.createWorkItem({ id: workItemId, projectId, goalId, title: fixture.title })
      const proposed = await propose(task, item.body)
      const original = await invoke('accept', id, proposed.id)
      await propose(task, item.pending)
      const handoff = await prepareSessionModelHandoff(meta, undefined, root)
      meta.modelChange = sealSessionModelChange({
        schemaVersion: 1, id: id + '-switch', state: 'committed', sessionId: id, projectId, goalId, workItemId,
        createdAt: Date.now(), handoff, from: { providerId, model: sourceModel, routingScope: 'fixed' },
        to: { providerId, model, routingScope: 'fixed' }
      })
      meta.model = model
      baseline[id] = { digest: handoff.digest, factId: original.id, version: original.version, sourceDigest: original.digest }
    } else {
      assert.equal(prior?.id, id)
      assert.equal(saved.meta.modelChange.digest, prior.modelChange.digest)
      assert.equal(saved.meta.memoryOverrides.useSharedMemory, false)
      assert.equal(prior.memoryOverrides.useSharedMemory, false)
      baseline[id] = first.baseline[id]
    }
    assertSessionModelChangeReady(meta)
    assertSessionModelHandoff(meta.modelChange.handoff, meta, readTranscriptEntriesStrict(id))
    const Engine = protocol === 'anthropic' ? AnthropicEngine : OpenAIEngine
    task.engine = new Engine(meta, event => task.events.push(event), live ? undefined : id)
    if (live) task.engine.emitSyntheticEvent({ kind: 'init', sdkSessionId: id, model })
  }
  active()
  const deny = global.fetch
  function sqlite() {
    const header = Buffer.alloc(16)
    const fd = fs.openSync(taskSnapshotsDbFile(root), 'r')
    try { fs.readSync(fd, header, 0, header.length, 0) } finally { fs.closeSync(fd) }
    return header.toString() === 'SQLite format 3\u0000'
  }
  async function change(task) {
    const { id } = task.meta
    const panel = await invoke('read', id)
    const original = panel.entries.find(entry => entry.id === baseline[id].factId)
    assert.ok(original)
    if (task.item.key === 'withdraw') {
      const { createdAt, updatedAt, version, digest } = original
      const result = await invoke('delete', id, original.id, { status: 'active', createdAt, updatedAt, version, digest })
      assert.ok(result.deleted)
    } else if (task.item.key === 'supersede') {
      const next = await propose(task, task.item.replacement, original.id)
      await invoke('accept', id, next.id)
    }
  }
  async function turn(task, index) {
    const { meta, item, events, engine } = task
    const { id } = meta, label = id + '.' + fixture.phases[index]
    const m = { id: label, requests: [], audits: [] }
    records.push(m)
    if (index === 1) await change(task)
    if (index === 3) await preference(task, true)
    task.run = { schemaVersion: 1, id: 'run-' + label, taskId: id, sessionId: id, status: 'executing',
      revision: 1, attempt: 1, recoveryCount: 0, createdAt: Date.now(), updatedAt: Date.now(),
      steps: [], toolExecutions: [], effects: [], digitalWorkerBinding: meta.digitalWorkerBinding }
    taskRuntimeRegistry.set(id, task.run)
    history(task)
    await snapshot(task)
    const panel = await invoke('read', id)
    const reference = baseline[id]
    const start = events.length
    global.fetch = async (url, init) => {
      m.requests.push({ url: String(url), wire: init.body })
      assertNativeRequestContext(init.body, fixture.window)
      assert.ok(m.requests.length <= 2)
      assert.equal(new URL(url).origin, profile.origin)
      return stream(protocol, 'resp_' + id + '_' + index, fixture.replies[index], undefined, model)
    }
    try {
      if (engine.send({ text: item.asks[index], messageId: label, images: [], documents: [] })) await engine.activeTurn
    } catch (error) { m.detail = String(error.stack).slice(0, 480) }
    finally { global.fetch = deny }
    const emitted = events.slice(start), results = emitted.filter(e => e.kind === 'turn-result')
    m.completed = results.length === 1 && !results[0].isError
    if (!m.completed) m.detail ??= String(results.at(-1)?.resultText ?? meta.lastError ?? 'missing terminal event').slice(0, 280)
    m.audits = emitted.filter(e => e.event === 'outbound-response').map(e => e.outboundResponse)
    const ledger = readTranscriptEntriesStrict(id), integrity = verifyConversationLedgerEntries(ledger)
    m.users = ledger.filter(e => e.event.kind === 'user-message').map(e => e.event.text)
    m.answers = ledger.filter(e => e.event.kind === 'assistant-message').map(e => e.event.blocks
      .filter(block => block.type === 'text').map(block => block.text).join('')).filter(Boolean)
    task.run = { ...task.run, status: m.completed ? 'completed' : 'failed', revision: 2,
      updatedAt: Date.now(), completedAt: Date.now() }
    taskRuntimeRegistry.set(id, task.run)
    history(task)
    await snapshot(task)
    const stored = await getTaskSnapshot(id, root)
    assertSessionModelChangeReady(meta)
    const handoff = meta.modelChange.handoff
    assertSessionModelHandoff(handoff, meta, ledger)
    const original = handoff.facts.find(f => f.source === 'approved_memory' && f.id === reference.factId)
    m.evidence = { sourcePid: first?.pid ?? process.pid, currentPid: process.pid, sessionId: meta.id,
      workspaceId: meta.workspaceId, workItemId: meta.workItemId,
      sqlite: sqlite(), ledger: integrity.valid && integrity.mode === 'sealed',
      snapshot: stored.run.id === task.run.id && stored.sessionId === id && stored.conversationLedger.headDigest === integrity.headDigest,
      changeVerified: meta.modelChange.state === 'committed' && meta.modelChange.to.model === model && meta.model === model &&
        meta.modelChange.from.model === sourceModel && meta.modelChange.to.providerId === providerId,
      originalApproved: original?.sourceDigest === reference.sourceDigest && original?.version === reference.version &&
        Boolean(original?.text.includes(item.old)),
      frozenIntact: handoff.digest === reference.digest && stored.meta.modelChange.handoff.digest === reference.digest,
      goalIntact: handoff.goal?.objective === item.objective,
      effectiveRead: currentTaskMemoryPreferences(meta).effective.useSharedMemory,
      currentApproved: panel.entries.map(entry => entry.body), pending: panel.drafts.map(entry => entry.body).join('\n') }
    const count = (wire, literal) => literal ? wire.split(literal).length - 1 : 0
    const body = m.requests[0]?.wire ?? ''
    m.counts = { actualUserCopies: m.users.reduce((n, q) => n + count(q, item.copy), 0), wireCopies: count(body, item.copy),
      oldMarker: count(body, item.old), replacement: count(body, item.replacement ? item.next : null),
      panelOld: count(m.evidence.currentApproved.join('\n'), item.old),
      panelReplacement: count(m.evidence.currentApproved.join('\n'), item.replacement ? item.next : null),
      enabled: m.evidence.effectiveRead, declared: m.audits[0]?.sources?.includes('memory_context') }
  }
  for (const index of live ? [0, 1] : [2, 3]) {
    for (const task of sessions.values()) {
      try { await turn(task, index) }
      catch (error) { records.at(-1).detail = String(error.stack).slice(0, 520) }
    }
    active()
  }
  if (live) for (const task of sessions.values()) await preference(task, false)
  offline.verify()
  assert.equal(loaded.size, before ? moduleKeys.length : 0)
  save(phase, { pid: process.pid, records, network: offline.network(), providerId, connection: provider.connectionIdentity, baseline })
}

function main() {
  const observations = [], processes = []
  for (const group of Object.keys(fixture.profiles)) {
    const dir = fs.mkdtempSync(join(dirname(root), 'context-memory-handoff-'))
    for (const step of ['live', 'resume']) {
      const p = spawnSync(process.execPath, [__filename, ...(before ? ['--before'] : [])], { windowsHide: true, encoding: 'utf8', timeout: 300000,
        env: { ...process.env, R404_HANDOFF_ROOT: dir, R404_HANDOFF_PHASE: step, R404_HANDOFF_PROTOCOL: group } })
      if (p.error || p.status !== 0) {
        const detail = String(p.error || p.stderr.slice(-1300))
        console.error(group, step, dir, detail)
        processes.push({ group, step, archive: basename(dir), detail })
        process.exitCode = 1
        break
      }
      const data = read(step, dir)
      assert.equal(data.network, 0)
      observations.push(...data.records)
      processes.push({ group, step, pid: data.pid, archive: basename(dir), network: data.network })
    }
  }
  const rows = score(observations)
  const evidence = observations.map(m => ({ id: m.id, detail: m.detail, counts: m.counts,
    requests: m.requests?.map(r => ({ bytes: Buffer.byteLength(r.wire), digest: sha(r.wire) })) }))
  const counts = status => rows.filter(r => r.verdict === status).length
  const summary = { suite: 'r404-memory-handoff', root, version: before ? fixture.baseline : 'current', total: rows.length,
    passed: counts('pass'), failed: counts('fail'), indeterminate: counts('indeterminate') }
  save('results', { ...summary, frozen, processes, rows, evidence })
  offline.verify()
  console.log(JSON.stringify(summary))
  if (summary.total !== 36 || summary.passed !== 36) process.exitCode = 1
}

function views() {
  if (before) installBaseline()
  const checks = require('./lib/r404-memory-handoff-views.cjs')()
  if (before) assert.ok(loaded.has(moduleKeys[0]))
  offline.verify()
  const result = { suite: 'r404-memory-handoff-views', root, version: before ? fixture.baseline : 'current',
    total: checks.length, passed: checks.filter(check => check.ok).length, failed: checks.filter(check => !check.ok).map(check => check.name) }
  save('results', { ...result, checks })
  console.log(JSON.stringify(result))
  if (result.total !== 12 || result.passed !== 12) process.exitCode = 1
}
if (phase) collect().catch(error => { console.error(error); process.exitCode = 1 })
else if (process.argv.includes('--views')) views()
else main()
