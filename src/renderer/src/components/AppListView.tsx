import { Suspense, lazy, useEffect, useState } from 'react'
import type { ExperienceMode } from '../store/experience-mode'
import { useFocusTrap } from '../hooks/use-focus-trap'
import { PanelToggle } from './PanelToggle'
import { useActivityStore } from '../store/activity-store'
import Sidebar from './Sidebar'
import WelcomeView from './WelcomeView'
import WorkbenchRoot from './workbench/WorkbenchRoot'
import { ExperienceProjectionProvider } from './experience/ExperienceProjection'
import { useFirstTaskOnboardingLifecycle } from './experience/first-task-onboarding'
import './codex-desktop-shell.css'

// The desktop shell has one user-facing workspace: a conversation and its result.
// Legacy project/video records remain readable in the store, but they no longer
// select a second product surface or add another navigation model.
const ActivityCenter = lazy(() => import('./studio/ActivityCenter'))

interface AppListViewProps {
  activeId: string | null
  experienceMode: ExperienceMode
  hasActive: boolean
  language: 'zh' | 'en'
  showNewSession: boolean
  studioVisited?: boolean
  videoVisited?: boolean
  onExperienceModeChange: (mode: ExperienceMode) => void
}

function ConversationSurface({
  activeId,
  hasActive,
  hidden,
  showNewSession
}: {
  activeId: string | null
  hasActive: boolean
  hidden: boolean
  showNewSession: boolean
}): React.JSX.Element {
  return (
    <section
      className="experience-surface experience-session"
      data-experience-projection="assistant"
      data-simple-workspace
      hidden={hidden}
      aria-hidden={hidden}
      {...(hidden ? { inert: '' } : {})}
    >
      <WorkbenchRoot key={activeId} active={!hidden}>
        {showNewSession || !hasActive ? <WelcomeView /> : undefined}
      </WorkbenchRoot>
    </section>
  )
}

export default function AppListView({
  activeId,
  hasActive,
  language,
  showNewSession,
  onExperienceModeChange
}: AppListViewProps): React.JSX.Element {
  useFirstTaskOnboardingLifecycle()
  const activityVisible = useActivityStore(state => state.visible)

  const [narrow, setNarrow] = useState(() => window.innerWidth < 900)
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [sidebar, setSidebar] = useState<HTMLDivElement | null>(null)
  const closeDrawer = (): void => setDrawerOpen(false)
  useFocusTrap(sidebar, narrow && drawerOpen, closeDrawer)
  useEffect(() => {
    const query = window.matchMedia('(width < 900px)')
    const resize = (): void => {
      setNarrow(query.matches)
      if (!query.matches) setDrawerOpen(false)
    }
    const search = (): void => { if (query.matches) setDrawerOpen(true) }
    resize()
    query.addEventListener('change', resize)
    window.addEventListener('eastgenesis:sidebar-search', search)
    return () => {
      query.removeEventListener('change', resize)
      window.removeEventListener('eastgenesis:sidebar-search', search)
    }
  }, [])
  useEffect(closeDrawer, [activeId, showNewSession, activityVisible])

  return (
    <div className="caogen-desktop-shell" data-product-surface="conversation">
      {narrow && drawerOpen && <div className="desktop-sidebar-backdrop" aria-hidden="true" onClick={closeDrawer} />}
      <div
        id="desktop-sidebar"
        ref={setSidebar}
        className={narrow ? 'desktop-sidebar-drawer' : 'desktop-sidebar-docked'}
        role={narrow ? 'dialog' : undefined}
        aria-label={narrow ? language === 'zh' ? '任务导航' : 'Task navigation' : undefined}
        aria-modal={narrow && drawerOpen || undefined}
        hidden={narrow && !drawerOpen}
      >
        <Sidebar
          experienceMode="assistant"
          language={language}
          onDrawerClose={narrow ? closeDrawer : undefined}
          onExperienceModeChange={onExperienceModeChange}
        />
      </div>
      <ExperienceProjectionProvider mode="assistant">
        <main className="main" {...(narrow && drawerOpen ? { inert: '' } : {})}>
          <div className="desktop-view-header drag-region">
            {narrow && <PanelToggle edge="left" expanded={drawerOpen} className="desktop-open-sidebar"
              label={language === 'zh' ? '打开侧栏' : 'Open sidebar'} onClick={() => setDrawerOpen(true)}
            />}
            <div id="desktop-task-header" />
            <div id="workbench-layout-controls-slot" className="desktop-layout-controls-slot no-drag" />
          </div>
          <div className="experience-pane" data-experience-mode="assistant">
            {activityVisible && (
              <section className="experience-surface experience-activity">
                <Suspense fallback={<div className="studio-loading">正在加载活动…</div>}>
                  <ActivityCenter active />
                </Suspense>
              </section>
            )}
            {!activityVisible && (
              <ConversationSurface
                activeId={activeId}
                hasActive={hasActive}
                hidden={false}
                showNewSession={showNewSession}
              />
            )}
          </div>
        </main>
      </ExperienceProjectionProvider>
    </div>
  )
}
