import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import '../src/renderer/src/design-system/design-tokens.css'
import '../src/renderer/src/styles.css'
import { EGButton, EGModal } from '../src/renderer/src/design-system'
import '../src/renderer/src/components/conversation-layout.css'
import '../src/renderer/src/components/workbench/modern-workbench.css'
import { useStore } from '../src/renderer/src/store'
import ProjectGoals from '../src/renderer/src/components/studio/ProjectGoals'
import PermissionBar from '../src/renderer/src/components/PermissionBar'

const root = createRoot(document.getElementById('root'))
const goals = ['one', 'two'].map((id, index) => ({
  id, projectId: 'demo', title: 'Goal ' + id, objective: 'Objective ' + id, status: 'draft',
  revision: 8, updatedAt: 10 - index, acceptance: []
}))
const desktop = {
  requestId: 'once', toolName: 'gui_type', toolUseId: 'earlier',
  input: { ref: 'e7', text: 'Mock request', nested: { apiKey: 'hidden-sample' } },
  desktopApproval: { op: 'set', ref: 'e7', app: 'Example', title: 'Offline', label: 'Title', text: 'Mock request' },
  riskLevel: 'high', decisionReason: 'Test policy', capabilities: ['gui.control']
}
const write = {
  requestId: 'limited', toolName: 'write_file', toolUseId: 'another',
  input: { path: 'demo.txt', content: 'long unbroken content'.repeat(500),
    nested: { password: 'hidden-sample' }, note: 'end-marker-9482' },
  decisionReason: 'Test capability', capabilities: ['fs.write'], riskLevel: 'medium',
  toolGrantScope: 'Only demo.txt in this task'
}

let mountKey = 0
window.forbidden = []
window.agentDesk = new Proxy({
  listProjectWorkspaces: async () => [{ id: 'demo', name: 'Demo', status: 'active' }],
  listProjectGoals: async () => goals,
  listProjectWorkItems: async () => [],
  submitPermissionDecision: async (...args) => {
    window.decisions.push(args)
    throw new Error('Lost decision receipt')
  },
  getPermissionSnapshot: async sessionId => {
    window.reads.push(sessionId)
    if (window.failRead) throw new Error('No snapshot')
    return { sessionId, instanceId: 'engine', seq: 2, pending: window.snapshot }
  }
}, {
  get: (target, key) => target[key] ?? (() => {
    window.forbidden.push(String(key))
    throw new Error('Unexpected call: ' + String(key))
  })
})
window.confirm = () => { window.forbidden.push('window.confirm'); return false }

function Goals({ zh }) {
  const [open, setOpen] = useState(false)
  const [child, setChild] = useState(false)
  return <>
    <EGButton id="launcher" onClick={() => setOpen(true)}>Open</EGButton>
    <EGModal open={open} title="Outer" onClose={() => setOpen(false)}>
      <EGButton id="goals" onClick={() => setChild(true)}>Goals</EGButton>
      {child && <ProjectGoals zh={zh} initialObjective="" onClose={() => setChild(false)} />}
    </EGModal>
  </>
}

function Approvals() {
  const requests = useStore(s => s.sessions.review.pendingPermissions)
  const density = useStore(s => s.settings.layout.chatDensity)
  return <main className="workbench modern-workbench">
    <div className="workbench-main-row"><section className="workbench-pane workbench-primary"><section className="workbench-chat">
    <section className={'chat chat-density-' + density} data-density={density}>
      <PermissionBar sessionId="review" requests={requests} />
      <textarea aria-label="draft" className="composer-input" />
    </section>
    </section></section></div>
  </main>
}

window.mount = (scene, language) => {
  const zh = language === 'zh'
  const theme = zh ? 'light' : 'dark'
  const density = zh ? 'comfortable' : 'compact'
  document.documentElement.lang = language
  Object.assign(document.documentElement.dataset, { theme, density })
  window.decisions = []
  window.reads = []
  window.failRead = false
  window.snapshot = [desktop, write]
  goals[1].status = 'draft'
  useStore.setState(s => ({
    activeId: 'review',
    sessions: { review: { meta: { id: 'review', status: 'idle' }, pendingPermissions: [desktop, write],
      permissionInstanceId: 'engine', permissionSync: 'pending' } },
    settings: { ...s.settings, theme, language, layout: { ...s.settings.layout, chatDensity: density } }
  }))
  root.render(<div key={++mountKey} className="app">
    {scene === 'goals' ? <Goals zh={zh} /> : <Approvals />}
  </div>)
}
window.refresh = () => useStore.getState().refreshPermissions('review')
window.replaceAction = () => { goals[1].status = 'archived' }
window.single = () => {
  window.snapshot = [{ ...write, requestId: 'decline' }]
  return window.refresh()
}
window.clearQueue = () => useStore.setState(s => ({
  sessions: { review: { ...s.sessions.review, permissionSync: 'empty', pendingPermissions: [] } }
}))
