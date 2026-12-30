import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import '../../src/renderer/src/design-system/design-tokens.css'
import '../../src/renderer/src/styles.css'
import '../../src/renderer/src/components/codex-desktop-shell.css'
import { useStore } from '../../src/renderer/src/store'
import MemoryPanel from '../../src/renderer/src/components/MemoryPanel'
import RoutinePanel from '../../src/renderer/src/components/workbench/RoutinePanel'
import DesktopStatus from '../../src/renderer/src/components/settings/DesktopStatus'
import DesktopThemeSettings from '../../src/renderer/src/components/settings/DesktopThemeSettings'
import '../../src/renderer/src/components/settings/desktop-settings.css'
import '../../src/renderer/src/components/settings/settings-layout.css'

const root = createRoot(document.getElementById('root'))
const defaults = useStore.getState().settings
const stamp = 1_780_000_000_000
const entry = { title: '保留执行记录', body: '生成简报，附来源和验证结果。', kind: 'note', version: 1,
  reason: '', source: 'user', updatedAt: '2026-01-02' }
const rows = Array.from({ length: 24 }, (_, i) => ({
  id: 'item-' + i, title: '每日更新 ' + (i + 1) + (i < 2 ? ' · ' + '工作记录与来源'.repeat(15) : ''),
  createdAt: stamp - i, status: i === 0 ? 'error' : 'idle'
}))
const project = 'work/project/' + 'reports-'.repeat(14)
const items = rows.map((row, i) => ({
  unread: true, sourceVersion: 'v1', run: {
    id: row.id, status: 'succeeded', routineName: row.title, routineId: 'routine-0',
    sessionId: 'demo', startedAt: stamp - i, dispatchState: 'prompt_accepted', projectCwd: project,
    resultText: '摘要内容与验证结果'.repeat(4)
  }
}))
const ignore = () => {}
const shared = { useSharedMemory: true, contributeSharedMemory: true }
window.forbidden = []
const services = {
  taskWindowSessionId: null,
  onSettingsChanged: () => ignore, onSessionEvent: () => ignore,
  readTaskMemoryPreferences: async () => ({ defaults: shared, overrides: {}, effective: shared, temporary: false }),
  readProjectMemory: async () => ({ projectHash: 'test', drafts: [{ ...entry, id: 'draft' }], entries: [{ ...entry, id: 'confirmed' }] }),
  listLearning: async () => ({ drafts: [], records: [], active: [], audit: [] }),
  listLayeredMemories: async () => rows.map(row => ({ ...entry, ...row, sessionId: 'demo', layer: 'working' })),
  readMemoryRetention: async () => ({ revision: 1, settings: [{ layer: 'working', available: true, days: 8 }] }),
  getFeedbackAppInfo: async () => ({ platform: 'fixture', version: '0', architecture: 'x64', electron: '0', chromium: '0', node: '0' }),
  listSessions: async () => rows, listProviderHealth: async () => [], listEngines: async () => [],
  getProviderGatewayStatus: async () => ({ state: 'stopped', activeRequests: 0 }),
  onUpdaterEvent: fn => { window.updater = fn; return () => { window.updater = undefined } },
  onRoutineInboxChanged: () => ignore,
  listRoutineInbox: async ({ page, unreadOnly, query }) => {
    window.listQueries.push(query)
    const shown = items.map(item => ({ ...item, unread: !window.marked.some(change => change.runIds.includes(item.run.id)) }))
      .filter(item => !unreadOnly || item.unread)
    return { snapshotId: 'one', page, pageSize: 24, total: shown.length,
      unreadCount: shown.filter(item => item.unread).length, items: shown, projects: [{ id: 'work', label: project }], hasMore: false }
  },
  readRoutineInboxResult: async (_, id) => {
    if (window.holdDetail) await new Promise(resolve => { window.releaseDetail = resolve })
    return { item: items.find(item => item.run.id === id) }
  },
  markRoutineInboxRead: async payload => {
    if (window.holdRead) await new Promise(resolve => { window.releaseRead = resolve })
    window.marked.push(payload)
  }
}
window.agentDesk = new Proxy(services, {
  get(target, name) {
    if (Object.hasOwn(target, name)) return target[name]
    return () => { window.forbidden.push(name); throw Error('Unexpected IPC ' + String(name)) }
  }
})
function Routines() {
  const [selected, select] = useState(null)
  const [plans, update] = useState(() => ['A', 'B'].map((name, i) => ({
    id: 'routine-' + i, name: '项目更新 ' + name, projectId: 'work', projectCwd: project, enabled: true,
    schedule: '0 9 * * *', runState: i ? 'running' : 'idle'
  })))
  return <RoutinePanel routines={plans} selectedRoutineId={selected} onSelectRoutine={plan => select(plan.id)}
    onSelectAllRoutines={() => select(null)} onClose={ignore} onRefresh={ignore} onAddRoutine={ignore}
    onRunRoutine={ignore} onEditRoutine={ignore} onDeleteRoutine={ignore} onOpenSession={ignore}
    onToggleRoutine={(plan, enabled) => {
      window.toggles.push(enabled)
      update(old => old.map(x => x === plan ? { ...x, enabled } : x))
    }} />
}
window.mount = (scene, theme, density) => {
  window.marked = []
  window.toggles = []
  window.listQueries = []
  window.holdDetail = window.holdRead = false
  Object.assign(document.documentElement.dataset, { theme, density })
  useStore.setState({ settings: { ...defaults, language: 'zh', theme, layout: { ...defaults.layout, chatDensity: density } }, providers: [] })
  root.render(<div className="app caogen-desktop-shell" key={theme + density + scene}>
    {scene === 'routine' || scene === 'memory' ? <div style={{ width: '100%', minWidth: 0 }}>
      {scene === 'routine' ? <Routines /> : <MemoryPanel sessionId="demo" onClose={ignore} />}
    </div> :
      <div className="desktop-settings settings-page"><section className="settings-pane"><div className="settings-pane-content">
        {scene === 'theme' ? <DesktopThemeSettings language="zh" onChange={ignore} /> : <DesktopStatus />}
      </div></section></div>}
  </div>)
}
