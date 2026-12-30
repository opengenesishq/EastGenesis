// Use the actual renderer and store with no desktop, network, clipboard or
// provider access. checkRenderer supplies a separate in-memory storage map.
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import 'highlight.js/styles/github-dark.css'
import '../src/renderer/src/design-system/design-tokens.css'
import '../src/renderer/src/styles.css'
import App from '../src/renderer/src/App'
import TaskWindowApp from '../src/renderer/src/TaskWindowApp'
import { makeHistory, translatedRows, changeRow } from './verify-r404-discovery-history.mjs'
import { useStore } from '../src/renderer/src/store'
import { emptyWelcomeDraft } from '../src/renderer/src/store/welcome-draft'
import { loadWelcomeDraft } from '../src/renderer/src/store/welcome-draft-persistence'

if (!crypto.randomUUID) crypto.randomUUID = () => 'memory-id'
const root = createRoot(document.getElementById('root'))
const defaults = useStore.getState()
window.forbidden = []
window.copies = []
window.log = { blocked: window.forbidden, copies: window.copies, writes: [] }
window.reads = []
const reject = name => () => { window.forbidden.push(name); throw Error('Unexpected operation ' + name) }
Object.defineProperty(navigator, 'clipboard', { value: { writeText: async text => {
  if (window.rejectCopy) throw Error('Synthetic copy refusal')
  window.copies.push(text)
} } })
Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia: reject('microphone') } })
window.confirm = reject('confirmation')
window.open = reject('new window')
window.agentDesk = new Proxy({ desktopAssistAvailable: false, taskWindowSessionId: null }, {
  get(target, key) {
    if (key in target) return target[key]
    if (typeof key !== 'string' || key === 'then') return undefined
    if (key.startsWith('on')) return () => () => {}
    return async (...args) => {
      window.reads.push(key)
      if (key === 'getTaskWindowState') return { sessionId: 'example', available: true }
      if (key === 'previewOutboundContext' && args[0] === 'example') return {
        sessionId: 'example', schemaVersion: 1, outboundPreviewDigest: 'sha256:' + 'd'.repeat(64),
        receiver: { providerId: 'mock', model: 'demo', locality: 'remote' }, scopeCompleteness: 'complete',
        items: [], dataClasses: [], blocked: false, blockReasons: [], failoverAllowed: false
      }
      if (key === 'getSettings') return useStore.getState().settings
      if (['getProviderProfileSyncStatus', 'getProviderProfileWebDavConfig', 'getProviderProfileS3Config'].includes(key)) {
        // Same read-only unconfigured profile as the archived UI-02 IPC.
        return { configured: false, relation: 'not_configured', autoSyncEnabled: false, autoPullEnabled: false,
          autoSyncIntervalMinutes: 60, forcePathStyle: false }
      }
      if (key === 'setBrowserContextVisible') return
      if (key === 'listTaskActivity') return { snapshotId: 'offline', items: [], unreadCount: 0, generatedAt: 0 }
      if (key.startsWith('list')) return []
      if (key === 'activateLocalCompute' && !args[0]?.startInstalled) return { status: 'unavailable', checkedAt: 0, reason: 'runtime-missing' }
      if (key === 'getPreparationPermission') return { sessionId: args[0], status: 'revoked', revision: 1, allowedWriteTools: [] }
      if (key === 'getTaskExecutionAuthority') return { status: 'revoked', revision: 1, bindingDigest: 'demo',
        pathPatterns: [], allowedCommandPatterns: [], allowedWriteTools: [] }
      if (key === 'getStudioResultSnapshot') return { state: 'empty', scope: { sessionId: args[0] }, artifacts: [], acceptances: [] }
      return reject(key)()
    }
  }
})
const blocked = Object.fromEntries(['sendMessage', 'interrupt', 'respondPermission', 'startSessionWithPrompt',
  'restoreCheckpoint', 'dispatchPluginAgent', 'updateSettings', 'recoverTaskSnapshot', 'deleteTaskSnapshot',
  'approveTaskPlan', 'createSession', 'addProvider', 'updateProvider'].map(key => [key, reject(key)]))
function mount({ language, theme, density, preserve, scale = 1, task = false }, patch = {}) {
  flushSync(() => root.render(null))
  const settings = { ...defaults.settings, language, theme, experienceMode: 'assistant',
    layout: { ...defaults.settings.layout, chatDensity: density, chatScale: scale } }
  const welcomeDraft = preserve ? loadWelcomeDraft(emptyWelcomeDraft()) : emptyWelcomeDraft()
  useStore.setState({ ...defaults, settings, welcomeDraft, history: [], providers: [], providersLoaded: true,
    projectsLoaded: true, projects: [], activeId: null, sessions: {}, order: [], showNewSession: true, hydrated: true,
    init: async () => {}, syncSession: async () => {}, ...blocked, ...patch })
  window.agentDesk.taskWindowSessionId = task ? 'example' : null
  root.render(task ? <TaskWindowApp sessionId="example" /> : <App />)
}
function replaceItems(transform) {
  useStore.setState(s => ({ sessions: { example: { ...s.sessions.example, items: transform(s.sessions.example.items) } } }))
}
window.append = () => replaceItems(items => [...items, { kind: 'assistant', id: 'm' + items.length,
  blocks: [{ type: 'text', text: 'Appended reply ' + items.length }] }])
window.mount = cfg => {
  const { items, expected } = makeHistory(cfg.size, cfg.tall)
  if (cfg.translated) translatedRows(items)
  window.expected = expected
  window.log.calls = window.reads
  const id = 'example'
  const meta = { id, title: 'Search test', status: 'idle', taskStrategy: 'execute', engine: 'local',
    providerId: 'mock', model: 'demo', routingScope: 'provider', usage: { input: 0, output: 0, cacheRead: 0, cacheCreation: 0 },
    contextTokens: 0, costUsd: 0 }
  const session = { meta, items, streamThinking: '', streamText: '', toolResults: {}, runningTools: {},
    pendingPermissions: [], childResults: {} }
  const providers = [{ id: 'mock', engine: 'local', name: 'Demo', models: ['demo'], ready: true, hasToken: false, authMode: 'none' }]
  mount({ ...cfg, language: cfg.lang }, { providers, activeId: id, order: [id], sessions: { [id]: session },
    showNewSession: false, selectSession: key => { if (key !== id) reject('switch task')() } })
}
window.example = {
  welcome: config => mount(config),
  draft: () => loadWelcomeDraft(emptyWelcomeDraft()).text,
  configure: patch => useStore.setState(s => ({ settings: { ...s.settings, ...patch } })),
  dynamic: mode => replaceItems(items => items.map(row => row.id !== 'm58' ? row : changeRow(mode)))
}
