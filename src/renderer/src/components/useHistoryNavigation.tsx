import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import type { HistoryEntry, OfflineHistoryView, SessionMeta, TranscriptSearchResult } from '../../../shared/types'
import {
  matchesSessionConversationSource, sessionConversationSource, SESSION_SOURCE_CHANGED
} from '../../../shared/session-conversation-source'
import { useT } from '../i18n'
import { useStore } from '../store'
import { useActivityStore } from '../store/activity-store'
import OfflineHistoryDialog from './OfflineHistoryDialog'

function sameHistory(entry: HistoryEntry, view: OfflineHistoryView): boolean {
  return entry.id === view.sessionId && entry.sdkSessionId === view.sdkSessionId && entry.providerId === view.providerId
}

function offlineSource(history: HistoryEntry[], view: OfflineHistoryView): HistoryEntry | null {
  const matches = history.filter(item => item.id === view.sessionId || item.sdkSessionId === view.sdkSessionId)
  return matches.length === 1 && sameHistory(matches[0], view) ? matches[0] : null
}

/** Legacy navigation may have only one live alias. It cannot create or resume a session. */
function matchesLiveHistory(entry: HistoryEntry, live: SessionMeta, history: HistoryEntry[]): boolean {
  if (live.status === 'closed' || live.providerId !== entry.providerId || !entry.sdkSessionId?.trim()) return false
  const expected = sessionConversationSource(entry)
  if (live.id === entry.id) return matchesSessionConversationSource(expected, live)
  if (entry.unassigned !== undefined || live.unassigned !== undefined || entry.workspaceId || entry.personalWorkspaceId ||
      entry.projectId || entry.goalId || entry.workItemId || entry.parentSessionId || entry.taskMemorySessionId ||
      live.parentSessionId || live.taskMemorySessionId || !Number.isFinite(entry.createdAt) || !entry.cwd ||
      history.filter(item => item.sdkSessionId === entry.sdkSessionId).length !== 1) return false
  return matchesSessionConversationSource({ ...expected, id: live.id }, live)
}

interface NavigationRequest {
  key: string
  sdkSessionId: string
}

/** Both entry points own their feedback, even when the sidebar is hidden or unmounted. */
export function useHistoryNavigation(language: 'zh' | 'en', onFinish: () => void) {
  const t = useT()
  const zh = language === 'zh'
  const history = useStore(state => state.history)
  const [statusMessage, setStatusMessage] = useState('')
  const [offline, setOffline] = useState<OfflineHistoryView | null>(null)
  const [busy, setBusy] = useState(false)
  const offlineEntry = offline && offlineSource(history, offline)
  // The ref changes synchronously. Object identity distinguishes A → B → A
  // from the original request for A even before the next React render.
  const pending = useRef<NavigationRequest | null>(null)
  const resetNavigation = useCallback((): void => {
    pending.current = null
    setStatusMessage('')
    setOffline(null)
    setBusy(false)
  }, [])
  useLayoutEffect(() => {
    // A shortcut can move to another surface without clicking this component.
    // The store activates a successful resume itself just before it resolves.
    return useStore.subscribe((state, previous) => {
      const request = pending.current
      if (!request && !offline) return
      const switched = state.activeId !== previous.activeId &&
        !(state.activeId && request?.sdkSessionId && state.sessions[state.activeId]?.meta.sdkSessionId === request.sdkSessionId)
      if (switched || state.showCommandPalette !== previous.showCommandPalette ||
          state.showSettings !== previous.showSettings || state.showTaskRecovery !== previous.showTaskRecovery ||
          (state.showNewSession && !previous.showNewSession) ||
          ((state.showNewSession || !state.activeId) && state.welcomeDraft.draftVersion !== previous.welcomeDraft.draftVersion)) {
        resetNavigation()
      }
    })
  }, [offline, resetNavigation])
  useLayoutEffect(() => () => { pending.current = null }, [])
  useLayoutEffect(() => {
    if (offline && !offlineEntry) resetNavigation()
  }, [offline, offlineEntry, resetNavigation])

  const finishNavigation = (): void => {
    resetNavigation()
    onFinish()
  }
  const showConversation = (): void => {
    finishNavigation()
    useActivityStore.getState().setVisible(false)
    const state = useStore.getState()
    if (state.showSettings) state.setShowSettings(false)
    if (state.showTaskRecovery) state.setShowTaskRecovery(false)
  }

  const navigate = async (
    request: NavigationRequest,
    fallback: string,
    open: (isCurrent: () => boolean) => Promise<void>
  ): Promise<void> => {
    if (pending.current?.key === request.key) return
    const isCurrent = (): boolean => pending.current === request
    pending.current = request
    setStatusMessage('')
    setBusy(true)
    try {
      await open(isCurrent)
    } catch {
      // IPC errors may contain connection details. Keep feedback local and safe.
      if (isCurrent()) setStatusMessage(fallback)
    } finally {
      if (isCurrent()) {
        pending.current = null
        setBusy(false)
      }
    }
  }

  // Only the main process may authorize a read-only view. An IPC failure
  // or a stale local list is never sufficient evidence to display a record.
  const showOffline = async (entry: HistoryEntry, isCurrent: () => boolean): Promise<boolean> => {
    if (!isCurrent() || !entry.id || !entry.sdkSessionId?.trim() || !window.agentDesk.readOfflineHistory) return false
    const view = await window.agentDesk.readOfflineHistory(entry.id)
    if (!isCurrent() || !view || !sameHistory(entry, view) || !offlineSource(useStore.getState().history, view)) return false
    setOffline(view)
    if (offline) setStatusMessage(zh ? '原连接仍不可用，未发送任何消息。' :
      'The original connection is still unavailable. No message was sent.')
    return true
  }

  const openOriginalSettings = (view: OfflineHistoryView): Promise<void> => navigate(
    { key: `offline-provider:${view.sessionId}`, sdkSessionId: view.sdkSessionId },
    zh ? '暂时无法读取连接设置，请重试。' : 'Could not load connection settings. Try again.',
    async isCurrent => {
      await useStore.getState().refreshProviders()
      if (!isCurrent()) return
      const { history, providers, setShowSettings } = useStore.getState()
      if (!offlineSource(history, view) || !view.providerId ||
          providers.filter(provider => provider.id === view.providerId).length !== 1) {
        setStatusMessage(zh ? '找不到原连接，请在设置中核对。' :
          'The original connection was not found. Check your settings.')
        return
      }
      finishNavigation()
      setShowSettings(true, 'providers', `offline-history:${view.providerId}`)
    }
  )

  const openHistoryEntry = (entry: HistoryEntry): Promise<void> => navigate(
    { key: `history:${entry.id}`, sdkSessionId: entry.sdkSessionId },
    zh ? '任务暂时无法打开，请刷新后重试。' : 'This task could not be opened. Refresh and try again.',
    async isCurrent => {
      // Main may already own a live run after restart. Recheck both projections
      // around sync because either may change while an IPC call is outstanding.
      entry = { ...entry }
      const live = (await window.agentDesk.listSessions()).filter(meta => meta.status !== 'closed')
      const changed = (): void => setStatusMessage(zh
        ? '这条历史或所属任务已变更，请重新选择。' : 'This entry or its owner changed. Select it again.')
      const stillListed = (): boolean => {
        if (!isCurrent()) return false
        const records = useStore.getState().history.filter(item => item.id === entry.id)
        if (records.length === 1 && matchesSessionConversationSource(sessionConversationSource(entry), records[0]) &&
            records[0].providerId === entry.providerId) return true
        changed()
        return false
      }
      if (!stillListed()) return
      const selectLive = async (candidate: SessionMeta): Promise<boolean> => {
        const { id } = candidate
        if (!matchesLiveHistory(entry, candidate, useStore.getState().history)) {
          changed()
          return true
        }
        const synced = await useStore.getState().syncSession(id)
        if (!stillListed()) return true
        if (!synced) return false
        const state = useStore.getState()
        const current = state.sessions[id]?.meta
        if (!current || current.id !== id || !matchesLiveHistory(entry, current, state.history)) {
          changed()
          return true
        }
        useStore.getState().selectSession(id)
        showConversation()
        return true
      }
      const exact = entry.id && live.find(meta => meta.id === entry.id)
      if (exact && await selectLive(exact)) return
      if (!stillListed()) return
      const sdkMatches = entry.sdkSessionId?.trim() ? live.filter(meta => meta.sdkSessionId === entry.sdkSessionId) : []
      if (sdkMatches.length > 1) {
        setStatusMessage(zh ? '这条历史对应多个运行，请从活动中心选择具体任务。' :
          'Several runs match this conversation. Choose a task in Activity.')
        return
      }
      if (sdkMatches.length === 1 && await selectLive(sdkMatches[0])) return
      if (!stillListed()) return
      try {
        await useStore.getState().resumeFromHistory(entry, isCurrent)
      } catch (error) {
        if (error instanceof Error && error.message.includes(SESSION_SOURCE_CHANGED)) {
          if (isCurrent()) changed()
          return
        }
        if (await showOffline(entry, isCurrent)) return
        throw error
      }
      if (isCurrent()) showConversation()
    }
  )

  const openSearchResult = (result: TranscriptSearchResult): Promise<void> => navigate(
    { key: `transcript:${result.sdkSessionId}`, sdkSessionId: result.sdkSessionId }, t('noMatchingSessions'), async isCurrent => {
      try {
        await useStore.getState().openTranscriptSearchHit(result, isCurrent)
      } catch (error) {
        const entries = useStore.getState().history.filter(item => item.sdkSessionId === result.sdkSessionId)
        if (entries.length === 1 && await showOffline(entries[0], isCurrent)) return
        throw error
      }
      if (!isCurrent()) return
      const { activeId: id, sessions } = useStore.getState()
      if (id && sessions[id]?.meta.sdkSessionId === result.sdkSessionId) showConversation()
      else setStatusMessage(zh ? '未找到这个会话。' : 'This conversation is unavailable.')
    }
  )

  const offlineDialog = offline && offlineEntry && <OfflineHistoryDialog view={offline} language={language} busy={busy}
    notice={statusMessage} onClose={resetNavigation} onRetry={() => void openHistoryEntry(offlineEntry)}
    onSettings={() => void openOriginalSettings(offline)}
    onReview={() => {
      finishNavigation()
      const state = useStore.getState()
      if (state.showSettings) state.setShowSettings(false)
      state.setShowTaskRecovery(true)
    }} />

  return { busy, statusMessage, offlineDialog, resetNavigation, finishNavigation, openHistoryEntry, openSearchResult }
}
