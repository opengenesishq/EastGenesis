'use strict'

// Node + temporary stores + inert React host. No Electron, provider or browser.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { join, resolve, relative, sep } = require('node:path')
const { execFileSync } = require('node:child_process')
const { Module } = require('node:module')
const before = process.argv.includes('--before')
const base = 'a26bc7ff'
const repo = resolve(__dirname, '..')
const offline = require('./lib/r404-context-recovery.cjs')('memory-actions')
const { root } = offline
Object.assign(process.env, {
  NODE_ENV: 'production', CAOGEN_HOME: root, CAOGEN_MEMORY_DIR: join(root, 'memory'), CAOGEN_LEARNING_DIR: join(root, 'learning')
})
delete process.env.CAOGEN_TEMPORARY_PROFILE_ID
require('tsx/esm/api').register()
const { transformSync } = require('esbuild')
const modules = ['ipc/memory-handlers', 'memory/memory-manager', 'memoryStore', 'learning/learning-lifecycle']
  .map(name => 'src/main/' + name + '.ts')
const panels = ['TaskMemoryPreferences', 'MemoryPanel'].map(name => 'src/renderer/src/components/' + name + '.tsx')
const loaded = new Set()
function source(file) {
  loaded.add(file)
  return before
    ? execFileSync('git', ['show', base + ':' + file], { cwd: repo, windowsHide: true, encoding: 'utf8' })
    : fs.readFileSync(join(repo, file), 'utf8')
}
if (before) {
  const previous = Module._extensions['.ts']
  Module._extensions['.ts'] = (mod, file) => {
    const key = relative(repo, file).split(sep).join('/')
    if (!modules.includes(key)) return previous(mod, file)
    mod._compile(transformSync(source(key), { loader: 'ts', format: 'cjs', target: 'node24' }).code, file)
  }
}
const registered = new Map()
const trusted = {}
Object.assign(require('electron'), {
  BrowserWindow: { getAllWindows: () => [] },
  ipcMain: { handle: (name, fn) => registered.set(name, fn) }
})
const invoke = (name, ...args) => registered.get('memory:' + name)(trusted, ...args)
function replace(key, exports) {
  const id = require.resolve(key)
  require.cache[id] = { id, filename: id, loaded: true, exports }
}
const mutations = []
replace('../src/main/ipc/workflow-ledger-handlers', {
  assertTrustedWorkflowLedgerSender(event) { if (event !== trusted) throw Error('untrusted') }
})
replace('../src/main/project-aggregate/project-mutation-ingress', {
  verifyProductionProjectMutation: async (_root, id) => { mutations.push(id) }
})
const { registerProjectMemoryIpc } = require('../src/main/ipc/memory-handlers')
const { withDataLifecycleMutation } = require('../src/main/data-lifecycle/data-lifecycle-mutation-lock')
const { taskMemoryScope } = require('../src/main/memory/task-memory-scope')
const { projectHash } = require('../src/main/memoryStore')
const { getSettings } = require('../src/main/settings')
getSettings().autoSkillLearningEnabled = false
const sessions = new Map()
const make = (id, workspaceId = 'first') => {
  const meta = { id, createdAt: 123, status: 'idle', workspaceId, cwd: root, title: 'Same title' }
  sessions.set(id, meta)
  return meta
}
const memory = join(root, 'memory')
registerProjectMemoryIpc({
  memoryRoot: () => memory,
  targetForSession(id) {
    const meta = sessions.get(id)
    return meta ? { projectRoot: meta.sourceCwd ?? meta.cwd, projectId: meta.workspaceId } : null
  },
  metaForSession: id => sessions.get(id),
  taskScopeForSession: async id => {
    const meta = sessions.get(id)
    if (!meta) throw Error('会话不存在，请先打开原始任务。')
    return taskMemoryScope(meta, root)
  }
})

const rows = []
const record = (name, pass, detail) => rows.push({ name, pass: Boolean(pass), detail })
const result = start => Promise.resolve().then(start).then(value => ({ value }), e => ({ error: e.message }))
const step = () => new Promise(resolve => setImmediate(resolve))
function deferred() {
  let resolve, reject
  const promise = new Promise((r, f) => { resolve = r; reject = f })
  return { promise, resolve, reject }
}
async function queued(start, change) {
  const entered = deferred(), release = deferred()
  const holder = withDataLifecycleMutation(root, async () => { entered.resolve(); await release.promise })
  await entered.promise
  const operation = result(start)
  await step()
  try { change() } finally { release.resolve() }
  await holder
  return operation
}
const add = (id, body) => invoke('taskAdd', id, { title: 'Same title', body })
const draft = (id, body) => invoke('propose', id, { kind: 'note', source: 'user', title: 'Same title', body })
const revision = ({ createdAt, updatedAt, digest, version }, status) => ({ createdAt, updatedAt, digest, version, status })
const bodies = async id => (await invoke('layeredList', id)).map(x => x.body)
const changed = r => /变化|更换|关闭|不存在/.test(r.error || '')
async function handlers() {
  const a = make('a')
  make('b', 'second')
  const unauthorized = await result(() => registered.get('memory:taskAdd')({}, 'a', { title: 'X', body: 'Y' }))
  record('sender checked before write', unauthorized.error === 'untrusted' && !(await bodies('a')).length)
  const first = await add('a', 'one')
  const sibling = await add('a', 'two')
  const next = await invoke('layeredUpdate', first.id, { expectedUpdatedAt: first.updatedAt, body: 'one revised' }, 'a')
  const stale = await result(() => invoke('layeredDelete', first.id, 'a', first.updatedAt))
  const remaining = await bodies('a')
  record('outdated private delete', /修改/.test(stale.error || '') && remaining.includes(next.body), { ...stale, remaining })
  const other = await result(() => invoke('layeredDelete', sibling.id, 'b', sibling.updatedAt))
  record('identical title foreign project', /不属于/.test(other.error || '') && !(await bodies('b')).length)
  const good = await invoke('layeredDelete', sibling.id, 'a', sibling.updatedAt)
  const repeat = await invoke('layeredDelete', sibling.id, 'a', sibling.updatedAt)
  record('only selected row, repeated delete reports missing', good && !repeat && !(await bodies('a')).includes('two'))
  const compat = await add('b', 'compat')
  record('old layered API', await invoke('layeredDelete', compat.id, 'b'))
  await add('a', 'Private-marker')
  const queuedRead = await queued(() => invoke('layeredList', 'a'), () => { a.workspaceId = 'second' })
  record('queued list after project switch', changed(queuedRead), queuedRead.error ?? queuedRead.value?.map(x => x.body))
  a.workspaceId = 'first'
  const queuedWrite = await queued(() => add('a', 'stale write'), () => { a.workspaceId = 'second' })
  const wrong = await bodies('a')
  record('queued write stays out of new project', changed(queuedWrite) && !wrong.includes('stale write'), { error: queuedWrite.error, wrong })
  a.workspaceId = 'first'
  for (const [id, operation, change] of [
    ['scope', id => invoke('layeredSearch', id, { query: 'private' }), meta => { meta.goalId = 'new' }],
    ['anchor', id => add(id, 'stale'), meta => { meta.taskMemorySessionId = 'elsewhere' }],
    ['created', id => add(id, 'stale'), meta => { meta.createdAt++ }],
    ['replaced', id => invoke('retentionRead', id), meta => sessions.set(meta.id, { ...meta })],
    ['closed', id => invoke('layeredList', id), meta => { meta.status = 'closed' }],
    ['removed', id => add(id, 'stale'), meta => sessions.delete(meta.id)],
    ['moved', id => draft(id, 'stale'), meta => { meta.workspaceId = 'second' }],
    ['cwd', id => invoke('retentionRead', id), meta => { meta.cwd = join(root, 'elsewhere') }]
  ]) {
    const meta = make(id)
    await add(id, 'private marker')
    const read = await queued(() => operation(id), () => change(meta))
    record('queued ' + id, changed(read), read.error ?? 'accepted')
  }
  const inflight = invoke('read', 'a')
  a.workspaceId = 'second'
  const oldProject = await result(() => inflight)
  record('project read cannot return after rebind', changed(oldProject), oldProject.error ?? 'accepted')
  a.workspaceId = 'first'
  record('stale draft never persisted', !(await invoke('read', 'a')).drafts.some(x => x.body === 'stale'))
  const ok = await queued(() => add('a', 'stable write'), () => { a.title = 'renamed' })
  record('cosmetic rename does not block', ok.value?.sessionId === 'a' && (await bodies('a')).includes('stable write'))
  record('global list cannot expose private rows', !(await invoke('layeredList')).some(x => x.sessionId))
}

async function projectRows() {
  make('direct', 'project')
  const v1 = await draft('direct', 'private draft')
  const v2 = await invoke('accept', 'direct', v1.id)
  assert.equal(v2.id, v1.id)
  const obsolete = await result(() => invoke('delete', 'direct', v1.id, revision(v1, 'draft')))
  const accepted = (await invoke('read', 'direct')).entries.some(x => x.id === v2.id)
  record('obsolete draft cannot erase approved record', changed(obsolete) && accepted, { ...obsolete, accepted })
  for (const [name, overrides] of [
    ['status with identical timestamp and digest', { status: 'draft' }],
    ['version', { version: 9999 }],
    ['digest', { digest: 'different' }],
    ['creation', { createdAt: 'older' }]
  ]) {
    const source = await draft('direct', 'same body')
    const approved = await invoke('accept', 'direct', source.id)
    const expected = { ...revision(approved, 'active'), ...overrides }
    const stale = await result(() => invoke('delete', 'direct', approved.id, expected))
    const remains = (await invoke('read', 'direct')).entries.some(x => x.id === approved.id)
    record('project stale ' + name, changed(stale) && remains, { ...stale, remains })
  }
  const current = await draft('direct', 'current')
  const ready = deferred(), commit = deferred()
  const approver = result(() => withDataLifecycleMutation(root, async () => {
    ready.resolve()
    await commit.promise
    await invoke('accept', 'direct', current.id)
  }))
  await ready.promise
  const pending = result(() => invoke('delete', 'direct', current.id, revision(current, 'draft')))
  await step()
  commit.resolve()
  const approval = await approver
  const stale = await pending
  const after = (await invoke('read', 'direct')).entries.find(x => x.id === current.id)
  record('approval won while draft deletion waited', changed(stale) && after, { ...stale, approvalError: approval.error })
  const matching = await draft('direct', 'current')
  const live = await invoke('accept', 'direct', matching.id)
  const done = await invoke('delete', 'direct', live.id, revision(live, 'active'))
  record('matching active deletion', done.deleted && done.deletedFrom.join() === 'confirmed' && mutations.includes('project'))
  const old = await draft('direct', 'old compatible')
  const legacy = await invoke('delete', 'direct', old.id)
  record('old project API', legacy.deleted && legacy.deletedFrom.join() === 'drafts')

  const legacyMeta = make('legacy', null)
  delete legacyMeta.workspaceId
  const id = 'archived-same-id'
  const snapshot = { id, title: 'Same title', body: 'legacy', kind: 'note', reason: 'fixture', source: 'user',
    createdAt: '2022-01-01T00:00:00.000Z', updatedAt: '2022-01-01T00:00:00.000Z' }
  const buckets = join(memory, 'projects', projectHash(root))
  const file = bucket => join(buckets, bucket, id + '.json')
  for (const bucket of ['confirmed', 'drafts']) {
    fs.mkdirSync(join(buckets, bucket), { recursive: true })
    fs.writeFileSync(file(bucket), JSON.stringify({ ...snapshot, ...(bucket === 'drafts' ? { status: 'draft' } : {}) }), { flag: 'wx' })
  }
  const prior = (await invoke('read', 'legacy')).drafts[0]
  const changedCopy = JSON.parse(fs.readFileSync(file('drafts'), 'utf8'))
  fs.writeFileSync(file('drafts'), JSON.stringify({ ...changedCopy, body: 'changed without timestamp' }))
  const replaced = await result(() => invoke('delete', 'legacy', id, revision(prior, 'draft')))
  record('legacy changed under equal timestamp', changed(replaced) && fs.existsSync(file('drafts')), replaced)
  const latest = (await invoke('read', 'legacy')).drafts[0]
  if (latest) await invoke('delete', 'legacy', id, revision(latest, 'draft'))
  record('legacy identical ID in another bucket retained', !fs.existsSync(file('drafts')) && fs.existsSync(file('confirmed')))
}

async function panelsTest() {
  const { installHost } = require('./verify-r404-render-host.cjs')
  const settings = id => ({
    overrides: { useSharedMemory: id === 'A' }, defaults: { useSharedMemory: true, contributeSharedMemory: true },
    effective: { useSharedMemory: id === 'A', contributeSharedMemory: true }, temporary: false
  })
  const late = deferred()
  let mode = 'fail', reads = 0, writes = 0, readFailure = false, staleRead
  const listeners = new Set(), removed = [], projectRemoved = []
  const api = {
    readTaskMemoryPreferences: async id => {
      reads++
      if (readFailure) throw Error('settings unavailable')
      if (staleRead) return staleRead.promise
      return settings(id)
    },
    updateTaskMemoryPreferences: async id => {
      writes++
      if (mode === 'fail') throw Error('permission write failed')
      if (mode === 'later') return late.promise
      return settings(id)
    },
    onSettingsChanged: () => () => {},
    onSessionEvent(fn) { listeners.add(fn); return () => listeners.delete(fn) },
    readProjectMemory: id => invoke('read', id), listLayeredMemories: id => invoke('layeredList', id),
    deleteLayeredMemory(...args) { removed.push(args); return invoke('layeredDelete', ...args) },
    deleteMemoryEntry(...args) { projectRemoved.push(args); return invoke('delete', ...args) }
  }
  installHost(api)
  const React = require('react')
  const { createRoot } = require('react-dom/client')
  const { flushSync } = require('react-dom')
  const element = React.createElement
  function load(file, ports) {
    const mod = { exports: {} }
    const code = transformSync(source(file), { loader: 'tsx', jsx: 'automatic', format: 'cjs', target: 'node24' }).code
    new Function('require', 'module', 'exports', code)(key => Object.hasOwn(ports, key) ? ports[key] : require(key), mod, mod.exports)
    return mod.exports
  }
  const empty = () => null
  const design = { EGSelect: empty, EGTextarea: empty, EGInput: empty,
    EGButton: ({ children, onClick, disabled }) => element('button', { onClick, disabled }, children) }
  const preferences = load(panels[0], { '../design-system': design })
  const Panel = load(panels[1], {
    '../design-system': design, './memory-panel.css': {}, './TaskMemoryPreferences': preferences,
    './DisclosureSummary': { DisclosureSummary: empty }, './LegacyMemoryImportPanel': empty,
    './MemoryRetentionPanel': empty, './LearningApprovalPanel': empty
  }).default
  let last
  function View({ id }) { last = preferences.useTaskMemoryPreferences(id); return element('div', null, last.error) }
  const host = document.createElement('div')
  const ui = createRoot(host)
  const draw = id => flushSync(() => ui.render(element(View, { id })))
  const state = () => ({ error: last.error, saving: last.saving, effective: last.snapshot?.effective.useSharedMemory })
  const next = async () => { for (let i = 0; i < 4; i++) await step() }
  const wait = async (condition, name) => {
    const through = Date.now() + 5000
    while (!condition() && Date.now() < through) await new Promise(r => setTimeout(r, 5))
    assert.ok(condition(), 'host timeout ' + name + ' ' + host.textContent.slice(-200))
  }
  draw('A')
  await wait(() => last.snapshot, 'initial')
  await last.update('useSharedMemory', 'off')
  await next()
  record('failed save survives successful reread', state().error.includes('permission write failed') && !last.saving, state())
  mode = 'later'
  const saving = last.update('useSharedMemory', 'off')
  const duplicate = last.update('useSharedMemory', 'off')
  await next()
  const previous = reads
  for (const listener of listeners) listener('A', { kind: 'meta' })
  await next()
  record('single pending write with background event', writes === 2 && reads === previous, { writes, reads, previous })
  draw('B')
  await next()
  record('reused hook resets busy state', state().effective === false && !last.saving, state())
  late.reject(Error('late failure from A'))
  await Promise.all([saving, duplicate])
  await next()
  record('late failure must not overwrite B', state().effective === false && !last.saving && !last.error, state())
  readFailure = true
  await last.refresh()
  await next()
  record('failed read closes stale controls', !last.snapshot && /unavailable/.test(last.error), state())
  readFailure = false
  await last.refresh()
  await next()
  record('reread recovers', state().effective === false && !last.error, state())
  staleRead = deferred()
  const request = last.refresh()
  const delayed = staleRead
  staleRead = null
  draw('A')
  await next()
  delayed.resolve(settings('B'))
  await request
  await next()
  record('late read must not overwrite A', state().effective === true, state())

  make('panel', 'panel')
  make('other', 'other')
  const old = await add('panel', 'visible one')
  const untouched = await add('panel', 'visible two')
  const draftRow = await draft('panel', 'draft body')
  const open = sessionId => flushSync(() => ui.render(element(Panel, { sessionId })))
  const nodes = value => [...value.descendants()]
  const click = (node, label) => {
    const button = nodes(node).find(x => x.tagName === 'BUTTON' && x.textContent === label)
    assert.ok(button, 'No button ' + label)
    flushSync(() => button.emit('click', { button: 0 }))
  }
  const row = id => nodes(host).find(x => x.attributes['data-layered-memory-id'] === id)
  open('panel')
  await wait(() => row(old.id) && host.textContent.includes('draft body'), 'same title')
  const updated = await invoke('layeredUpdate', old.id, { body: 'latest revision', expectedUpdatedAt: old.updatedAt }, 'panel')
  click(row(old.id), '删除')
  await wait(() => host.textContent.includes('修改') || (host.textContent.includes('visible two') && !row(old.id)), 'delete')
  const [args] = removed
  record('panel sends exact revision and surfaces stale error',
    args?.[0] === old.id && args?.[1] === 'panel' && args?.[2] === old.updatedAt && row(old.id) && host.textContent.includes('修改'),
    { versionIncluded: Boolean(args?.[2]), visible: Boolean(row(old.id)) })
  await invoke('accept', 'panel', draftRow.id)
  const draftNode = nodes(host).find(x => x.attributes.class?.includes('memory-row') && x.textContent.includes('draft body'))
  assert.ok(draftNode)
  click(draftNode, '删除')
  await wait(() => host.textContent.includes('变化') || !host.textContent.includes('draft body'), 'stale approval')
  const [selected] = projectRemoved
  const approved = (await invoke('read', 'panel')).entries.some(x => x.id === draftRow.id)
  record('panel rejects deleted draft once approved', selected?.[2]?.status === 'draft' && selected?.[2]?.digest === draftRow.digest && approved,
    { status: selected?.[2]?.status, approved })
  const refresh = nodes(host).find(x => x.tagName === 'BUTTON' && x.textContent === '刷新列表')
  if (refresh && row(old.id)) {
    click(host, '刷新列表')
    await wait(() => row(old.id)?.textContent.includes('latest revision'), 'refresh')
    click(row(old.id), '删除')
    await wait(() => !row(old.id) && row(untouched.id), 'selected')
  }
  record('retry after user refresh removes only selected same-title row',
    removed[1]?.[2] === updated.updatedAt && !row(old.id) && row(untouched.id))
  open('other')
  await wait(() => !host.textContent.includes('visible two') && !host.textContent.includes('draft body'), 'remount')
  record('whole panel keyed by session', !row(untouched.id) && !host.textContent.includes('latest revision'))
  ui.unmount()
  record('subscriptions removed', listeners.size === 0)
}

;(async () => {
  await handlers()
  await projectRows()
  await panelsTest()
  offline.verify()
  if (before) assert.deepEqual([...loaded].sort(), [...modules, ...panels].sort())
  const failed = rows.filter(row => !row.pass)
  const report = { source: before ? base : 'worktree', network: offline.network(), rows }
  fs.writeFileSync(join(root, 'result.json'), JSON.stringify(report, null, 2) + '\n', { flag: 'wx' })
  assert.equal(rows.length, 41)
  console.log('Evidence ' + root)
  for (const row of failed) console.log('FAIL ' + row.name, row.detail)
  console.log('memory-actions ' + (rows.length - failed.length) + '/' + rows.length + ' passed; network ' + offline.network())
  if (failed.length) process.exitCode = 1
})().catch(error => { console.error(root, error); process.exitCode = 1 })
