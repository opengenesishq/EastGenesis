import { createRoot } from 'react-dom/client'
import '../../src/renderer/src/design-system/design-tokens.css'
import '../../src/renderer/src/styles.css'
import '../../src/renderer/src/components/codex-desktop-shell.css'
import '../../src/renderer/src/components/sidebar-navigation.css'
import '../../src/renderer/src/components/workbench/modern-workbench.css'
import '../../src/renderer/src/components/workbench/panel-header.css'
import { PanelToggle } from '../../src/renderer/src/components/PanelToggle'

window.forbidden = []
window.presses = []
const toggle = (edge, expanded, label, className) =>
  <PanelToggle {...{ edge, expanded, label, className }} onClick={() => window.presses.push(label)} />

// Preserve the actual stacking order. The resize handle extends outside the divider.
createRoot(document.getElementById('root')).render(
  <div className="caogen-desktop-shell">
    <aside className="sidebar sidebar-navigation" data-platform="win32">
      <div className="sidebar-brand">{toggle('left', true, 'sidebar', 'sidebar-collapse-toggle')}</div>
    </aside>
    <div className="main">
      <div className="desktop-view-header">
        {toggle('left', false, 'drawer', 'desktop-open-sidebar')}
        {toggle('right', false, 'workbench')}
        {toggle('bottom', false, 'dock')}
      </div>
      <div className="modern-workbench">
        <div className="workbench-main-row">
          <section>
            <div className="workbench-panel-tabs">{toggle('right', true, 'tabs', 'workbench-panel-close')}</div>
            <div className="workbench-panel">Panel content</div>
          </section>
        </div>
        <div className="workbench-dock-gutter no-drag" />
        <div className="terminal-panel">
          <header className="wb-panel-head">
            <div className="wb-panel-actions">{toggle('bottom', true, 'terminal')}</div>
          </header>
        </div>
      </div>
    </div>
  </div>
)
