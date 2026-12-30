'use strict'

// node scripts/verify-r404-render.cjs [--baseline]
// The same check runs against pinned, read-only TSX sources before the change.
// The baseline is expected to fail the redundant-work assertions.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { execFileSync } = require('node:child_process')
const { createHash } = require('node:crypto')
const { isDeepStrictEqual } = require('node:util')
const { installHost } = require('./verify-r404-render-host.cjs')
const project = path.resolve(__dirname, '..')
const args = process.argv.slice(2)
assert.ok(!args.length || (args.length === 1 && args[0] === '--baseline'))
const baseline = args.includes('--baseline') && '4862e7974e9de26b5af08436b1fb8493eb9c87d7'
const temp = path.join(project, 'tmp/r404')
fs.mkdirSync(temp, { recursive: true })
const work = fs.mkdtempSync(path.join(temp, 'render-'))
Object.assign(process.env, { GOMAXPROCS: '1', NODE_ENV: 'production', TMP: work, TEMP: work, TMPDIR: work,
  HOME: work, USERPROFILE: work, LOCALAPPDATA: work, APPDATA: work, ELECTRON_OVERRIDE_DIST_PATH: work })
try { os.setPriority(process.pid, os.constants.priority.PRIORITY_BELOW_NORMAL) } catch {}
const config = { open: 160, history: 1024, activeFrames: 48, otherFrames: 24, mountedFrames: 12, deltasPerFrame: 2, longItems: 1024 }
const report = { scope: 'Real store, stream queue, React DOM, App, Sidebar, SidebarTaskList, WorkbenchRoot, ChatView, MessageItem, ChatTaskHeading and TaskWindowApp. Memory nodes, simulated IPC, layout, dispatch and other children. No UI or timing claim.',
  baseline: baseline || null, config, node: process.version, react: require('react').version,
  sha256: {}, trials: {}, checks: [], blocked: [], passed: false }
const deny = source => () => { report.blocked.push(source); throw Error('Offline only: ' + source) }
globalThis.fetch = deny('fetch')
require('node:net').Socket.prototype.connect = deny('socket')
const esbuild = require('esbuild')
const { loadComponents } = require('./verify-r404-render-components.cjs')
const hash = input => createHash('sha256').update(input).digest('hex')
for (const file of [__filename, require.resolve('./verify-r404-render-components.cjs'), require.resolve('./verify-r404-render-host.cjs')]) {
  report.sha256[path.basename(file)] = hash(fs.readFileSync(file))
}
const referenceFiles = new Set(['App.tsx', 'TaskWindowApp.tsx', 'components/Sidebar.tsx', 'components/ChatView.tsx', 'components/workbench/WorkbenchRoot.tsx'])
function read(file, optional = false) {
  const local = 'src/renderer/src/' + file
  const filename = path.join(project, local)
  if (optional && (baseline || !fs.existsSync(filename))) return ''
  const bytes = baseline && referenceFiles.has(file)
    ? execFileSync('git', ['show', baseline + ':' + local], { cwd: project, windowsHide: true })
    : fs.readFileSync(filename)
  report.sha256[local] = hash(bytes)
  return bytes.toString('utf8')
}
function bundle() {
  const source = [
    "export { useStore } from './src/renderer/src/store'",
    "export { useT } from './src/renderer/src/i18n'",
    "export * from './src/renderer/src/desktop-keyboard'",
    "export * from './src/shared/desktop-shortcuts'",
    "export { createDefaultBusinessLines } from './src/shared/business-line-types'",
    "export { businessLineTaskPrompt } from './src/shared/business-line-task-context'",
    "export * from './src/renderer/src/components/task-entry-groups'",
    "export * from './src/renderer/src/components/experience/task-display'"
  ].join('\n')
  const result = esbuild.buildSync({
    stdin: { contents: source, resolveDir: project, loader: 'ts' }, absWorkingDir: project,
    bundle: true, write: false, metafile: true, platform: 'node', target: 'node24', format: 'cjs',
    packages: 'external', loader: { '.png': 'empty', '.svg': 'empty' }, outfile: path.join(work, 'store.cjs')
  })
  const inputs = Object.keys(result.metafile.inputs)
  assert.ok(inputs.includes('src/renderer/src/store.ts') && !inputs.some(p => p.startsWith('src/main/')))
  const code = result.outputFiles.find(f => f.path.endsWith('.cjs')).text
  report.sha256.storeBundle = hash(code)
  const module = { exports: {} }
  new Function('require', 'module', 'exports', code)(require, module, module.exports)
  return module.exports
}
const check = (name, actual, expected) => {
  report.checks.push(structuredClone({ name, passed: isDeepStrictEqual(actual, expected), actual, expected }))
}
const tick = () => new Promise(done => setImmediate(done))
async function run() {
  const shared = bundle()
  const store = shared.useStore
  const app = store.getState
  const stats = { App: 0, Sidebar: 0, WorkbenchRoot: 0, ChatView: 0, TaskWindowApp: 0, orderReads: 0, menuBindings: 0,
    MessageItem: 0, titleScans: 0 }
  const seen = { menus: new Set(), selected: [] }
  const empty = async () => []
  const noop = () => {}
  const meta = id => ({ id, title: 'Task ' + id, cwd: 'offline', sdkSessionId: 'sdk-' + id, status: 'running',
    businessLineId: 'assistant', taskStrategy: 'execute', goalId: undefined })
  const flushFrame = installHost({
    onSessionEvent: callback => { seen.receive = callback },
    onMenuCommand(callback) { stats.menuBindings++; seen.menus.add(callback); return () => seen.menus.delete(callback) },
    getTaskWindowState: async () => ({ sessionId: 'main', available: true }),
    onTaskWindowState: callback => { seen.windowState = callback; return noop },
    onTerminalEvent: noop, onBrowserEvent: noop, onMemorySuggestion: noop, onSettingsChanged: noop,
    onDesktopNotification: noop, setBrowserContextVisible: empty, listSessions: async () => [meta('main')],
    getSettings: async () => ({ language: 'en', experienceMode: 'assistant', layout: app().settings.layout }),
    getTranscript: empty, listPendingPermissions: empty, listHistory: empty, listProviders: empty,
    listProjects: empty, listProjectWorkspaces: empty, listTaskSnapshots: empty, listModelAttemptReconciliations: empty,
    listProjectWorkItems: empty, listSupervisorRuns: empty
  })
  await app().init()
  await tick()
  const initial = app().sessions.main
  assert.ok(initial && seen.receive && app().hydrated)
  const ids = ['main', 'child', 'other', ...Array.from({ length: config.open - 3 }, (_, i) => 'task' + i)]
  const sessions = Object.fromEntries(ids.map(id => [id, { ...initial, meta: { ...meta(id),
    parentSessionId: id === 'child' ? 'main' : undefined } }]))
  const order = new Proxy(ids, { get(target, key, receiver) {
    if (typeof key === 'string' && /^\d+$/.test(key)) stats.orderReads++
    return Reflect.get(target, key, receiver)
  } })
  const history = Array.from({ length: config.history }, (_, i) => ({ ...meta('history' + i), updatedAt: i + 1 }))
  store.setState({ sessions, order, history, activeId: 'main', showNewSession: false, showSettings: false,
    init: async () => {}, selectSession: id => { seen.selected.push(id) } })
  const { App, TaskWindowApp } = loadComponents(read, store, shared, stats, seen)
  const React = require('react')
  const { createRoot } = require('react-dom/client')
  const { flushSync } = require('react-dom')
  const host = document.createElement('div')
  const root = createRoot(host)
  const render = (component, props) => flushSync(() => root.render(React.createElement(component, props)))
  const edit = change => flushSync(() => store.setState(change))
  const patchSession = (id, delta) => edit(s => ({ sessions: { ...s.sessions, [id]: { ...s.sessions[id], ...delta } } }))
  const patchMeta = (id, delta) => patchSession(id, { meta: { ...app().sessions[id].meta, ...delta } })
  const text = name => [...host.descendants()].filter(node => node.attributes.class?.split(' ').includes(name))
    .map(node => node.textContent)
  const card = id => [...host.descendants()].find(node => node.attributes['data-session-id'] === id)
  const keyboard = (key, overrides = {}) => {
    let result
    flushSync(() => {
      result = window.emit('keydown', { key, target: host, ctrlKey: true, metaKey: false, altKey: false, shiftKey: false, ...overrides })
    })
    return result.defaultPrevented
  }
  const send = (id, seq, event) => seen.receive(id, event, seq, id + '/entry/' + seq)
  function frames(label, id, n, detached = false) {
    const before = { ...stats }
    let seq = app().sessions[id].lastSeq
    let expectedText = app().sessions[id].streamText
    let expectedThought = app().sessions[id].streamThinking
    for (let index = 0; index < n; index++) {
      const value = String.fromCharCode(65 + index % 26)
      send(id, ++seq, { kind: 'text-delta', text: value })
      send(id, ++seq, { kind: 'thinking-delta', text: '思' })
      expectedText += value
      expectedThought += '思'
      flushSync(() => assert.equal(flushFrame(), 1))
      assert.equal(app().sessions[id].streamText, expectedText)
      assert.equal(app().sessions[id].streamThinking, expectedThought)
      assert.equal(text('streaming')[0], app().sessions.main.streamText)
      assert.equal(text('thinking-text')[0], app().sessions.main.streamThinking)
    }
    const trial = Object.fromEntries(Object.keys(stats).map(key => [key, stats[key] - before[key]]))
    report.trials[label] = trial
    for (const key of ['App', 'TaskWindowApp', 'WorkbenchRoot', 'Sidebar', 'menuBindings']) check(label + ' ' + key, trial[key], 0)
    check(label + ' updates only active chat', trial.ChatView, id === 'main' ? n : 0)
    check(label + ' unchanged rows stay memoized', trial.MessageItem, 0)
    check(label + ' no repeated title scan', trial.titleScans, 0)
    if (label !== 'mounted') check(label + ' no order scan', trial.orderReads, 0)
    else check('mounted panel at most one membership scan per frame', trial.orderReads <= n * config.open, true)
    check(label + ' correct event sequence', app().sessions[id].lastSeq, seq)
    check(label + ' one live menu subscription', seen.menus.size, 1)
    check(label + ' expected window', Boolean(text('task-window-toolbar').length), detached)
  }

  render(App)
  await tick()
  for (const key of ['App', 'Sidebar', 'WorkbenchRoot', 'ChatView', 'menuBindings', 'titleScans']) assert.ok(stats[key] > 0, key)
  check('main title', text('chat-title'), ['Task main'])
  frames('active', 'main', config.activeFrames)
  frames('background', 'other', config.otherFrames)
  patchMeta('main', { title: 'Renamed main' })
  check('main chat renamed', text('chat-title'), ['Renamed main'])
  check('sidebar renamed', text('session-card-title')[0], 'Renamed main')
  patchSession('child', { pendingPermissions: [{ requestId: 'hold' }] })
  check('approval indicator', text('session-card-badge'), ['Pending 1'])
  patchSession('child', { pendingPermissions: [] })
  check('approval removed', text('session-card-badge'), [])
  patchMeta('main', { status: 'error' })
  check('failed first task offers recovery', text('first-task-recovery').length, 1)
  patchMeta('main', { status: 'running' })
  check('recovered first task', text('first-task-recovery'), [])
  patchMeta('main', { workItemId: 'combined' })
  patchMeta('child', { workItemId: 'combined' })
  patchSession('child', { pendingPermissions: [{ requestId: 'confirm' }] })
  check('pending child becomes representative', text('session-card-title')[0], 'Task child')
  patchSession('main', { pendingPermissions: [{ requestId: 'confirm2' }] })
  check('both pending approvals remain visible', text('session-card-badge'), ['Pending 1', 'Pending 1'])
  patchSession('main', { pendingPermissions: [] })
  patchSession('child', { pendingPermissions: [] })
  check('representative restores after approval', text('session-card-title')[0], 'Renamed main')
  patchMeta('main', { workItemId: undefined })
  patchMeta('child', { workItemId: undefined })
  edit(s => ({ sessions: { ...s.sessions, outside: { ...initial, meta: meta('outside'), pendingPermissions: [{ requestId: 'pending' }] } } }))
  check('recovery count includes unlisted sessions', text('sidebar-nav-badge'), ['1'])
  edit(s => { const { outside, ...remaining } = s.sessions; return { sessions: remaining } })
  check('unlisted session removed', text('sidebar-nav-badge'), [])
  edit({ history: [{ ...history[0], pinned: true }, ...history.slice(1)] })
  check('pinned history and star appear together', text('session-card-title')[0], '★' + history[0].title)
  edit({ history: [{ ...history[0], archived: true }, ...history.slice(1)] })
  check('archived history disappears', [...host.descendants()].some(node => node.attributes['data-session-id'] === history[0].id), false)
  check('archive counter', text('sidebar-group-count'), ['1'])
  edit(s => ({ workbench: { ...s.workbench, activePanelId: 'subagent', mountedPanels: new Set(['subagent']) } }))
  check('open panel current children', seen.subagents?.childSessions.map(s => s.id), ['child'])
  frames('mounted', 'child', config.mountedFrames)
  patchMeta('child', { title: 'Renamed child', status: 'idle' })
  check('child metadata updates', seen.subagents.childSessions.map(s => [s.title, s.status]), [['Renamed child', 'idle']])
  edit(s => ({ workbench: { ...s.workbench, activePanelId: null } }))
  patchMeta('child', { title: 'Hidden change' })
  check('hidden keep-alive panel receives updates', seen.subagents.childSessions[0].title, 'Hidden change')
  edit(s => ({ workbench: { ...s.workbench, activePanelId: 'subagent' } }))
  check('reopened panel has current metadata', seen.subagents.childSessions[0].title, 'Hidden change')
  patchSession('main', { childResults: { child: { summary: 'done' } }, taskDagExecution: { id: 'graph' } })
  check('child result and graph', [seen.subagents.childResults.child?.summary, seen.subagents.dagExecution?.id], ['done', 'graph'])
  patchMeta('other', { parentSessionId: 'main' })
  edit({ order: ['deleted-key', 'other', 'child', 'main', ...ids.slice(3)] })
  check('new child and order', seen.subagents.childSessions.map(s => s.id), ['other', 'child'])
  flushSync(() => { for (const menu of seen.menus) menu({ type: 'select-session', index: 0 }) })
  check('shortcut skips absent entry after reorder', seen.selected.at(-1), 'other')
  flushSync(() => card('child').firstChild.emit('click', { button: 0 }))
  check('React delegated click on child entry', seen.selected.at(-1), 'child')
  check('numbered shortcut handled', keyboard('1'), true)
  check('numbered shortcut follows updated order', seen.selected.at(-1), 'other')
  const calls = seen.selected.length
  check('IME input ignored', keyboard('1', { isComposing: true }), false)
  host.setAttribute('data-shortcut-capture', '')
  check('shortcut capture field ignored', keyboard('2'), false)
  host.removeAttribute('data-shortcut-capture')
  check('ignored keystrokes do not select a session', seen.selected.length, calls)
  edit(s => { const { other, ...remaining } = s.sessions; return { sessions: remaining } })
  check('removed child disappears', seen.subagents.childSessions.map(s => s.id), ['child'])
  flushSync(() => { for (const menu of seen.menus) menu({ type: 'select-session', index: 0 }) })
  check('shortcut reads current sessions even with unchanged order', seen.selected.at(-1), 'child')
  check('removed task no longer clickable', Boolean(card('other')), false)
  edit(s => ({ settings: { ...s.settings, desktopShortcuts: { session1: 'Control+Alt+9' } } }))
  check('previous binding no longer active', keyboard('1'), false)
  check('updated binding handled', keyboard('9', { altKey: true }), true)
  check('updated binding targets surviving entry', seen.selected.at(-1), 'child')
  edit(s => ({ order, sessions: { ...s.sessions, other: sessions.other },
    workbench: { ...s.workbench, activePanelId: null, mountedPanels: new Set() } }))

  // A late public request can change a title without changing metadata.
  // Exercise a virtualized transcript, including a local-only first turn.
  const line = shared.createDefaultBusinessLines().find(line => line.id === 'assistant')
  const prompt = '基准提问'
  const generated = shared.businessLineTaskPrompt(line, prompt)
  const title = generated.slice(0, 14) + '…'
  const prior = Array.from({ length: config.longItems - 2 }, (_, i) =>
    ({ id: 'prior-' + i, kind: 'assistant', blocks: [{ type: 'text', text: 'row ' + i }] }))
  const local = { id: 'local', kind: 'user', text: generated, localOnly: true }
  const user = { id: 'public', kind: 'user', text: generated }
  const titles = () => [text('chat-title')[0], text('session-card-title')[0]]
  patchMeta('main', { title })
  patchSession('main', { items: [local, ...prior] })
  check('local-only first request excluded', titles(), [title, title])
  patchSession('main', { items: [local, ...prior, user] })
  check('late public request removes known suffix', titles(), [prompt, prompt])
  check('long transcript virtualized', text('chat-virtual-list').length, 1)
  assert.ok(stats.MessageItem > 0, 'Historical rows must have rendered before measuring subsequent updates')
  const alternate = { ...user, text: generated + ' 自定义附注' }
  patchSession('main', { items: [local, ...prior, alternate] })
  check('same-length replacement with custom context retains title', titles(), [title, title])
  patchSession('main', { items: [local, ...prior, { ...user, text: generated.slice(0, -1) }] })
  check('partial context suffix retained', titles(), [title, title])
  patchSession('main', { items: [local, ...prior, user] })
  for (const event of ['context-warning', 'context-compressed']) {
    flushSync(() => send('main', app().sessions.main.lastSeq + 1,
      { kind: 'hook-event', event, detail: event === 'context-warning' ? 'limit' : '8000 → 1600 tokens' }))
    check(event + ' does not replace request title', titles(), [prompt, prompt])
  }
  const after = app().sessions.main
  check('summary replaces only adjacent warning', [after.items.length, after.items.at(-1).text, after.hasContextCompression],
    [config.longItems + 1, '8000 → 1600 tokens', true])
  for (let i = 0; i < 8; i++) {
    let count
    flushSync(() => { count = flushFrame() })
    if (!count) break
  }
  frames('longTranscript', 'main', config.activeFrames)
  check('long transcript title after streaming', titles(), [prompt, prompt])
  patchSession('main', { items: [] })
  check('removed transcript restores metadata title', titles(), [title, title])
  const area = [...host.descendants()].find(node => node.attributes.class === 'chat-scroll')
  area.scrollHeight = 28000
  area.clientHeight = 620
  patchSession('main', { items: prior })
  area.scrollTop = 8400
  area.emit('scroll')
  flushSync(() => { flushFrame() })
  check('late row measurement does not override scrolling away', area.scrollTop, 8400)
  area.scrollHeight = area.clientHeight = area.scrollTop = 0
  patchSession('main', { items: [] })
  flushSync(() => { flushFrame() })

  // Exercise actual MessageItem dispatch with simulated checkpoint and send
  // methods. A changed row, recipient or subscription must not use old values.
  const sent = [], forks = [], previews = []
  const action = id => [...host.descendants()].find(node => node.attributes['data-message-action'] === id)
  const byClass = name => [...host.descendants()].find(node => node.attributes.class?.split(' ').includes(name))
  const click = node => flushSync(() => node.emit('click', { button: 0 }))
  const settle = async () => { for (let i = 0; i < 4; i++) await tick() }
  const row = { id: 'question', kind: 'user', text: 'Original', checkpointId: 'A', checkpointScope: 'chat' }
  const reply = { id: 'answer', kind: 'assistant', blocks: [] }
  edit({
    restoreCheckpoint: async (id, mode, dry) => {
      previews.push([id, mode, dry])
      return { canRewind: true, previewToken: 'preview-' + id }
    },
    sendMessage: async (text, task, draft, revision) => {
      sent.push([text, task, revision?.checkpointId, revision?.previewToken, app().sessions[task].meta.providerId ?? null])
    },
    forkFromCheckpoint: (id, text) => { forks.push(['first', id, text]) }
  })
  patchSession('main', { items: [row, reply] })
  check('running task cannot edit or fork', [!!action('edit'), !!action('fork'), !!action('regenerate')], [false, false, false])
  patchMeta('main', { status: 'idle' })
  click(action('fork'))
  check('first fork uses its own checkpoint', forks, [['first', 'A', 'Original']])
  click(action('regenerate'))
  await settle()
  check('regeneration preview', previews, [['A', 'chat', true]])
  check('regeneration dispatch', sent[0], ['Original', 'main', 'A', 'preview-A', null])
  const next = { ...row, text: 'Revised', checkpointId: 'B' }
  patchSession('main', { items: [next, reply] })
  check('same key with edited content updates the row', text('msg-user-text'), ['Revised'])
  edit({ forkFromCheckpoint: (id, text) => { forks.push(['second', id, text]) } })
  click(action('fork'))
  check('replacement handler sees revised row and checkpoint', forks[1], ['second', 'B', 'Revised'])
  click(action('edit'))
  const input = byClass('message-edit-input')
  patchMeta('main', { providerId: 'other-provider' })
  check('editing row retained across recipient changes', Boolean(input && input === byClass('message-edit-input')), true)
  check('revised text in edit buffer', text('message-edit-input'), ['Revised'])
  flushSync(() => { input.emit('keydown', { key: 'Escape', keyCode: 27 }) })
  check('escape cancels edit without sending', [text('msg-user-text'), sent.length], [['Revised'], 1])
  click(action('edit'))
  click(byClass('message-action-primary'))
  await settle()
  check('edit submits current row and preview', sent[1], ['Revised', 'main', 'B', 'preview-B', 'other-provider'])
  check('new checkpoint preview', previews[1], ['B', 'chat', true])
  const hold = Promise.withResolvers()
  edit({ restoreCheckpoint: () => hold.promise })
  click(action('regenerate'))
  const oldFork = action('fork')
  flushSync(() => {
    store.setState({ activeId: 'other' })
    oldFork.emit('click', { button: 0 })
  })
  hold.resolve({ canRewind: true, previewToken: 'late' })
  await settle()
  check('switch invalidates pending revision', sent.length, 2)
  check('old fork action cannot dispatch to the new task', forks.length, 2)
  check('active task is visible after switch', text('chat-title'), ['Task other'])
  patchSession('main', { items: [] })
  patchMeta('main', { title: 'Renamed main', status: 'running' })
  edit({ activeId: 'main' })

  render(TaskWindowApp, { sessionId: 'main' })
  for (let i = 0; i < 4; i++) await tick()
  assert.ok(stats.TaskWindowApp && text('task-window-toolbar').length)
  check('detached title on mount', text('chat-title'), ['Renamed main'])
  frames('detached', 'main', config.activeFrames, true)
  frames('detachedBackground', 'other', config.otherFrames, true)
  patchMeta('main', { title: 'Independent' })
  check('detached title follows rename', text('chat-title'), ['Independent'])
  patchMeta('main', { goalId: 'goal' })
  check('goal review appears', text('pending-review'), ['review'])
  patchMeta('main', { goalId: undefined })
  check('goal review disappears', text('pending-review'), [])
  patchMeta('main', { status: 'closed' })
  check('detached closed', text('chat-title'), [])
  patchMeta('main', { status: 'running' })
  check('detached restored', text('chat-title'), ['Independent'])
  flushSync(() => root.unmount())
  check('clean menu teardown', seen.menus.size, 0)
  check('no external attempts', report.blocked, [])
  report.passed = report.checks.length > 0 && report.checks.every(item => item.passed)
}
run().catch(error => {
  report.error = error.stack
  console.error(error)
}).finally(() => {
  const output = path.join(work, 'results.json')
  fs.writeFileSync(output, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' })
  console.log(output, report.trials)
  const failed = report.checks.filter(item => !item.passed)
  console.log('Checks', report.checks.length - failed.length, '/', report.checks.length)
  if (!report.passed) { console.error(failed.slice(0, 3)); process.exitCode = 1 }
})
