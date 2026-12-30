import SidebarTaskList from './SidebarTaskList'
import { createSidebarSessionsSelector } from './sidebar-sessions'
import { memo, useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type * as React from 'react'
import { History, Search } from 'lucide-react'
import { EGActionIcon, EGButton, EGInput } from '../design-system'
import { useKeyLayer } from '../hooks/use-focus-trap'
import { desktopShortcutPlatform } from '../desktop-keyboard'
import { formatShortcut, shortcutFor } from '../../../shared/desktop-shortcuts'
import { useStore } from '../store'
import { activityForSession, useActivityStore, useActivitySubscription } from '../store/activity-store'
import './studio/activity-center.css'
import './sidebar-navigation.css'
import { useT } from '../i18n'
import { formatCost, formatTime } from '../format'
import { APP_ICON_URL, APP_NAME } from '../brand'
import type { HistoryEntry, SessionStatus, TranscriptSearchResult } from '../../../shared/types'
import type { ExperienceMode } from '../store/experience-mode'
import SessionContextMenu, { type SessionMenuItem } from './SessionContextMenu'
import { modelAttemptMatchesSnapshot } from './ModelAttemptRecoveryPanel'
import { isTaskSnapshotRecoverable } from './TaskRecoveryItem'
import { useSidebarResize } from './useSidebarResize'
import { DisclosureChevron } from './DisclosureChevron'
import { HeaderIcon } from './ChatHeaderIcons'
import SidebarPrimaryAction from './SidebarPrimaryAction'
import SidebarFooter from './SidebarFooter'
import { restoreComposerFocus } from './SidebarControls'
import { PanelToggle } from './PanelToggle'
import { useHistoryNavigation } from './useHistoryNavigation'
import { firstPublicRequest, taskDisplayTitle } from './experience/task-display'
import type { ActiveSidebarEntry, SidebarEntry } from './sidebar-project-groups'

const STATUS_LABEL_KEY: Record<SessionStatus, string> = {
  starting: 'statusStarting',
  running: 'statusRunning',
  idle: 'statusIdle',
  error: 'statusError',
  closed: 'statusClosed'
}

const SIDEBAR_COLLAPSED_WIDTH = 56
const MAX_RECENT_TASKS = 20

interface EditingTarget { kind: SidebarEntry['kind']; id: string }

interface MenuState {
  x: number
  y: number
  entry: SidebarEntry
  trigger: HTMLElement
}

function entryTitle(entry: SidebarEntry): string {
  return entry.kind === 'active' ? entry.meta.title : entry.history.title
}

function entryPath(entry: SidebarEntry): string {
  const record = entry.kind === 'active' ? entry.meta : entry.history
  return record.sourceCwd ?? record.cwd
}

function shortHistoryTime(timestamp: number): string {
  const date = new Date(timestamp)
  if (!Number.isFinite(date.getTime())) return ''
  return date.toDateString() === new Date().toDateString()
    ? date.toTimeString().slice(0, 5)
    : `${date.getMonth() + 1}/${date.getDate()}`
}

function highlightSnippet(snippet: string, query: string): React.ReactNode {
  const idx = snippet.toLowerCase().indexOf(query.toLowerCase())
  if (idx === -1) return snippet
  return (
    <>
      {snippet.slice(0, idx)}
      <mark className="search-hit-mark">{snippet.slice(idx, idx + query.length)}</mark>
      {snippet.slice(idx + query.length)}
    </>
  )
}

interface SidebarProps {
  /** Kept for AppListView compatibility; the sidebar itself is one conversation workspace. */
  experienceMode: ExperienceMode
  language: 'zh' | 'en'
  /** Kept for AppListView compatibility; mode switching is intentionally removed. */
  onExperienceModeChange: (mode: ExperienceMode) => void
  /** A narrow drawer always opens at full width, without persisting its temporary state. */
  onDrawerClose?: () => void
}

function Sidebar({ experienceMode, language, onExperienceModeChange, onDrawerClose }: SidebarProps): React.JSX.Element {
  const t = useT()
  useActivitySubscription()
  // AppListView still owns the legacy mode state. Reading it here avoids making
  // the sidebar a mode switcher while preserving the existing component contract.
  void experienceMode
  void onExperienceModeChange

  const activitySnapshot = useActivityStore(state => state.snapshot)
  const activityVisible = useActivityStore(state => state.visible)
  const activityError = useActivityStore(state => state.error)
  const markActivity = (sessionId: string, read: boolean): void => {
    const state = useActivityStore.getState()
    const item = activityForSession(state.snapshot, sessionId)
    if (state.snapshot && item) void state.mark(state.snapshot.snapshotId, [item], read).catch(() => undefined)
  }

  const order = useStore(state => state.order)
  const sessions = useStore(useMemo(createSidebarSessionsSelector, []))
  const activeId = useStore(state => state.activeId)
  const history = useStore(state => state.history)
  const taskSnapshots = useStore(state => state.taskSnapshots)
  const modelAttemptReconciliations = useStore(state => state.modelAttemptReconciliations)
  const workflowAttentionWorkItems = useStore(state => state.workflowAttentionWorkItems)
  const workflowAttentionSupervisorRuns = useStore(state => state.workflowAttentionSupervisorRuns)
  const query = useStore(state => state.sidebarQuery)
  const setSidebarQuery = useStore(state => state.setSidebarQuery)
  const transcriptSearchResults = useStore(state => state.transcriptSearchResults)
  const transcriptSearchLoading = useStore(state => state.transcriptSearchLoading)
  const selectSession = useStore(state => state.selectSession)
  const forkFromHistory = useStore(state => state.forkFromHistory)
  const renameSession = useStore(state => state.renameSession)
  const renameHistoryEntry = useStore(state => state.renameHistoryEntry)
  const archiveHistory = useStore(state => state.archiveHistory)
  const pinHistory = useStore(state => state.pinHistory)
  const deleteHistoryEntry = useStore(state => state.deleteHistoryEntry)
  const setShowTaskRecovery = useStore(state => state.setShowTaskRecovery)
  const closeSession = useStore(state => state.closeSession)
  const setShowNewSession = useStore(state => state.setShowNewSession)
  const setShowSettings = useStore(state => state.setShowSettings)
  const showNewSession = useStore(state => state.showNewSession)
  const showTaskRecovery = useStore(state => state.showTaskRecovery)
  const settings = useStore(state => state.settings)
  const updateSettings = useStore(state => state.updateSettings)
  const layout = settings.layout

  const [editing, setEditing] = useState<EditingTarget | null>(null)
  const [draftTitle, setDraftTitle] = useState('')
  const [menu, setMenu] = useState<MenuState | null>(null)
  const [archiveOpen, setArchiveOpen] = useState(false)
  const [showAllRecent, setShowAllRecent] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false)
  const [searchFocused, setSearchFocused] = useState(false)
  const editingRow = useRef<HTMLDivElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const searchTrigger = useRef<HTMLButtonElement>(null)
  const collapseTrigger = useRef<HTMLButtonElement>(null)
  const { sidebarWidth, patchLayout, startSidebarResize } = useSidebarResize(layout, updateSettings)
  const inDrawer = Boolean(onDrawerClose)
  const collapsed = !inDrawer && layout.sidebarCollapsed && !searchOpen
  const searchVisible = !collapsed && (searchOpen || Boolean(query))
  const openSearch = useCallback((): void => {
    setSearchOpen(true)
    requestAnimationFrame(() => {
      searchRef.current?.focus()
      searchRef.current?.select()
    })
  }, [])
  const closeSearch = (): void => {
    if (query) setSidebarQuery('')
    setSearchOpen(false)
    const next = layout.sidebarCollapsed && !inDrawer ? collapseTrigger : searchTrigger
    next.current?.focus()
  }
  useLayoutEffect(() => {
    window.addEventListener('eastgenesis:sidebar-search', openSearch)
    return () => window.removeEventListener('eastgenesis:sidebar-search', openSearch)
  }, [openSearch])
  // A search opened via a shortcut can temporarily reveal a collapsed sidebar.
  useLayoutEffect(() => { setSearchOpen(false) }, [inDrawer, layout.sidebarCollapsed])
  useKeyLayer({
    active: searchVisible && searchFocused,
    onEsc: () => query ? setSidebarQuery('') : closeSearch()
  })
  const restoreEntryFocus = (): void => {
    const row = editingRow.current
    requestAnimationFrame(() => row?.querySelector<HTMLButtonElement>('.session-card-open')?.focus())
  }
  useKeyLayer({ active: Boolean(editing), onEsc: () => {
    restoreEntryFocus()
    setEditing(null)
  } })

  const { statusMessage, offlineDialog, resetNavigation, finishNavigation, openHistoryEntry, openSearchResult } =
    useHistoryNavigation(language, () => {
      if (layout.sidebarCollapsed) setSearchOpen(false)
      onDrawerClose?.()
    })
  const toggleSidebar = (): void => {
    if (onDrawerClose) return onDrawerClose()
    if (layout.sidebarCollapsed && searchOpen) return setSearchOpen(false)
    patchLayout({ sidebarCollapsed: !layout.sidebarCollapsed })
  }

  const historyByActiveId = useMemo(() => {
    const map = new Map<string, HistoryEntry>()
    for (const item of history) {
      map.set(item.id, item)
      if (item.sdkSessionId) map.set(item.sdkSessionId, item)
    }
    return map
  }, [history])

  const activeEntries: ActiveSidebarEntry[] = order.flatMap((id) => {
    const session = sessions[id]
    if (!session) return []
    const historyEntry = historyByActiveId.get(id) ??
      (session.meta.sdkSessionId ? historyByActiveId.get(session.meta.sdkSessionId) : undefined)
    return [{
      kind: 'active' as const,
      id,
      meta: session.meta,
      history: historyEntry,
      pendingCount: session.pendingCount
    }]
  })

  const openSessionIds = new Set(order)
  const openSdkIds = new Set(order.map(id => sessions[id]?.meta.sdkSessionId).filter((id): id is string => Boolean(id)))
  const allEntries = useMemo<SidebarEntry[]>(() => {
    const historical = history
      .filter(entry => !openSessionIds.has(entry.id) && !openSdkIds.has(entry.sdkSessionId))
      .map(entry => ({ kind: 'history' as const, id: entry.id, history: entry }))
    return [...activeEntries, ...historical].filter((entry) => {
      const q = query.trim().toLowerCase()
      if (!q) return true
      const record = entry.kind === 'active' ? entry.meta : entry.history
      return `${entryTitle(entry)}\n${entryPath(entry)}\n${record.cwd}`.toLowerCase().includes(q)
    })
  }, [activeEntries, history, openSdkIds, openSessionIds, query])

  const liveEntries = allEntries.filter(entry => entry.kind === 'active' || !entry.history.archived)
  const archivedEntries = allEntries.filter((entry): entry is Extract<SidebarEntry, { kind: 'history' }> => entry.kind === 'history' && Boolean(entry.history.archived))
  const pinnedEntries = liveEntries.filter(entry => Boolean(entry.history?.pinned))
  const recentEntries = liveEntries.filter(entry => !entry.history?.pinned)
  const visibleRecentEntries = query.trim() || showAllRecent ? recentEntries : recentEntries.slice(0, MAX_RECENT_TASKS)

  const recoverySnapshots = taskSnapshots.filter(snapshot =>
    isTaskSnapshotRecoverable(snapshot, openSessionIds) ||
    modelAttemptReconciliations.some(reconciliation => modelAttemptMatchesSnapshot(reconciliation, snapshot))
  )
  const pendingPermissionCount = Object.values(sessions)
    .reduce((total, session) => total + session.pendingCount, 0)
  const recoveryCount = recoverySnapshots.length + modelAttemptReconciliations.length +
    workflowAttentionWorkItems.length + workflowAttentionSupervisorRuns.length + pendingPermissionCount

  const startRename = (entry: SidebarEntry): void => {
    setEditing({ kind: entry.kind, id: entry.id })
    setDraftTitle(entryTitle(entry))
    setMenu(null)
  }

  const commitRename = (): void => {
    const target = editing
    const title = draftTitle.trim()
    setEditing(null)
    if (!target || !title) return
    if (target.kind === 'active') void renameSession(target.id, title)
    else void renameHistoryEntry(target.id, title)
  }

  const showMenu = (event: React.MouseEvent<HTMLDivElement>, entry: SidebarEntry): void => {
    event.preventDefault()
    event.stopPropagation()
    const trigger = event.currentTarget.querySelector('button') ?? event.currentTarget
    setMenu({ x: event.clientX, y: event.clientY, entry, trigger })
  }

  const showButtonMenu = (event: React.MouseEvent<HTMLButtonElement>, entry: SidebarEntry): void => {
    event.preventDefault()
    event.stopPropagation()
    const rect = event.currentTarget.getBoundingClientRect()
    setMenu({ x: rect.right - 4, y: rect.bottom + 4, entry, trigger: event.currentTarget })
  }

  const copyPath = (path: string): void => {
    void navigator.clipboard?.writeText(path).catch(() => undefined)
  }

  const menuItemsFor = (entry: SidebarEntry): SessionMenuItem[] => {
    const title = entryTitle(entry)
    const path = entryPath(entry)
    const historyEntry = entry.history
    const items: SessionMenuItem[] = [{ key: 'rename', label: t('rename'), onClick: () => startRename(entry) }]
    const activity = activityForSession(activitySnapshot, entry.id)
    if (activity) items.push({
      key: 'activity-read',
      label: language === 'zh' ? (activity.unread ? '标记已读' : '标记未读') : (activity.unread ? 'Mark read' : 'Mark unread'),
      onClick: () => markActivity(entry.id, activity.unread)
    })
    if (historyEntry) {
      items.push({ key: 'fork-conversation', label: t('forkConversation'), onClick: () => {
        forkFromHistory(historyEntry)
        finishNavigation()
      } })
      items.push({ key: 'pin', label: historyEntry.pinned ? t('unpinSession') : t('pinSession'), onClick: () => void pinHistory(historyEntry.id, !historyEntry.pinned) })
      items.push({ key: 'archive', label: historyEntry.archived ? t('unarchiveSession') : t('archiveSession'), onClick: () => void archiveHistory(historyEntry.id, !historyEntry.archived) })
    }
    items.push({ key: 'copy-path', label: t('copyPath'), onClick: () => copyPath(path) })
    items.push({
      key: 'delete',
      label: entry.kind === 'active' ? t('closeSession') : t('delete'),
      danger: true,
      onClick: () => {
        const message = entry.kind === 'active' ? t('closeSessionConfirm', { title }) : t('deleteHistoryConfirm', { title })
        if (!window.confirm(message)) return
        if (entry.kind === 'active') void closeSession(entry.id)
        else void deleteHistoryEntry(entry.id)
        if (!inDrawer) restoreComposerFocus()
      }
    })
    return items
  }

  const renderSidebarEntry = (entry: SidebarEntry): React.ReactNode => {
    if (editing?.kind === entry.kind && editing.id === entry.id) {
      return (
        <div key={entry.id} ref={editingRow} className="session-card session-card-editing">
          <EGInput inputClassName="session-rename-input" aria-label={t('rename')} value={draftTitle} autoFocus
            onChange={(event) => setDraftTitle(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== 'Enter' || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return
              restoreEntryFocus()
              commitRename()
            }}
            onBlur={commitRename} />
        </div>
      )
    }

    const active = entry.kind === 'active'
    const firstMessage = active ? firstPublicRequest(sessions[entry.id]?.items ?? []) : undefined
    const title = active ? taskDisplayTitle(entry.meta.title, firstMessage) : entry.history.title
    const selected = active && activeId === entry.id && !showNewSession && !activityVisible
    const pending = active ? entry.pendingCount : 0
    const detail = active ? formatCost(entry.meta.costUsd) : formatTime(entry.history.updatedAt)
    const hint = active ? t(STATUS_LABEL_KEY[entry.meta.status]) : t('resumeSessionTitle', { cwd: entryPath(entry) })
    const open = (): void => {
      if (!active) return void openHistoryEntry(entry.history)
      selectSession(entry.id)
      markActivity(entry.id, true)
      finishNavigation()
    }
    return (
      <div key={entry.id} className={`session-card${active ? '' : ' history-card'}${selected ? ' active' : ''}`}
        data-session-id={entry.id} onClick={open} onContextMenu={(event) => showMenu(event, entry)}>
        <EGButton bare type="button" className="session-card-open" aria-current={selected ? 'page' : undefined}
          title={`${title} · ${hint} · ${detail}`}>
          {active
            ? <span className={`status-dot status-${entry.meta.status}`} title={hint} />
            : <History size={16} strokeWidth={1.8} className="history-icon" aria-hidden="true" />}
          <span className="session-card-body">
            <span className="session-card-title">
              {activityForSession(activitySnapshot, entry.id)?.unread && <span className="sidebar-unread-dot" title={language === 'zh' ? '未读' : 'Unread'}>●</span>}
              {entry.history?.pinned && <span className="session-pin-mark" title={t('pinned')}>★</span>}
              {title}
            </span>
            {!active && <span className="session-card-sub">{shortHistoryTime(entry.history.updatedAt)}</span>}
          </span>
          {pending > 0 && <span className="session-card-badge" title={t('awaitingApproval')}>
            {language === 'zh' ? '待确认' : 'Pending'} {pending}
          </span>}
        </EGButton>
        <EGButton variant="text" size="sm" icon={<EGActionIcon name="more" />}
          type="button" className="eg-btn--utility session-card-more" title={t('moreActions')}
          aria-label={`${t('moreActions')} · ${title}`} aria-haspopup="menu"
          aria-expanded={menu?.entry.kind === entry.kind && menu.entry.id === entry.id}
          onClick={(event) => showButtonMenu(event, entry)} />
      </div>
    )
  }

  const renderSearchHit = (result: TranscriptSearchResult): React.ReactNode => {
    const first = result.hits[0]
    return (
      <EGButton bare key={result.sdkSessionId} type="button" className="session-card search-hit-card"
        title={t('resumeSessionTitle', { cwd: result.cwd })} onClick={() => void openSearchResult(result)}>
        <Search className="history-icon" size={16} strokeWidth={1.8} aria-hidden="true" />
        <span className="session-card-body"><span className="session-card-title">{result.title}</span><span className="search-hit-snippet">{first ? highlightSnippet(first.snippet, query.trim()) : result.note}</span></span>
      </EGButton>
    )
  }

  const archiveExpanded = archiveOpen || query.trim().length > 0
  const contentSearchActive = query.trim().length >= 2
  const searchPlaceholder = language === 'zh' ? '搜索任务与对话' : 'Search tasks and conversations'
  const searchKey = shortcutFor('searchTasks', settings.desktopShortcuts)
  const searchHint = searchKey ? `${searchPlaceholder} (${formatShortcut(searchKey, desktopShortcutPlatform())})` : searchPlaceholder
  const toggleLabel = inDrawer ? t('closeSidebar') : collapsed ? t('expandSidebar') : t('collapseSidebar')

  return (
    <aside className={`sidebar sidebar-navigation${collapsed ? ' sidebar-collapsed' : ''}`} data-platform={desktopShortcutPlatform()}
      style={{ '--sidebar-width': `${collapsed ? SIDEBAR_COLLAPSED_WIDTH : sidebarWidth}px` } as React.CSSProperties}>
      <div className="sidebar-brand drag-region" data-brand="eastgenesis">
        <span className="brand-mark" data-brand-logo="eastgenesis-app-icon" aria-hidden="true"><img src={APP_ICON_URL} alt="" /></span>
        <span className="brand-name">{APP_NAME}</span>
        <PanelToggle ref={collapseTrigger} edge="left" expanded={!collapsed} className="sidebar-collapse-toggle"
          label={toggleLabel} onClick={toggleSidebar} />
      </div>

      <nav className="sidebar-primary-nav" aria-label={t('primaryNavigation')}>
        <SidebarPrimaryAction newSessionActive={!activityVisible && (showNewSession || !activeId)} onNewSession={() => {
          useStore.getState().closePanel()
          setShowNewSession(true)
          finishNavigation()
        }} />
        <EGButton bare type="button" className={`sidebar-nav-item${activityVisible ? ' is-active' : ''}`} data-sidebar-action="activity"
          aria-current={activityVisible ? 'page' : undefined} onClick={() => {
            useActivityStore.getState().setVisible(true)
            finishNavigation()
          }}>
          <HeaderIcon name="activity" /><span>{language === 'zh' ? '活动' : 'Activity'}</span>
          {Boolean(activitySnapshot?.unreadCount) && <strong className="sidebar-nav-badge">{activitySnapshot!.unreadCount}</strong>}
        </EGButton>
        {recoveryCount > 0 && <EGButton bare type="button" className={`sidebar-nav-item sidebar-recovery ${showTaskRecovery ? 'is-active' : ''}`}
          aria-expanded={showTaskRecovery} aria-haspopup="dialog" data-sidebar-action="recovery-center" onClick={() => {
            useActivityStore.getState().setVisible(false)
            finishNavigation()
            setShowTaskRecovery(true)
          }}>
          <HeaderIcon name="history" /><span>{t('recoveryCenter')}</span><strong className="sidebar-nav-badge">{recoveryCount}</strong>
        </EGButton>}
      </nav>

      <div className="sidebar-conversations-heading">
        <span>{language === 'zh' ? '最近会话' : 'Recent conversations'}</span>
        <EGButton ref={searchTrigger} variant="text" className="sidebar-header-action no-drag"
          aria-label={searchPlaceholder} aria-expanded={searchVisible} aria-controls="sidebar-search"
          title={searchHint} onClick={searchVisible ? closeSearch : openSearch} icon={<HeaderIcon name="search" />} />
      </div>
      <div className={`sidebar-search-wrap${searchVisible ? ' is-open' : ''}`} hidden={!searchVisible}>
        <EGInput ref={searchRef} type="search" id="sidebar-search" inputClassName="sidebar-search"
          aria-label={searchPlaceholder} autoComplete="off" placeholder={searchPlaceholder} value={query}
          onFocus={() => { setSearchOpen(true); setSearchFocused(true) }}
          onBlur={() => setSearchFocused(false)}
          onChange={(event) => setSidebarQuery(event.target.value)} />
      </div>

      <div className="sidebar-scroll">
        {activityError && <div className="activity-sidebar-error" role="alert">{language === 'zh' ? '活动未更新：' : 'Activity: '}{activityError}<EGButton variant="text" size="sm" onClick={() => void useActivityStore.getState().refresh()}>{language === 'zh' ? '重试' : 'Retry'}</EGButton></div>}
        {!offlineDialog && statusMessage && <div className="sidebar-empty" role="status">{statusMessage}<EGButton variant="text" size="sm" onClick={resetNavigation}>{language === 'zh' ? '关闭' : 'Dismiss'}</EGButton></div>}
        {pinnedEntries.length > 0 && <section className="sidebar-section"><div className="sidebar-section-title">{t('pinned')}</div><SidebarTaskList language={language} entries={pinnedEntries} activeId={activeId} renderEntry={renderSidebarEntry} /></section>}
        <section className="sidebar-section sidebar-conversations-section" data-sidebar-assistant-sessions>
          <SidebarTaskList language={language} entries={visibleRecentEntries} activeId={activeId} renderEntry={renderSidebarEntry} />
          {liveEntries.length === 0 && <div className="sidebar-empty">{query ? (language === 'zh' ? '没有匹配的任务' : 'No matching tasks') : t('noSessions')}</div>}
          {recentEntries.length > MAX_RECENT_TASKS && !query.trim() && <EGButton bare type="button" className="sidebar-section-toggle sidebar-see-all" aria-expanded={showAllRecent} onClick={() => setShowAllRecent(value => !value)}>
            <DisclosureChevron expanded={showAllRecent} />
            <span>{showAllRecent ? (language === 'zh' ? '收起任务' : 'Show less') : `${language === 'zh' ? '查看全部任务' : 'Show all tasks'} · ${recentEntries.length}`}</span>
          </EGButton>}
        </section>
        {archivedEntries.length > 0 && <section className="sidebar-section">
          <EGButton bare type="button" className="sidebar-section-toggle" aria-expanded={archiveExpanded} onClick={() => setArchiveOpen(value => !value)}>
            <DisclosureChevron expanded={archiveExpanded} /><span>{t('archived')}</span><span className="sidebar-group-count">{archivedEntries.length}</span>
          </EGButton>
          {archiveExpanded && archivedEntries.map(renderSidebarEntry)}
        </section>}
        {contentSearchActive && <section className="sidebar-section" aria-busy={transcriptSearchLoading}>
          <div className="sidebar-section-title">{t('contentSearchSection')}</div>
          {transcriptSearchResults.map(renderSearchHit)}
          {transcriptSearchResults.length === 0 && !transcriptSearchLoading && <div className="sidebar-empty">{t('contentSearchEmpty')}</div>}
        </section>}
      </div>

      <SidebarFooter language={language} settings={settings} onOpenSettings={(tab) => {
        finishNavigation()
        setShowSettings(true, tab)
      }} />
      {!inDrawer && <div className="sidebar-resize-handle no-drag" role="separator" aria-orientation="vertical" aria-label={t('resizeSidebar')} title={t('resizeSidebar')} onPointerDown={startSidebarResize} />}
      {menu && <SessionContextMenu x={menu.x} y={menu.y} label={entryTitle(menu.entry)} trigger={menu.trigger} items={menuItemsFor(menu.entry)} onClose={() => setMenu(null)} />}
      {offlineDialog}
    </aside>
  )
}

export default memo(Sidebar)
