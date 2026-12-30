// Actual task-keyed launcher, portal, modal stack, selection and consent UI.
// Only the in-page store, task transitions and IPC responses are synthetic.
import { createRoot } from 'react-dom/client'
import { createPortal } from 'react-dom'
import '../../src/renderer/src/design-system/design-tokens.css'
import '../../src/renderer/src/styles.css'
import '../../src/renderer/src/components/codex-desktop-shell.css'
import { EGModal } from '../../src/renderer/src/design-system'
import { DesktopAssistButton } from '../../src/renderer/src/components/desktop-assist/DesktopAssist'

if (!crypto.randomUUID) crypto.randomUUID = () => 'offline-draft'
const root = createRoot(document.getElementById('root'))
const canvas = document.createElement('canvas')
canvas.width = 160
canvas.height = 90
const preview = canvas.toDataURL()
let generation = 0
let revision = 0
let pending
let overlay
const clock = Date.now
let elapsed = 0
Date.now = () => clock() + elapsed
window.forbidden = []

function show() {
  const { activeId, settings } = window.assistStore
  root.render(<div key={generation} data-active-task={activeId}>
    <DesktopAssistButton key={'desktop-' + activeId} text={'seed-' + activeId} providerId="demo" model="example" />
    {overlay && createPortal(<EGModal open lang={settings.language} title="Top layer"
      onClose={() => { overlay = false; show() }}>
      <button type="button" data-front-action disabled={overlay === 'busy'}>Front action</button>
    </EGModal>, document.body)}
  </div>)
}
const target = key => ({ key, title: 'Shared title', app: 'Sample' })
const view = key => ({
  target: target(key), preview, width: 160, height: 90, revision: String(++revision),
  capturedAt: Date.now(), truncated: false, controls: [{
    ref: '2.1', role: 'Button', label: 'Action ' + key, actions: ['invoke'], rect: { x: 0, y: 0, width: 90, height: 40 }
  }]
})
const response = async (name, value) => {
  if (window.waitOn === name) {
    window.waitOn = undefined
    await new Promise(resolve => { pending = resolve })
  }
  return value
}
window.agentDesk = new Proxy({
  desktopAssistAvailable: true,
  taskWindowSessionId: null,
  listDesktopTargets: async () => {
    const key = window.assistStore.activeId + '-' + (++window.trace.lists)
    return response('list', [target(key)])
  },
  observeDesktopTarget: async key => {
    window.trace.reads.push(key)
    return response('read', view(key))
  },
  pollDesktopTarget: async key => {
    window.trace.polls.push(key)
    return response('poll', view(key))
  },
  releaseDesktopTarget: async key => { window.trace.releases.push(key ?? '*') }
}, { get: (api, key) => key in api ? api[key] : async () => { window.forbidden.push(String(key)) } })

window.scenario = {
  reset(language, theme, settings = {}) {
    generation++
    overlay = false
    if (pending) throw new Error('Previous test left a pending desktop reply')
    window.waitOn = undefined
    window.trace = { reads: [], lists: 0, polls: [], releases: [] }
    document.documentElement.lang = language
    document.documentElement.dataset.theme = theme
    window.assistStore = {
      activeId: 'alpha',
      settings: { language, guiAutomationEnabled: true, sandboxMode: 'host', ...settings },
      providers: [{ id: 'demo', name: 'Local fixture', ready: true, models: ['example'], baseUrl: 'http://127.0.0.1' }]
    }
    show()
  },
  changeTask() { window.assistStore.activeId = 'beta'; show() },
  settings(patch) { window.assistStore.settings = { ...window.assistStore.settings, ...patch }; show() },
  overlay(state) { overlay = state; show() },
  wait(name) { window.waitOn = name },
  pending() { return !!pending },
  resume() {
    if (!pending) throw new Error('No desktop reply waiting')
    const release = pending
    pending = undefined
    release()
  },
  expire() { elapsed += 120000; window.dispatchEvent(new Event('focus')) }
}
