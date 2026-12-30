'use strict'
// Three stages in a single fully isolated app profile. No UI, credential or server.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { join, relative, resolve, sep } = require('node:path')
const { spawnSync, execFileSync } = require('node:child_process')
const { createHash } = require('node:crypto')
const { fixture, matrix: original, score } = require('./fixtures/r404-memory-continuity-score.cjs')
const transfer = require('./fixtures/r404-memory-compression-transfer.json')
const variant = ['wide', 'compact', 'ordinary'].find(mode => process.argv.includes('--' + mode)) ?? 'original'
const extra = transfer.variants[variant]
const matrix = original.filter(row => variant === 'original' || transfer.rows.includes(row.id) === Boolean(extra))
const shortWindow = extra?.window ?? 8192
const mode = ['before', 'upgrade'].find(name => process.argv.includes('--' + name)) ?? 'current'
const phase = process.env.R404_MEMORY_CONTINUITY_PHASE
const offline = require('./lib/r404-context-recovery.cjs')('memory-continuity',
  phase ? { root: process.env.R404_MEMORY_CONTINUITY_ROOT } : {})
const { root } = offline
const read = name => JSON.parse(fs.readFileSync(join(root, name + '.json'), 'utf8'))
const save = (name, value) => fs.writeFileSync(join(root, name + '.json'), JSON.stringify(value, null, 2), { flag: 'wx' })
const memory = join(root, 'memory'), cwd = join(root, 'harbor')
process.env.CAOGEN_HOME = root
for (const key of ['OPENAI_API_KEY', 'OPENAI_BASE_URL', 'ANTHROPIC_API_KEY', 'ANTHROPIC_BASE_URL']) delete process.env[key]
process.env.CAOGEN_MEMORY_DIR = memory
process.env.CAOGEN_LEARNING_DIR = join(root, 'learning')
delete process.env.CAOGEN_TEMPORARY_PROFILE_ID
const model = 'harbor-model'
const taskId = (role, protocol) => protocol + '-harbor-' + role.toLowerCase()
const tasks = matrix.filter(row => row.id.endsWith('.open')).map(({ id, protocol }) => ({
  role: id[0], protocol, id: taskId(id[0], protocol), projectId: id[0] === 'B' ? fixture.projectB : fixture.projectA
}))
const marker = fixture.markers
const base = 'e84c8ce'
const previous = new Set()
const modules = ['openaiEngine', 'anthropicEngine', 'native-layered-prompt', 'agent/context-pack-persistence']
  .map(file => 'src/main/' + file + '.ts')
function installHistoricalModules() {
  const { Module } = require('node:module')
  const { transformSync } = require('esbuild')
  const source = resolve(__dirname, '..'), load = Module._extensions['.ts']
  Module._extensions['.ts'] = (mod, file) => {
    const key = relative(source, file).split(sep).join('/')
    if (!modules.includes(key)) return load(mod, file)
    const text = execFileSync('git', ['show', base + ':' + key], { cwd: source, windowsHide: true, encoding: 'utf8' })
    previous.add(key)
    mod._compile(transformSync(text, { loader: 'ts', format: 'cjs', target: 'node24' }).code, file)
  }
}
const scope = projectId => ({ projectId, projectRoot: cwd })
const owner = task => ({ ...scope(task.projectId), sessionId: task.id, workItemId: task.id + '-work' })
const profileId = (protocol, kind) => protocol + '-harbor-' + kind
const profileKind = role => role === 'C' ? 'short' : 'base'
const profiles = fixture.protocols.flatMap(protocol =>
  (protocol === 'chat' ? ['base', 'switch', 'short'] : ['base', 'switch']).map(kind => {
    const id = profileId(protocol, kind)
    return { name: id, engine: protocol === 'anthropic' ? 'anthropic' : 'openai',
      ...(protocol === 'anthropic' ? {} : { openaiProtocol: protocol }),
      baseUrl: 'http://127.0.0.1:' + (kind === 'switch' ? 2 : 1) + '/v1',
      authMode: protocol === 'anthropic' ? 'api-key' : 'none', models: [model],
      advancedConfig: { schemaVersion: 1, runtime: { maxOutputTokens: 1000 },
        modelProfiles: [{ model, contextWindow: kind === 'short' ? shortWindow : 65536 }] } }
  }))

const stream = require('./lib/r404-memory-stream.cjs')

async function run() {
  // Canonical Workspace reads also have dynamic imports using emitted .js paths.
  require('tsx/esm/api').register()
  const old = phase !== 'seed' && (mode === 'before' || (phase === 'live' && mode === 'upgrade'))
  if (old) installHistoricalModules()
  // The credential-free loopback option is restricted to OpenAI. Keep only
  // opaque fixture labels on disk and accept exactly two local dummy values.
  const labels = new Map(profiles.filter(p => p.engine === 'anthropic').map(p => [
    p.name, 'synthetic-' + createHash('sha256').update(root + p.name).digest('hex')
  ]))
  const protectedStorage = {
    isEncryptionAvailable: () => true, getSelectedStorageBackend: () => 'fixture',
    encryptString(value) {
      const label = [...labels].find(([, token]) => token === value)?.[0]
      assert.ok(label)
      return Buffer.from(label)
    },
    decryptString(value) { const token = labels.get(value.toString()); assert.ok(token); return token }
  }
  const vault = require.resolve('../src/main/security/protected-storage-runtime')
  require.cache[vault] = { id: vault, filename: vault, loaded: true, exports: { protectedStorage } }
  const { addMemory, updateMemory, deleteMemory } = require('../src/main/memory/memory-manager')
  const { acceptMemoryDraft, deleteMemoryEntry, proposeMemoryDraft } = require('../src/main/memoryStore')
  const { createTrustedUserLearningDecision } = require('../src/main/learning/learning-security')
  const { openProjectWorkspaceStore } = require('../src/main/project-workspace/store')
  const { openProjectWorkspaceCommandService } = require('../src/main/project-workspace/command-service')
  const { getSettings } = require('../src/main/settings')
  const { createProvider, getProvider } = require('../src/main/providers')
  const settings = getSettings()
  settings.autoSkillLearningEnabled = false
  settings.memoryPreferences = { useSharedMemory: true, contributeSharedMemory: true }
  const authority = createTrustedUserLearningDecision('synthetic-harbor-user')
  const item = { title: 'Harbor inventory', source: 'synthetic-harbor' }
  const note = async (project, body, supersedes) => {
    const draft = await proposeMemoryDraft(project, memory, { ...item, kind: 'note', reason: 'fixture', body, supersedes })
    return (await acceptMemoryDraft(project, memory, draft.id, authority)).id
  }
  const a = scope(fixture.projectA), b = scope(fixture.projectB)
  if (phase === 'seed') {
    fs.mkdirSync(cwd)
    fs.writeFileSync(join(cwd, 'caogen.md'), 'Isolated inventory project.', { flag: 'wx' })
    const identities = Object.fromEntries(profiles.map(p => [p.name,
      createProvider(labels.has(p.name) ? { ...p, token: labels.get(p.name) } : p).id]))
    const workspace = await openProjectWorkspaceStore(root)
    for (const id of [a.projectId, b.projectId]) await workspace.createWorkspace({ id, name: fixture.title, kind: 'software' })
    const commands = await openProjectWorkspaceCommandService(root)
    const saved = { private: {}, identities, connections: profiles.map(p => getProvider(identities[p.name]).connectionIdentity) }
    for (const projectId of [a.projectId, b.projectId]) {
      await commands.createGoal({ id: projectId + '-goal', projectId, title: fixture.title, objective: 'Record inventory' })
    }
    for (const task of tasks) {
      const { id, projectId, role } = task
      await commands.createWorkItem({ id: id + '-work', projectId, goalId: projectId + '-goal', title: fixture.title })
      if (role === 'A' || role === 'B') saved.private[id] = await addMemory(memory,
        { ...item, ...owner(task), layer: 'working', body: role === 'A' ? marker.own1 : marker.foreignOwn })
    }
    saved.layerA = await addMemory(memory, { ...item, ...a, layer: 'project', body: marker.layer1 })
    saved.layerB = await addMemory(memory, { ...item, ...b, layer: 'project', body: marker.foreignLayer })
    saved.noteA = await note(a, marker.note1)
    saved.noteB = await note(b, marker.foreignNote)
    await proposeMemoryDraft(a, memory, { ...item, kind: 'note', reason: 'pending', body: marker.pending })
    await addMemory(memory, { ...item, layer: 'user', body: marker.shared })
    offline.verify()
    save('seed', saved)
    return
  }
  const saved = read('seed')
  assert.deepEqual(profiles.map(p => getProvider(saved.identities[p.name]).connectionIdentity), saved.connections)
  const { OpenAIEngine } = require('../src/main/openaiEngine')
  const { AnthropicEngine } = require('../src/main/anthropicEngine')
  const { sessionHistoryEntry } = require('../src/main/session-history-entry')
  const { listHistory, upsertHistory } = require('../src/main/history')
  const { readTranscriptEntriesStrict, verifyConversationLedgerEntries } = require('../src/main/transcript')
  const { restoreContextPack } = require('../src/main/agent/context-pack-persistence')
  const { assertNativeRequestContext } = require('../src/main/model/native-request-cost')
  const { taskRuntimeRegistry } = require('../src/main/task/task-runtime-registry')
  const { buildTaskSnapshot, saveTaskSnapshot, getTaskSnapshot } = require('../src/main/task/task-snapshot')
  require('../src/main/providerHealth').configureProviderHealthDir(root)
  const restore = phase === 'restore'
  const records = [], chains = restore ? read('chains') : {}
  const sessions = []
  for (const task of tasks) {
    const { id, protocol, role, projectId } = task
    const providerId = saved.identities[profileId(protocol, profileKind(role))]
    const route = getProvider(providerId)
    const properties = restore ? listHistory().find(h => h.id === id) : {
      id, sdkSessionId: id, providerId, model, engine: route.engine, createdAt: Date.now(), title: fixture.title,
      cwd, routingScope: 'fixed', taskStrategy: 'execute', permissionMode: 'default', costUsd: 0,
      digitalWorkerBinding: { kind: 'unscoped' },
      workspaceId: projectId, goalId: projectId + '-goal', workItemId: id + '-work', businessLineId: 'studio'
    }
    assert.ok(properties && properties.sdkSessionId === id && properties.workspaceId === projectId)
    if (restore && role === 'A') assert.equal(properties.memoryOverrides?.useSharedMemory, false)
    const meta = { ...properties, status: 'idle', usage: { input: 0, output: 0, cacheRead: 0, cacheCreation: 0 }, contextTokens: 0 }
    const events = []
    const run = restore ? (await getTaskSnapshot(id, root)).run : {
      schemaVersion: 1, id: 'run-' + id, sessionId: id, taskId: id, status: 'executing', revision: 1, attempt: 1,
      recoveryCount: 0, createdAt: meta.createdAt, updatedAt: meta.createdAt, steps: [], toolExecutions: [],
      effects: [], digitalWorkerBinding: meta.digitalWorkerBinding
    }
    if (!restore) await saveTaskSnapshot(buildTaskSnapshot({ meta, run, transcript: [], lastSeq: 0, eventCount: 0, reason: 'created' }), root)
    taskRuntimeRegistry.set(id, run)
    const engine = new (protocol === 'anthropic' ? AnthropicEngine : OpenAIEngine)(meta, e => events.push(e), restore ? id : undefined)
    if (!restore) engine.emitSyntheticEvent({ kind: 'init', sdkSessionId: id, model })
    sessions.push({ ...task, engine, events })
  }
  const deny = global.fetch
  let tools = 0
  async function send(task, observation) {
    const { engine, events, protocol, id, role } = task
    const { text, repeat, length } = observation
    const input = text + (repeat || '').repeat(length ? extra?.repeatLength ?? length : 0)
    const priorPack = role === 'C' ? restoreContextPack(root, id)?.digest : undefined
    const messageId = protocol + '-' + observation.id
    const m = { id: observation.id, protocol, summaries: [] }
    records.push(m)
    const start = events.length
    const reply = observation.id === 'A.copy' ? fixture.quotedReply : fixture.reply
    let requests = 0
    global.fetch = async (url, init) => {
      const selected = getProvider(engine.meta.providerId)
      assert.ok(String(url).startsWith(selected.baseUrl + '/'))
      const request = JSON.parse(init.body)
      assertNativeRequestContext(request, role === 'C' ? shortWindow : 65536)
      if (!request.stream) {
        assert.equal(protocol, 'chat')
        assert.ok(m.summaries.length < 10)
        const source = request.messages.at(-1).content
        m.summaries.push(source)
        const echoed = ['ACCESSORY_C56', ...Object.values(marker)].filter(value => source.includes(value))
        return Response.json({ choices: [{ message: { role: 'assistant', content: 'Earlier inventory references. ' + echoed.join(' ') },
          finish_reason: 'stop' }], usage: { prompt_tokens: 35, completion_tokens: 12, total_tokens: 47 } })
      }
      requests++
      assert.equal(requests, 1)
      m.wire = init.body
      m.current = JSON.stringify((request.messages ?? request.input).findLast(row => row.role === 'user')?.content)
      m.cursor = Boolean(request.previous_response_id)
      m.chain = m.cursor ? chains[request.previous_response_id] : ''
      assert.equal(typeof m.chain, 'string')
      const responseId = 'resp_' + messageId.replace(/[^a-z0-9]/gi, '_')
      if (protocol === 'responses') {
        assert.ok(!Object.hasOwn(chains, responseId))
        chains[responseId] = [m.chain, JSON.stringify(request.input), reply].join('\n')
      }
      return stream(protocol, responseId, reply)
    }
    try {
      assert.equal(engine.send({ text: input, messageId, images: [], documents: [] }), true)
      await engine.activeTurn
      const emitted = events.slice(start)
      tools += emitted.filter(event => ['tool-start', 'permission-request'].includes(event.kind)).length
      const turns = emitted.filter(event => event.kind === 'turn-result')
      const audit = emitted.filter(event => event.event === 'outbound-response' && event.outboundResponse.phase !== 'summary')
      const issue = turns.at(-1)?.isError ? turns.at(-1)?.resultText || engine.meta.lastError : undefined
      if (issue) m.detail = String(issue).slice(0, 160)
      m.delivered = requests === 1 && turns.length === 1 && !turns[0].isError && audit.length === 1
      m.memoryListed = audit.some(event => event.outboundResponse.sources.includes('memory_context'))
      const ledger = readTranscriptEntriesStrict(id)
      const seal = verifyConversationLedgerEntries(ledger)
      assert.ok(seal.valid && seal.mode === 'sealed')
      const visible = ledger.flatMap(({ event }) => event.kind === 'user-message' ? [event.text] :
        event.kind === 'assistant-message' ? [event.blocks.filter(b => b.type === 'text').map(b => b.text).join('')] : [])
      m.recorded = visible.at(-2) === input && visible.at(-1) === reply
      m.visible = visible.join('\n')
      if (role === 'C') {
        const after = restoreContextPack(root, id)
        if (after && after.digest !== priorPack) m.pack = after.summary
      }
    } catch (e) {
      m.error = String(e.message).slice(0, 240)
    } finally {
      global.fetch = deny
    }
  }
  async function group(name, shared) {
    const rows = matrix.filter(row => row.id === name)
    for (const row of rows) {
      const task = sessions.find(t => t.protocol === row.protocol && t.role === name[0])
      if (shared !== undefined) task.engine.meta.memoryOverrides = { useSharedMemory: shared }
      if (name === 'A.change') await task.engine.setModel(model, saved.identities[profileId(row.protocol, 'switch')])
      await send(task, row)
    }
  }
  async function remove(role, project, layer, entry) {
    await deleteMemoryEntry(project, memory, entry, authority)
    assert.equal(await deleteMemory(memory, layer.id, project), true)
    for (const task of tasks.filter(t => t.role === role)) {
      assert.equal(await deleteMemory(memory, saved.private[task.id].id, owner(task)), true)
    }
  }
  if (restore) {
    for (const name of ['A.restore', 'B.restore', 'S.restore', 'C.restore']) await group(name)
    settings.memoryPreferences.useSharedMemory = false
    await group('B.defaultOff')
    settings.memoryPreferences.useSharedMemory = true
    await group('B.defaultOn')
  } else {
    assert.equal(phase, 'live')
    for (const name of ['A.open', 'B.open', 'S.open', 'C.open']) await group(name)
    const revise = async (entry, body, scope) => {
      const result = await updateMemory(memory, entry.id, { body, expectedUpdatedAt: entry.updatedAt }, scope)
      assert.equal(result?.body, body)
      return result
    }
    for (const task of tasks.filter(t => t.role === 'A')) await revise(saved.private[task.id], marker.own2, owner(task))
    const nextLayer = await revise(saved.layerA, marker.layer2, a)
    const nextNote = await note(a, marker.note2, saved.noteA)
    await group('A.revise')
    await group('C.pack')
    await group('A.private', false)
    await group('A.allow', true)
    await group('A.change', false)
    await group('A.confirm', true)
    await remove('A', a, nextLayer, nextNote)
    await group('A.delete')
    await group('A.none', false)
    await group('A.copy')
    await group('A.keep')
    for (const task of sessions) upsertHistory(sessionHistoryEntry(task.engine.meta))
    await remove('B', b, saved.layerB, saved.noteB)
    save('chains', chains)
  }
  offline.verify()
  assert.equal(tools, 0)
  if (old) assert.deepEqual([...previous].sort(), [...modules].sort())
  save(phase, { records, tools, network: offline.network() })
}

function main() {
  const observations = []
  for (const name of ['seed', 'live', 'restore']) {
    const p = spawnSync(process.execPath, [__filename, '--' + variant, '--' + mode], { windowsHide: true, encoding: 'utf8', timeout: 180000,
      env: { ...process.env, R404_MEMORY_CONTINUITY_PHASE: name, R404_MEMORY_CONTINUITY_ROOT: root } })
    if (p.error) throw p.error
    if (p.status !== 0) {
      console.error(root, name, p.stderr.slice(-1200))
      process.exitCode = 1
      break
    }
    if (name === 'seed') continue
    const data = read(name)
    assert.equal(data.network, 0)
    assert.equal(data.tools, 0)
    observations.push(...data.records)
  }
  const rows = score(observations).filter(row => matrix.some(test => test.protocol === row.protocol && test.id === row.id))
  const failed = rows.filter(row => row.status === 'failed')
  const indeterminate = rows.filter(row => row.status === 'indeterminate')
  const passed = rows.length - failed.length - indeterminate.length
  const compression = observations.filter(m => m.id.startsWith('C.')).map(m => ({
    id: m.id, summaries: m.summaries.length, savedInThisTurn: Boolean(m.pack), detail: m.detail }))
  const result = { suite: 'r404-memory-continuity', root, variant, mode, synthetic: true, processes: 3, network: offline.network(), compression,
    total: rows.length, passed, failed, indeterminate }
  save('results', { ...result, rows })
  offline.verify()
  console.log(JSON.stringify(result, null, 2))
  const expected = extra ? 3 : variant === 'ordinary' ? 51 : 54
  if (passed !== expected || rows.length !== expected || observations.length !== expected) process.exitCode = 1
}
if (phase) run().catch(e => { console.error(e); process.exitCode = 1 })
else main()
