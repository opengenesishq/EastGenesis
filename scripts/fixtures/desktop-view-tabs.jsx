import { createRoot } from 'react-dom/client'
import '../../src/renderer/src/design-system/design-tokens.css'
import '../../src/renderer/src/styles.css'
import { useStore } from '../../src/renderer/src/store'
import BrowserTabStrip from '../../src/renderer/src/components/workbench/BrowserTabStrip'
import FilePanel from '../../src/renderer/src/components/workbench/FilePanel'
import PreviewRenderer from '../../src/renderer/src/components/workbench/PreviewRenderer'
import OfficeRevisionEditor from '../../src/renderer/src/components/workbench/office-revision/OfficeRevisionEditor'
import WorktreeMergeInspector from '../../src/renderer/src/components/workbench/WorktreeMergeInspector'
import '../../src/renderer/src/components/workbench/office-revision/office-revision.css'

const root = createRoot(document.getElementById('root'))
const initial = useStore.getState()
const paths = ['a.txt', 'b.txt', 'c.txt']
const pixel = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
const snapshot = {
  artifact: { kind: 'presentation', latest: true }, paragraphs: [], cells: [],
  editability: { editable: true }, slideSequence: { editable: true },
  slides: [{ id: 'one', index: 0, name: '第一页' }],
  slideTexts: [{ slideId: 'one', shapeId: 'title', name: '标题', text: 'Draft', editable: true }]
}
const tabs = {
  contextId: 'test', contextEpoch: 'fixture', revision: 1, selectionRevision: 1, activeTabId: '1',
  tabs: ['1', '2', '3'].map(tabId => ({ tabId, navigationRevision: 1, title: '标签' + tabId, url: 'about:blank' }))
}
window.forbidden = []
window.calls = []
window.confirm = () => { window.calls.push('confirm'); return false }
window.agentDesk = new Proxy({
  listBrowserTabs: async () => ({ ...tabs }),
  onBrowserTabsEvent: () => () => {},
  selectBrowserTab: async ({ tabId }) => {
    window.calls.push('select:' + tabId)
    tabs.activeTabId = tabId
    return { ...tabs, revision: ++tabs.revision }
  },
  closeBrowserTab: async ({ tabId }) => {
    window.calls.push('close:' + tabId)
    await new Promise(resolve => setTimeout(resolve, 30))
    tabs.tabs = tabs.tabs.filter(tab => tab.tabId !== tabId)
    if (tabs.activeTabId === tabId) tabs.activeTabId = tabs.tabs[0]?.tabId
    return { ...tabs, revision: ++tabs.revision }
  }
}, { get: (target, name) => target[name] ?? (() => { window.forbidden.push(name); throw Error('Unexpected call ' + name) }) })
const entries = paths.map((path, i) => ({
  path, sessionId: 'fixture', content: 'body' + i, savedContent: 'body' + i, bytes: 5
}))
useStore.setState({
  settings: { ...initial.settings, language: 'zh' },
  activeId: 'fixture', workbench: { ...initial.workbench, activePanelId: 'files',
    fileEntries: [...paths, 'folder/readme.txt'].map(path => ({ path, kind: 'file', name: path.split('/').pop(), size: 5 })),
    fileTabs: entries, activeFileTabBySession: { fixture: paths[0] }, currentFilePath: paths[0],
    currentFileContent: entries[0].content, savedFileContent: entries[0].savedContent },
  refreshFilesPanel: async () => {},
  refreshProjectDiagnostics: async () => window.calls.push('diagnostics'),
  openFile: async path => window.calls.push('open:' + path),
  activateFileTab: path => { window.calls.push('select:' + path); initial.activateFileTab(path) },
  closeFileTab: path => { window.calls.push('close:' + path); initial.closeFileTab(path) }
})
window.show = scene => {
  window.calls = []
  root.render(<div style={{ height: '100vh', overflow: 'auto' }}>
    {scene === 'files' && <FilePanel />}
    {scene.startsWith('office') && <PreviewRenderer preview={{ type: 'office', path: 'a.docx', content: 'Preview' }}
      officeVisual={scene === 'office' ? { dataUrl: pixel } : null} />}
    {scene === 'revision' && <OfficeRevisionEditor snapshot={snapshot} busy={false}
      onChange={() => window.calls.push('revision')} onPreview={() => window.forbidden.push('preview')} />}
    {scene === 'conflict' && <WorktreeMergeInspector applyCheck={{ ok: true, canApply: false, error: 'Conflict' }}
      conflictFiles={{ ok: true, files: paths.map(path => ({ path, base: 'base', main: 'main', worktree: 'worktree' })) }} />}
    {scene === 'browser' && <BrowserTabStrip contextId="test" onSnapshot={() => {}} />}
  </div>)
}
window.activations = []
document.addEventListener('click', event => {
  if (event.target.closest('[role="tab"]')) window.activations.push(event.target.closest('[role="tab"]').textContent)
}, true)
