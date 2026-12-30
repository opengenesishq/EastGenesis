import React, { lazy, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import { taskWindowSessionId } from './task-window-context'
import 'highlight.js/styles/github-dark.css'
import './design-system/design-tokens.css'
import './styles.css'

const App = lazy(() => import('./App'))
const TaskWindowApp = lazy(() => import('./TaskWindowApp'))

const container = document.getElementById('root')
/* DS-01：开发构建加载样板挂载器（注册快捷键与 window.egShowcase 设置器）。
   正式构建 import.meta.env.DEV===false 不加载 → 正式构建无快捷键与演示内容。
   冷启动后直接按 Ctrl/Cmd+Shift+D 可打开；启动前已置 window.egShowcase=true 也在启动时挂载。 */
if (import.meta.env?.DEV === true) {
  const egShowcaseBoot = (globalThis as { egShowcase?: boolean }).egShowcase === true
  import('./design-system/showcase-mount').then((m) => {
    m.initDesignSystem()
    if (egShowcaseBoot) m.mountDesignSystem()
  })
  // 挂载器在 dispose 时已清理旧宿主和快捷键。只重绑样板，保留桌面的根和草稿。
  if (import.meta.hot) {
    import.meta.hot.accept('./design-system/showcase-mount', (next) => next?.initDesignSystem())
  }
}
const detachedSessionId = taskWindowSessionId()
if (container) {
  const content = detachedSessionId
    ? <TaskWindowApp sessionId={detachedSessionId} />
    : <App />
  const root = createRoot(container)
  if (import.meta.hot) import.meta.hot.dispose(() => root.unmount())
  root.render(
    <React.StrictMode>
      <Suspense fallback={<div className="office-loading">加载中…</div>}>{content}</Suspense>
    </React.StrictMode>
  )
}
