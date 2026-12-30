import React from 'react'
import { createRoot } from 'react-dom/client'
import './design-system/design-tokens.css'
import './styles.css'
import './components/codex-desktop-shell.css'
import Sidebar from './components/Sidebar'
import { useStore } from './store'
import { useActivityStore } from './store/activity-store'

window.agentDesk = {
  async listTaskActivity() { return {snapshotId:'fixture',items:[],unreadCount:0} },
  onTaskActivityChanged() { return () => {} }
}
window.store = useStore
window.activity = useActivityStore
const root = createRoot(document.querySelector('#root'))
window.mountSidebar = iteration => root.render(<React.StrictMode>
  <div className="app caogen-desktop-shell"><Sidebar key={iteration} experienceMode="assistant" language={window.store.getState().settings.language} onExperienceModeChange={()=>{}} /></div>
</React.StrictMode>)
window.mountSidebar(0)
