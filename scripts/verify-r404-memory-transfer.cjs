'use strict'
// One process at a time. The only replacements are the desktop shell, credential
// vault, transport and two synthetic read-only tools. No system tool runs.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const { join, basename, dirname } = require('node:path')
const { createHash } = require('node:crypto')
const { spawnSync, execFileSync } = require('node:child_process')
const { fixture, matrix, messageId, score } = require('./fixtures/r404-memory-transfer-score.cjs')
const stream = require('./lib/r404-memory-stream.cjs')
const cohort = process.env.R404_TRANSFER_COHORT
const phase = process.env.R404_TRANSFER_PHASE
const reopen = phase === 'reopen'
if (phase) {
  assert.ok(fixture.cohorts.includes(cohort))
  assert.ok(reopen || phase === 'live')
}
os.setPriority(0, os.constants.priority.PRIORITY_BELOW_NORMAL)
const isolate = require('./lib/r404-context-recovery.cjs')
const offline = isolate('memory-transfer', phase ? { root: process.env.R404_TRANSFER_ROOT } : {})
const { root } = offline
const baseline = 'fd9db38'
const before = process.argv.includes('--before')
const moduleKeys = ['src/main/session-runtime-continuation-context.ts', 'src/main/conversation-ledger-replay.ts']
const { model } = fixture
const memory = join(root, 'memory'), cwd = join(root, fixture.folder)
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
  'r404-memory-transfer.json': '0f87d445b21107e2b8d4ba25bd19645e722c12f7fe249fe75511a18f95e865a5',
  'r404-memory-transfer-score.cjs': '6ed0e8f8479b8edeac1ccea7fe8f6e4821da011648dbdafb0edc1f22d1cf5053'
}
for (const [file, hash] of Object.entries(frozen)) {
  assert.equal(sha(fs.readFileSync(join(__dirname, 'fixtures', file), 'utf8').replace(/\r\n/g, '\n')), hash)
}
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
    const source = execFileSync('git', ['show', baseline + ':' + key], { cwd: repo, encoding: 'utf8', windowsHide: true })
    loaded.add(key)
    mod._compile(transformSync(source, { loader: 'ts', format: 'cjs', target: 'node24' }).code, file)
  }
}
const project = row => ({ projectRoot: cwd, projectId: row.id + '-project' })
const owner = row => ({ ...project(row), sessionId: row.id, workItemId: row.id + '-work' })

async function collect() {
  require('tsx/esm/api').register()
  if (before) installBaseline()
  // Only this root's dummy token is supported. Nothing from the host vault.
  const token = 'synthetic-' + sha(root + '-atlas')
  const vault = require.resolve('../src/main/security/protected-storage-runtime')
  const protectedStorage = {
    isEncryptionAvailable: () => true, getSelectedStorageBackend: () => 'fixture',
    encryptString(value) { assert.equal(value, token); return Buffer.from('fixture') },
    decryptString(value) { assert.equal(value.toString(), 'fixture'); return token }
  }
  require.cache[vault] = { id: vault, filename: vault, loaded: true, exports: { protectedStorage } }
  const { addMemory, updateMemory, deleteMemory } = require('../src/main/memory/memory-manager')
  const { proposeMemoryDraft } = require('../src/main/memoryStore')
  const { openProjectWorkspaceStore } = require('../src/main/project-workspace/store')
  const { openProjectWorkspaceCommandService } = require('../src/main/project-workspace/command-service')
  const { getSettings } = require('../src/main/settings')
  const { createProvider, getProvider } = require('../src/main/providers')
  const { configureProviderHealthDir } = require('../src/main/providerHealth')
  configureProviderHealthDir(root)
  const settings = getSettings()
  settings.autoSkillLearningEnabled = false
  settings.memoryPreferences = { useSharedMemory: true, contributeSharedMemory: true }
  const providers = reopen ? read('fixture-provider-ids') : {}
  const byId = new Map()
  if (!reopen) {
    fs.mkdirSync(cwd)
    fs.writeFileSync(join(cwd, 'caogen.md'), 'Isolated museum atlas.', { flag: 'wx' })
    for (const [protocol, profile] of Object.entries(fixture.profiles)) {
      const anthropic = protocol === 'anthropic'
      const { id } = createProvider({
        name: profile.name, models: [model], baseUrl: profile.origin + '/v1',
        ...(anthropic ? { engine: 'anthropic', authMode: 'api-key', token } :
          { engine: 'openai', authMode: 'none', openaiProtocol: protocol }),
        advancedConfig: { schemaVersion: 1, runtime: { maxOutputTokens: fixture.outputLimit },
          modelProfiles: [{ model, contextWindow: fixture.window }] }
      })
      providers[protocol] = { id, connection: getProvider(id).connectionIdentity }
    }
    save('fixture-provider-ids', providers)
    const workspaces = await openProjectWorkspaceStore(root)
    const commands = await openProjectWorkspaceCommandService(root)
    const note = { title: fixture.title, source: 'synthetic-atlas' }
    for (const row of fixture.routes) {
      const { projectId, workItemId } = owner(row)
      await workspaces.createWorkspace({ id: projectId, name: fixture.title, kind: 'software' })
      const goalId = projectId + '-goal'
      await commands.createGoal({ id: goalId, projectId, title: fixture.title, objective: 'Check the museum atlas.' })
      await commands.createWorkItem({ id: workItemId, projectId, goalId, title: fixture.title })
      byId.set(row.id, await addMemory(memory, { ...note, ...owner(row), layer: 'working', body: row.memory.first + ' ' + row.quote }))
      await addMemory(memory, { ...note, ...project(row), layer: 'project', body: row.memory.project })
      await proposeMemoryDraft(project(row), memory, { ...note, kind: 'note', reason: 'pending', body: row.memory.unapproved })
    }
  }
  for (const { id, connection } of Object.values(providers)) assert.deepEqual(getProvider(id).connectionIdentity, connection)

  const { OpenAIEngine } = require('../src/main/openaiEngine')
  const { AnthropicEngine } = require('../src/main/anthropicEngine')
  const { sessionHistoryEntry } = require('../src/main/session-history-entry')
  const { listHistory, upsertHistory } = require('../src/main/history')
  const { readTranscriptEntriesStrict, verifyConversationLedgerEntries } = require('../src/main/transcript')
  const { assertNativeRequestContext } = require('../src/main/model/native-request-cost')
  const { taskRuntimeRegistry } = require('../src/main/task/task-runtime-registry')
  const { buildTaskSnapshot, saveTaskSnapshot, getTaskSnapshot } = require('../src/main/task/task-snapshot')
  const { writeActiveSessionRegistry } = require('../src/main/session-active-registry')
  const { persistMemoryPreferences } = require('../src/main/memory/memory-preference-transaction')
  const { restoreRuntimeContinuation } = require('../src/main/session-runtime-continuation-store')
  const { prepareRuntimeContinuation } = require('../src/main/session-runtime-continuation')
  const { prepareSessionTurnRoute } = require('../src/main/model/session-turn-route')
  const create = (kind, meta, emit, sdk, seq) => new (kind === 'openai' ? OpenAIEngine : AnthropicEngine)(meta, emit, sdk, seq)
  const records = [], tasks = []
  const active = () => writeActiveSessionRegistry(tasks.map(task => ({ ...task.engine.meta })), true)
  const history = task => upsertHistory(sessionHistoryEntry(task.engine.meta))
  const snapshot = async (task, created = false) => {
    const meta = task.engine.meta, transcript = created ? [] : readTranscriptEntriesStrict(meta.sdkSessionId)
    await saveTaskSnapshot(buildTaskSnapshot({ meta, transcript, run: task.run, lastSeq: transcript.at(-1)?.seq ?? 0,
      eventCount: transcript.length, reason: created ? 'created' : 'important-event' }), root)
  }
  for (const row of fixture.routes) {
    const { id } = row
    const auto = [row.from, row.to].includes('anthropic')
    const { projectId, workItemId } = owner(row)
    const providerId = providers[row.from].id
    const properties = reopen ? listHistory().find(item => item.id === id) : {
      id, sdkSessionId: id, providerId, engine: getProvider(providerId).engine, createdAt: Date.now(), title: fixture.title,
      cwd, taskStrategy: 'execute', permissionMode: 'default', costUsd: 0, digitalWorkerBinding: { kind: 'unscoped' },
      workspaceId: projectId, goalId: projectId + '-goal', workItemId, businessLineId: 'studio',
      ...(auto ? { model: 'auto', routingScope: 'global', routingControl: { kind: 'auto' } } : { model, routingScope: 'fixed' })
    }
    assert.equal(properties?.sdkSessionId, id)
    const meta = { ...properties, status: 'idle', usage: { input: 0, output: 0, cacheRead: 0, cacheCreation: 0 }, contextTokens: 0 }
    if (reopen) restoreRuntimeContinuation(meta)
    const events = [], emit = event => events.push(event)
    const run = reopen ? (await getTaskSnapshot(id, root)).run : {
      schemaVersion: 1, id: 'run-' + id, sessionId: id, taskId: id, status: 'executing', revision: 1, attempt: 1,
      recoveryCount: 0, createdAt: meta.createdAt, updatedAt: meta.createdAt, steps: [], toolExecutions: [],
      effects: [], digitalWorkerBinding: meta.digitalWorkerBinding
    }
    taskRuntimeRegistry.set(id, run)
    const engine = create(meta.engine, meta, emit, reopen ? id : undefined)
    const task = { row, events, emit, run, auto, engine }
    tasks.push(task)
    if (!reopen) {
      await snapshot(task, true)
      engine.emitSyntheticEvent({ kind: 'init', sdkSessionId: id, model })
    }
  }
  const deny = global.fetch
  async function turn(task, index) {
    const { row, events } = task
    const target = index < 2 ? row.from : row.to
    const providerId = providers[target].id
    const name = fixture.phases[index], { user, answer } = row.turns[index]
    const m = { id: [cohort, row.id, name].join('.'), requests: [], audits: [], events: [], delivered: false, sealed: false }
    records.push(m)
    const start = events.length
    const payload = { text: user, messageId: messageId(cohort, row, index), images: [], documents: [] }
    const meta = task.engine.meta
    if (index === 2) {
      await persistMemoryPreferences(root, meta, { useSharedMemory: false }, {
        current: () => task.engine.meta === meta, active, history: () => history(task), snapshot: () => snapshot(task)
      })
      if (!task.auto) await task.engine.setModel(model, providerId)
    }
    if (task.auto) {
      const providerName = fixture.profiles[target].name, reason = 'Synthetic atlas transfer'
      prepareSessionTurnRoute(meta, payload, { kind: 'routed', providerId, providerName, model, reason,
        decision: { providerId, providerName, model, selectionReason: reason } })
    }
    const capture = () => {
      const after = events.slice(start)
      const results = after.filter(e => e.kind === 'turn-result')
      m.audits = after.filter(e => e.event === 'outbound-response').map(e => e.outboundResponse)
      m.delivered = results.length === 1 && !results[0].isError
      if (!m.delivered) m.detail ??= String(results.at(-1)?.resultText ?? task.engine.meta.lastError ?? 'Turn declined').slice(0, 220)
      const ledger = readTranscriptEntriesStrict(row.id)
      const seal = verifyConversationLedgerEntries(ledger)
      m.sealed = seal.valid && seal.mode === 'sealed'
      m.events = ledger.map(e => e.event).filter(e =>
        ['user-message', 'assistant-message', 'tool-start', 'tool-result', 'permission-request', 'permission-resolved'].includes(e.kind))
      const current = task.engine.meta
      m.session = current.id
      m.project = current.workspaceId
      m.sharedOverride = current.memoryOverrides?.useSharedMemory
      m.mode = current.runtimeContinuation?.contextMode
    }
    if (task.auto && index === 2) {
      try {
        task.engine = await prepareRuntimeContinuation({ session: task.engine, payload, run: task.run, emit: task.emit, create,
          install: async next => {
            task.engine = next
            active()
            history(task)
            await snapshot(task)
          } })
      } catch (e) {
        m.detail = 'Continuation declined: ' + String(e.message).slice(0, 200)
        capture()
        return
      }
    }
    if (index) {
      task.run = { ...task.run, id: 'run-' + row.id + '-' + name, status: 'executing', revision: 1,
        createdAt: Date.now(), updatedAt: Date.now(), completedAt: undefined }
      taskRuntimeRegistry.set(row.id, task.run)
      await snapshot(task)
    }
    const { engine } = task
    // No fallback to a real file, command, desktop or network action.
    let called = 0
    engine.nativeToolRuntime.executeToolWithPermission = async (tool, input, id) => {
      const item = index === 0 && row.items[called++]
      if (!item || tool !== item.name || id !== item.id || JSON.stringify(input) !== JSON.stringify(item.input)) {
        return { ok: false, output: 'No synthetic result for this tool.' }
      }
      return { ok: !item.isError, output: item.body }
    }
    global.fetch = async (url, init) => {
      const n = m.requests.length
      m.requests.push({ url: String(url), wire: init.body })
      assertNativeRequestContext(init.body, fixture.window)
      assert.ok(n < 4)
      const protocol = Object.keys(fixture.profiles).find(p => new URL(url).origin === fixture.profiles[p].origin)
      assert.ok(protocol)
      return stream(protocol, 'resp_' + row.id + '_' + name + '_' + n, answer, index === 0 && row.items[n], model)
    }
    try {
      if (engine.send(payload)) await engine.activeTurn
    } catch (e) { m.detail = String(e.message).slice(0, 220) }
    finally { global.fetch = deny }
    capture()
    task.run = { ...task.run, status: m.delivered ? 'completed' : 'failed', revision: task.run.revision + 1,
      updatedAt: Date.now(), completedAt: Date.now() }
    taskRuntimeRegistry.set(row.id, task.run)
    history(task)
    await snapshot(task)
  }
  for (const index of reopen ? [3] : [0, 1, 2]) {
    for (const task of tasks) {
      if (index === 1) {
        const old = byId.get(task.row.id)
        const next = await updateMemory(memory, old.id, { body: task.row.memory.updated, expectedUpdatedAt: old.updatedAt }, owner(task.row))
        assert.equal(next?.body, task.row.memory.updated)
        byId.set(task.row.id, next)
      }
      try { await turn(task, index) }
      catch (error) {
        const id = [cohort, task.row.id, fixture.phases[index]].join('.')
        const record = records.find(r => r.id === id) ?? { id }
        record.error = String(error.stack).slice(0, 300)
        if (!records.includes(record)) records.push(record)
      }
    }
    active()
  }
  if (!reopen) {
    for (const task of tasks) {
      assert.equal(await deleteMemory(memory, byId.get(task.row.id).id, owner(task.row)), true)
    }
  }
  assert.equal(loaded.size, before ? moduleKeys.length : 0)
  offline.verify()
  save(phase, { network: offline.network(), records, pid: process.pid })
}

function main() {
  if (process.argv.includes('--identities')) {
    if (before) installBaseline()
    const checks = require('./lib/r404-memory-transfer-identities.cjs')()
    const result = { suite: 'r404-memory-transfer-identities', version: before ? baseline : 'current',
      root, passed: checks.filter(c => c.ok).length, total: checks.length, failed: checks.filter(c => !c.ok).map(c => c.name) }
    save('results', { ...result, checks })
    assert.equal(loaded.size, before ? moduleKeys.length : 0)
    offline.verify()
    console.log(JSON.stringify(result))
    if (result.passed !== 17 || result.total !== 17) process.exitCode = 1
    return
  }
  const observations = [], processes = []
  for (const group of fixture.cohorts) {
    const dir = fs.mkdtempSync(join(dirname(root), 'context-memory-transfer-'))
    for (const step of ['live', 'reopen']) {
      const p = spawnSync(process.execPath, [__filename, ...(before ? ['--before'] : [])], { windowsHide: true, encoding: 'utf8', timeout: 180000,
        env: { ...process.env, R404_TRANSFER_ROOT: dir, R404_TRANSFER_PHASE: step, R404_TRANSFER_COHORT: group } })
      if (p.error || p.status !== 0) {
        console.error(group, step, dir, p.error || p.stderr.slice(-1300))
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
  const evidence = observations.map(m => ({ id: m.id, detail: m.detail,
    requests: m.requests?.map(r => ({ bytes: Buffer.byteLength(r.wire), digest: sha(r.wire) })) }))
  const passed = rows.filter(r => r.status === 'passed').length
  const summary = { suite: 'r404-memory-transfer', root, version: before ? baseline : 'current', total: rows.length, passed,
    failed: rows.filter(r => r.status === 'failed').length,
    indeterminate: rows.filter(r => r.status === 'indeterminate').length }
  save('results', { ...summary, frozen, processes, rows, evidence })
  offline.verify()
  console.log(JSON.stringify(summary))
  if (passed !== 48 || observations.length !== 48 || rows.length !== matrix.length || processes.length !== 4) {
    process.exitCode = 1
    console.error(rows.filter(r => r.status !== 'passed').slice(0, 4))
  }
}

if (phase) collect().catch(e => { console.error(e); process.exitCode = 1 })
else main()
