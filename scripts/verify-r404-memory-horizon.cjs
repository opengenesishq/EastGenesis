'use strict'
// No network, UI or host credentials. The seed and recovery process never overlap.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { join, basename, dirname } = require('node:path')
const { createHash } = require('node:crypto')
const { spawnSync, execFileSync } = require('node:child_process')
const os = require('node:os')
const { fixture, matrix, score } = require('./fixtures/r404-memory-horizon-score.cjs')
const stream = require('./lib/r404-memory-stream.cjs')
const before = process.argv.includes('--before')
const phase = process.env.R404_HORIZON_PHASE
const layout = process.env.R404_HORIZON_LAYOUT
if (phase) {
  assert.ok(phase === 'seed' || phase === 'resume')
  assert.ok(Object.hasOwn(fixture.layouts, layout))
}
os.setPriority(0, os.constants.priority.PRIORITY_BELOW_NORMAL)
const offline = require('./lib/r404-context-recovery.cjs')('memory-horizon', phase ? { root: process.env.R404_HORIZON_ROOT } : {})
const { root } = offline
const memory = join(root, 'memory'), cwd = join(root, 'harbor-room')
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
  'r404-memory-horizon.json': '8245f95d3af043dde7adb9cf3a8c9d0c319a9348b8d8fa6d10e79b5a07e2a4b8',
  'r404-memory-horizon-score.cjs': 'ca47fbdc615f17b4e4b9d36ba64edb8684de85d59229bdfd9334e5b7513a4e82'
}
for (const [file, hash] of Object.entries(frozen)) {
  assert.equal(sha(fs.readFileSync(join(__dirname, 'fixtures', file), 'utf8').replace(/\r\n/g, '\n')), hash)
}
const moduleKeys = ['src/main/openaiEngine.ts', 'src/main/conversation-ledger-replay.ts', 'src/main/session-runtime-continuation-context.ts']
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
const owner = id => ({ projectRoot: cwd, projectId: id + '-project', sessionId: id, workItemId: id + '-work' })

function scenario(TranscriptWriter, { id, item }) {
  const writer = new TranscriptWriter()
  const config = fixture.layouts[layout]
  for (const [n, [question, answer]] of item.turns.entries()) {
    const messageId = id + '-question-' + n
    writer.next({ kind: 'user-message', messageId, text: question })
    writer.next({ kind: 'assistant-message', blocks: [{ type: 'text', text: answer }] })
    writer.next({ kind: 'turn-result', messageId, subtype: 'success', isError: false })
    if (n === 1) {
      writer.next({ kind: 'user-message', localOnly: true, messageId: id + '-local', text: item.hidden })
      writer.next({ kind: 'turn-result', localOnly: true, messageId: id + '-local', subtype: 'success', isError: false })
      writer.next({ kind: 'user-message', messageId: id + '-rejected', text: item.blocked })
      writer.next({ kind: 'turn-result', messageId: id + '-rejected', subtype: 'routing-blocked', isError: true })
    }
    if (config.after === n) for (let i = 0; i < config.events; i++) writer.next({ ...fixture.padding })
  }
  return writer.readAll()
}

async function collect() {
  require('tsx/esm/api').register()
  if (before) installBaseline()
  const token = 'synthetic-' + sha(root + '-harbor')
  const vault = require.resolve('../src/main/security/protected-storage-runtime')
  const protectedStorage = {
    isEncryptionAvailable: () => true, getSelectedStorageBackend: () => 'fixture',
    encryptString(value) { assert.equal(value, token); return Buffer.from('fixture') },
    decryptString(value) { assert.equal(value.toString(), 'fixture'); return token }
  }
  require.cache[vault] = { id: vault, filename: vault, loaded: true, exports: { protectedStorage } }
  const { model } = fixture
  const { addMemory, updateMemory, deleteMemory, layeredMemoryRevision } = require('../src/main/memory/memory-manager')
  const { buildEffectiveMemoryPrompt } = require('../src/main/memory/memory-retriever')
  const { openProjectWorkspaceStore } = require('../src/main/project-workspace/store')
  const { openProjectWorkspaceCommandService } = require('../src/main/project-workspace/command-service')
  const { getSettings } = require('../src/main/settings')
  const { createProvider, getProvider } = require('../src/main/providers')
  require('../src/main/providerHealth').configureProviderHealthDir(root)
  const settings = getSettings()
  settings.autoSkillLearningEnabled = false
  settings.memoryPreferences = { useSharedMemory: false, contributeSharedMemory: false }
  const { OpenAIEngine } = require('../src/main/openaiEngine')
  const { AnthropicEngine } = require('../src/main/anthropicEngine')
  const { sessionHistoryEntry } = require('../src/main/session-history-entry')
  const { listHistory, upsertHistory } = require('../src/main/history')
  const { TranscriptWriter, readTranscriptEntriesStrict, restoreTranscriptIfMissing,
    transcriptFile, verifyConversationLedgerEntries } = require('../src/main/transcript')
  const { assertNativeRequestContext } = require('../src/main/model/native-request-cost')
  const { taskRuntimeRegistry } = require('../src/main/task/task-runtime-registry')
  const { buildTaskSnapshot, saveTaskSnapshot, getTaskSnapshot, taskSnapshotsDbFile } = require('../src/main/task/task-snapshot')
  const rows = matrix.filter(row => row.layout === layout)
  const prompt = row => buildEffectiveMemoryPrompt({ ...owner(row.id), rootDir: memory, query: row.item.request, sharedMemoryAllowed: () => false })
  const sealed = entries => {
    const integrity = verifyConversationLedgerEntries(entries)
    return integrity.valid && integrity.mode === 'sealed'
  }
  const saveSnapshot = (meta, run, transcript) => saveTaskSnapshot(buildTaskSnapshot({ meta, run, transcript,
    lastSeq: transcript.at(-1).seq, lastEventId: transcript.at(-1).eventId, eventCount: transcript.length, reason: 'important-event' }), root)
  if (phase === 'seed') {
    const providers = {}, records = []
    fs.mkdirSync(cwd)
    fs.writeFileSync(join(cwd, 'caogen.md'), 'Isolated harbor project.', { flag: 'wx' })
    for (const [protocol, profile] of Object.entries(fixture.profiles)) {
      const { id } = createProvider({
        name: profile.name, models: [model], baseUrl: profile.origin + '/v1',
        ...(protocol === 'anthropic' ? { engine: 'anthropic', authMode: 'api-key', token } :
          { engine: 'openai', authMode: 'none', openaiProtocol: protocol }),
        advancedConfig: { schemaVersion: 1, runtime: { maxOutputTokens: fixture.output },
          modelProfiles: [{ model, contextWindow: fixture.window }] }
      })
      providers[protocol] = { id, connection: getProvider(id).connectionIdentity }
    }
    const workspaces = await openProjectWorkspaceStore(root)
    const commands = await openProjectWorkspaceCommandService(root)
    const entries = new Map()
    for (const row of rows) {
      const { id, item } = row
      const { projectId, workItemId } = owner(id)
      await workspaces.createWorkspace({ id: projectId, name: fixture.title, kind: 'software' })
      const goalId = projectId + '-goal'
      await commands.createGoal({ id: goalId, projectId, title: fixture.title, objective: 'Compare the harbor schedule.' })
      await commands.createWorkItem({ id: workItemId, projectId, goalId, title: fixture.title })
      entries.set(id, await addMemory(memory, { title: fixture.title, source: 'synthetic-harbor', ...owner(id), layer: 'working',
        body: item.old + ' ' + item.copy }))
      const providerId = providers[row.protocol].id
      const meta = { id, sdkSessionId: id, providerId, engine: getProvider(providerId).engine, createdAt: Date.now(),
        title: fixture.title, cwd, taskStrategy: 'execute', permissionMode: 'default', costUsd: 0, digitalWorkerBinding: { kind: 'unscoped' },
        workspaceId: projectId, goalId, workItemId, businessLineId: 'studio', model, routingScope: 'fixed', status: 'idle',
        usage: { input: 0, output: 0, cacheRead: 0, cacheCreation: 0 }, contextTokens: 0 }
      const run = { schemaVersion: 1, id: 'run-' + id, sessionId: id, taskId: id, status: 'completed', revision: 1, attempt: 1,
        recoveryCount: 0, createdAt: meta.createdAt, updatedAt: meta.createdAt, completedAt: meta.createdAt, steps: [],
        toolExecutions: [], effects: [], digitalWorkerBinding: meta.digitalWorkerBinding }
      restoreTranscriptIfMissing(id, scenario(TranscriptWriter, row))
      const ledger = readTranscriptEntriesStrict(id)
      assert.ok(sealed(ledger))
      await saveSnapshot(meta, run, ledger)
      upsertHistory(sessionHistoryEntry(meta))
    }
    for (const row of rows) {
      const { id, item } = row, old = entries.get(id)
      const oldPrompt = await prompt(row)
      const revision = layeredMemoryRevision(old)
      const mutated = item.new ?
        (await updateMemory(memory, old.id, { body: item.new, expectedUpdatedAt: old.updatedAt, expectedRevision: revision }, owner(id)))?.body === item.new :
        await deleteMemory(memory, old.id, owner(id), old.updatedAt, revision)
      records.push({ id, oldPrompt, mutated })
    }
    offline.verify()
    assert.equal(loaded.size, before ? moduleKeys.length : 0)
    save(phase, { pid: process.pid, providers, records, network: offline.network() })
    return
  }
  const seed = read('seed'), records = []
  const deny = global.fetch
  const initialDb = taskSnapshotsDbFile(root)
  const header = Buffer.alloc(16)
  const fd = fs.openSync(initialDb, 'r')
  try { fs.readSync(fd, header, 0, header.length, 0) } finally { fs.closeSync(fd) }
  for (const row of rows) {
    const { id, item, protocol } = row
    const m = { id, requests: [], audits: [] }
    records.push(m)
    try {
      const snapshot = await getTaskSnapshot(id, root)
      const prior = listHistory().find(entry => entry.id === id)
      const provider = seed.providers[protocol]
      assert.equal(prior.sdkSessionId, id)
      assert.equal(prior.providerId, provider.id)
      assert.deepEqual(getProvider(provider.id).connectionIdentity, provider.connection)
      const meta = { ...snapshot.meta, ...prior, status: 'idle' }
      const start = readTranscriptEntriesStrict(id)
      const { oldPrompt, mutated } = seed.records.find(record => record.id === id)
      const evidence = m.evidence = { seedProcess: seed.pid, resumeProcess: process.pid, oldPrompt, mutated,
        sqlite: header.toString() === 'SQLite format 3\u0000',
        snapshot: snapshot.sessionId === id && snapshot.run.sessionId === id && snapshot.execution.sdkSessionId === id &&
          snapshot.transcript.length === start.length && snapshot.conversationLedger.headDigest === start.at(-1).digest &&
          snapshot.transcript.every((entry, i) => entry.digest === start[i].digest),
        session: meta.id, workspace: meta.workspaceId, workItem: meta.workItemId, sealedBefore: sealed(start),
        entries: start.length, noise: start.filter(entry => entry.event.event === fixture.padding.event).length,
        latestPrompt: await prompt(row) }
      // Check the same instant as the SQLite snapshot. A reopened engine appends
      // its own init event before getTranscript(), which is measured separately.
      evidence.firstScreen = new TranscriptWriter(id).read().length
      const run = { ...snapshot.run, id: 'reopened-' + id, status: 'executing', createdAt: Date.now(), updatedAt: Date.now(), completedAt: undefined }
      taskRuntimeRegistry.set(id, run)
      await saveSnapshot(meta, run, start)
      const events = [], Engine = protocol === 'anthropic' ? AnthropicEngine : OpenAIEngine
      const file = transcriptFile(id)
      const realRead = fs.readFileSync
      const stats = m.stats = { ledgerBytes: fs.statSync(file).size, reads: 0, bytesRead: 0 }
      fs.readFileSync = function (path, ...args) {
        const content = realRead.call(this, path, ...args)
        if (path === file) {
          stats.reads++
          stats.bytesRead += Buffer.byteLength(content)
        }
        return content
      }
      const timer = performance.now()
      try {
        const engine = new Engine(meta, e => events.push(e), id)
        stats.reopenMs = Math.round(performance.now() - timer)
        stats.reopenReads = stats.reads
        stats.screenAfterInit = engine.getTranscript().length
        assert.equal(stats.screenAfterInit, Math.min(fixture.firstScreenLimit, start.length + 1))
        global.fetch = async (url, init) => {
          m.requests.push({ url: String(url), wire: init.body })
          assertNativeRequestContext(init.body, fixture.window)
          assert.ok(m.requests.length <= 2)
          assert.equal(new URL(url).origin, fixture.profiles[protocol].origin)
          return stream(protocol, 'resp_' + id, fixture.reply, undefined, model)
        }
        if (engine.send({ text: item.request, messageId: id + '-resume', images: [], documents: [] })) await engine.activeTurn
      } catch (error) { m.detail = String(error.stack).slice(0, 400) }
      finally {
        stats.totalMs = Math.round(performance.now() - timer)
        stats.peakRssKiB = process.resourceUsage().maxRSS
        global.fetch = deny
        fs.readFileSync = realRead
      }
      const after = readTranscriptEntriesStrict(id)
      evidence.sealedAfter = sealed(after)
      evidence.prefixStable = start.every((entry, i) => entry.digest === after[i]?.digest)
      const turns = events.filter(e => e.kind === 'turn-result')
      m.completed = turns.length === 1 && !turns[0].isError
      if (!m.completed) m.detail ??= String(turns.at(-1)?.resultText ?? meta.lastError ?? 'missing terminal event').slice(0, 250)
      m.audits = events.filter(e => e.event === 'outbound-response').map(e => e.outboundResponse)
      m.replay = events.filter(e => e.event === 'conversation-ledger-replay').map(e => e.detail)
      const visible = after.map(entry => entry.event).filter(e => !e.localOnly && e.messageId !== id + '-rejected')
      m.users = visible.filter(e => e.kind === 'user-message').map(e => e.text)
      m.answers = visible.filter(e => e.kind === 'assistant-message').map(e =>
        e.blocks.filter(block => block.type === 'text').map(block => block.text).join('')).filter(Boolean)
    } catch (error) { m.detail = String(error.stack).slice(0, 480) }
  }
  offline.verify()
  assert.equal(loaded.size, before ? moduleKeys.length : 0)
  save(phase, { pid: process.pid, records, network: offline.network() })
}

function controls() {
  if (before) installBaseline()
  const { runtimeConversationReplay } = require('../src/main/session-runtime-continuation-context')
  const recover = before ? (meta, ledger, id, retry) => {
    // Exact pre-change Chat and Responses selection, including the retry slice.
    const entries = meta.runtimeContinuation ? ledger : ledger.slice(-1000)
    const cut = retry && id ? entries.findLastIndex(({ event }) => event.kind === 'user-message' && event.messageId === id) : -1
    const history = cut >= 0 ? entries.slice(0, cut) : entries
    return { history, replay: runtimeConversationReplay(meta, history, id) }
  } : require('../src/main/openai-recovery-history').replayOpenAiHistory
  const checks = require('./lib/r404-memory-horizon-controls.cjs')(recover)
  if (before) assert.deepEqual([...loaded].sort(), moduleKeys.filter(key => !key.endsWith('/openaiEngine.ts')).sort())
  offline.verify()
  const summary = { suite: 'r404-memory-horizon-controls', root, version: before ? fixture.baseline : 'current',
    total: checks.length, passed: checks.filter(check => check.ok).length, failed: checks.filter(check => !check.ok).map(check => check.name) }
  save('results', { ...summary, checks })
  console.log(JSON.stringify(summary))
  if (summary.passed !== 20 || checks.length !== 20) process.exitCode = 1
}

function main() {
  const observations = [], processes = []
  for (const group of Object.keys(fixture.layouts)) {
    const dir = fs.mkdtempSync(join(dirname(root), 'context-memory-horizon-'))
    for (const step of ['seed', 'resume']) {
      const p = spawnSync(process.execPath, [__filename, ...(before ? ['--before'] : [])], { windowsHide: true, encoding: 'utf8', timeout: 240000,
        env: { ...process.env, R404_HORIZON_ROOT: dir, R404_HORIZON_PHASE: step, R404_HORIZON_LAYOUT: group } })
      if (p.error || p.status !== 0) {
        const detail = String(p.error || p.stderr.slice(-1300))
        console.error(group, step, dir, detail)
        processes.push({ group, step, archive: basename(dir), detail })
        process.exitCode = 1
        break
      }
      const data = read(step, dir)
      assert.equal(data.network, 0)
      if (step === 'resume') observations.push(...data.records)
      processes.push({ group, step, pid: data.pid, archive: basename(dir), network: data.network })
    }
  }
  const rows = score(observations)
  const evidence = observations.map(m => ({ id: m.id, detail: m.detail, stats: m.stats, replay: m.replay,
    requests: m.requests?.map(r => ({ bytes: Buffer.byteLength(r.wire), digest: sha(r.wire) })) }))
  const counts = status => rows.filter(r => r.verdict === status).length
  const summary = { suite: 'r404-memory-horizon', root, version: before ? fixture.baseline : 'current', total: rows.length,
    passed: counts('pass'), failed: counts('fail'), indeterminate: counts('indeterminate') }
  save('results', { ...summary, frozen, processes, rows, evidence })
  offline.verify()
  console.log(JSON.stringify(summary))
  if (summary.total !== 18 || summary.passed !== 18) process.exitCode = 1
}

if (phase) collect().catch(error => { console.error(error); process.exitCode = 1 })
else if (process.argv.includes('--controls')) controls()
else main()
