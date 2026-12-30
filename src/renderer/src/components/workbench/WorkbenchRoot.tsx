import { PanelBack } from './PanelHeader'
import { EGButton } from '../../design-system'
import { createElement, memo, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type * as React from 'react'
import { createPortal } from 'react-dom'
import { useShallow } from 'zustand/react/shallow'
import { Globe2, SquareTerminal } from 'lucide-react'
import { PanelToggle } from '../PanelToggle'
import ChatView from '../ChatView'
import RoutineEditor from '../RoutineEditor'
import { HeaderIcon } from '../ChatHeaderIcons'
import { PANEL_REGISTRY, type PanelId } from './panels'
import { PanelTabs } from './PanelTabs'
import { DOCK_MAX_HEIGHT, DOCK_MIN_HEIGHT, SIDE_MAX_WIDTH, SIDE_MIN_WIDTH } from './workbench-layout'
import { useWorkbenchPanels } from './use-workbench-panels'
import './modern-workbench.css'
import WorkspaceBrowserPanel from './WorkspaceBrowserPanel'
import { useStore } from '../../store'
import { desktopShortcutPlatform, isShortcutCapture, matchesDesktopShortcut } from '../../desktop-keyboard'
import { formatShortcut, shortcutFor } from '../../../../shared/desktop-shortcuts'
import { useT } from '../../i18n'
import type { LayoutSettings, PluginRegistryItem, Routine, SessionMeta } from '../../../../shared/types'
import {
  restartFirstTaskOnboardingCandidate,
  useFirstTaskOnboardingRecord
} from '../experience/first-task-onboarding'

type RoutineEditorState = { mode: 'create'; sessionId?: string } | { mode: 'edit'; id: string }

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.round(value)))
}

function startWorkbenchSideResize(
  event: React.PointerEvent<HTMLDivElement>,
  sideWidth: number,
  maxWidth: number,
  setSideWidth: (width: number) => void,
  patchLayout: (patch: Partial<LayoutSettings>) => void
): void {
  event.preventDefault()
  const gutter = event.currentTarget
  try {
    gutter.setPointerCapture(event.pointerId)
  } catch {
    // Electron/CDP 合成指针可能不支持捕获;window 级监听仍可完成拖拽。
  }
  const startX = event.clientX
  const startWidth = sideWidth
  let nextWidth = startWidth
  const move = (moveEvent: PointerEvent): void => {
    nextWidth = clamp(startWidth - (moveEvent.clientX - startX), SIDE_MIN_WIDTH, maxWidth)
    setSideWidth(nextWidth)
  }
  const stop = (): void => {
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', stop)
    window.removeEventListener('pointercancel', stop)
    if (gutter.hasPointerCapture(event.pointerId)) gutter.releasePointerCapture(event.pointerId)
    document.body.classList.remove('is-resizing-layout')
    if (nextWidth !== startWidth) patchLayout({ workbenchSideWidth: nextWidth })
  }
  document.body.classList.add('is-resizing-layout')
  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', stop, { once: true })
  window.addEventListener('pointercancel', stop, { once: true })
}

function startWorkbenchDockResize(
  event: React.PointerEvent<HTMLDivElement>,
  dockHeight: number,
  maxHeight: number,
  setDockHeight: (height: number) => void,
  patchLayout: (patch: Partial<LayoutSettings>) => void
): void {
  event.preventDefault()
  const gutter = event.currentTarget
  try {
    gutter.setPointerCapture(event.pointerId)
  } catch {
    // Synthetic pointers can miss capture; window listeners still preserve the drag.
  }
  const startY = event.clientY
  const startHeight = dockHeight
  let nextHeight = startHeight
  const move = (moveEvent: PointerEvent): void => {
    nextHeight = clamp(startHeight - (moveEvent.clientY - startY), DOCK_MIN_HEIGHT, maxHeight)
    setDockHeight(nextHeight)
  }
  const stop = (): void => {
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', stop)
    window.removeEventListener('pointercancel', stop)
    if (gutter.hasPointerCapture(event.pointerId)) gutter.releasePointerCapture(event.pointerId)
    document.body.classList.remove('is-resizing-layout')
    if (nextHeight !== startHeight) patchLayout({ workbenchDockHeight: nextHeight })
  }
  document.body.classList.add('is-resizing-layout')
  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', stop, { once: true })
  window.addEventListener('pointercancel', stop, { once: true })
}

function workbenchDimensions(sideWidth: number, dockHeight: number): React.CSSProperties {
  return {
    '--workbench-side-width': `${sideWidth}px`,
    '--workbench-dock-height': `${dockHeight}px`
  } as React.CSSProperties
}

function resizeWorkbenchFromKeyboard(
  event: React.KeyboardEvent<HTMLDivElement>,
  current: number,
  orientation: 'horizontal' | 'vertical',
  min: number,
  max: number,
  apply: (value: number) => void
): void {
  const step = event.shiftKey ? 40 : 16
  let next: number | null = null
  if (event.key === 'Home') next = min
  else if (event.key === 'End') next = max
  else if (orientation === 'vertical' && event.key === 'ArrowLeft') next = current + step
  else if (orientation === 'vertical' && event.key === 'ArrowRight') next = current - step
  else if (orientation === 'horizontal' && event.key === 'ArrowUp') next = current + step
  else if (orientation === 'horizontal' && event.key === 'ArrowDown') next = current - step
  if (next === null) return
  event.preventDefault()
  const value = clamp(next, min, max)
  if (value !== current) apply(value)
}

const workspacePanels = new Set<PanelId>(['routine', 'pluginRegistry'])
const noChildSessions: SessionMeta[] = []

function WorkbenchRoot({ active = true, children }: { active?: boolean; children?: React.ReactNode }): React.JSX.Element {
  const t = useT()
  const [routineEditor, setRoutineEditor] = useState<RoutineEditorState | null>(null)
  const [sideLauncherOpen, setSideLauncherOpen] = useState(false)
  const [layoutControlsSlot, setLayoutControlsSlot] = useState<HTMLElement | null>(null)
  useEffect(() => { setLayoutControlsSlot(document.getElementById('workbench-layout-controls-slot')) }, [])
  const zh = useStore((s) => s.settings.language === 'zh')
  const activeId = useStore((s) => s.activeId)
  const activePanelId = useStore((s) => s.workbench.activePanelId)
  const mountedPanels = useStore((s) => s.workbench.mountedPanels)
  const terminalDockOpen = useStore((s) => s.workbench.terminalDockOpen)
  const terminalShortcut = useStore((s) => shortcutFor('toggleTerminal', s.settings.desktopShortcuts))
  const sideToggle = useRef<HTMLButtonElement>(null)
  const dockToggle = useRef<HTMLButtonElement>(null)
  const focusedTool = useRef<'side' | 'terminal' | null>(null)
  const terminalOpen = terminalDockOpen || activePanelId === 'terminal'
  const { root, limits, sideOpen, sideVisible, terminalVisible, sidePage, dockPage, showSide, showTerminal, showConversation } =
    useWorkbenchPanels(activePanelId, mountedPanels, sideLauncherOpen, terminalOpen)
  const terminalLabel = t(terminalVisible ? 'collapseBottomPanel' : 'expandBottomPanel')
  const sideLabel = t(sideVisible ? 'collapseToolPanel' : 'expandToolPanel')
  const layout = useStore((s) => s.settings.layout)
  const updateSettings = useStore((s) => s.updateSettings)
  const openPanel = useStore((s) => s.openPanel)
  const closePanel = useStore((s) => s.closePanel)
  const openTerminalPanel = useStore((s) => s.openTerminalPanel)
  const closeTerminalPanel = useStore((s) => s.closeTerminalPanel)
  const welcome = Boolean(children)
  useEffect(() => {
    const openForSession = (event: Event): void => {
      if (!active || welcome) return
      const id = (event as CustomEvent<unknown>).detail
      if (typeof id !== 'string') return
      const meta = useStore.getState().sessions[id]?.meta
      if (!meta || meta.status === 'closed') return
      setRoutineEditor({ mode: 'create', sessionId: id })
    }
    window.addEventListener('caogen:routine-for-session', openForSession)
    return () => window.removeEventListener('caogen:routine-for-session', openForSession)
  }, [active, welcome])
  useEffect(() => {
    if (!welcome) return
    const panel = useStore.getState().workbench.activePanelId
    // A new task starts from a clean canvas. Persisted panels (especially
    // routines/plugins from the previous task) belong to the old context and
    // must not occupy the first screen. They remain available from the panel
    // launcher after the user explicitly opens them.
    if (panel) useStore.getState().closePanel()
    setSideLauncherOpen(false)
  }, [welcome])
  useEffect(() => {
    if (activePanelId && activePanelId !== 'terminal') setSideLauncherOpen(false)
  }, [activePanelId])
  const selectWorkPanel = (id: PanelId): void => {
    setSideLauncherOpen(false)
    if (!welcome || workspacePanels.has(id)) { openPanel(id); return }
    // New-task panels must not operate on whichever task was selected previously.
    useStore.setState((state) => ({ workbench: { ...state.workbench, activePanelId: id } }))
  }
  const pluginRegistry = useStore((s) => s.workbench.pluginRegistry)
  const pluginRegistryLoading = useStore((s) => s.workbench.pluginRegistryLoading)
  const pluginRegistryError = useStore((s) => s.workbench.pluginRegistryError)
  const pluginRegistryMessage = useStore((s) => s.workbench.pluginRegistryMessage)
  const selectedPluginRegistryItemId = useStore((s) => s.workbench.selectedPluginRegistryItemId)
  const subagentBusy = useStore((s) => s.workbench.subagentBusy)
  const subagentError = useStore((s) => s.workbench.subagentError)
  const subagentMessage = useStore((s) => s.workbench.subagentMessage)
  const lastSubagentDispatch = useStore((s) => s.workbench.lastSubagentDispatch)
  // Only a mounted panel consumes the child list. Keep hidden panels live,
  // but stream text alone must not rerender every panel and the conversation.
  const needsChildren = mountedPanels.has('subagent') || (!welcome && activePanelId === 'subagent')
  const childSessions = useStore(useShallow((s) => {
    if (!needsChildren || !s.activeId) return noChildSessions
    const children: SessionMeta[] = []
    for (const id of s.order) {
      const meta = s.sessions[id]?.meta
      if (meta?.parentSessionId === s.activeId) children.push(meta)
    }
    return children
  }))
  const childResults = useStore((s) =>
    needsChildren && s.activeId ? s.sessions[s.activeId]?.childResults : undefined
  )
  const taskDagExecution = useStore((s) =>
    needsChildren && s.activeId ? s.sessions[s.activeId]?.taskDagExecution : undefined
  )
  const routines = useStore((s) => s.workbench.routines)
  const routineRuns = useStore((s) => s.workbench.routineRuns)
  const routineLoading = useStore((s) => s.workbench.routineLoading)
  const routineError = useStore((s) => s.workbench.routineError)
  const routineMessage = useStore((s) => s.workbench.routineMessage)
  const selectedRoutineId = useStore((s) => s.workbench.selectedRoutineId)
  const memoryInitialForm = useStore((s) => s.workbench.memoryInitialForm)
  const memoryInitialScope = useStore((s) => s.workbench.memoryInitialScope)
  const refreshPluginRegistryPanel = useStore((s) => s.refreshPluginRegistryPanel)
  const closePluginRegistryPanel = useStore((s) => s.closePluginRegistryPanel)
  const selectPluginRegistryItem = useStore((s) => s.selectPluginRegistryItem)
  const revealPluginRegistryItem = useStore((s) => s.revealPluginRegistryItem)
  const togglePluginRegistryItem = useStore((s) => s.togglePluginRegistryItem)
  const approvePluginRegistryItem = useStore((s) => s.approvePluginRegistryItem)
  const sendPluginRegistryItemToAgent = useStore((s) => s.sendPluginRegistryItemToAgent)
  const dispatchPluginAgent = useStore((s) => s.dispatchPluginAgent)
  const probeMcpRuntime = useStore((s) => s.probeMcpRuntime)
  const installPluginFromLocal = useStore((s) => s.installPluginFromLocal)
  const uninstallManagedPlugin = useStore((s) => s.uninstallManagedPlugin)
  const mcpProbeResults = useStore((s) => s.workbench.mcpProbeResults)
  const mcpProbing = useStore((s) => s.workbench.mcpProbing)
  const closeSubagentPanel = useStore((s) => s.closeSubagentPanel)
  const dispatchSubagentText = useStore((s) => s.dispatchSubagentText)
  const decomposeAndDispatchTaskDag = useStore((s) => s.decomposeAndDispatchTaskDag)
  const selectSession = useStore((s) => s.selectSession)
  const refreshRoutinePanel = useStore((s) => s.refreshRoutinePanel)
  const closeRoutinePanel = useStore((s) => s.closeRoutinePanel)
  const selectRoutine = useStore((s) => s.selectRoutine)
  const toggleRoutine = useStore((s) => s.toggleRoutine)
  const markRoutineRun = useStore((s) => s.markRoutineRun)
  const deleteRoutine = useStore((s) => s.deleteRoutine)
  const closeMemoryPanel = useStore((s) => s.closeMemoryPanel)
  const [sideWidth, setSideWidth] = useState(clamp(layout.workbenchSideWidth, SIDE_MIN_WIDTH, SIDE_MAX_WIDTH))
  const [dockHeight, setDockHeight] = useState(clamp(layout.workbenchDockHeight, DOCK_MIN_HEIGHT, DOCK_MAX_HEIGHT))
  const visibleWidth = Math.min(sideWidth, limits.maxSideWidth)
  const visibleHeight = Math.min(dockHeight, limits.maxDockHeight)
  useEffect(() => {
    setSideWidth(clamp(layout.workbenchSideWidth, SIDE_MIN_WIDTH, SIDE_MAX_WIDTH))
  }, [layout.workbenchSideWidth])
  useEffect(() => {
    setDockHeight(clamp(layout.workbenchDockHeight, DOCK_MIN_HEIGHT, DOCK_MAX_HEIGHT))
  }, [layout.workbenchDockHeight])
  const patchLayout = (patch: Partial<LayoutSettings>): void => {
    void updateSettings({ layout: { ...layout, ...patch } }).catch((error) => {
      console.error('[agent-desk] Failed to persist workbench layout:', error)
    })
  }

  const collapseSidePanel = (): void => {
    setSideLauncherOpen(false)
    if (activePanelId && activePanelId !== 'terminal') closePanel()
    sideToggle.current?.focus({ preventScroll: true })
  }
  const collapseDock = (): void => {
    closeTerminalPanel()
    dockToggle.current?.focus({ preventScroll: true })
  }
  const closeRoutineEditor = (): void => {
    setRoutineEditor(null)
    void refreshRoutinePanel()
  }
  const selectedRoutine = routineEditor?.mode === 'edit'
    ? (routines.find((routine) => routine.id === routineEditor.id) as Routine | undefined)
    : undefined
  const toggleSide = (): void => {
    if (sideVisible) collapseSidePanel()
    else if (sideOpen) showSide()
    else setSideLauncherOpen(true)
  }
  const toggleTerminal = useCallback((): void => {
    if (terminalVisible) closeTerminalPanel()
    else if (terminalOpen) showTerminal()
    else {
      useStore.setState((state) => ({ workbench: { ...state.workbench, terminalScope: welcome ? 'workspace' : 'task' } }))
      void openTerminalPanel()
    }
  }, [terminalVisible, terminalOpen, closeTerminalPanel, openTerminalPanel, showTerminal, welcome])
  useEffect(() => {
    const keydown = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || isShortcutCapture(event.target) || !matchesDesktopShortcut(event, 'toggleTerminal', useStore.getState().settings.desktopShortcuts) || !active) return
      event.preventDefault()
      toggleTerminal()
    }
    window.addEventListener('keydown', keydown)
    return () => window.removeEventListener('keydown', keydown)
  }, [active, toggleTerminal])
  useLayoutEffect(() => {
    if (sidePage) root.current?.querySelector<HTMLButtonElement>('.workbench-panel-close')?.focus({ preventScroll: true })
    if (dockPage) root.current?.querySelector<HTMLElement>('.workbench-bottom-dock')?.focus({ preventScroll: true })
  }, [sidePage, dockPage, root])
  useLayoutEffect(() => {
    const focused = document.activeElement
    if (focused !== document.body && !focused?.closest('.workbench-side, .workbench-bottom-dock')) return
    if (!sideVisible && focusedTool.current === 'side') sideToggle.current?.focus({ preventScroll: true })
    if (!terminalVisible && focusedTool.current === 'terminal') dockToggle.current?.focus({ preventScroll: true })
  }, [sideVisible, terminalVisible])

  function closePageOnEscape(event: React.KeyboardEvent<HTMLElement>): void {
    if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || event.repeat) return
    if (!(event.target instanceof Element) || !event.currentTarget.contains(event.target)) return
    if (event.target.closest('input, textarea, select, [contenteditable], [role="dialog"], .monaco-editor, .xterm')) return
    event.preventDefault()
    event.stopPropagation()
    if (dockPage) collapseDock()
    else if (sidePage) collapseSidePanel()
  }

  const renderPanelContent = (id: PanelId): Record<string, unknown> => {
    switch (id) {
      case 'terminal':
        return { workspaceMode: Boolean(children), active, presented: terminalVisible, onReturn: dockPage ? collapseDock : undefined }
      case 'browser':
        return { active: active && sideVisible && !welcome && activePanelId === 'browser' }
      case 'execution':
        return { sessionId: activeId, active: active && sideVisible && !welcome && activePanelId === 'execution' }
      case 'sources':
        return { sessionId: activeId, active: active && sideVisible && !welcome && activePanelId === 'sources' }
      case 'result':
        return { sessionId: activeId, standalone: false, onShowTerminal: terminalOpen ? showTerminal : undefined }
      case 'pluginRegistry':
        return {
          items: pluginRegistry?.items ?? [],
          roots: pluginRegistry?.roots,
          diagnostics: pluginRegistry?.diagnostics,
          scannedAt: pluginRegistry?.scannedAt,
          truncated: pluginRegistry?.truncated,
          loading: pluginRegistryLoading,
          error: pluginRegistryError,
          message: pluginRegistryMessage,
          selectedItemId: selectedPluginRegistryItemId,
          onRefresh: refreshPluginRegistryPanel,
          onClose: closePluginRegistryPanel,
          onSelectItem: (item: { id: string }) => selectPluginRegistryItem(item.id),
          onUseItem: (item: PluginRegistryItem) => void sendPluginRegistryItemToAgent(item),
          onDispatchAgent: (item: PluginRegistryItem) => void dispatchPluginAgent(item),
          onRevealItem: (item: PluginRegistryItem) => void revealPluginRegistryItem(item),
          onToggleItem: (item: PluginRegistryItem, enabled: boolean) => void togglePluginRegistryItem(item, enabled),
          onApproveItem: (item: PluginRegistryItem) => void approvePluginRegistryItem(item),
          onProbeMcp: (items: PluginRegistryItem[]) => void probeMcpRuntime(items),
          onInstall: () => void installPluginFromLocal(),
          onUninstall: (item: PluginRegistryItem) => void uninstallManagedPlugin(item),
          mcpProbeResults,
          mcpProbing
        }
      case 'subagent':
        return {
          zh,
          childSessions,
          childResults: childResults ?? {},
          busy: subagentBusy,
          error: subagentError,
          message: subagentMessage,
          lastResult: lastSubagentDispatch,
          dagExecution: taskDagExecution,
          onClose: closeSubagentPanel,
          onSelectChild: selectSession,
          onDispatch: dispatchSubagentText,
          onDecomposeAndDispatch: decomposeAndDispatchTaskDag
        }
      case 'sidechat':
        return { sourceSessionId: activeId, active: active && sideVisible && !welcome && activePanelId === 'sidechat' }
      case 'routine':
        return {
          routines,
          runs: routineRuns,
          loading: routineLoading,
          error: routineError,
          message: routineMessage,
          selectedRoutineId,
          onAddRoutine: () => setRoutineEditor({ mode: 'create' }),
          onRefresh: refreshRoutinePanel,
          onClose: closeRoutinePanel,
          onSelectRoutine: (routine: Routine) => selectRoutine(routine.id),
          onSelectAllRoutines: () => selectRoutine(null),
          onOpenSession: selectSession,
          onEditRoutine: (routine: Routine) => setRoutineEditor({ mode: 'edit', id: routine.id }),
          onDeleteRoutine: (routine: Routine) => {
            if (window.confirm(zh ? `删除计划任务「${routine.name}」？` : `Delete scheduled task “${routine.name}”?`)) void deleteRoutine(routine.id)
          },
          onToggleRoutine: (routine: Routine, enabled: boolean) => void toggleRoutine(routine.id, enabled),
          onRunRoutine: (routine: Routine) => void markRoutineRun(routine.id)
        }
      case 'memory':
        return activeId
          ? { sessionId: activeId, initialForm: memoryInitialForm, initialScope: memoryInitialScope, onClose: closeMemoryPanel }
          : {}
      default:
        return {}
    }
  }

  const layoutControls = active ? <div className="workbench-layout-controls no-drag">
    <PanelToggle ref={dockToggle} data-workbench-dock-toggle edge="bottom" expanded={terminalVisible}
      label={terminalLabel} aria-pressed={terminalVisible} onClick={toggleTerminal}
      title={terminalShortcut ? `${terminalLabel} · ${formatShortcut(terminalShortcut, desktopShortcutPlatform())}` : terminalLabel} />
    <PanelToggle ref={sideToggle} data-workbench-side-toggle edge="right" expanded={sideVisible}
      label={sideLabel} aria-pressed={sideVisible} onClick={toggleSide} />
  </div> : null
  return (
    <div
      ref={root}
      onFocusCapture={(event) => {
        focusedTool.current = event.target.closest('.workbench-side') ? 'side'
          : event.target.closest('.workbench-bottom-dock') ? 'terminal' : null
      }}
      className={`workbench modern-workbench ${sideVisible && !sidePage ? 'workbench-split' : ''} ${terminalVisible && !dockPage ? 'workbench-dock-open' : ''}`}
      style={workbenchDimensions(visibleWidth, visibleHeight)}
      data-workbench-side-page={sidePage || undefined}
      data-workbench-dock-page={dockPage || undefined}
      data-workbench-welcome={children ? "true" : undefined}
      data-layout-hosted={layoutControlsSlot ? 'true' : undefined}
    >
      {layoutControlsSlot ? createPortal(layoutControls, layoutControlsSlot) : layoutControls}
      <div className="workbench-main-row" {...(dockPage ? { inert: '' } : {})}>
      <section className="workbench-pane workbench-primary" {...(sidePage ? { inert: '' } : {})}>
        <section className="workbench-chat">
          {children ?? <>
            <FirstTaskRecovery />
            <ChatView sideVisible={sideVisible} terminalVisible={terminalVisible}
              onToggleTerminal={toggleTerminal} onShowConversation={showConversation} />
          </>}
        </section>
      </section>
      <WorkbenchSidePanel
        activePanelId={activePanelId}
        open={sideVisible}
        page={sidePage}
        onPageKeyDown={closePageOnEscape}
        sideWidth={visibleWidth}
        maxWidth={limits.maxSideWidth}
        onCollapse={collapseSidePanel}
        onSelect={selectWorkPanel}
        onPointerDown={(event) => startWorkbenchSideResize(event, visibleWidth, limits.maxSideWidth, setSideWidth, patchLayout)}
        onResize={(value) => { setSideWidth(value); patchLayout({ workbenchSideWidth: value }) }}
      >
        {(activePanelId === null || activePanelId === 'terminal') && <div className="workbench-panel-launcher">
          <EGButton variant="ghost" type="button" icon={<Globe2 size={16} aria-hidden="true" />}
            onClick={() => selectWorkPanel('browser')}>{zh ? '浏览器' : 'Browser'}</EGButton>
          <EGButton variant="ghost" type="button" icon={<SquareTerminal size={16} aria-hidden="true" />}
            onClick={() => { setSideLauncherOpen(false); toggleTerminal() }}>{zh ? '终端' : 'Terminal'}</EGButton>
        </div>}
        <div className="workbench-panel" style={{ display: welcome && activePanelId === 'browser' ? 'flex' : 'none' }}>
          <WorkspaceBrowserPanel active={active && sideVisible && welcome && activePanelId === 'browser'} />
        </div>
        {welcome && activePanelId && activePanelId !== 'terminal' && activePanelId !== 'browser' && !workspacePanels.has(activePanelId) && <WelcomePanelEmpty panelId={activePanelId} zh={zh} />}
        <Suspense fallback={<div className="workbench-panel-loading" />}>
          {PANEL_REGISTRY.filter((def) => def.id !== 'terminal').map((def) => {
            const isActive = (!welcome || workspacePanels.has(def.id)) && activePanelId === def.id
            const isMounted = mountedPanels.has(def.id)
            if (!isActive && !isMounted) return null
            const Component = def.component
            return (
              <div
                key={def.id}
                className="workbench-panel"
                style={{ display: isActive ? 'flex' : 'none' }}
                aria-hidden={!isActive}
              >
                {createElement(Component, renderPanelContent(def.id))}
              </div>
            )
          })}
        </Suspense>
      </WorkbenchSidePanel>
      </div>
        <div
          className="workbench-dock-gutter no-drag"
          role="separator"
          tabIndex={0}
          aria-orientation="horizontal"
          aria-valuemin={DOCK_MIN_HEIGHT}
          aria-valuemax={limits.maxDockHeight}
          aria-valuenow={visibleHeight}
          aria-label={t('resizeToolPanel')}
          title={t('resizeToolPanel')}
          onPointerDown={(event) => startWorkbenchDockResize(event, visibleHeight, limits.maxDockHeight, setDockHeight, patchLayout)}
          onKeyDown={(event) => resizeWorkbenchFromKeyboard(
            event, visibleHeight, 'horizontal', DOCK_MIN_HEIGHT, limits.maxDockHeight,
            (value) => { setDockHeight(value); patchLayout({ workbenchDockHeight: value }) }
          )}
          style={{ display: terminalVisible && !dockPage ? undefined : 'none' }}
        />
        <section
          className="workbench-pane workbench-bottom-dock"
          id="workbench-terminal"
          tabIndex={-1}
          aria-label={t('terminalPanelTitle')}
          onKeyDown={dockPage ? closePageOnEscape : undefined}
          style={{ display: terminalVisible ? 'flex' : 'none' }}
          data-workbench-terminal-dock
        >
          <Suspense fallback={<div className="workbench-panel-loading" />}>
            {PANEL_REGISTRY.filter((def) => def.id === 'terminal').map((def) => {
              const isActive = terminalOpen
              const isMounted = mountedPanels.has(def.id)
              if (!isActive && !isMounted) return null
              const Component = def.component
              return (
                <div
                  key={def.id}
                  className="workbench-panel"
                  style={{ display: isActive ? 'flex' : 'none' }}
                  aria-hidden={!isActive}
                >
                  {createElement(Component, renderPanelContent(def.id))}
                </div>
              )
            })}
          </Suspense>
        </section>

      {routineEditor && (routineEditor.mode === 'create' || selectedRoutine) && (
        <RoutineEditor
          routine={routineEditor.mode === 'edit' ? selectedRoutine : null}
          initialSessionId={routineEditor.mode === 'create' ? routineEditor.sessionId : undefined}
          onClose={closeRoutineEditor}
        />
      )}
    </div>
  )
}

function WelcomePanelEmpty({ panelId, zh }: { panelId: PanelId; zh: boolean }): React.JSX.Element {
  const copy: Record<string, { title: string; detail: string; icon: 'files' | 'review' | 'summary' }> = {
    execution: {
      title: zh ? '执行' : 'Run',
      detail: zh ? '提交一项任务后，这里会显示计划、当前步骤和需要你处理的权限。' : 'Submit a task to see its plan, current step, and approvals here.',
      icon: 'summary'
    },
    result: {
      title: zh ? '结果' : 'Result',
      detail: zh ? '完成一项任务后，这里会集中显示产物、验证记录和交付入口。' : 'Finish a task to see its artifacts, verification, and delivery actions here.',
      icon: 'summary'
    },
    sources: {
      title: zh ? '资料' : 'Sources',
      detail: zh ? '提交任务并添加资料后，这里会显示本次任务使用的来源。' : 'Submit a task and add sources to see the context used for it here.',
      icon: 'files'
    },
    files: {
      title: zh ? '文件' : 'Files',
      detail: zh ? '开始任务后，在这里打开当前任务的文件。' : 'Start a task to open its files here.',
      icon: 'files'
    },
    diff: {
      title: zh ? '差异' : 'Diff',
      detail: zh ? '开始任务后，在这里查看当前任务的修改。' : 'Start a task to review its changes here.',
      icon: 'review'
    },
    preview: {
      title: zh ? '预览' : 'Preview',
      detail: zh ? '任务产生可预览产物后，这里会显示预览。' : 'A preview appears here when the task produces a previewable artifact.',
      icon: 'files'
    },
    worktree: {
      title: zh ? '工作树' : 'Worktree',
      detail: zh ? '选择项目并开始任务后，这里会显示工作树状态。' : 'Choose a project and start a task to see its worktree state here.',
      icon: 'review'
    }
  }
  const value = copy[panelId] ?? copy.files
  return <div className="workbench-panel-empty">
    <HeaderIcon name={value.icon} />
    <strong>{value.title}</strong>
    <p>{value.detail}</p>
  </div>
}

function WorkbenchSidePanel({
  activePanelId,
  open,
  page,
  onPageKeyDown,
  sideWidth,
  maxWidth,
  onCollapse,
  onSelect,
  onPointerDown,
  onResize,
  children
}: {
  activePanelId: PanelId | null
  open: boolean
  page: boolean
  onPageKeyDown: (event: React.KeyboardEvent<HTMLElement>) => void
  sideWidth: number
  maxWidth: number
  onCollapse: () => void
  onSelect: (id: PanelId) => void
  onPointerDown: (event: React.PointerEvent<HTMLDivElement>) => void
  onResize: (value: number) => void
  children: React.ReactNode
}): React.JSX.Element {
  const t = useT()
  const zh = useStore((state) => state.settings.language === 'zh')
  const tabs: Array<{ id: PanelId; label: string }> = [
    { id: 'execution', label: zh ? '执行' : 'Run' },
    { id: 'result', label: zh ? '结果' : 'Result' },
    { id: 'sources', label: zh ? '资料' : 'Sources' },
    { id: 'files', label: zh ? '文件' : 'Files' },
    { id: 'diff', label: zh ? '差异' : 'Diff' },
    { id: 'browser', label: zh ? '浏览器' : 'Browser' }
  ]
  const activeTab = activePanelId === 'preview' ? 'files' : activePanelId === 'worktree' ? 'diff' : activePanelId
  const selected = tabs.find((item) => item.id === activeTab)
  const current = activePanelId !== 'terminal' && PANEL_REGISTRY.find((panel) => panel.id === activePanelId)
  const panelTitle = zh ? '工作面板' : 'Workspace panels'
  const closeTitle = t('collapseToolPanel')
  const closeButton = page ? (
    <PanelBack zh={zh} onClick={onCollapse} />
  ) : (
    <PanelToggle edge="right" expanded className="workbench-panel-close" label={closeTitle} onClick={onCollapse} />
  )
  return (
    <>
      <div className="workbench-side-gutter no-drag" role="separator" tabIndex={0} aria-orientation="vertical"
        aria-valuemin={SIDE_MIN_WIDTH} aria-valuemax={maxWidth} aria-valuenow={sideWidth}
        aria-label={t('resizeToolPanel')} title={t('resizeToolPanel')} onPointerDown={onPointerDown}
        onKeyDown={(event) => resizeWorkbenchFromKeyboard(
          event, sideWidth, 'vertical', SIDE_MIN_WIDTH, maxWidth, onResize
        )}
        style={{ display: open && !page ? 'block' : 'none' }}
      />
      <section className={`workbench-pane workbench-side ${activePanelId === 'files' ? 'workbench-side-files' : ''}`}
        id="workbench-side" aria-label={panelTitle} onKeyDown={page ? onPageKeyDown : undefined}
        style={{ display: open ? 'flex' : 'none' }}>
        {open && <header className="workbench-panel-tabs no-drag">
          {page && closeButton}
          <PanelTabs idPrefix="workbench" label={panelTitle} tabs={tabs} selected={selected?.id ?? null} onSelect={onSelect} />
          {current && !selected && <span className="workbench-current-panel">{t(current.titleKey)}</span>}
          {!page && closeButton}
        </header>}
        <div id="workbench-panel" className="workbench-side-content"
          role={selected ? 'tabpanel' : undefined}
          aria-labelledby={open && selected ? `workbench-tab-${selected.id}` : undefined}>
          {children}
        </div>
      </section>
    </>
  )
}

function FirstTaskRecovery(): React.JSX.Element | null {
  const t = useT()
  const onboardingRecord = useFirstTaskOnboardingRecord()
  const activeId = useStore((s) => s.activeId)
  const candidateStatus = useStore((s) =>
    onboardingRecord.candidateSessionId
      ? s.sessions[onboardingRecord.candidateSessionId]?.meta.status
      : undefined
  )
  const setShowNewSession = useStore((s) => s.setShowNewSession)
  const activeFirstTask = Boolean(
    activeId &&
    activeId === onboardingRecord.candidateSessionId &&
    !onboardingRecord.completedAt
  )

  if (!activeFirstTask) return null
  if (candidateStatus === 'error') {
    return (
      <div className="first-task-recovery" role="alert" data-first-task-recovery>
        <div>
          <strong>{t('firstTaskFailedTitle')}</strong>
          <span>{t('firstTaskFailedDetail')}</span>
        </div>
        <EGButton variant="primary" size="sm" type="button"
          onClick={() => {
            if (!activeId) return
            restartFirstTaskOnboardingCandidate(activeId)
            setShowNewSession(true)
          }}
        >
          {t('firstTaskRestart')}
        </EGButton>
      </div>
    )
  }

  return null
}

export default memo(WorkbenchRoot)
