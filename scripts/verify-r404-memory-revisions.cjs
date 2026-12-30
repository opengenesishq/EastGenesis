'use strict'

// Node + temporary stores + inert React host. No Electron, provider or browser.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { join, resolve, relative, sep } = require('node:path')
const { execFileSync } = require('node:child_process')
const { Module } = require('node:module')
const before = process.argv.includes('--before')
const base = '77e9d92c'
const repo = resolve(__dirname, '..')
const offline = require('./lib/r404-context-recovery.cjs')('memory-revisions')
const { root } = offline
Object.assign(process.env, {
  NODE_ENV: 'production', CAOGEN_HOME: root, CAOGEN_MEMORY_DIR: join(root, 'memory'), CAOGEN_LEARNING_DIR: join(root, 'learning')
})
delete process.env.CAOGEN_TEMPORARY_PROFILE_ID
require('tsx/esm/api').register()
const { transformSync } = require('esbuild')
const modules = ['ipc/memory-handlers', 'memory/memory-manager']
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
  taskScopeForSession: async id => { assert.ok(sessions.has(id)); return taskMemoryScope(sessions.get(id), root) }
})


const { mutateMemoryEntries, listMemoryEntriesForLifecycle } = require('../src/main/memory/memory-manager')
const rows = []
const check = (name, pass, context) => rows.push({ name, pass: Boolean(pass), context })
const result = start => Promise.resolve().then(start).then(value => ({ value }), e => ({ error: e.message }))
const step = () => new Promise(resolve => setImmediate(resolve))
const add = (id, body) => invoke('taskAdd', id, { title: 'Duplicate title', body })
const listed = async (id, entry) => (await invoke('layeredList', id)).find(x => x.id === entry.id)
const entry = async id => (await listMemoryEntriesForLifecycle(memory)).find(x => x.id === id)
const remove = (id, row) => invoke('layeredDelete', row.id, id, row.updatedAt, row.revision)
const save = (id, row, body) => invoke('layeredUpdate', row.id,
  { body, expectedUpdatedAt: row.updatedAt, expectedRevision: row.revision }, id)
function restore(id, change) {
  return mutateMemoryEntries(memory, entries => {
    const index = entries.findIndex(x => x.id === id)
    assert.notEqual(index, -1)
    const before = entries[index]
    entries[index] = change(before)
    assert.equal(entries[index].id, before.id)
    assert.equal(entries[index].updatedAt, before.updatedAt)
    return { entries, result: entries[index] }
  })
}

async function cases() {
  make('owner')
  make('other', 'second')
  const restored = [
    ['body', { body: 'restored body' }],
    ['title', { title: 'revised title' }],
    ['tags', { tags: ['other'] }],
    ['source', { source: 'review' }],
    ['created', { createdAt: '2023-07-07T00:00:00.000Z' }],
    ['archived', { archivedAt: '2026-12-29T00:00:00.000Z' }],
    ['ownership', { sessionId: undefined, projectHash: undefined, layer: 'user' }]
  ]
  for (const [field, override] of restored) {
    for (const operation of ['delete', 'edit']) {
      const saved = await add('owner', 'initial ' + field + ' ' + operation)
      const visible = await listed('owner', saved)
      const current = await restore(saved.id, old => ({ ...old, ...override }))
      const response = await result(() => operation === 'delete' ? remove('owner', visible) : save('owner', visible, 'stale panel'))
      const after = await entry(saved.id)
      check(operation + ' stale ' + field + ' under identical time', /修改/.test(response.error || '') &&
        JSON.stringify(after) === JSON.stringify(current), { sameTime: current.updatedAt === visible.updatedAt, error: response.error, body: after?.body })
    }
  }
  const original = await add('owner', 'sample token')
  await restore(original.id, x => ({ ...x, lastUsedAt: '2001-02-03T00:00:00.000Z' }))
  const visible = await listed('owner', original)
  check('management receives an opaque revision', /^[\da-f]{64}$/.test(visible.revision))
  const results = await invoke('layeredSearch', 'owner', { query: 'sample token' })
  const hit = results.find(x => x.entry.id === original.id)?.entry
  assert.ok(hit && hit.lastUsedAt !== visible.lastUsedAt)
  check('no revision persisted or returned by recall', !('revision' in hit) && !fs.readFileSync(join(memory, 'memory-index.json'), 'utf8').includes('"revision":'))
  await restore(original.id, x => ({ ...x, vector: { different: 1 } }))
  const updated = await save('owner', visible, 'valid after use')
  check('read timestamp and vector regeneration allow editing', updated.body === 'valid after use' && Date.parse(updated.updatedAt) > Date.parse(visible.updatedAt))
  const next = await listed('owner', original)
  check('successful save changes the digest', next.revision && next.revision !== visible.revision)
  check('wrong project rejected even with a current revision', /不属于/.test((await result(() => remove('other', next))).error || ''))
  const wrongRow = await listed('owner', await add('owner', 'wrong digest'))
  const wrong = await result(() => save('owner', { ...wrongRow, revision: '0'.repeat(64) }, 'not allowed'))
  check('arbitrary revision refused', /修改/.test(wrong.error || ''))
  const malformedRow = await listed('owner', await add('owner', 'invalid digest'))
  const bad = await result(() => remove('owner', { ...malformedRow, revision: null }))
  check('malformed revision refused', /修改/.test(bad.error || ''))
  const matching = await result(() => remove('owner', next))
  check('current row can be removed after refresh', matching.value === true && !await entry(original.id))

  const compat = await add('owner', 'compatible')
  const legacy = await invoke('layeredUpdate', compat.id, { body: 'new', expectedUpdatedAt: compat.updatedAt }, 'owner')
  check('old edit and deletion signatures', legacy.body === 'new' && await invoke('layeredDelete', legacy.id, 'owner', legacy.updatedAt))

  for (const operation of ['delete', 'edit']) {
    const row = await listed('owner', await add('owner', 'first body'))
    let ready, release
    const entered = new Promise(resolve => { ready = resolve })
    const blocker = new Promise(resolve => { release = resolve })
    const holder = withDataLifecycleMutation(root, async () => {
      ready()
      await blocker
      await restore(row.id, x => ({ ...x, body: 'replacement' }))
    })
    await entered
    const request = result(() => operation === 'delete' ? remove('owner', row) : save('owner', row, 'overwritten'))
    await step()
    release()
    await holder
    const response = await request
    check(operation + ' rechecked after an earlier restoration', /修改/.test(response.error || '') &&
      (await entry(row.id))?.body === 'replacement', response.error)
  }
}

async function panel() {
  const { installHost } = require('./verify-r404-render-host.cjs')
  const edits = [], deletes = []
  let lastRead = []
  installHost({
    onSessionEvent: () => () => {}, onSettingsChanged: () => () => {},
    readTaskMemoryPreferences: async () => {
      const effective = { useSharedMemory: true, contributeSharedMemory: true }
      return { defaults: effective, overrides: {}, effective, temporary: false }
    },
    readProjectMemory: id => invoke('read', id),
    listLayeredMemories: async id => { lastRead = await invoke('layeredList', id); return lastRead },
    updateLayeredMemory(...args) { edits.push(args); return invoke('layeredUpdate', ...args) },
    deleteLayeredMemory(...args) { deletes.push(args); return invoke('layeredDelete', ...args) }
  })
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
  const design = { EGSelect: empty, EGInput: empty,
    EGTextarea: ({ value }) => element('span', { 'data-mock-editor': 'body' }, value),
    EGButton: ({ children, onClick, disabled }) => element('button', { onClick, disabled }, children) }
  const preferences = load(panels[0], { '../design-system': design })
  const Panel = load(panels[1], {
    '../design-system': design, './memory-panel.css': {}, './TaskMemoryPreferences': preferences,
    './DisclosureSummary': { DisclosureSummary: empty }, './LegacyMemoryImportPanel': empty,
    './MemoryRetentionPanel': empty, './LearningApprovalPanel': empty
  }).default
  const host = document.createElement('div'), ui = createRoot(host)
  const nodes = node => node ? [...node.descendants()] : []
  const row = id => nodes(host).find(n => n.attributes['data-layered-memory-id'] === id)
  const button = (node, label) => nodes(node).find(n => n.tagName === 'BUTTON' && n.textContent === label)
  const click = (node, label) => {
    const control = button(node, label)
    assert.ok(control && !Object.hasOwn(control.attributes, 'disabled'), 'missing or disabled ' + label)
    flushSync(() => control.emit('click', { button: 0 }))
  }
  const wait = async (test, label) => {
    const deadline = Date.now() + 5000
    while (!test() && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 5))
    assert.ok(test(), 'host timeout ' + label + ' ' + host.textContent.slice(-200))
  }
  make('panel', 'panel')
  const edit = await add('panel', 'visible edit')
  const remove = await add('panel', 'visible deletion')
  const sibling = await add('panel', 'other row')
  flushSync(() => ui.render(element(Panel, { sessionId: 'panel' })))
  await wait(() => row(edit.id) && row(remove.id), 'initial')
  const seen = lastRead.find(x => x.id === edit.id)
  click(row(edit.id), '编辑')
  await restore(edit.id, x => ({ ...x, body: 'new edit' }))
  click(row(edit.id), '保存')
  await wait(() => host.textContent.includes('修改') || button(row(edit.id), '编辑'), 'edit')
  check('editor sends the captured revision', !!seen.revision && edits[0]?.[1].expectedRevision === seen.revision && edits[0]?.[0] === edit.id)
  check('edit conflict keeps draft and new stored content', host.textContent.includes('修改') &&
    button(row(edit.id), '取消') && (await entry(edit.id))?.body === 'new edit')
  const previous = lastRead
  if (button(host, '刷新列表')) {
    click(host, '刷新列表')
    await wait(() => previous !== lastRead && row(edit.id), 'manual refresh')
  }
  const saveButton = button(row(edit.id), '保存')
  check('manual refresh does not rebind an unsaved draft to the new row', saveButton &&
    Object.hasOwn(saveButton.attributes, 'disabled') && row(edit.id).textContent.includes('已更新') && row(edit.id).textContent.includes('visible edit'))
  if (button(row(edit.id), '取消')) click(row(edit.id), '取消')
  check('cancelling stale edit shows latest text', row(edit.id)?.textContent.includes('new edit'))

  const prior = lastRead.find(x => x.id === remove.id)
  await restore(remove.id, x => ({ ...x, body: 'new deletion' }))
  click(row(remove.id), '删除')
  await wait(() => host.textContent.includes('修改') || (row(sibling.id) && !row(remove.id)), 'delete')
  check('delete sends current revision, not a title match', !!prior.revision && deletes[0]?.[3] === prior.revision &&
    deletes[0]?.[0] === remove.id && (await entry(remove.id))?.body === 'new deletion')
  if (row(remove.id)) {
    click(host, '刷新列表')
    await wait(() => row(remove.id)?.textContent.includes('new deletion'), 'latest deletion')
    click(row(remove.id), '删除')
    await wait(() => !row(remove.id) && row(sibling.id), 'deletion after review')
  }
  check('new decision after refresh deletes only the selected row', deletes[1]?.[3] && deletes[1][3] !== prior.revision &&
    !await entry(remove.id) && (await entry(sibling.id))?.body === 'other row' && (await entry(edit.id))?.body === 'new edit')
  ui.unmount()
}
;(async () => {
  await cases()
  await panel()
  offline.verify()
  if (before) assert.deepEqual([...loaded].sort(), [...modules, ...panels].sort())
  assert.equal(rows.length, 31)
  fs.writeFileSync(join(root, 'result.json'), JSON.stringify({ source: before ? base : 'worktree', network: offline.network(), rows }, null, 2) + '\n', { flag: 'wx' })
  console.log('Evidence ' + root)
  const failures = rows.filter(row => !row.pass)
  for (const row of failures) console.log('FAIL ' + row.name, row.context)
  console.log('memory-revisions ' + (rows.length - failures.length) + '/' + rows.length + ' passed; network ' + offline.network())
  if (failures.length) process.exitCode = 1
})().catch(error => { console.error(root, error); process.exitCode = 1 })
