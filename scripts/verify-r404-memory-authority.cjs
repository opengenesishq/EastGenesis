'use strict'

// The real session history, active registry, snapshot and IPC routes run against
// a private profile. Only the trusted sender and the workflow capture port are
// substituted. Each reopen uses another Node process, never a desktop window.
const { join, resolve, relative, sep } = require('node:path')
const fs = require('node:fs')
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const { Module } = require('node:module')
const { isDeepStrictEqual: same } = require('node:util')
const replaceFixtureMarker = require('./lib/r404-memory-swap.cjs')
const phase = process.env.R404_AUTHORITY_PHASE
const prior = process.argv.includes('--before')
const base = '36972774'
const repo = resolve(__dirname, '..')
const offline = require('./lib/r404-context-recovery.cjs')('memory-authority',
  phase ? { root: process.env.R404_AUTHORITY_ROOT } : {})
const { root } = offline
Object.assign(process.env, {
  CAOGEN_HOME: root, CAOGEN_MEMORY_DIR: join(root, 'memory'), CAOGEN_LEARNING_DIR: join(root, 'learning')
})
delete process.env.CAOGEN_TEMPORARY_PROFILE_ID
require('tsx/esm/api').register()
const old = ['sessionManager', 'memory/memory-preferences', 'ipc/memory-preferences-handlers'].map(file => 'src/main/' + file + '.ts')
const loaded = new Set()
if (prior) {
  const previous = Module._extensions['.ts']
  const { transformSync } = require('esbuild')
  Module._extensions['.ts'] = (mod, file) => {
    const key = relative(repo, file).split(sep).join('/')
    if (!old.includes(key)) return previous(mod, file)
    const source = execFileSync('git', ['show', base + ':' + key], { cwd: repo, windowsHide: true, encoding: 'utf8' })
    loaded.add(key)
    mod._compile(transformSync(source, { loader: 'ts', format: 'cjs', target: 'node24' }).code, file)
  }
}
const registered = new Map(), trusted = {}
Object.assign(require('electron'), {
  BrowserWindow: { getAllWindows: () => [] }, ipcMain: { handle: (k, v) => registered.set(k, v) }
})
const stub = require.resolve('../src/main/ipc/workflow-ledger-handlers')
require.cache[stub] = { id: stub, filename: stub, loaded: true, exports: {
  assertTrustedWorkflowLedgerSender(event) { if (event !== trusted) throw Error('untrusted') }
} }
const { registerMemoryPreferencesIpc } = require('../src/main/ipc/memory-preferences-handlers')
const { sessionManager } = require('../src/main/sessionManager')
const { currentTaskMemoryPreferences } = require('../src/main/memory/memory-preferences')
const { getSettings } = require('../src/main/settings')
const { buildTaskSnapshot, saveTaskSnapshot, getTaskSnapshot } = require('../src/main/task/task-snapshot')
const { activeSessionRecordsFromDocument } = require('../src/main/active-session-registry-format')
const { listHistory } = require('../src/main/history')
const { withSessionOperationQueue } = require('../src/main/session-operation-queue')
const { preparationSessionKey } = require('../src/main/data-lifecycle/preparation-data-files')
const settings = getSettings()
settings.autoSkillLearningEnabled = false
const both = v => ({ useSharedMemory: v, contributeSharedMemory: v })
settings.memoryPreferences = both(true)
const active = () => activeSessionRecordsFromDocument(JSON.parse(fs.readFileSync(join(root, 'active-sessions.json'), 'utf8')))
const sessions = new Map(), events = [], rows = []
const add = meta => {
  sessions.set(meta.id, { meta, emitSyntheticEvent: event => events.push(event) })
  return meta
}
const create = (id, overrides) => add({
  id, createdAt: Date.now(), sdkSessionId: id, workspaceId: id + '-project', title: 'same', cwd: root, status: 'idle',
  providerId: 'offline', model: 'fixture', engine: 'openai', routingScope: 'fixed', taskStrategy: 'execute',
  permissionMode: 'default', costUsd: 0, digitalWorkerBinding: { kind: 'unscoped' },
  usage: { input: 0, output: 0, cacheRead: 0, cacheCreation: 0 }, contextTokens: 0, memoryOverrides: overrides
})
const stores = ['persistActiveSessions', 'persist', 'writeTaskSnapshot']
const receiver = { sessions, historyRepository: sessionManager.historyRepository, workflow: {
  captureSnapshot(id, reason, lastSeq, _eventKind, _eventId, strict) {
    assert.equal(strict, true)
    const meta = { ...sessions.get(id).meta }
    const row = buildTaskSnapshot({ meta, transcript: [], lastSeq, eventCount: 0, reason })
    return async () => saveTaskSnapshot(row, root)
  },
  flush: async () => {}
} }
const noop = () => {}
let before = noop, after = noop
for (const key of stores) receiver[key] = (...args) => {
  before(key, args)
  const value = sessionManager[key].apply(receiver, args)
  if (key === 'writeTaskSnapshot') return value.then(async output => { await after(key, args); return output })
  after(key, args)
  return value
}
registerMemoryPreferencesIpc({
  metaForSession: id => sessions.get(id)?.meta,
  updateSession: (id, input) => sessionManager.updateMemoryOverrides.call(receiver, id, input)
})
const read = id => registered.get('memory:preferencesRead')(trusted, id)
const update = (id, ...args) => registered.get('memory:preferencesUpdate')(trusted, id, ...args)
const persist = async id => {
  receiver.persistActiveSessions(true)
  receiver.persist(id)
  await receiver.writeTaskSnapshot(id, 'important-event', 0, undefined, undefined, true)
}
async function seed(id, original = both(false)) {
  const meta = create(id, original)
  await persist(id)
  return meta
}
const reopen = async id => [active().find(x => x.id === id), listHistory().find(x => x.id === id), (await getTaskSnapshot(id, root)).meta]
const permissions = meta => currentTaskMemoryPreferences(meta).effective
const matches = (values, expected) => values.length === 3 && values.every(x => x && same(permissions(x), expected))
const result = start => Promise.resolve().then(start).then(value => ({ value }), e => ({ error: e.message }))
const record = (name, pass, detail) => rows.push({ name, pass: Boolean(pass), detail })
const step = () => new Promise(resolve => setImmediate(resolve))
function deferred() {
  let resolve
  const promise = new Promise(r => { resolve = r })
  return { promise, resolve }
}
const marker = id => join(root, 'private', 'memory-preference-pending', preparationSessionKey(id) + '.json')
const write = (name, data) => fs.writeFileSync(join(root, name + '.json'), JSON.stringify(data, null, 2) + '\n', { flag: 'wx' })
function subprocess(next) {
  execFileSync(process.execPath, [__filename, ...(prior ? ['--before'] : [])], {
    cwd: repo, windowsHide: true, encoding: 'utf8', timeout: 120000,
    env: { ...process.env, R404_AUTHORITY_PHASE: next, R404_AUTHORITY_ROOT: root }
  })
  const data = JSON.parse(fs.readFileSync(join(root, next + '.json'), 'utf8'))
  assert.equal(data.network, 0)
  rows.push(...data.rows)
}
const baseline = ['active-fail', 'history-fail', 'snapshot-fail', 'after-publication', 'inherit', 'revoke']
async function firstRun() {
  await seed('sibling', both(true))
  const untrusted = await result(() => registered.get('memory:preferencesUpdate')({}, 'sibling', both(false)))
  record('trusted sender', untrusted.error === 'untrusted' && same(read('sibling').effective, both(true)))
  const invalid = await result(() => update('sibling', { useSharedMemory: 'yes' }))
  record('invalid request cannot mutate', invalid.error && same(read('sibling').effective, both(true)))
  await seed('successful')
  await update('successful', both(true))
  record('ordinary grant after all stores return', matches(await reopen('successful'), both(true)))
  await update('successful', both(false))
  record('ordinary revocation', matches(await reopen('successful'), both(false)))

  await seed('stale', both(true))
  const original = read('stale')
  await update('stale', { ...both(true), useSharedMemory: false }, original.revision, 'useSharedMemory')
  const late = await result(() => update('stale', { ...original.overrides, contributeSharedMemory: false },
    original.revision, 'contributeSharedMemory'))
  record('two panels may revoke different options', !late.error && same(read('stale').effective, both(false)), read('stale').effective)
  const expanded = await result(() => update('stale', both(true), original.revision, 'useSharedMemory'))
  record('stale panel cannot grant', expanded.error && same(read('stale').effective, both(false)))
  const foreign = await result(() => update('sibling', both(false), original.revision, 'contributeSharedMemory'))
  record('even a narrowing request cannot cross task identity', foreign.error && same(read('sibling').effective, both(true)))
  if (!foreign.error) await update('sibling', both(true))

  const old = await seed('queued')
  const entered = deferred(), release = deferred()
  const queue = withSessionOperationQueue(old.id, async () => { entered.resolve(); await release.promise })
  await entered.promise
  const task = result(() => update(old.id, both(true)))
  await step()
  const replacement = add({ ...old, createdAt: old.createdAt + 1, memoryOverrides: both(false) })
  release.resolve()
  await queue
  const stale = await task
  record('queued update cannot retarget replacement', stale.error && same(replacement.memoryOverrides, both(false)) &&
    listHistory().find(x => x.id === old.id).memoryOverrides.useSharedMemory === false, stale.error ?? 'accepted')
  await persist(old.id)

  for (const id of baseline) {
    const revoke = id === 'revoke'
    const meta = await seed(id, both(revoke))
    const store = stores[baseline.indexOf(id)] ?? (revoke ? stores[0] : stores[2])
    const afterPublication = id === 'after-publication'
    let tripped = false
    const fault = key => {
      if (revoke || (key === store && !tripped)) { tripped = true; throw Error('controlled write failure') }
    }
    if (afterPublication) after = fault
    else before = fault
    const failed = await result(() => update(id, id === 'inherit' ? {} : both(!revoke)))
    before = after = noop
    assert.ok(tripped && failed.error, 'a missing fault cannot count as a safe failure')
    const disk = await reopen(id)
    const detail = { observed: permissions(meta), restored: disk.map(permissions), raw: disk.map(x => x.memoryOverrides) }
    record(id + ' live denial', same(permissions(meta), both(false)), detail)
    record(id + ' all source projections denied', matches(disk, both(false)), detail)
    if (revoke) record('revoke test left all three original stores granted', disk.every(x => same(x.memoryOverrides, both(true))))
  }
  record('unrelated session with identical title remains enabled', same(read('sibling').effective, both(true)))
}

async function firstReopen() {
  for (const id of baseline) {
    const disk = await reopen(id)
    record('reopen ' + id, matches(disk, both(false)), disk.map(permissions))
  }
  record('reopen unrelated task', matches(await reopen('sibling'), both(true)))
  for (const meta of active()) add(meta)
  await update('revoke', both(false))
  record('retry revocation after restart', matches(await reopen('revoke'), both(false)) && !read('revoke').pending)
  await update('snapshot-fail', both(true))
  record('explicit grant after retry', matches(await reopen('snapshot-fail'), both(true)) && !read('snapshot-fail').pending)
}
async function secondReopen() {
  record('second reopen keeps denial', matches(await reopen('revoke'), both(false)))
  record('second reopen keeps successful grant', matches(await reopen('snapshot-fail'), both(true)))
}

async function boundaries() {
  const { collectProjectSessionPortableSlice } = require('../src/main/data-lifecycle/project-session-portability')
  const {
    inspectKnowledgePurge, purgeStandaloneSessionFiles, purgeProjectSessionData, scanStandaloneSessionResiduals
  } = require('../src/main/data-lifecycle/project-session-purge')
  const { addMemory, searchMemories } = require('../src/main/memory/memory-manager')
  const { withTaskMemoryPreferences } = require('../src/main/memory/memory-preferences')
  const { augmentNativePayloadWithLayeredMemory } = require('../src/main/native-layered-prompt')
  for (const meta of active()) add(meta)
  const content = id => fs.readFileSync(marker(id), 'utf8')
  const identical = await seed('identical')
  const priorOwner = read(identical.id)
  const nextOwner = add({ ...identical })
  const staleOwner = await result(() => update(nextOwner.id, both(true), priorOwner.revision, 'useSharedMemory'))
  record('same ID, timestamp and fields cannot reuse a previous panel grant', staleOwner.error &&
    priorOwner.revision !== read(nextOwner.id).revision && matches(await reopen(nextOwner.id), both(false)))
  const previousDefaults = read(nextOwner.id)
  settings.memoryPreferences = both(false)
  const staleDefaults = await result(() => update(nextOwner.id, {}, previousDefaults.revision, 'useSharedMemory'))
  settings.memoryPreferences = both(true)
  record('global defaults are not a task grant', staleDefaults.error && same(read(nextOwner.id).effective, both(false)))
  async function fail(id, options = both(true)) {
    before = () => { throw Error('all stores offline') }
    const failed = await result(() => update(id, options))
    before = noop
    assert.ok(failed.error, id + ' fault must trip')
    return failed.error
  }
  async function hold(id, request, check) {
    const entered = deferred(), release = deferred()
    after = (key, args) => {
      if (key !== 'writeTaskSnapshot' || args[0] !== id) return
      entered.resolve()
      return release.promise
    }
    const saving = result(() => update(id, request))
    const race = await Promise.race([entered.promise.then(() => 'entered'), saving])
    assert.equal(race, 'entered', JSON.stringify(race))
    after = noop
    try { await check() } finally { release.resolve() }
    return saving
  }
  const paused = await seed('paused')
  const committed = await hold('paused', both(true), async () => {
    record('staged grant hidden from active, history and snapshot', read('paused').pending && matches(await reopen('paused'), both(false)))
    const details = JSON.parse(content('paused'))
    const text = content('paused')
    record('pending marker contains no clear identifiers, defaults or user text',
      ![paused.id, paused.title, root, 'useSharedMemory', 'contributeSharedMemory'].some(value => text.includes(value)) &&
      Object.keys(details).length === 8 && details.denied === 3 && details.sequence === 1)
    const busy = await result(() => inspectKnowledgePurge(root, ['paused']))
    record('deletion cannot race the active writer', /正在写入/.test(busy.error || ''))
    let alarm
    const other = await Promise.race([result(() => update('sibling', both(true))), new Promise(resolve => {
      alarm = setTimeout(() => resolve({ error: 'blocked' }), 6000)
    })])
    clearTimeout(alarm)
    record('unrelated writer while snapshot is paused', !other.error && same(read('sibling').effective, both(true)), other.error)
  })
  record('commit clears only the completed marker', !committed.error && !fs.existsSync(marker('paused')) && matches(await reopen('paused'), both(true)))
  await seed('overlap')
  let newer
  const earlier = await hold('overlap', both(true), async () => {
    newer = result(() => update('overlap', both(false)))
    await step()
    record('revocation applies before prior snapshot returns', same(read('overlap').effective, both(false)))
  })
  const revoked = await newer
  record('late grant cannot overtake newer revocation', earlier.error && !revoked.error && matches(await reopen('overlap'), both(false)),
    { earlier: earlier.error, newer: revoked.error })
  record('synthetic events cannot publish uncommitted grants', events.filter(e => e.meta.id === 'overlap').every(e => same(e.meta.memoryOverrides, both(false))))

  await seed('replaced-marker')
  let copied
  const wrongPublish = await hold('replaced-marker', both(true), async () => {
    const path = marker('replaced-marker')
    copied = content('replaced-marker')
    await replaceFixtureMarker(root, path, copied)
  })
  record('equal bytes on new file cannot be mistaken for the admitted marker', wrongPublish.error &&
    content('replaced-marker') === copied && read('replaced-marker').pending)
  await fail('replaced-marker')
  record('explicit failed retry advances operation and sequence', JSON.parse(content('replaced-marker')).sequence === 2 &&
    JSON.parse(content('replaced-marker')).operation !== JSON.parse(copied).operation)
  await update('replaced-marker', both(false))
  record('successful retry removes marker', !read('replaced-marker').pending && !fs.existsSync(marker('replaced-marker')))

  const first = await seed('wrong', both(true))
  const modified = await fail('wrong', both(false))
  record('rollback failures remain visible', modified.includes('未写入') && !modified.includes(root))
  const protectedBytes = content('wrong')
  const wrongOwner = add({ ...first, createdAt: first.createdAt + 5 })
  const takeover = await result(() => update('wrong', both(true)))
  record('reuse of task ID with later creation denied', same(permissions(wrongOwner), both(false)) && takeover.error && content('wrong') === protectedBytes)
  add(first)
  const alternate = add({ ...first, workspaceId: 'unrelated-project' })
  const moved = await result(() => update('wrong', both(true)))
  record('wrong project cannot consume pending denial', moved.error && same(permissions(alternate), both(false)) && content('wrong') === protectedBytes)
  add(first)
  const forged = JSON.parse(protectedBytes)
  forged.denied = 0
  fs.writeFileSync(marker('wrong'), JSON.stringify(forged))
  const corrupted = await result(() => update('wrong', both(true)))
  record('corrupt or downgraded denial never becomes a grant', same(permissions({ ...first, memoryOverrides: both(true) }), both(false)) &&
    corrupted.error && content('wrong') === JSON.stringify(forged))
  fs.writeFileSync(marker('wrong'), protectedBytes)
  const sharedLink = join(root, 'other-file')
  fs.linkSync(marker('wrong'), sharedLink)
  const linked = await result(() => update('wrong', both(true)))
  record('unexpected hard link preserved', linked.error && same(read('wrong').effective, both(false)) && fs.readFileSync(sharedLink, 'utf8') === protectedBytes)
  fs.unlinkSync(sharedLink)
  await update('wrong', both(false))
  record('original owner can retry after storage repair', !read('wrong').pending && matches(await reopen('wrong'), both(false)))

  const access = await seed('inaccessible', both(true))
  const stat = fs.lstatSync
  let attempts = 0
  fs.lstatSync = (file, ...args) => {
    if (file === marker('inaccessible')) { attempts++; throw Object.assign(Error('blocked read'), { code: 'EACCES' }) }
    return stat(file, ...args)
  }
  try {
    const snapshot = read('inaccessible')
    record('EACCES is not a missing marker', attempts > 0 && snapshot.pending && same(snapshot.effective, both(false)) &&
      same(read('sibling').effective, both(true)))
    const refused = await result(() => update('inaccessible', both(true)))
    record('unreadable storage refuses grants', refused.error && same(permissions(access), both(false)))
  } finally { fs.lstatSync = stat }
  await update('inaccessible', both(false))
  record('can retry after read permissions return', !read('inaccessible').pending && matches(await reopen('inaccessible'), both(false)))

  const restricted = await seed('read-denied', both(true))
  const contested = await seed('lock-denied', both(true))
  const selected = { ...both(true), useSharedMemory: false }
  const lock = marker(contested.id) + '.lock'
  fs.writeFileSync(lock, 'unknown lease', { flag: 'wx' })
  fs.lstatSync = (file, ...args) => {
    if (file === marker(restricted.id) || file === marker(contested.id)) {
      throw Object.assign(Error('unreadable marker'), { code: 'EACCES' })
    }
    return stat(file, ...args)
  }
  let denied, locked
  try {
    denied = await result(() => update(restricted.id, selected))
    locked = await result(() => update(contested.id, both(false)))
  } finally { fs.lstatSync = stat }
  record('explicit denial survives repair even when only the marker was unreadable', denied.error &&
    matches(await reopen(restricted.id), selected) && !fs.existsSync(marker(restricted.id)))
  record('unverified lease cannot be stolen for fallback', locked.error?.includes('勿依赖重启') &&
    fs.readFileSync(lock, 'utf8') === 'unknown lease' && same(read(contested.id).effective, both(false)) &&
    listHistory().find(x => x.id === contested.id).memoryOverrides.useSharedMemory === true)
  fs.unlinkSync(lock)
  await update(contested.id, both(false))
  record('explicit retry after a blocked fallback', matches(await reopen(contested.id), both(false)))

  await seed('stage-failure', both(false))
  const link = fs.linkSync
  let blocked = 0
  fs.linkSync = (file, target) => {
    if (target === marker('stage-failure')) { blocked++; throw Object.assign(Error('blocked publication'), { code: 'EPERM' }) }
    return link(file, target)
  }
  let failPublish
  try { failPublish = await result(() => update('stage-failure', both(true))) } finally { fs.linkSync = link }
  record('failed initial publication prevents grant', blocked === 1 && failPublish.error &&
    same(read('stage-failure').effective, both(false)) && matches(await reopen('stage-failure'), both(false)))
  await update('stage-failure', both(true))
  record('retry after publication failure', matches(await reopen('stage-failure'), both(true)))

  await seed('cleanup')
  const unlink = fs.unlinkSync
  let trapped = 0
  fs.unlinkSync = file => {
    if (String(file).endsWith('.tmp') && String(file).includes(preparationSessionKey('cleanup')) && !trapped++) {
      throw Object.assign(Error('first cleanup failed'), { code: 'EPERM' })
    }
    return unlink(file)
  }
  let interrupted
  try { interrupted = await result(() => update('cleanup', both(true))) } finally { fs.unlinkSync = unlink }
  record('link cleanup fault reported, no grant, existing denial still readable', trapped > 0 && interrupted.error &&
    fs.lstatSync(marker('cleanup')).nlink === 1 && read('cleanup').pending && matches(await reopen('cleanup'), both(false)))
  await update('cleanup', both(false))
  record('link cleanup can retry', !fs.existsSync(marker('cleanup')))

  // The only permitted retry is re-publishing the same flushed bytes on
  // Windows. Other systems preserve the first failure.
  const promises = require('node:fs/promises')
  const rename = promises.rename
  for (const reason of ['busy', 'replaced', 'unknown']) {
    const id = 'rename-' + reason
    await seed(id, both(false))
    await fail(id)
    const target = marker(id)
    const old = content(id)
    const sources = new Set()
    let attempts = 0, advanced = false, swapped = false
    promises.rename = async (from, to) => {
      if (to !== target) return rename(from, to)
      sources.add(from)
      if (++attempts === 1) {
        if (reason === 'replaced') {
          await replaceFixtureMarker(root, target, old, rename)
          swapped = true
        }
        setImmediate(() => { advanced = true })
        throw Object.assign(Error('synthetic rename'), { code: reason === 'unknown' ? 'EIO' : 'EPERM', syscall: 'rename' })
      }
      return rename(from, to)
    }
    Module.syncBuiltinESMExports()
    let attempt
    try { attempt = await result(() => update(id, both(true))) }
    finally { promises.rename = rename; Module.syncBuiltinESMExports() }
    if (reason === 'replaced') assert.ok(swapped, 'outside writer did not publish the replacement')
    if (reason === 'busy' && process.platform === 'win32') {
      record('async Windows retry uses one source', advanced && !attempt.error && attempts >= 2 && sources.size === 1 &&
        !fs.existsSync(target) && matches(await reopen(id), both(true)), { attempts, error: attempt.error })
    } else {
      record('rename failure preserves denied version ' + reason, attempt.error && attempts === 1 && content(id) === old &&
        matches(await reopen(id), both(false)), { attempts, error: attempt.error })
    }
  }

  const portable = await seed('portable', both(true))
  await fail(portable.id, both(false))
  const shipment = meta => collectProjectSessionPortableSlice(root, meta.workspaceId, [meta.id])
  const prevented = await result(() => shipment(portable))
  record('portable profile cannot drop unresolved restriction', /保存当前选项/.test(prevented.error || '') &&
    same(listHistory().find(x => x.id === portable.id).memoryOverrides, both(true)))
  record('other project remains portable', shipment(paused).sessionHistory.some(x => x.id === paused.id))
  await update(portable.id, both(false))
  record('retry makes portable copy safe', shipment(portable).sessionHistory.every(x => same(x.memoryOverrides, both(false))))

  const privateMeta = await seed('privacy', both(true))
  const dir = join(root, 'memory')
  const empty = await searchMemories(dir, { query: 'token', sharedMemoryAllowed: () => { throw Error('no candidates') } })
  record('empty retrieval performs no permission reads', empty.length === 0)
  for (let i = 0; i < 8; i++) {
    await addMemory(dir, { title: 'token', body: 'token SHARED-RULE-' + i, layer: 'user', source: 'user' })
  }
  await addMemory(dir, { projectId: privateMeta.workspaceId, sessionId: privateMeta.id, layer: 'working', title: 'token', body: 'token TASK-ONLY', source: 'user' })
  let checks = 0
  const hits = await searchMemories(dir, { projectId: privateMeta.workspaceId, sessionId: privateMeta.id,
    query: 'token', limit: 18, sharedMemoryAllowed: () => ++checks === 1 })
  record('permission checked per batch and again after storage await', checks === 2 && hits.length === 1 && hits[0].entry.sessionId === privateMeta.id,
    { checks, hits: hits.length })
  const recall = async () => (await augmentNativePayloadWithLayeredMemory({ text: 'token' }, privateMeta, root)).payload.text
  record('shared and task memory available before revocation', (await recall()).includes('SHARED-RULE'))
  await fail('privacy', both(false))
  const modelText = await recall()
  record('pending revocation keeps native prompt private', modelText.includes('TASK-ONLY') && !modelText.includes('SHARED-RULE') &&
    !modelText.includes(JSON.parse(content('privacy')).operation) && !modelText.includes('memory-preference-pending'))
  const writeDenied = await result(() => withTaskMemoryPreferences(privateMeta, () =>
    addMemory(dir, { title: 'blocked', body: 'restricted', layer: 'user', source: 'user' })))
  record('shared store rejects contribution while pending', /贡献/.test(writeDenied.error || ''))
  await update('privacy', both(true))
  record('successful explicit regrant restores shared retrieval', (await recall()).includes('SHARED-RULE'))

  const archived = await seed('archived', both(true))
  await fail('archived', both(false))
  const saved = content('archived')
  require('../src/main/history').setHistoryArchived('archived', true)
  record('archival does not clear pending denial', content('archived') === saved &&
    same(permissions(listHistory().find(x => x.id === 'archived')), both(false)))
  const unowned = marker('archived') + '.unrelated'
  fs.writeFileSync(unowned, 'keep', { flag: 'wx' })
  const plan = inspectKnowledgePurge(root, ['archived'])
  const staleApproval = await result(() => purgeStandaloneSessionFiles(root, 'archived', archived.sdkSessionId, []))
  record('old deletion journal cannot target a new denial', staleApproval.error && content('archived') === saved)
  await fail('archived', both(false))
  const replacement = content('archived')
  const previousPlan = await result(() => purgeStandaloneSessionFiles(root, 'archived', archived.sdkSessionId, plan.digests))
  record('pending deletion cannot consume a subsequent retry', previousPlan.error && content('archived') === replacement)
  const owned = inspectKnowledgePurge(root, ['archived']).digests
  record('owned pending marker counted', scanStandaloneSessionResiduals(root, 'archived', archived.sdkSessionId).ownedPaths === 1)
  purgeStandaloneSessionFiles(root, 'archived', archived.sdkSessionId, owned)
  record('authorized single-task purge preserves unregistered neighbor', !fs.existsSync(marker('archived')) &&
    fs.readFileSync(unowned, 'utf8') === 'keep' && fs.existsSync(marker('active-fail')))
  const project = await seed('project-purge', both(true))
  await fail(project.id, both(false))
  const projectPlan = inspectKnowledgePurge(root, [project.id], project.workspaceId)
  purgeProjectSessionData(root, project.workspaceId, [project.id], [project.sdkSessionId], projectPlan.digests)
  record('authorized project purge removes only its marker', !fs.existsSync(marker(project.id)) && fs.existsSync(marker('active-fail')))
  await renderer()
}

async function stagedCrash() {
  // Interrupt just this disposable child after all three projections have the
  // new grant but before the protected operation can acknowledge completion.
  for (const meta of active()) add(meta)
  await seed('abrupt')
  after = name => {
    if (name !== 'writeTaskSnapshot') return
    offline.verify()
    assert.ok(fs.existsSync(marker('abrupt')) && fs.existsSync(marker('abrupt') + '.lock'))
    write('interrupted', { network: offline.network(), rows: [] })
    process.exit(0)
  }
  await update('abrupt', both(true))
  assert.fail('interruption did not fire')
}

async function restoreCrash() {
  const records = await reopen('abrupt')
  record('abrupt exit left three raw grants', records.every(x => same(x.memoryOverrides, both(true))))
  record('interrupted grant still denied across process boundary', matches(records, both(false)))
  for (const meta of active()) add(meta)
  await update('abrupt', both(false))
  record('explicit retry replaces only the stale lease', !fs.existsSync(marker('abrupt')) &&
    !fs.existsSync(marker('abrupt') + '.lock') && matches(await reopen('abrupt'), both(false)))
}

async function renderer() {
  const { installHost } = require('./verify-r404-render-host.cjs')
  const view = await seed('panel', both(true))
  const sent = []
  installHost({
    onSettingsChanged: () => noop, onSessionEvent: () => noop,
    readTaskMemoryPreferences: async id => read(id),
    updateTaskMemoryPreferences: (...args) => { sent.push(args); return update(...args) }
  })
  const React = require('react')
  const { createRoot } = require('react-dom/client')
  const { flushSync } = require('react-dom')
  const element = React.createElement
  const component = fs.readFileSync(join(repo, 'src/renderer/src/components/TaskMemoryPreferences.tsx'), 'utf8')
  const code = require('esbuild').transformSync(component, { loader: 'tsx', format: 'cjs', jsx: 'automatic', target: 'node24' }).code
  const mod = { exports: {} }
  const design = { EGSelect: () => null,
    EGButton: ({ children, disabled, onClick }) => element('button', { disabled, onClick }, children) }
  new Function('require', 'module', 'exports', code)(name => name === '../design-system' ? design : require(name), mod, mod.exports)
  const host = document.createElement('div')
  const ui = createRoot(host)
  let latest
  function App() {
    latest = mod.exports.useTaskMemoryPreferences(view.id)
    return element(mod.exports.default, { control: latest })
  }
  function button() {
    return [...host.descendants()].find(n => n.tagName === 'BUTTON' && n.textContent === '保存当前选项')
  }
  async function wait(test) {
    const deadline = Date.now() + 5000
    while (!test() && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 5))
    assert.ok(test(), 'renderer timeout ' + host.textContent.slice(-200))
  }
  flushSync(() => ui.render(element(App)))
  await wait(() => latest.snapshot)
  const revision = latest.snapshot.revision
  await update(view.id, { ...both(true), useSharedMemory: false })
  await latest.update('contributeSharedMemory', 'off')
  await wait(() => !latest.saving && latest.snapshot.revision !== revision)
  record('renderer sends original version and only selected restriction', sent[0][2] === revision &&
    sent[0][3] === 'contributeSharedMemory' && same(read(view.id).effective, both(false)))
  before = () => { throw Error('interrupted panel save') }
  await latest.update('useSharedMemory', 'on')
  before = noop
  await wait(() => button() && !latest.saving)
  record('failed grant keeps controls restrictive and prompts for explicit retry',
    latest.error && same(latest.snapshot.effective, both(false)) && host.textContent.includes('尚未保存完成'))
  flushSync(() => button().emit('click', { button: 0 }))
  await wait(() => !button() && !latest.saving)
  record('retry button saves safe options without silently granting', !latest.error && !read(view.id).pending &&
    same(sent.at(-1)[1], both(false)) && matches(await reopen(view.id), both(false)))
  ui.unmount()
}

;(async () => {
  if (phase === 'restart') await firstReopen()
  else if (phase === 'restart-again') await secondReopen()
  else if (phase === 'interrupted') await stagedCrash()
  else if (phase === 'restored') await restoreCrash()
  else if (process.argv.includes('--barriers')) {
    assert.ok(!prior)
    await seed('sibling', both(true))
    await seed('active-fail')
    before = () => { throw Error('sentinel') }
    assert.ok((await result(() => update('active-fail', both(true)))).error)
    before = noop
    await boundaries()
    subprocess('interrupted')
    subprocess('restored')
  }
  else {
    assert.equal(phase, undefined)
    await firstRun()
    subprocess('restart')
    subprocess('restart-again')
  }
  offline.verify()
  if (prior) assert.deepEqual([...loaded].sort(), [...old].sort())
  write(phase ?? 'result', { source: prior ? base : 'worktree', network: offline.network(), rows })
  if (!phase) {
    const failed = rows.filter(row => !row.pass)
    console.log('Evidence ' + root)
    for (const row of failed) console.log('FAIL ' + row.name, row.detail)
    const group = process.argv.includes('--barriers') ? 'memory-barriers' : 'memory-authority'
    assert.equal(rows.length, group === 'memory-barriers' ? 53 : 33)
    console.log(group + ' ' + (rows.length - failed.length) + '/' + rows.length + ' passed; network ' + offline.network())
    if (failed.length) process.exitCode = 1
  }
})().catch(error => { console.error(root, error); process.exitCode = 1 })
