'use strict'
// Real IPC callbacks and temporary files. No Electron, provider, GUI or user profile.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { join, dirname, basename, resolve } = path
const { randomUUID, createHash } = require('node:crypto')
const { Module } = require('node:module')
const { execFileSync } = require('node:child_process')
const { transformSync } = require('esbuild')
const repo = resolve(__dirname, '..')
const temp = join(repo, 'tmp', 'r404')
fs.mkdirSync(temp, { recursive: true })
const probe = process.argv.includes('--probe')
const before = process.argv.includes('--before')
const restartRecovery = probe && process.env.EG_TEST_RECOVERY
const base = '06f8b9d'
const root = fs.realpathSync(probe ? process.env.EG_TEST_KNOWLEDGE_PATH : fs.mkdtempSync(join(temp, 'knowledge-storage-')))
const anchor = fs.realpathSync(temp)
assert.equal(dirname(probe ? dirname(root) : root), anchor)
assert.match(basename(probe ? dirname(root) : root), /^knowledge-storage-[a-zA-Z0-9]+$/)
for (const key of ['USERPROFILE', 'HOME', 'APPDATA', 'LOCALAPPDATA', 'TEMP', 'TMP', 'TMPDIR',
  'CAOGEN_USER_DATA_DIR', 'CAOGEN_USER_DATA', 'ELECTRON_OVERRIDE_DIST_PATH']) process.env[key] = root
require('tsx/cjs')
global.fetch = require('node:net').Socket.prototype.connect = () => { throw Error('Network disabled') }
const original = Module._extensions['.ts']
const modules = ['durable-file', 'ipc/knowledge-handlers', ...['project-session-purge',
  'session-deletion-coordinator', 'session-deletion-journal', 'project-deletion-coordinator',
  'project-deletion-journal'].map(name => 'data-lifecycle/' + name)].map(name => 'src/main/' + name + '.ts')
if (restartRecovery === 'project') modules.push('src/main/project-deletion-effect.ts')
const loaded = new Set()
let injected
const faultFs = { ...fs }
for (const op of ['fsyncSync', 'renameSync', 'linkSync', 'unlinkSync', 'closeSync']) {
  faultFs[op] = (...args) => {
    if (op !== 'closeSync') injected?.(op, ...args)
    const result = fs[op](...args)
    if (probe && process.env.EG_TEST_INTERRUPT === 'after' && op === 'renameSync' && basename(args[1]) === 'alpha.json') {
      process.exit(82)
    }
    if (probe && process.env.EG_TEST_INTERRUPT === 'link' && op === 'linkSync') process.exit(83)
    if (op === 'closeSync') injected?.(op, ...args)
    return result
  }
}
Module._extensions['.ts'] = (mod, file) => {
  const key = path.relative(repo, file).split(path.sep).join('/')
  if (!modules.includes(key)) return original(mod, file)
  loaded.add(key)
  const source = before
    ? execFileSync('git', ['show', base + ':' + key], { cwd: repo, encoding: 'utf8', windowsHide: true })
    : fs.readFileSync(file, 'utf8')
  if (key === modules[0] || key === modules[1]) {
    const local = mod.require.bind(mod)
    mod.require = id => id === 'node:fs' ? faultFs : local(id)
  }
  mod._compile(transformSync(source, { loader: 'ts', format: 'cjs', target: 'node24' }).code, file)
}

const channels = new Map()
let dir = root, state
function reset() {
  dir = probe ? root : fs.mkdtempSync(join(root, 'case-'))
  state = { project: 'project-a', createdAt: 71, status: 'idle', sent: [], role: 'main', isDestroyed: () => false }
  injected = undefined
}
const stub = (dependency, exports) => {
  const id = require.resolve(dependency)
  require.cache[id] = { id, filename: id, loaded: true, exports }
}
stub('electron', { app: { getPath: () => dir }, BrowserWindow: { fromWebContents: sender => sender },
  ipcMain: { handle: (name, fn) => channels.set(name, fn) } })
stub('../src/main/desktop-window-registry', { desktopWindowRole: sender => sender.role })
stub('../src/main/task-window', { taskSessionForWindow: sender => sender.session })
stub('../src/main/sessionManager', { sessionManager: {
  whenInitialized: async () => state.initializing,
  get: id => ({ meta: { id, createdAt: state.createdAt, workspaceId: state.project, status: state.status, cwd: dir } }),
  send: async (id, turn) => { state.sent.push({ id, text: turn.text }); state.started?.resolve(); await state.delivering; return true }
} })
require('../src/main/ipc/knowledge-handlers').registerKnowledgeIpc()
const { purgeStandaloneSessionFiles, purgeProjectSessionData, scanStandaloneSessionResiduals,
  scanProjectSessionResiduals } = require('../src/main/data-lifecycle/project-session-purge')
const { SessionDeletionJournal } = require('../src/main/data-lifecycle/session-deletion-journal')
const { ProjectDeletionJournal } = require('../src/main/data-lifecycle/project-deletion-journal')
const { deleteStandaloneSession, resumeSessionDeletions } = require('../src/main/data-lifecycle/session-deletion-coordinator')
const { purgeProjectPermanently, resumeProjectDeletions, verifyProjectDeletionProof } = require('../src/main/data-lifecycle/project-deletion-coordinator')
const { DataRetentionAuthorityStore } = require('../src/main/data-lifecycle/retention-authority-store')
const { openProjectWorkspaceStore } = require('../src/main/project-workspace/store')
const { historyStoreDocument } = require('../src/main/history-store-format')
const { withDataLifecycleMutation } = require('../src/main/data-lifecycle/data-lifecycle-mutation-lock')
let projectEffects
if (restartRecovery === 'project') {
  stub('../src/main/task/task-kernel', {
    TaskKernel: class { constructor() { throw Error('Conflict must stop before creating an operation') } }
  })
  projectEffects = require('../src/main/project-deletion-effect')
}
const index = () => join(dir, 'knowledge-index')
const invoke = (action, id, ...args) => channels.get('knowledge:' + action)({ sender: state }, id, ...args)
const note = (content, id = 'same-note') => ({ id, title: 'Shared title', content, source: 'manual.md' })
const save = (id = 'alpha', content = 'saffrongrove') => invoke('store', id, [note(content)])
const ask = (id = 'alpha', query = 'saffrongrove') => invoke('ask', id, query)
const clear = (id = 'alpha') => invoke('clear', id)
const bytes = file => fs.readFileSync(file, 'utf8')
const names = () => fs.readdirSync(index())
const onlyFile = () => {
  const payloads = names().filter(name => !name.endsWith('.binding.json'))
  assert.equal(payloads.length, 1)
  return join(index(), payloads[0])
}
const bindingFile = () => {
  const name = names().find(name => name.endsWith('.binding.json'))
  assert.ok(name, 'binding metadata missing')
  return join(index(), name)
}
function legacy(id = 'alpha', content = 'saffrongrove') {
  fs.mkdirSync(index(), { recursive: true })
  const file = join(index(), id + '.json')
  fs.writeFileSync(file, JSON.stringify([note(content)]), { flag: 'wx' })
  return file
}
function history(createdAt = 71, project = 'project-a') {
  const file = join(dir, 'sessions.json')
  fs.writeFileSync(file, JSON.stringify(historyStoreDocument([{ id: 'alpha', sdkSessionId: 'sdk-a', cwd: dir,
    status: 'closed', workspaceId: project, createdAt, updatedAt: 72 }])))
  return file
}
async function project() {
  const workspace = await openProjectWorkspaceStore(dir)
  await workspace.createWorkspace({ id: 'project-a', name: 'Knowledge retention fixture', kind: 'software' })
  history()
  await workspace.deleteWorkspace('project-a')
}
const pause = target => ({ afterPhase: phase => { if (phase === target) throw Error('fixture pause') } })
const stopSession = async (phase = 'prepared') => {
  await assert.rejects(deleteStandaloneSession('alpha', 'sdk-a', dir, pause(phase)), /fixture pause/)
  return new SessionDeletionJournal(dir)
}
function replaceSame(file) {
  const raw = bytes(file)
  fs.renameSync(file, join(dir, 'previous-' + randomUUID()))
  fs.writeFileSync(file, raw, { flag: 'wx' })
}
function restart(query) {
  return JSON.parse(execFileSync(process.execPath, [__filename, '--probe', ...(before ? ['--before'] : [])], {
    cwd: repo, env: { ...process.env, EG_TEST_KNOWLEDGE_PATH: dir, EG_TEST_QUERY: query }, encoding: 'utf8', windowsHide: true
  }))
}
function interrupt(phase) {
  assert.throws(() => execFileSync(process.execPath, [__filename, '--probe', ...(before ? ['--before'] : [])], {
    cwd: repo, env: { ...process.env, EG_TEST_KNOWLEDGE_PATH: dir, EG_TEST_INTERRUPT: phase },
    windowsHide: true, stdio: ['ignore', 'pipe', 'pipe']
  }), error => error.status === ({ before: 81, after: 82, link: 83 })[phase])
}
async function capturedResume(run) {
  const prior = console.warn, warnings = []
  console.warn = (...messages) => { warnings.push(messages.join(' ')) }
  try { return { completed: (await run()).map(result => result.operationId), warnings } }
  finally { console.warn = prior }
}
function recoveryProbe(kind) {
  return JSON.parse(execFileSync(process.execPath, [__filename, '--probe', ...(before ? ['--before'] : [])], {
    cwd: repo, env: { ...process.env, EG_TEST_KNOWLEDGE_PATH: dir, EG_TEST_RECOVERY: kind },
    windowsHide: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']
  }))
}
function assertPending(result, operationId, completed = []) {
  assert.deepEqual(result.completed, completed)
  assert.equal(result.warnings.length, 1)
  assert.ok(result.warnings[0].includes(operationId))
  assert.match(result.warnings[0], /知识库清除已暂停/)
  assert.ok(!result.warnings[0].includes(dir) && !result.warnings[0].includes('saffrongrove'))
}
async function assertSessionPaused() {
  const pending = new SessionDeletionJournal(dir).getPendingSession('alpha')
  await assert.rejects(deleteStandaloneSession('alpha', 'sdk-a', dir), /知识库/)
  assertPending(await capturedResume(() => resumeSessionDeletions(dir)), pending.operationId)
  assert.deepEqual(new SessionDeletionJournal(dir).getPendingSession('alpha'), pending)
}
async function assertProjectPaused() {
  const pending = new ProjectDeletionJournal(dir).getPendingProject('project-a')
  await assert.rejects(purgeProjectPermanently('project-a', dir), /知识库/)
  assertPending(await capturedResume(() => resumeProjectDeletions(dir)), pending.operationId)
  assert.deepEqual(new ProjectDeletionJournal(dir).getPendingProject('project-a'), pending)
}
const checks = []
async function check(name, fn) {
  reset()
  try { await fn(); checks.push({ name, ok: true }) }
  catch (error) { checks.push({ name, ok: false, error: String(error.message).slice(0, 230) }) }
  finally { injected = undefined }
}
async function run() {
  reset()
  assert.deepEqual([...loaded].sort(), [...modules].sort())
  if (probe) {
    if (restartRecovery) {
      const result = await capturedResume(() => projectEffects
        ? projectEffects.resumeProjectPermanentDeletionEffects(dir) : resumeSessionDeletions(dir))
      console.log(JSON.stringify(result))
      return
    }
    if (process.env.EG_TEST_INTERRUPT) {
      injected = (op, from, to) => {
        if (process.env.EG_TEST_INTERRUPT === 'before' && op === 'renameSync' && basename(to) === 'alpha.json') process.exit(81)
      }
      await save('alpha', 'silvermountain')
      throw Error('requested interruption not reached')
    }
    const result = await ask('alpha', process.env.EG_TEST_QUERY)
    console.log(JSON.stringify({ hitCount: result.hitCount, sent: state.sent.length }))
    return
  }
  await check('legacy read and restart leave old bytes unchanged', async () => {
    const file = legacy(), raw = bytes(file)
    assert.equal((await ask()).accepted, true)
    assert.deepEqual(restart('saffrongrove'), { hitCount: 1, sent: 1 })
    assert.equal(bytes(file), raw)
  })
  await check('first authorized legacy edit upgrades in place and preserves other documents', async () => {
    const file = legacy()
    await invoke('store', 'alpha', [note('eldergrove', 'other'), note('cedargrove')])
    const value = JSON.parse(bytes(bindingFile()))
    assert.equal(value.schemaVersion, 1)
    assert.equal(value.sessionId, 'alpha')
    assert.equal(value.createdAt, 71)
    assert.deepEqual(JSON.parse(bytes(file)).map(doc => doc.content), ['cedargrove', 'eldergrove'])
    assert.equal(value.contentDigest, createHash('sha256').update(bytes(file)).digest('hex'))
    assert.ok(!/cedargrove|eldergrove|saffrongrove|manual\.md/.test(bytes(bindingFile())))
    assert.equal(onlyFile(), file)
    assert.equal((await ask()).accepted, false)
    assert.deepEqual(restart('eldergrove'), { hitCount: 1, sent: 1 })
  })
  await check('new documents reopen, clear removes the index, restart cannot resurrect it', async () => {
    await save()
    assert.deepEqual(restart('saffrongrove'), { hitCount: 1, sent: 1 })
    assert.equal((await clear()).cleared, true)
    assert.deepEqual(names(), [])
    assert.deepEqual(restart('saffrongrove'), { hitCount: 0, sent: 0 })
  })
  await check('new names cannot alias case variants or oversized legacy filenames', async () => {
    await save('Alpha')
    await save('alpha', 'lilacgarden')
    const long = 'n'.repeat(256)
    await save(long)
    assert.equal(names().filter(item => !item.endsWith('.binding.json')).length, 3)
    assert.equal((await ask('Alpha')).accepted, true)
    assert.equal((await ask('alpha')).accepted, false)
    await clear('alpha')
    assert.equal((await ask('Alpha')).accepted, true)
    assert.equal((await ask(long)).accepted, true)
  })
  await check('path traversal is refused and reserved device or stream names use checked fallback paths', async () => {
    for (const id of ['../other', '..', 'a/b', 'a\\b', 'x'.repeat(257)]) await assert.rejects(save(id), /会话身份/)
    const reserved = ['NUL', 'CON', 'prn.old', 'aux', 'LPT1', 'com2.txt', 'x:stream']
    injected = (op, from, to) => {
      if (op === 'renameSync' || op === 'linkSync') {
        assert.equal(dirname(to), index())
        assert.match(basename(to), /^\.v1\.[a-f0-9]{64}\.(?:binding|docs)\.json$/)
      }
    }
    for (const id of reserved) {
      await save(id)
      assert.equal((await ask(id)).accepted, true)
    }
    assert.equal(names().length, reserved.length * 2)
  })
  await check('capacity applies to distinct IDs and a rejected write leaves all bytes intact', async () => {
    const batch = Array.from({ length: 200 }, (_, i) => note('example' + i, 'item-' + i))
    assert.equal((await invoke('store', 'alpha', [...batch, ...batch])).stored, 200)
    const file = onlyFile(), raw = bytes(file)
    await assert.rejects(save(), /200/)
    assert.equal(bytes(file), raw)
  })
  for (const [label, modify] of [
    ['unknown schema', value => {
      const { digest, ...body } = value
      body.schemaVersion = 81
      return { ...body, digest: createHash('sha256').update(JSON.stringify(body)).digest('hex') }
    }],
    ['changed original text', value => { (value.docs ?? value)[0].content = 'unapproved'; return value }],
    ['malformed legacy record', () => [{ id: 'bad', content: 71 }]],
    ['repeated IDs', () => [note('first'), note('second')]]
  ]) await check(label + ' blocks ask, overwrite and clear', async () => {
    const source = legacy()
    await save()
    const file = label === 'unknown schema' && names().some(name => name.endsWith('.binding.json')) ? bindingFile() : source
    const raw = JSON.stringify(modify(JSON.parse(bytes(file))))
    fs.writeFileSync(file, raw)
    await assert.rejects(ask(), /知识库/)
    await assert.rejects(save(), /知识库/)
    await assert.rejects(clear(), /知识库/)
    assert.equal(bytes(file), raw)
    assert.equal(state.sent.length, 0)
  })
  for (const key of ['project', 'createdAt']) await check('new ' + key + ' cannot reuse an old session index', async () => {
    await save()
    const file = onlyFile(), raw = bytes(file)
    state[key] = key === 'project' ? 'project-b' : 93
    await assert.rejects(ask(), /知识库/)
    await assert.rejects(save(), /知识库/)
    await assert.rejects(clear(), /知识库/)
    assert.equal(bytes(file), raw)
    assert.equal(state.sent.length, 0)
  })
  await check('role remains authorized but the queued Session is rebound during initialization', async () => {
    const gate = Promise.withResolvers()
    state.initializing = gate.promise
    const pending = save()
    state.createdAt++
    gate.resolve()
    await assert.rejects(pending, /归属/)
    assert.equal(fs.existsSync(index()), false)
  })
  await check('revoked task window while waiting for lifecycle lock cannot write', async () => {
    const entered = Promise.withResolvers(), release = Promise.withResolvers()
    const held = withDataLifecycleMutation(dir, async () => { entered.resolve(); await release.promise })
    await entered.promise
    state.role = 'task'; state.session = 'alpha'
    const pending = save()
    await new Promise(resolve => setImmediate(resolve))
    state.session = 'beta'
    release.resolve()
    await held
    await assert.rejects(pending, /其他任务/)
    assert.equal(fs.existsSync(index()), false)
  })
  await check('pending model dispatch holds no mutation lock and cannot return revoked citations', async () => {
    await save()
    state.started = Promise.withResolvers()
    const delivery = Promise.withResolvers()
    state.delivering = delivery.promise
    const pending = ask()
    await state.started.promise
    await clear()
    delivery.resolve()
    await assert.rejects(pending, /知识库/)
    assert.equal((await ask()).accepted, false)
  })
  await check('pending permanent deletion prevents further reads, edits and ordinary clear', async () => {
    await save()
    const file = onlyFile(), raw = bytes(file)
    await new SessionDeletionJournal(dir).begin('alpha', 'sdk-a')
    await assert.rejects(ask(), /删除/)
    await assert.rejects(save(), /删除/)
    await assert.rejects(clear(), /删除/)
    assert.equal(bytes(file), raw)
  })
  await check('file synchronization fault preserves old bytes and the queue can retry', async () => {
    const file = legacy(), raw = bytes(file), error = Error('flush lost')
    injected = op => { if (op === 'fsyncSync') throw error }
    await assert.rejects(save('alpha', 'later'), e => e === error)
    injected = undefined
    assert.equal(bytes(file), raw)
    assert.equal(onlyFile(), file)
    await save('alpha', 'later')
    assert.equal((await ask('alpha', 'later')).accepted, true)
  })
  await check('changed target while publishing is not overwritten or cleared', async () => {
    const file = legacy(), replacement = JSON.stringify([note('changed-while-writing')])
    injected = op => { if (op === 'closeSync') fs.writeFileSync(file, replacement) }
    await assert.rejects(save('alpha', 'unrelated'), /已变化/)
    assert.equal(bytes(file), replacement)
    assert.equal(onlyFile(), file)
  })
  await check('window revocation at publication cancels first create and cleans its own temporary', async () => {
    state.role = 'task'; state.session = 'alpha'
    injected = op => { if (op === 'closeSync') state.session = 'another' }
    await assert.rejects(save(), /其他任务/)
    assert.deepEqual(names(), [])
  })
  await check('failed clear is reported and can be retried without loss of the live index', async () => {
    const file = legacy(), raw = bytes(file), error = Error('unlink denied')
    injected = op => { if (op === 'unlinkSync') throw error }
    await assert.rejects(clear(), e => e === error)
    injected = undefined
    assert.equal(bytes(file), raw)
    assert.equal((await ask()).accepted, true)
    await clear()
    assert.deepEqual(names(), [])
  })
  await check('metadata without a first payload exposes nothing and allows its owner to retry', async () => {
    const error = Error('first document publication interrupted')
    injected = (op, from, to) => { if (op === 'linkSync' && basename(to) === 'alpha.json') throw error }
    await assert.rejects(save(), e => e === error)
    injected = undefined
    assert.equal(names().length, 1)
    assert.ok(!bytes(bindingFile()).includes('saffrongrove'))
    assert.deepEqual(restart('saffrongrove'), { hitCount: 0, sent: 0 })
    await save()
    assert.equal((await ask()).accepted, true)
  })
  await check('interrupt before the data rename preserves exact prior data and never promotes the stage', async () => {
    const file = legacy(), original = bytes(file)
    interrupt('before')
    assert.equal(bytes(file), original)
    assert.deepEqual(restart('saffrongrove'), { hitCount: 1, sent: 1 })
    assert.deepEqual(restart('silvermountain'), { hitCount: 0, sent: 0 })
    assert.equal(names().filter(name => name.endsWith('.tmp')).length, 1)
    await save('alpha', 'thirdrevision')
    assert.equal((await ask('alpha', 'thirdrevision')).accepted, true)
    await clear()
    assert.deepEqual(names(), [])
  })
  await check('previous digest cannot legitimize unrelated replacement bytes after interruption', async () => {
    const file = legacy()
    interrupt('before')
    replaceSame(file)
    await assert.rejects(ask(), /知识库/)
    await assert.rejects(clear(), /知识库/)
    assert.ok(fs.existsSync(file))
  })
  await check('interrupt after the commit point exposes the new version on actual process restart', async () => {
    await save()
    interrupt('after')
    assert.deepEqual(restart('silvermountain'), { hitCount: 1, sent: 1 })
    assert.deepEqual(restart('saffrongrove'), { hitCount: 0, sent: 0 })
    assert.equal(names().filter(name => name.endsWith('.tmp')).length, 0)
  })
  await check('clear retry removes only metadata after the payload was already removed', async () => {
    await save()
    const binding = bindingFile()
    const error = Error('metadata unlink denied')
    injected = (op, file) => { if (op === 'unlinkSync' && file === binding) throw error }
    await assert.rejects(clear(), e => e === error)
    injected = undefined
    assert.deepEqual(names(), [basename(binding)])
    assert.equal((await ask()).accepted, false)
    await clear()
    assert.deepEqual(names(), [])
  })
  await check('ambiguous payloads and an unbound fallback path remain read-only', async () => {
    await save()
    const data = onlyFile(), raw = bytes(data)
    const secondary = bindingFile().replace('.binding.json', '.docs.json')
    fs.writeFileSync(secondary, raw, { flag: 'wx' })
    await assert.rejects(ask(), /知识库/)
    await assert.rejects(save(), /知识库/)
    await assert.rejects(clear(), /知识库/)
    assert.throws(() => purgeStandaloneSessionFiles(dir, 'alpha', 'sdk-a'), /知识库/)
    assert.equal(bytes(data), raw)
    assert.equal(bytes(secondary), raw)
  })
  await check('a valid digest cannot authorize a manifest pointing outside its own session', async () => {
    await save()
    const manifest = bindingFile(), file = onlyFile(), prior = bytes(file)
    const foreign = join(dir, 'neighbour.json')
    fs.writeFileSync(foreign, prior, { flag: 'wx' })
    const { digest, ...body } = JSON.parse(bytes(manifest))
    body.filename = '../neighbour.json'
    fs.writeFileSync(manifest, JSON.stringify({ ...body, digest: createHash('sha256').update(JSON.stringify(body)).digest('hex') }))
    await assert.rejects(ask(), /知识库/)
    await assert.rejects(clear(), /知识库/)
    assert.throws(() => purgeStandaloneSessionFiles(dir, 'alpha', 'sdk-a'), /知识库/)
    assert.equal(bytes(foreign), prior)
    assert.equal(bytes(file), prior)
  })
  await check('a crash between link and unlink leaves a pair requiring inspection, never automatic cleanup', async () => {
    const data = legacy(), prior = bytes(data)
    interrupt('link')
    const files = names()
    assert.equal(fs.lstatSync(bindingFile()).nlink, 2)
    await assert.rejects(ask(), /知识库/)
    await assert.rejects(clear(), /知识库/)
    assert.equal(bytes(data), prior)
    assert.deepEqual(names(), files)
  })
  await check('replacing a recorded incomplete candidate with identical bytes blocks a later clear', async () => {
    legacy()
    interrupt('before')
    await save('alpha', 'thirdrevision')
    const temp = join(index(), names().find(name => name.endsWith('.tmp')))
    replaceSame(temp)
    const files = names()
    await assert.rejects(clear(), /知识库/)
    assert.deepEqual(names(), files)
    assert.equal((await ask('alpha', 'thirdrevision')).accepted, true)
  })
  for (const kind of ['hard link', 'directory junction']) await check(kind + ' is never followed by ask, overwrite, clear or purge', async () => {
    const outside = fs.mkdtempSync(join(dir, 'other-'))
    const donor = join(outside, 'alpha.json')
    const raw = JSON.stringify([note('elsewhere')])
    fs.writeFileSync(donor, raw, { flag: 'wx' })
    if (kind === 'hard link') {
      fs.mkdirSync(index())
      fs.linkSync(donor, join(index(), 'alpha.json'))
    } else fs.symlinkSync(outside, index(), process.platform === 'win32' ? 'junction' : 'dir')
    await assert.rejects(ask('alpha', 'elsewhere'), /知识库/)
    await assert.rejects(save(), /知识库/)
    await assert.rejects(clear(), /知识库/)
    assert.throws(() => purgeStandaloneSessionFiles(dir, 'alpha', 'sdk-a'), /知识库/)
    assert.equal(bytes(donor), raw)
    assert.equal(state.sent.length, 0)
  })
  await check('only registered runtime IDs count, including owned stages and excluding SDK and adjacent files', async () => {
    const first = legacy(), second = legacy('second'), sdk = legacy('sdk-a'), sibling = legacy('other')
    const staged = join(index(), '.alpha.json.37.1811000000000.tmp')
    fs.writeFileSync(staged, bytes(first), { flag: 'wx' })
    const unrelated = join(index(), '.alpha.json.37.customer.tmp')
    fs.writeFileSync(unrelated, bytes(first), { flag: 'wx' })
    assert.equal(scanStandaloneSessionResiduals(dir, 'alpha', 'sdk-a').ownedPaths, 2)
    assert.equal(scanProjectSessionResiduals(dir, 'project-a', ['second'], []).ownedPaths, 1)
    assert.deepEqual(purgeStandaloneSessionFiles(dir, 'alpha', 'sdk-a'), [first, staged].sort())
    assert.deepEqual(purgeProjectSessionData(dir, 'project-a', ['second'], []).removedPaths, [second])
    for (const file of [sdk, sibling, unrelated]) assert.ok(fs.existsSync(file))
    assert.deepEqual(purgeStandaloneSessionFiles(dir, 'alpha', 'sdk-a'), [])
  })
  await check('a broken recognized temporary is never promoted, ignored as a deletion success or erased', async () => {
    const file = legacy(), raw = bytes(file)
    const temporary = join(index(), '.alpha.json.37.' + randomUUID() + '.tmp')
    fs.writeFileSync(temporary, '{"interrupted":', { flag: 'wx' })
    assert.equal((await ask()).accepted, true)
    await assert.rejects(clear(), /知识库/)
    assert.throws(() => purgeStandaloneSessionFiles(dir, 'alpha', 'sdk-a'), /知识库/)
    assert.equal(bytes(file), raw)
    assert.equal(bytes(temporary), '{"interrupted":')
  })
  await check('conflicting history blocks bound deletion and unbound legacy use before mutation', async () => {
    await save()
    const file = onlyFile(), previous = bytes(file), row = history(123), original = bytes(row)
    const journal = new SessionDeletionJournal(dir)
    await assert.rejects(deleteStandaloneSession('alpha', 'sdk-a', dir), /知识库/)
    assert.equal(bytes(row), original)
    assert.equal(bytes(file), previous)
    assert.equal(journal.getPendingSession('alpha'), undefined)
    reset()
    const unbound = legacy(), raw = bytes(unbound)
    history(123, 'previous-project')
    await assert.rejects(ask(), /知识库/)
    await assert.rejects(save(), /知识库/)
    await assert.rejects(clear(), /知识库/)
    assert.equal(bytes(unbound), raw)
    assert.equal(state.sent.length, 0)
  })
  await check('interrupted delete resumes after history removal and leaves neighbouring documents alone', async () => {
    await save()
    const own = onlyFile(), sibling = legacy('other')
    history()
    const log = await stopSession('stores_purged')
    const recorded = log.getPendingSession('alpha')
    assert.ok(recorded.knowledgeDigests?.length)
    assert.ok(!bytes(log.filePath).includes('saffrongrove') && !bytes(log.filePath).includes(basename(own)))
    const [done] = await resumeSessionDeletions(dir)
    assert.equal(done.residuals.ownedPaths, 0)
    assert.ok(!fs.existsSync(own) && fs.existsSync(sibling))
    assert.deepEqual(await resumeSessionDeletions(dir), [])
  })
  for (const event of ['same bytes on a new inode', 'different source', 'added temporary', 'reused Session']) {
    await check('resume stops before mutation for ' + event, async () => {
      const file = legacy(), row = history()
      const log = await stopSession()
      if (event === 'same bytes on a new inode') replaceSame(file)
      if (event === 'different source') fs.writeFileSync(file, JSON.stringify([note('new origin')]))
      if (event === 'added temporary') fs.writeFileSync(join(index(), '.alpha.json.37.1811000000000.tmp'), bytes(file))
      if (event === 'reused Session') history(72)
      const records = [file, row, log.filePath], before = records.map(bytes)
      await assertSessionPaused()
      assert.deepEqual(records.map(bytes), before)
    })
  }
  await check('remaining approved subset after partial deletion is safe to retry', async () => {
    const file = legacy(), sibling = legacy('other')
    const stage = join(index(), '.alpha.json.37.1811000000000.tmp')
    fs.writeFileSync(stage, bytes(file))
    await stopSession()
    fs.renameSync(stage, join(dir, 'already-removed'))
    const [receipt] = await resumeSessionDeletions(dir)
    assert.equal(receipt.residuals.ownedPaths, 0)
    assert.ok(!fs.existsSync(file) && fs.existsSync(sibling))
  })
  await check('missing approved file does not prevent idempotent completion', async () => {
    const file = legacy()
    await stopSession()
    fs.renameSync(file, join(dir, 'already-removed'))
    assert.equal((await resumeSessionDeletions(dir))[0].residuals.ownedPaths, 0)
  })
  await check('a partially deleted versioned pair is recoverable without restoring the source', async () => {
    await save()
    const data = onlyFile(), binding = bindingFile()
    await stopSession()
    fs.renameSync(data, join(dir, 'already-removed'))
    const [done] = await resumeSessionDeletions(dir)
    assert.equal(done.residuals.ownedPaths, 0)
    assert.ok(!fs.existsSync(data) && !fs.existsSync(binding))
  })
  await check('old pending receipt with no approved knowledge list leaves existing files for review', async () => {
    const file = legacy(), row = history()
    const journal = new SessionDeletionJournal(dir)
    await journal.begin('alpha', 'sdk-a')
    const records = [file, row, journal.filePath], before = records.map(bytes)
    await assertSessionPaused()
    assert.deepEqual(records.map(bytes), before)
  })
  await check('old pending receipt without documents resumes normally', async () => {
    await new SessionDeletionJournal(dir).begin('alpha', 'sdk-a')
    assert.equal((await resumeSessionDeletions(dir))[0].phase, 'completed')
  })
  await check('a new file after files_purged is neither silently deleted nor acknowledged', async () => {
    await stopSession('files_purged')
    const file = legacy(), raw = bytes(file)
    await assertSessionPaused()
    assert.equal(bytes(file), raw)
  })
  await check('retention hold blocks removal, release lets unchanged approved files resume', async () => {
    const file = legacy(), raw = bytes(file)
    const authority = new DataRetentionAuthorityStore(dir)
    const hold = await authority.createLegalHold({ requestId: randomUUID(), expectedRevision: authority.read().revision,
      subject: { kind: 'session', id: 'alpha' }, reason: 'Temporary knowledge hold' }, 'fixture')
    await assert.rejects(deleteStandaloneSession('alpha', 'sdk-a', dir), /retention authority/)
    assert.equal(bytes(file), raw)
    await authority.releaseLegalHold({ requestId: randomUUID(), expectedRevision: hold.revision,
      holdId: hold.legalHolds[0].id, reason: 'Temporary release' }, 'fixture')
    await resumeSessionDeletions(dir)
    assert.equal(fs.existsSync(file), false)
  })
  await check('project preflight rejects another project before any purge', async () => {
    state.project = 'unrelated'
    await save()
    const file = onlyFile(), raw = bytes(file)
    await project()
    const historyFile = join(dir, 'sessions.json'), prior = bytes(historyFile)
    await assert.rejects(purgeProjectPermanently('project-a', dir), /知识库/)
    assert.equal(bytes(file), raw)
    assert.equal(bytes(historyFile), prior)
    assert.equal(new ProjectDeletionJournal(dir).getPendingProject('project-a'), undefined)
  })
  await check('project recovery rejects same content at a replaced path', async () => {
    await save()
    const file = onlyFile()
    await project()
    await assert.rejects(purgeProjectPermanently('project-a', dir, {}, pause('backup_written')), /fixture pause/)
    const journal = new ProjectDeletionJournal(dir)
    replaceSame(file)
    const records = [file, join(dir, 'sessions.json'), journal.filePath], prior = records.map(bytes)
    await assertProjectPaused()
    assert.deepEqual(records.map(bytes), prior)
  })
  await check('legacy project journal without an approval list cannot acquire new knowledge files on replay', async () => {
    const file = legacy()
    await project()
    const journal = new ProjectDeletionJournal(dir)
    await journal.begin({ projectId: 'project-a', expectedWorkspaceRevision: 2, sessionIds: ['alpha'],
      sdkSessionIds: ['sdk-a'], artifactBlobDigests: [] })
    const records = [file, join(dir, 'sessions.json'), journal.filePath], prior = records.map(bytes)
    await assertProjectPaused()
    assert.deepEqual(records.map(bytes), prior)
  })
  await check('project recovery removes only approved versions and proof sees later residuals', async () => {
    await save()
    const file = onlyFile(), other = legacy('other')
    await project()
    assert.ok(fs.existsSync(file))
    await assert.rejects(purgeProjectPermanently('project-a', dir, {}, pause('automation_purged')), /fixture pause/)
    const [receipt] = await resumeProjectDeletions(dir)
    assert.ok(!fs.existsSync(file) && fs.existsSync(other))
    const verified = await verifyProjectDeletionProof(dir, receipt.operationId)
    assert.equal(verified.proof.residuals['sessions.ownedPaths'], 0)
    const later = legacy()
    await assert.rejects(verifyProjectDeletionProof(dir, receipt.operationId), /residual/)
    assert.deepEqual(await resumeProjectDeletions(dir), [])
    assert.ok(fs.existsSync(later))
  })
  await check('one Session conflict stays pending across restart without blocking an independent purge', async () => {
    const file = legacy(), other = legacy('second')
    const journal = await stopSession()
    await assert.rejects(deleteStandaloneSession('second', 'sdk-b', dir, pause('prepared')), /fixture pause/)
    const first = journal.getPendingSession('alpha'), second = journal.getPendingSession('second')
    replaceSame(file)
    const raw = bytes(file)
    assertPending(await capturedResume(() => resumeSessionDeletions(dir)), first.operationId, [second.operationId])
    assert.equal(fs.existsSync(other), false)
    assertPending(recoveryProbe('session'), first.operationId)
    assert.equal(bytes(file), raw)
    assert.deepEqual(journal.listPending(), [first])
  })
  await check('one Project conflict stays pending on Effect startup while an independent purge finishes', async () => {
    await save()
    const file = onlyFile(), other = legacy('second')
    await project()
    const workspace = await openProjectWorkspaceStore(dir)
    await workspace.createWorkspace({ id: 'project-b', name: 'Independent', kind: 'software' })
    await workspace.deleteWorkspace('project-b')
    const row = join(dir, 'sessions.json')
    const prior = JSON.parse(bytes(row)).entries
    fs.writeFileSync(row, JSON.stringify(historyStoreDocument([...prior, { ...prior[0], id: 'second',
      workspaceId: 'project-b', sdkSessionId: 'sdk-b' }])))
    for (const id of ['project-a', 'project-b']) {
      await assert.rejects(purgeProjectPermanently(id, dir, {}, pause('backup_written')), /fixture pause/)
    }
    const journal = new ProjectDeletionJournal(dir)
    const first = journal.getPendingProject('project-a'), second = journal.getPendingProject('project-b')
    replaceSame(file)
    const raw = bytes(file)
    assertPending(await capturedResume(() => resumeProjectDeletions(dir)), first.operationId, [second.operationId])
    assert.equal(fs.existsSync(other), false)
    assertPending(recoveryProbe('project'), first.operationId)
    assert.equal(bytes(file), raw)
    assert.deepEqual(journal.listPending(), [first])
  })
  await check('an unrelated recovery fault is not converted into a knowledge conflict', async () => {
    const file = legacy(), raw = bytes(file)
    await stopSession()
    const failure = Error('unrelated storage failure')
    await assert.rejects(resumeSessionDeletions(dir, { afterPhase() { throw failure } }), err => err === failure)
    assert.equal(bytes(file), raw)
  })
  const failures = checks.filter(item => !item.ok)
  console.log(JSON.stringify({ revision: before ? base : 'worktree', root, passed: checks.length - failures.length,
    total: checks.length, checks }, null, 2))
  if (failures.length) process.exitCode = 1
}
run().catch(error => { console.error(error); process.exitCode = 1 })
