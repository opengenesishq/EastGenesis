import { EGActionIcon, EGButton } from '../design-system'
import './conversation-layout.css'
import { createPortal } from 'react-dom'
import { useKeyLayer } from '../hooks/use-focus-trap'
import { firstPublicRequest, taskDisplayTitle } from './experience/task-display'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useStore } from '../store'
import { createRewindShortcutMatcher } from '../desktop-keyboard'
import { useT } from '../i18n'
import { HeaderIcon, type HeaderIconName } from './ChatHeaderIcons'
import ChatTaskHeading from './ChatTaskHeading'
import MessageItem, { type MessageFork, type MessageRevision } from './MessageItem'
import PermissionBar from './PermissionBar'
import Composer from './Composer'
import { DesktopRecordFooter } from './desktop-assist/DesktopAssist'
import RewindPanel from './RewindPanel'
import type { ProviderView } from '../../../shared/types'
import type { ChatItem, ToolResultInfo } from '../store'
import ChatStatusBar from './experience/ChatStatusBar'
import { moveMenuFocus } from './menu-navigation'
import TaskPlanWorkbench from './experience/TaskPlanWorkbench'
import { requestTaskPlanNavigation } from './experience/task-plan-navigation'
import { taskWindowSessionId } from '../task-window-context'
import SessionModelPicker from './composer/SessionModelPicker'
import { sessionRoutingLabel } from './composer/session-routing-form'
import { ConversationFindBar, revealConversationMessage, useConversationFind } from './conversation-find'

const VIRTUAL_MESSAGE_THRESHOLD = 100
const VIRTUAL_MESSAGE_ESTIMATED_HEIGHT = 116
const VIRTUAL_MESSAGE_GAP = 14
const VIRTUAL_MESSAGE_OVERSCAN_PX = 720
const CHAT_SCALE_MIN = 0.85
const CHAT_SCALE_MAX = 1.25
const CHAT_SCALE_STEP = 0.05

interface ScrollSnapshot {
  top: number
  height: number
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Number(value.toFixed(2))))
}

function providerDisplayName(
  providerId: string,
  providers: ProviderView[],
  t: ReturnType<typeof useT>
): string {
  return providerId
    ? providers.find((provider) => provider.id === providerId)?.name ?? t('unknownProvider')
    : t('providerOfficial')
}

export default function ChatView({ sideVisible, terminalVisible, onToggleTerminal, onShowConversation }: {
  sideVisible: boolean
  terminalVisible: boolean
  onToggleTerminal: () => void
  onShowConversation: () => void
}): React.JSX.Element | null {
  const t = useT()
  const activeId = useStore((s) => s.activeId)
  const session = useStore((s) => (s.activeId ? s.sessions[s.activeId] : undefined))
  const providers = useStore((s) => s.providers)
  const closeSession = useStore((s) => s.closeSession)
  const zh = useStore((s) => s.settings.language === 'zh')
  const openLatestRewindPanel = useStore((s) => s.openLatestRewindPanel)
  const openBrowserPanel = useStore((s) => s.openBrowserPanel)
  const openFilesPanel = useStore((s) => s.openFilesPanel)
  const activePanelId = useStore((s) => sideVisible ? s.workbench.activePanelId : null)
  const openPanel = useStore((s) => s.openPanel)
  const closePanel = useStore((s) => s.closePanel)
  const memorySuggestion = useStore((s) => s.workbench.memorySuggestion)
  const acceptMemorySuggestion = useStore((s) => s.acceptMemorySuggestion)
  const dismissMemorySuggestion = useStore((s) => s.dismissMemorySuggestion)
  const layout = useStore((s) => s.settings.layout)
  const updateSettings = useStore((s) => s.updateSettings)
  const restoreCheckpoint = useStore((s) => s.restoreCheckpoint)
  const sendMessage = useStore((s) => s.sendMessage)
  const forkFromCheckpoint = useStore((s) => s.forkFromCheckpoint)

  const scrollRef = useRef<HTMLDivElement>(null)
  const chatRoot = useRef<HTMLDivElement>(null)
  const stickToBottom = useRef(true)
  const find = useConversationFind(activeId, session?.items ?? [], chatRoot, () => { stickToBottom.current = false })
  const scrollFrame = useRef<number | null>(null)
  const [scrollSnapshot, setScrollSnapshot] = useState<ScrollSnapshot>({ top: 0, height: 0 })
  const [runtimeOpen, setRuntimeOpen] = useState(false)
  const runtimeRef = useRef<HTMLDivElement>(null)
  const menuEdge = useRef<'first' | 'last'>('first')
  const [moreOpen, setMoreOpen] = useState(false)
  const [windowError, setWindowError] = useState<{ id: string; message: string }>()
  const [modelPickerSessionId, setModelPickerSessionId] = useState<string | null>(null)
  const moreRef = useRef<HTMLDivElement>(null)
  const [headerHost, setHeaderHost] = useState<HTMLElement | null>(null)
  useLayoutEffect(() => setHeaderHost(document.getElementById('desktop-task-header')), [])
  useLayoutEffect(() => {
    if (find.open || (activeId && modelPickerSessionId === activeId)) onShowConversation()
  }, [find.open, activeId, modelPickerSessionId, onShowConversation])
  const closeToTrigger = (): void => {
    setMoreOpen(false)
    find.openerRef.current?.focus({ preventScroll: true })
  }
  useKeyLayer({ active: moreOpen, onEsc: closeToTrigger, onTab: closeToTrigger })
  useLayoutEffect(() => {
    if (!moreOpen) return
    const items = moreRef.current?.querySelectorAll<HTMLButtonElement>('[role="menu"] button:enabled')
    if (items?.length) items[menuEdge.current === 'last' ? items.length - 1 : 0].focus()
  }, [moreOpen])
  useLayoutEffect(() => {
    setMoreOpen(false)
    setRuntimeOpen(false)
  }, [activeId])
  useLayoutEffect(() => {
    if (runtimeOpen) runtimeRef.current?.focus({ preventScroll: true })
  }, [runtimeOpen])

  const updateScrollSnapshot = useCallback((): void => {
    const el = scrollRef.current
    if (!el) return
    const next = { top: el.scrollTop, height: el.clientHeight }
    setScrollSnapshot((current) =>
      Math.abs(current.top - next.top) < 1 && Math.abs(current.height - next.height) < 1 ? current : next
    )
  }, [])

  const scheduleScrollSnapshot = useCallback((): void => {
    if (scrollFrame.current !== null) return
    scrollFrame.current = window.requestAnimationFrame(() => {
      scrollFrame.current = null
      updateScrollSnapshot()
    })
  }, [updateScrollSnapshot])

  const patchLayout = useCallback(
    (patch: Partial<typeof layout>): void => {
      void updateSettings({ layout: { ...layout, ...patch } }).catch((error) => {
        console.error('[agent-desk] Failed to persist chat layout:', error)
      })
    },
    [layout, updateSettings]
  )

  const setChatScale = useCallback(
    (value: number): void => {
      patchLayout({ chatScale: clamp(value, CHAT_SCALE_MIN, CHAT_SCALE_MAX) })
    },
    [patchLayout]
  )

  useEffect(() => {
    if (!moreOpen) return
    const onPointerDown = (event: Event): void => {
      if (moreRef.current?.contains(event.target as Node)) return
      setMoreOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('focusin', onPointerDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('focusin', onPointerDown)
    }
  }, [moreOpen])

  const itemCount = session?.items.length ?? 0
  const streamLen = (session?.streamText.length ?? 0) + (session?.streamThinking.length ?? 0)

  useEffect(() => {
    const el = scrollRef.current
    if (el && stickToBottom.current) {
      el.scrollTop = el.scrollHeight
      updateScrollSnapshot()
    }
  }, [itemCount, streamLen, activeId, updateScrollSnapshot])

  useEffect(() => {
    const viewport = scrollRef.current
    const observer = new ResizeObserver(() => {
      if (viewport && stickToBottom.current) viewport.scrollTop = viewport.scrollHeight
      updateScrollSnapshot()
    })
    if (viewport) observer.observe(viewport)
    updateScrollSnapshot()
    return () => {
      observer.disconnect()
      if (scrollFrame.current !== null) window.cancelAnimationFrame(scrollFrame.current)
    }
  }, [activeId, updateScrollSnapshot])

  useEffect(() => {
    const matchesRewind = createRewindShortcutMatcher()
    const onKeyDown = (e: KeyboardEvent): void => {
      if (find.open) return
      if (matchesRewind(e, useStore.getState().settings.desktopShortcuts)) {
        e.preventDefault()
        openLatestRewindPanel('shortcut')
        return
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [find.open, openLatestRewindPanel])

  // Streaming updates replace the session but keep completed rows intact.
  // Keep callbacks stable so MessageItem's memo can skip unchanged history.
  const reviseMessage = useCallback(async (revision: MessageRevision, text: string): Promise<boolean> => {
    const current = useStore.getState()
    if (!activeId || current.activeId !== activeId) throw new Error(t('messageRevisionSessionChanged'))
    const active = current.sessions[activeId]
    if (!active || active.meta.status === 'running' || active.meta.status === 'starting') {
      throw new Error(t('messageRevisionRunning'))
    }
    const preview = await restoreCheckpoint(revision.checkpointId, revision.restoreMode, true)
    if (!preview || preview.error) throw new Error(preview?.error || t('messageRevisionUnavailable'))
    if (!preview.canRewind) throw new Error(preview.note || t('messageRevisionUnavailable'))
    if (useStore.getState().activeId !== activeId) throw new Error(t('messageRevisionSessionChanged'))
    const files = preview.filesChanged?.length ?? preview.code?.filesChanged?.length ?? 0
    const events = preview.chatRemovedEntries ?? preview.chat?.removedEntries ?? 0
    if (files > 0 && !window.confirm(t('messageRevisionConfirm', { files, events }))) return false
    if (!preview.previewToken) throw new Error(t('messageRevisionUnavailable'))
    if (revision.restoreMode === 'chat') {
      await sendMessage(text, activeId, { text, images: [], documents: [] },
        { checkpointId: revision.checkpointId, previewToken: preview.previewToken })
      return true
    }
    const restored = await restoreCheckpoint(revision.checkpointId, revision.restoreMode, false, preview.previewToken)
    if (!restored || restored.error || !restored.applied) {
      throw new Error(restored?.error || t('messageRevisionUnavailable'))
    }
    if (useStore.getState().activeId !== activeId) throw new Error(t('messageRevisionSessionChanged'))
    await sendMessage(text, activeId)
    return true
  }, [activeId, restoreCheckpoint, sendMessage, t])

  const forkMessage = useCallback((fork: MessageFork): void => {
    if (!activeId || useStore.getState().activeId !== activeId) return
    forkFromCheckpoint(fork.checkpointId, fork.text)
  }, [activeId, forkFromCheckpoint])

  const items = session?.items
  const firstMessage = useMemo(() => items && firstPublicRequest(items), [items])
  const taskTitle = session?.meta.title
  const title = useMemo(() => taskDisplayTitle(taskTitle ?? '', firstMessage), [taskTitle, firstMessage])
  if (!session || !activeId) return null
  const { meta } = session
  const running = meta.status === 'running' || meta.status === 'starting'
  const providerName = providerDisplayName(meta.providerId, providers, t)
  const activeMemorySuggestion = memorySuggestion?.sessionId === activeId ? memorySuggestion : undefined

  const onScroll = (): void => {
    const el = scrollRef.current
    if (!el) return
    stickToBottom.current = !find.open && el.scrollHeight - el.scrollTop - el.clientHeight < 80
    scheduleScrollSnapshot()
  }

  const sourcesLabel = zh ? '任务资料与来源' : 'Task materials and sources'
  const header = (
    <header className="chat-header drag-region">
      <ChatTaskHeading key={activeId} title={title} status={meta.status} zh={zh}
        approval={session.permissionSync === 'error' ? 'error' : session.pendingPermissions.length ? 'pending' : undefined} />
      <div className="chat-controls no-drag">
        <EGButton variant="ghost" size="sm" type="button" icon={<HeaderIcon name="files" />}
          className={`btn btn-ghost btn-sm${activePanelId === 'sources' ? ' active' : ''}`} data-task-sources-launcher
          aria-pressed={activePanelId === 'sources'} aria-label={sourcesLabel} title={sourcesLabel}
          onClick={() => activePanelId === 'sources' ? closePanel() : openPanel('sources')}>
          {zh ? '资料' : 'Sources'}
        </EGButton>
        <div className="header-more" ref={moreRef}>
          <EGButton variant="text" size="sm" icon={<EGActionIcon name="more" />}
            ref={find.openerRef}
            type="button"
            className="eg-btn--utility"
            aria-label={t('moreActions')}
            aria-haspopup="menu"
            aria-expanded={moreOpen}
            title={t('moreActions')}
            onKeyDown={event => {
              if (event.nativeEvent.isComposing || (event.key !== 'ArrowDown' && event.key !== 'ArrowUp')) return
              event.preventDefault()
              menuEdge.current = event.key === 'ArrowUp' ? 'last' : 'first'
              setMoreOpen(true)
            }}
            onClick={() => { menuEdge.current = 'first'; setMoreOpen(v => !v) }}
          />
          {moreOpen && (
            <div className="header-more-menu" role="menu" aria-label={t('moreActions')} onKeyDown={moveMenuFocus}>
              <MenuItem action="find-conversation" icon="review" label={zh ? '查找当前对话' : 'Find in conversation'}
                onSelect={() => { setMoreOpen(false); find.show() }} />
              <EGButton bare type="button" className="header-more-item" role="menuitem" data-session-routing-open
                onClick={() => { closeToTrigger(); setModelPickerSessionId(modelPickerSessionId === activeId ? null : activeId) }}>
                <HeaderIcon name="tools" /><span>{t('switchModel')}</span><small>{sessionRoutingLabel(meta, zh)}</small>
              </EGButton>
              <MenuItem action="runtime" icon="status" label={zh ? '运行信息' : 'Runtime details'} checked={runtimeOpen}
                onSelect={() => {
                  closeToTrigger()
                  if (!runtimeOpen) onShowConversation()
                  setRuntimeOpen(!runtimeOpen)
                }} />
              <MenuItem action="files" icon="files" label={t('filesShort')} checked={activePanelId === 'files' || activePanelId === 'preview'}
                onSelect={() => { setMoreOpen(false); activePanelId === 'files' || activePanelId === 'preview' ? closePanel() : void openFilesPanel() }} />
              <MenuItem action="diff" icon="review" label={zh ? '代码差异' : 'Review changes'} checked={activePanelId === 'diff' || activePanelId === 'worktree'}
                onSelect={() => { setMoreOpen(false); activePanelId === 'diff' || activePanelId === 'worktree' ? closePanel() : openPanel('diff') }} />
              <MenuItem action="terminal" icon="terminal" label={t('terminalShort')} checked={terminalVisible}
                onSelect={() => { setMoreOpen(false); onToggleTerminal() }} />
              <MenuItem action="browser" icon="browser" label={t('browserShort')} checked={activePanelId === 'browser'}
                onSelect={() => { setMoreOpen(false); activePanelId === 'browser' ? closePanel() : void openBrowserPanel() }} />
              <MenuItem action="plan" icon="summary" label={t('taskPlanTitle')}
                onSelect={() => { setMoreOpen(false); requestTaskPlanNavigation(activeId) }} />
              <MenuItem action="execution" icon="summary" label={t('deskExecution')}
                onSelect={() => { setMoreOpen(false); openPanel('execution') }} />
              <MenuItem action="routine" icon="routines" label={zh ? '定时收件箱' : 'Scheduled runs'} checked={activePanelId === 'routine'}
                onSelect={() => { setMoreOpen(false); openPanel('routine') }} />
              <MenuItem action="result" icon="summary" label={zh ? '成果与验收' : 'Results and acceptance'}
                onSelect={() => { setMoreOpen(false); openPanel('result') }} />
              {!taskWindowSessionId() && typeof window.agentDesk?.openTaskWindow === 'function' &&
                <MenuItem action="task-window" icon="taskWindow" label={zh ? '在独立窗口打开' : 'Open in a separate window'}
                  onSelect={() => {
                    closeToTrigger()
                    setWindowError(undefined)
                    void window.agentDesk.openTaskWindow(activeId).catch(error => {
                      setWindowError({ id: activeId, message: error instanceof Error ? error.message : String(error) })
                    })
                  }} />}
              <div className="header-more-separator" role="separator" />
              <MenuItem
                action="zoom-out"
                disabled={layout.chatScale <= CHAT_SCALE_MIN}
                icon="zoomOut"
                label={t('zoomOutChat')}
                meta={`${Math.round(layout.chatScale * 100)}%`}
                onSelect={() => {
                  setMoreOpen(false)
                  setChatScale(layout.chatScale - CHAT_SCALE_STEP)
                }}
              />
              <MenuItem
                action="zoom-reset"
                disabled={layout.chatScale === 1}
                icon="zoomReset"
                label={t('resetChatZoom')}
                meta="100%"
                onSelect={() => {
                  setMoreOpen(false)
                  setChatScale(1)
                }}
              />
              <MenuItem
                action="zoom-in"
                disabled={layout.chatScale >= CHAT_SCALE_MAX}
                icon="zoomIn"
                label={t('zoomInChat')}
                meta={`${Math.round(layout.chatScale * 100)}%`}
                onSelect={() => {
                  setMoreOpen(false)
                  setChatScale(layout.chatScale + CHAT_SCALE_STEP)
                }}
              />
              <MenuItem
                action="density"
                checked={layout.chatDensity === 'compact'}
                icon="density"
                label={t('compactChatDensity')}
                meta={layout.chatDensity === 'compact'
                  ? t('compactChatDensityValue')
                  : t('comfortableChatDensity')}
                onSelect={() => {
                  setMoreOpen(false)
                  patchLayout({
                    chatDensity: layout.chatDensity === 'compact' ? 'comfortable' : 'compact'
                  })
                }}
              />
              <div className="header-more-separator" role="separator" />
              <EGButton bare type="button" className="header-more-item" role="menuitem" data-header-action="close-session"
                onClick={() => { setMoreOpen(false); void closeSession(activeId) }}>
                <EGActionIcon name="close" /><span>{t('closeSession')}</span>
              </EGButton>
            </div>
          )}
        </div>
      </div>
    </header>
  )

  return (
    <div
      ref={chatRoot}
      data-density={layout.chatDensity}
      className={`chat chat-density-${layout.chatDensity}`}
      style={{ '--chat-scale': layout.chatScale } as React.CSSProperties}
    >
      {headerHost ? createPortal(header, headerHost) : header}
      {windowError?.id === activeId && <div className="notice notice-error" role="alert">
        {windowError.message}
        <EGButton variant="ghost" size="sm" onClick={() => setWindowError(undefined)}>{zh ? '关闭' : 'Dismiss'}</EGButton>
      </div>}
      <ConversationFindBar find={find} zh={zh} />
      <TaskPlanWorkbench compact sessionId={activeId} strategy={meta.taskStrategy}
        firstPrompt={firstMessage} running={running} onShowConversation={onShowConversation} />
      <div className="chat-scroll" ref={scrollRef} onScroll={onScroll}>
        <div className="chat-inner">
          <MessageList
            activeId={activeId}
            items={session.items}
            toolResults={session.toolResults}
            runningTools={session.runningTools}
            scrollRef={scrollRef}
            scrollSnapshot={scrollSnapshot}
            stickToBottom={stickToBottom}
            running={running}
            onRevise={reviseMessage}
            onFork={forkMessage}
            reveal={find.reveal}
            onReveal={updateScrollSnapshot}
          />

          {session.streamThinking && (
            <div className="thinking-stream">
              <div className="thinking-label">{t('thinkingLive')}</div>
              <div className="thinking-text">{session.streamThinking}</div>
            </div>
          )}
          {session.streamText && <div className="assistant-text streaming">{session.streamText}</div>}
          {running && !session.pendingPermissions.length && session.permissionSync !== 'error' &&
            !session.streamText && !session.streamThinking && (
            <div className="working-indicator">
              <span className="spinner" /> {t('agentWorking')}
            </div>
          )}
        </div>
      </div>

      <PermissionBar sessionId={activeId} requests={session.pendingPermissions} />
      {activeMemorySuggestion && (
        <div className="memory-suggestion-bar" data-memory-suggestion-bar="true">
          <div
            className="memory-suggestion-text"
            title={activeMemorySuggestion.text}
            data-memory-suggestion-text
          >
            {zh ? '记住这条约定？' : 'Remember this preference?'} {activeMemorySuggestion.text}
          </div>
          <EGButton variant="approve" size="sm"
            className="btn btn-sm"
            data-memory-suggestion-action="accept"
            onClick={acceptMemorySuggestion}
          >
            {zh ? '记住' : 'Remember'}
          </EGButton>
          <EGButton variant="ghost" size="sm"
            className="btn btn-ghost btn-sm"
            data-memory-suggestion-action="dismiss"
            onClick={dismissMemorySuggestion}
          >
            {zh ? '忽略' : 'Dismiss'}
          </EGButton>
        </div>
      )}
      {runtimeOpen && (
        <div className="workbench-runtime-info" role="region" ref={runtimeRef} tabIndex={-1}
          aria-label={zh ? '运行信息' : 'Runtime details'}
          onKeyDown={event => {
            if (event.key !== 'Escape' || event.nativeEvent.isComposing) return
            event.preventDefault()
            event.stopPropagation()
            setRuntimeOpen(false)
            closeToTrigger()
          }}>
          <ChatStatusBar meta={meta} providerName={providerName} session={session} />
          <EGButton variant="text" size="sm" className="eg-btn--utility" icon={<EGActionIcon name="close" />}
            aria-label={zh ? '关闭运行信息' : 'Close runtime details'}
            onClick={() => { setRuntimeOpen(false); closeToTrigger() }} />
        </div>
      )}
      {modelPickerSessionId === activeId && <SessionModelPicker key={activeId} sessionId={activeId} onClose={() => setModelPickerSessionId(null)} />}
      {meta.desktopAssistMode
        ? <DesktopRecordFooter key={activeId} id={activeId} model={meta.model} providerId={meta.providerId} />
        : <><Composer running={running} onModelRequest={setModelPickerSessionId} modelOpen={modelPickerSessionId === activeId} />
            <RewindPanel /></>}
    </div>
  )
}

interface MessageListProps {
  activeId: string
  items: ChatItem[]
  toolResults: Record<string, ToolResultInfo>
  runningTools: Record<string, true>
  scrollRef: React.RefObject<HTMLDivElement>
  scrollSnapshot: ScrollSnapshot
  stickToBottom: React.MutableRefObject<boolean>
  running: boolean
  onRevise: (revision: MessageRevision, text: string) => Promise<boolean>
  onFork: (fork: MessageFork) => void
  reveal?: { itemId: string; revision: number; match: string }
  onReveal: () => void
}

type ReadingPosition = { activeId: string; itemId: string; top: number }
type PositionRef = React.MutableRefObject<ReadingPosition | null>

// Read the visible row once, while the non-virtual rows are still mounted.
function PlainMessageRows({ children, activeId, scrollRef, stickToBottom, position }: React.PropsWithChildren<
  Pick<MessageListProps, 'activeId' | 'scrollRef' | 'stickToBottom'> & { position: PositionRef }
>): React.JSX.Element {
  useLayoutEffect(() => () => {
    position.current = null
    const scroll = scrollRef.current
    if (!scroll || stickToBottom.current) return
    const viewport = scroll.getBoundingClientRect()
    for (const row of scroll.querySelectorAll<HTMLElement>('.chat-message-row')) {
      const rect = row.getBoundingClientRect()
      if (rect.bottom <= viewport.top || !row.dataset.chatMessageId) continue
      if (rect.top < viewport.bottom) {
        position.current = { activeId, itemId: row.dataset.chatMessageId, top: rect.top - viewport.top }
      }
      break
    }
  }, [activeId, scrollRef, stickToBottom, position])
  return <>{children}</>
}

function MessageList({
  activeId,
  items,
  toolResults,
  runningTools,
  scrollRef,
  scrollSnapshot,
  stickToBottom,
  running,
  onRevise,
  onFork,
  reveal,
  onReveal
}: MessageListProps): React.JSX.Element {
  const position = useRef<ReadingPosition | null>(null)
  const revisions = useMemo(() => messageRevisions(items, running), [items, running])
  const forks = useMemo(() => messageForks(items, running), [items, running])
  useLayoutEffect(() => {
    if (items.length > VIRTUAL_MESSAGE_THRESHOLD || !reveal || !scrollRef.current) return
    const node = Array.from(scrollRef.current.querySelectorAll<HTMLElement>('[data-chat-message-id]'))
      .find((element) => element.dataset.chatMessageId === reveal.itemId)
    if (!node) return
    revealConversationMessage(scrollRef.current, node, reveal?.match)
    onReveal()
  }, [activeId, reveal?.itemId, reveal?.revision, scrollRef, onReveal])
  if (items.length <= VIRTUAL_MESSAGE_THRESHOLD) {
    return (
      <PlainMessageRows activeId={activeId} scrollRef={scrollRef} stickToBottom={stickToBottom} position={position}>
        {items.map((item) => (
          <div key={item.id} data-chat-message-id={item.id} className={`chat-message-row${reveal?.itemId === item.id ? ' chat-find-selected' : ''}`}>
            <MessageItem
              sessionId={activeId}
              item={item}
              toolResults={toolResults}
              runningTools={runningTools}
              revision={revisions.get(item.id)}
              onRevise={onRevise}
              fork={forks.get(item.id)}
              onFork={onFork}
            />
          </div>
        ))}
      </PlainMessageRows>
    )
  }

  return (
    <VirtualMessageList
      position={position}
      activeId={activeId}
      items={items}
      toolResults={toolResults}
      runningTools={runningTools}
      scrollRef={scrollRef}
      scrollSnapshot={scrollSnapshot}
      stickToBottom={stickToBottom}
      running={running}
      onRevise={onRevise}
      onFork={onFork}
      reveal={reveal}
      onReveal={onReveal}
    />
  )
}

function VirtualMessageList({
  position,
  activeId,
  items,
  toolResults,
  runningTools,
  scrollRef,
  scrollSnapshot,
  stickToBottom,
  running,
  onRevise,
  onFork,
  reveal,
  onReveal
}: MessageListProps & { position: PositionRef }): React.JSX.Element {
  const revisions = useMemo(() => messageRevisions(items, running), [items, running])
  const forks = useMemo(() => messageForks(items, running), [items, running])
  const listRef = useRef<HTMLDivElement>(null)
  const sizeById = useRef(new Map<string, number>())
  const heightFrame = useRef<number | null>(null)
  const bottomFrame = useRef<number | null>(null)
  const [heightVersion, setHeightVersion] = useState(0)
  const [listTop, setListTop] = useState(0)
  const pendingReveal = useRef<{ itemId: string; top?: number } | null>(null)
  useEffect(() => {
    const scroll = scrollRef.current
    if (!scroll) return
    const releaseAnchor = (): void => { pendingReveal.current = null }
    scroll.addEventListener('wheel', releaseAnchor, { passive: true })
    scroll.addEventListener('touchstart', releaseAnchor, { passive: true })
    scroll.addEventListener('pointerdown', releaseAnchor)
    return () => {
      scroll.removeEventListener('wheel', releaseAnchor)
      scroll.removeEventListener('touchstart', releaseAnchor)
      scroll.removeEventListener('pointerdown', releaseAnchor)
    }
  }, [scrollRef])

  const scheduleHeightVersion = useCallback((): void => {
    if (heightFrame.current !== null) return
    heightFrame.current = window.requestAnimationFrame(() => {
      heightFrame.current = null
      setHeightVersion((value) => value + 1)
    })
  }, [])

  const measureListTop = useCallback((): void => {
    const scrollEl = scrollRef.current
    const listEl = listRef.current
    if (!scrollEl || !listEl) return
    const scrollRect = scrollEl.getBoundingClientRect()
    const listRect = listEl.getBoundingClientRect()
    const nextTop = listRect.top - scrollRect.top + scrollEl.scrollTop
    setListTop((current) => (Math.abs(current - nextTop) < 1 ? current : nextTop))
  }, [scrollRef])

  useEffect(() => {
    sizeById.current.clear()
    scheduleHeightVersion()
    setListTop(0)
    return () => {
      if (heightFrame.current !== null) window.cancelAnimationFrame(heightFrame.current)
      heightFrame.current = null
      if (bottomFrame.current !== null) window.cancelAnimationFrame(bottomFrame.current)
      bottomFrame.current = null
    }
  }, [activeId, scheduleHeightVersion])

  useEffect(() => {
    const liveIds = new Set(items.map((item) => item.id))
    let changed = false
    for (const id of sizeById.current.keys()) {
      if (liveIds.has(id)) continue
      sizeById.current.delete(id)
      changed = true
    }
    if (changed) scheduleHeightVersion()
  }, [items, scheduleHeightVersion])

  useLayoutEffect(() => {
    measureListTop()
  }, [items.length, measureListTop, scrollSnapshot.height])

  useEffect(() => {
    const scrollEl = scrollRef.current
    const listEl = listRef.current
    if (!scrollEl || !listEl) return
    const observer = new ResizeObserver(measureListTop)
    observer.observe(scrollEl)
    observer.observe(listEl)
    window.addEventListener('resize', measureListTop)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', measureListTop)
    }
  }, [measureListTop, scrollRef])

  const handleMeasure = useCallback(
    (id: string, height: number): void => {
      const previous = sizeById.current.get(id)
      if (previous !== undefined && Math.abs(previous - height) < 1) return
      sizeById.current.set(id, height)
      scheduleHeightVersion()
      // Several rows can finish measuring in one frame. By the time a
      // deferred scroll runs, the reader may have moved up or started a find.
      if (stickToBottom.current && bottomFrame.current === null) {
        bottomFrame.current = window.requestAnimationFrame(() => {
          bottomFrame.current = null
          const scrollEl = scrollRef.current
          if (scrollEl && stickToBottom.current) scrollEl.scrollTop = scrollEl.scrollHeight
        })
      }
    },
    [scheduleHeightVersion, scrollRef, stickToBottom]
  )

  const sizes = useMemo(
    () => items.map((item) => sizeById.current.get(item.id) ?? VIRTUAL_MESSAGE_ESTIMATED_HEIGHT),
    [heightVersion, items]
  )
  const offsets = useMemo(() => {
    const values = new Array<number>(sizes.length + 1)
    values[0] = 0
    for (let i = 0; i < sizes.length; i++) values[i + 1] = values[i] + sizes[i]
    return values
  }, [sizes])

  // Jump using virtual offsets first; then center the mounted, measured row.
  useLayoutEffect(() => {
    if (reveal || position.current?.activeId !== activeId) position.current = null
    pendingReveal.current = reveal ? { itemId: reveal.itemId } : position.current
    if (reveal) stickToBottom.current = false
  }, [activeId, reveal?.itemId, reveal?.revision, position, stickToBottom])

  useLayoutEffect(() => {
    const pending = pendingReveal.current
    if (!pending || !scrollRef.current || !listRef.current) return
    const { itemId: id, top: savedTop } = pending
    const index = items.findIndex(item => item.id === id)
    if (index < 0) return
    const node = Array.from(listRef.current.querySelectorAll<HTMLElement>('[data-chat-message-id]'))
      .find((element) => element.dataset.chatMessageId === id)
    const scroll = scrollRef.current
    // A deep in-row jump must wait until the virtual offsets include the measured height.
    if (node && node.getBoundingClientRect().height > sizes[index]) return
    if (node && savedTop !== undefined) {
      const delta = node.getBoundingClientRect().top - scroll.getBoundingClientRect().top - savedTop
      if (heightVersion > 0 && Math.abs(delta) < 1) pendingReveal.current = null
      else scroll.scrollTop += delta
    } else if (node) {
      revealConversationMessage(scroll, node, reveal?.match)
    } else {
      // A tall neighbour can move the target outside the mounted range after measurement.
      // Recompute from the latest offsets until the matching row is mounted.
      const top = listRef.current.getBoundingClientRect().top - scroll.getBoundingClientRect().top + scroll.scrollTop
      scroll.scrollTop = Math.max(0, top + offsets[index] - 32)
    }
    onReveal()
  }, [heightVersion, items, offsets, sizes, scrollSnapshot.top, scrollSnapshot.height, scrollRef, onReveal,
    reveal?.itemId, reveal?.revision, reveal?.match])

  const totalHeight = offsets[offsets.length - 1] ?? 0
  const visibleTop = Math.max(0, scrollSnapshot.top - listTop - VIRTUAL_MESSAGE_OVERSCAN_PX)
  const visibleBottom = Math.min(
    totalHeight,
    scrollSnapshot.top - listTop + scrollSnapshot.height + VIRTUAL_MESSAGE_OVERSCAN_PX
  )
  const startIndex = Math.max(0, findVirtualIndex(offsets, visibleTop) - 1)
  const endIndex = Math.min(items.length, findVirtualIndex(offsets, visibleBottom) + 1)
  const visibleItems = items.slice(startIndex, endIndex)

  return (
    <div
      ref={listRef}
      className="chat-virtual-list"
      style={{ height: totalHeight }}
      data-virtualized-messages="true"
      data-total-messages={items.length}
      data-visible-messages={visibleItems.length}
    >
      {visibleItems.map((item, visibleOffset) => {
        const index = startIndex + visibleOffset
        return (
          <VirtualMessageRow
            sessionId={activeId}
            key={item.id}
            item={item}
            top={offsets[index] ?? 0}
            onMeasure={handleMeasure}
            toolResults={toolResults}
            runningTools={runningTools}
            revision={revisions.get(item.id)}
            onRevise={onRevise}
            fork={forks.get(item.id)}
            onFork={onFork}
            selected={reveal?.itemId === item.id}
          />
        )
      })}
    </div>
  )
}

interface VirtualMessageRowProps {
  sessionId: string
  item: ChatItem
  top: number
  toolResults: Record<string, ToolResultInfo>
  runningTools: Record<string, true>
  onMeasure: (id: string, height: number) => void
  revision?: MessageRevision
  onRevise: (revision: MessageRevision, text: string) => Promise<boolean>
  fork?: MessageFork
  onFork: (fork: MessageFork) => void
  selected?: boolean
}

function VirtualMessageRow({
  sessionId,
  item,
  top,
  toolResults,
  runningTools,
  onMeasure,
  revision,
  onRevise,
  fork,
  onFork,
  selected
}: VirtualMessageRowProps): React.JSX.Element {
  const rowRef = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    const node = rowRef.current
    if (!node) return
    const measure = (): void => {
      onMeasure(item.id, Math.ceil(node.getBoundingClientRect().height) + VIRTUAL_MESSAGE_GAP)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [item.id, onMeasure])

  return (
    <div ref={rowRef} data-chat-message-id={item.id} className={`chat-virtual-row${selected ? ' chat-find-selected' : ''}`} style={{ transform: `translateY(${top}px)` }}>
      <MessageItem
        sessionId={sessionId}
        item={item}
        toolResults={toolResults}
        runningTools={runningTools}
        revision={revision}
        onRevise={onRevise}
        fork={fork}
        onFork={onFork}
      />
    </div>
  )
}

function findVirtualIndex(offsets: number[], target: number): number {
  let low = 0
  let high = offsets.length - 1
  while (low < high) {
    const mid = Math.floor((low + high) / 2)
    if ((offsets[mid] ?? 0) < target) low = mid + 1
    else high = mid
  }
  return low
}

interface MenuItemProps {
  action: string
  checked?: boolean
  disabled?: boolean
  icon: HeaderIconName
  label: string
  meta?: string
  onSelect: () => void
}

function messageRevisions(items: ChatItem[], running: boolean): Map<string, MessageRevision> {
  const revisions = new Map<string, MessageRevision>()
  if (running) return revisions
  for (const item of items) {
    if (item.kind !== 'user' || !item.checkpointId || !item.text.trim() || item.attachments?.length) continue
    revisions.set(item.id, {
      checkpointId: item.checkpointId,
      restoreMode: item.checkpointScope === 'chat' ? 'chat' : 'both',
      kind: 'edit',
      text: item.text
    })
  }
  const assistantIndex = items.findLastIndex((item) => item.kind === 'assistant')
  if (assistantIndex < 0) return revisions
  if (items.slice(assistantIndex + 1).some((item) => item.kind === 'user')) return revisions
  for (let index = assistantIndex - 1; index >= 0; index -= 1) {
    const item = items[index]
    if (item.kind !== 'user') continue
    if (item.localOnly) break
    const source = revisions.get(item.id)
    if (source) {
      revisions.set(items[assistantIndex].id, { ...source, kind: 'regenerate' })
    }
    break
  }
  return revisions
}

function messageForks(items: ChatItem[], running: boolean): Map<string, MessageFork> {
  const forks = new Map<string, MessageFork>()
  if (running) return forks
  for (const item of items) {
    if (item.kind !== 'user' || !item.checkpointId || !item.text.trim() || item.attachments?.length) continue
    if (item.localOnly) continue
    forks.set(item.id, { checkpointId: item.checkpointId, text: item.text })
  }
  return forks
}

function MenuItem({ action, checked, disabled = false, icon, label, meta, onSelect }: MenuItemProps): React.JSX.Element {
  return (
    <EGButton bare
      type="button"
      className="header-more-item"
      role={checked === undefined ? 'menuitem' : 'menuitemcheckbox'}
      aria-checked={checked}
      disabled={disabled}
      data-header-action={action}
      onClick={onSelect}
    >
      <HeaderIcon name={icon} />
      <span>{label}</span>
      {meta && <small>{meta}</small>}
      {checked !== undefined && <span className="header-more-check" aria-hidden="true">{checked ? '✓' : ''}</span>}
    </EGButton>
  )
}
