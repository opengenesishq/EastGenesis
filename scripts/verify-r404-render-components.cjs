'use strict'

// Mount production TSX against the real store. Count calls to hooks at the
// top of each component, once per body invocation. Child commits do not count
// as parent executions. Only shell layout and unrelated controls are stubs.
const { transformSync } = require('esbuild')

function loadComponents(read, useStore, shared, stats, seen) {
  const React = require('react')
  const h = React.createElement
  const noop = () => {}
  const empty = () => null
  const group = ({ children }) => children ?? null
  const button = React.forwardRef(({ children, className, title, disabled, onClick, ...props }, ref) =>
    h('button', { ref, className, title, disabled, onClick, 'data-message-action': props['data-message-action'] }, children))
  const count = name => { stats[name]++ }
  const subagents = props => { seen.subagents = props; return null }
  const common = {
    react: React, 'react/jsx-runtime': require('react/jsx-runtime'), 'react-dom': require('react-dom'),
    'zustand/react/shallow': require('zustand/react/shallow'),
    'lucide-react': { Globe2: empty, SquareTerminal: empty, ArrowLeft: empty, Pin: empty, PinOff: empty, History: empty, Search: empty, ArrowUp: empty, GitBranch: empty },
    store: { useStore },
    'design-system': { EGButton: button, EGActionIcon: empty, EGInput: button, EGModal: group,
      EGTextarea: React.forwardRef(({ value, onKeyDown, className }, ref) => h('div', { ref, onKeyDown, className }, value)) },
    'desktop-keyboard': shared,
    'desktop-shortcuts': shared,
    'task-display': shared,
    'task-entry-groups': shared,
    'task-window-context': { taskWindowSessionId: () => null },
    'use-focus-trap': { useKeyLayer: noop },
    'activity-store': { useActivityStore: Object.assign(read => read({}), { getState: () => ({}) }), activityForSession: empty,
      useActivitySubscription: () => count('Sidebar') },
    'first-task-onboarding': { useFirstTaskOnboardingRecord: () => ({ candidateSessionId: 'main' }) },
    'conversation-find': { useConversationFind: () => { count('ChatView'); return { openerRef: { current: null } } },
      ConversationFindBar: empty },
    'workbench-layout': { SIDE_MIN_WIDTH: 280, SIDE_MAX_WIDTH: 900, DOCK_MIN_HEIGHT: 200, DOCK_MAX_HEIGHT: 800 },
    'use-workbench-panels': { useWorkbenchPanels: id => {
      count('WorkbenchRoot')
      return { root: React.useRef(null), limits: { maxSideWidth: 750, maxDockHeight: 550 },
        sideVisible: !!id, sideOpen: !!id, showConversation: noop }
    } },
    panels: { PANEL_REGISTRY: [{ id: 'subagent', component: subagents, titleKey: 'subtasks' }] },
    PanelToggle: { PanelToggle: button },
    PanelTabs: { PanelTabs: empty },
    ChatHeaderIcons: { HeaderIcon: empty },
    DisclosureChevron: { DisclosureChevron: empty },
    DesktopAssist: { useDesktopAssistEvents: () => count('App') },
    PendingChargeTasks: { OwnPendingReview: () => h('span', { className: 'pending-review' }, 'review') },
    ExperienceProjection: { ExperienceProjectionProvider: group },
    DisclosureSummary: { DisclosureSummary: group },
    useSidebarResize: { useSidebarResize: () => ({ sidebarWidth: 260 }) },
    useHistoryNavigation: { useHistoryNavigation: () => ({ finishNavigation: noop }) },
    format: { formatCost: String, formatTime: String },
    i18n: shared,
    brand: { APP_NAME: 'Offline', APP_ICON_URL: 'about:blank' }
  }
  function load(file) {
    const { code } = transformSync(read(file), { sourcefile: file, loader: 'tsx', jsx: 'automatic',
      format: 'cjs', target: 'node24', supported: { 'dynamic-import': false } })
    const module = { exports: {} }
    const resolve = id => {
      const key = id.split('/').at(-1)
      if (key === 'store' && file === 'components/MessageItem.tsx') return { useStore: Object.assign(selector => {
        count('MessageItem')
        return useStore(selector)
      }, useStore) }
      if (key === 'task-display' && file === 'components/ChatView.tsx') return { ...shared, firstPublicRequest(items) {
        count('titleScans')
        return shared.firstPublicRequest(items)
      } }
      if (id === './theme') return { useThemeEffect: file === 'TaskWindowApp.tsx' ? () => count('TaskWindowApp') : noop }
      if (key === 'sidebar-sessions') return common.sidebar
      if (Object.hasOwn(common, id)) return common[id]
      if (Object.hasOwn(common, key)) return common[key]
      if (/\.css$|\?url$/.test(id)) return ''
      if (/^[A-Z]/.test(key)) return empty
      if (['menu-navigation', 'session-routing-form', 'task-plan-navigation', 'composer-draft-persistence'].includes(key)) return {}
      throw Error('Unrecognized renderer import ' + id + ' in ' + file)
    }
    new Function('require', 'module', 'exports', code)(resolve, module, module.exports)
    return module.exports
  }
  if (read('components/sidebar-sessions.ts', true)) common.sidebar = load('components/sidebar-sessions.ts')
  common.ChatTaskHeading = load('components/ChatTaskHeading.tsx').default
  common.SidebarTaskList = load('components/SidebarTaskList.tsx').default
  common.MessageItem = load('components/MessageItem.tsx').default
  common.ChatView = load('components/ChatView.tsx').default
  common.WorkbenchRoot = load('components/workbench/WorkbenchRoot.tsx').default
  const Sidebar = load('components/Sidebar.tsx').default
  common.AppListView = ({ activeId, language, hasActive, showNewSession }) => h(React.Fragment, null,
    h(Sidebar, { language, experienceMode: 'assistant' }),
    h(common.WorkbenchRoot, { key: activeId }, !hasActive || showNewSession ? h('span', {}, 'welcome') : undefined))
  return { App: load('App.tsx').default, TaskWindowApp: load('TaskWindowApp.tsx').default }
}
module.exports = { loadComponents }
