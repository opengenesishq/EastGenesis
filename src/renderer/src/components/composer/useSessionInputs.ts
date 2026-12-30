import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { SendMessagePayload } from '../../../../shared/types'
import type { SessionInputRecord } from '../../../../shared/session-input-types'
import { useStore } from '../../store'
import { COMPOSER_DRAFTS_DELETED_EVENT, isDeletedComposerDraft } from '../../store/composer-draft-persistence'
import { REQUIREMENTS_CHANGED_EVENT, announceRequirementRevision } from '../experience/requirement-revision-events'
import { normalizeSessionFollowUpBehavior, type SessionFollowUpBehavior, type SessionInputQueueOptions } from '../../../../shared/session-follow-up'

const BEHAVIOR_CHANGED = 'caogen:follow-up-behavior-changed'
const behaviorKey = (id: string) => `caogen.follow-up-behavior:${id}`

function readBehavior(sessionId: string | null, fallback: SessionFollowUpBehavior): { value: SessionFollowUpBehavior; failed?: boolean } {
  try {
    const stored = sessionId ? window.localStorage.getItem(behaviorKey(sessionId)) : null
    if (stored === null) return { value: fallback }
    if (stored === 'manual' || stored === 'queue' || stored === 'pause_and_apply') return { value: stored }
  } catch { /* An inaccessible preference may represent a manual-only choice. */ }
  return { value: 'manual', failed: true }
}

export function useSessionInputs(sessionId: string | null, running: boolean) {
  const defaultBehavior = useStore(state => normalizeSessionFollowUpBehavior(state.settings.followUpBehavior))
  const latestPreference = useRef(0)
  const [preferenceRevision, invalidate] = useState(0)
  const [failedPreference, setFailedPreference] = useState<string | null>(null)
  const preference = useMemo(() => readBehavior(sessionId, defaultBehavior), [sessionId, defaultBehavior, preferenceRevision])
  const preferenceFailed = preference.failed || (sessionId && failedPreference === sessionId)
  const behavior = preferenceFailed ? 'manual' : preference.value
  useEffect(() => {
    if (!sessionId) return
    const changed = (event: Event): void => {
      const key = event.type === 'storage' ? (event as StorageEvent).key : (event as CustomEvent<string>).detail
      if (key !== null && key !== behaviorKey(sessionId)) return
      setFailedPreference(null)
      invalidate(++latestPreference.current)
    }
    window.addEventListener('storage', changed)
    window.addEventListener(BEHAVIOR_CHANGED, changed)
    return () => {
      window.removeEventListener('storage', changed)
      window.removeEventListener(BEHAVIOR_CHANGED, changed)
    }
  }, [sessionId])
  const setBehavior = (value: SessionFollowUpBehavior): void => {
    if (!sessionId) return
    const key = behaviorKey(sessionId)
    try { window.localStorage.setItem(key, value) }
    catch { setFailedPreference(sessionId); invalidate(++latestPreference.current); return }
    window.dispatchEvent(new CustomEvent(BEHAVIOR_CHANGED, { detail: key }))
  }
  const [state, setState] = useState<{ sessionId: string | null; records: SessionInputRecord[] }>({ sessionId, records: [] })
  const [errorState, setErrorState] = useState<{ sessionId: string | null; message: string }>({ sessionId, message: '' })
  const [busy, setBusy] = useState<string | null>(null)
  const [loadedGeneration, setLoadedGeneration] = useState(-1)
  const operation = useRef(false)
  const refreshSequence = useRef(0)
  const currentSessionId = useRef(sessionId)
  const sessionGeneration = useRef(0)
  if (currentSessionId.current !== sessionId) sessionGeneration.current++
  currentSessionId.current = sessionId
  const records = state.sessionId === sessionId ? state.records : []
  const generation = sessionGeneration.current
  const error = (errorState.sessionId === sessionId ? errorState.message : '') || (preferenceFailed
    ? useStore.getState().settings.language === 'zh'
      ? '无法核对追问设置，已暂停自动继续。请检查本地存储后重新选择。'
      : 'Follow-up settings unavailable. Automatic continuation is paused. Check local storage and choose again.'
    : '')
  const refresh = useCallback(async () => {
    if (!sessionId) return
    const sequence = ++refreshSequence.current
    try {
      const records = await window.agentDesk.listSessionInputs(sessionId)
      if (currentSessionId.current !== sessionId || sequence !== refreshSequence.current) return
      setState({ sessionId, records })
      setLoadedGeneration(sessionGeneration.current)
      setErrorState({ sessionId, message: '' })
    } catch (cause) {
      if (currentSessionId.current === sessionId && sequence === refreshSequence.current) {
        setErrorState({ sessionId, message: errorText(cause) })
      }
      throw cause
    }
  }, [sessionId])

  useEffect(() => {
    void refresh().catch(() => undefined)
    const changed = (event: Event): void => { if ((event as CustomEvent<{ sessionId: string }>).detail?.sessionId === sessionId) void refresh().catch(() => undefined) }
    window.addEventListener(REQUIREMENTS_CHANGED_EVENT, changed)
    return () => window.removeEventListener(REQUIREMENTS_CHANGED_EVENT, changed)
  }, [refresh, running, sessionId])

  const automaticallyPending = records.some(record => record.phase === 'dispatching' || (record.phase === 'queued' && record.followUp?.state === 'armed'))
  useEffect(() => {
    if (!automaticallyPending) return
    const timer = window.setInterval(() => { void refresh().catch(() => undefined) }, 1500)
    return () => window.clearInterval(timer)
  }, [automaticallyPending, refresh])

  useEffect(() => {
    const clear = (): void => {
      if (!sessionId || !isDeletedComposerDraft(sessionId)) return
      refreshSequence.current++
      setState({ sessionId, records: [] })
      setLoadedGeneration(-1)
    }
    window.addEventListener(COMPOSER_DRAFTS_DELETED_EVENT, clear)
    return () => window.removeEventListener(COMPOSER_DRAFTS_DELETED_EVENT, clear)
  }, [sessionId])

  const queueRecord = async (payload: SendMessagePayload, manualOnly = false, isCurrent?: () => boolean): Promise<SessionInputRecord> => {
    if (!sessionId) throw new Error('请先选择当前任务')
    if (isDeletedComposerDraft(sessionId)) throw new Error('当前任务已删除')
    const key = `caogen.session-input-request.v1:${sessionId}`
    const serialized = JSON.stringify(payload)
    const raw = window.localStorage.getItem(key)
    let pending: { id: string; payload: string; options?: SessionInputQueueOptions } | null = raw ? JSON.parse(raw) : null
    if (pending && (typeof pending.id !== 'string' || typeof pending.payload !== 'string')) throw new Error('补充要求的提交记录无效')
    if (pending && pending.payload !== serialized) {
      const saved = await window.agentDesk.listSessionInputs(sessionId)
      if (!saved.some((record) => record.id === pending!.id && record.sessionId === sessionId)) throw new Error('上一次补充要求的保存结果尚未确认，请先恢复原文重试')
      pending = null
    }
    pending ??= { id: crypto.randomUUID(), payload: serialized, options: { followUpBehavior: behavior } }
    // Retain the original receipt identity across an IPC retry. Never replay an
    // automatic continuation when this click authorizes only a local save.
    if (manualOnly || behavior === 'manual') pending.options = { followUpBehavior: 'manual' }
    // Preserve the same request identity if IPC response or renderer is lost.
    if (isDeletedComposerDraft(sessionId)) throw new Error('当前任务已删除')
    // Waiting for an older receipt may span a receiver change, window switch
    // or manual-only withdrawal. A matching session ID alone is insufficient.
    const latest = readBehavior(sessionId, normalizeSessionFollowUpBehavior(useStore.getState().settings.followUpBehavior))
    if (currentSessionId.current !== sessionId || generation !== sessionGeneration.current || isCurrent?.() === false ||
        preferenceRevision !== latestPreference.current ||
        (!manualOnly && behavior !== latest.value) || window.localStorage.getItem(key) !== raw) {
      throw new Error(useStore.getState().settings.language === 'zh'
        ? '任务、草稿或追问设置已变化，未加入队列。请核对后重试。'
        : 'The task, draft or follow-up settings changed. Review before queuing again.')
    }
    const receipt = JSON.stringify(pending)
    window.localStorage.setItem(key, receipt)
    const record = await window.agentDesk.queueSessionInput(sessionId, pending.id, payload, pending.options ?? { followUpBehavior: 'manual' })
    if (record.sessionId !== sessionId || record.id !== pending.id) throw new Error('补充要求回执身份不一致')
    if (manualOnly && (record.phase !== 'queued' || record.followUp?.state === 'armed')) {
      if (currentSessionId.current === sessionId) void refresh().catch(() => undefined)
      throw new Error(useStore.getState().settings.language === 'zh'
        ? '此前的补充已有处理记录，请核对后再保存。' : 'Check the previous follow-up receipt before saving again.')
    }
    if (currentSessionId.current === sessionId && !isDeletedComposerDraft(sessionId)) {
      refreshSequence.current++
      setState((current) => ({ sessionId, records: [...(current.sessionId === sessionId ? current.records : []).filter((item) => item.id !== record.id), record] }))
    }
    // Never remove another window's newer pending receipt.
    if (window.localStorage.getItem(key) === receipt) window.localStorage.removeItem(key)
    if (currentSessionId.current === sessionId) void refresh().catch(() => undefined)
    return record
  }

  const queue = async (payload: SendMessagePayload, manualOnly = false, isCurrent?: () => boolean): Promise<void> => {
    await queueRecord(payload, manualOnly, isCurrent)
  }

  const act = async (record: SessionInputRecord, action: 'apply' | 'cancel'): Promise<void> => {
    if (operation.current || record.sessionId !== sessionId) return
    operation.current = true
    setBusy(record.id)
    setErrorState({ sessionId, message: '' })
    try {
      const updated = action === 'apply'
        ? await window.agentDesk.applySessionInput(record.sessionId, record.id)
        : await window.agentDesk.cancelSessionInput(record.sessionId, record.id)
      if (currentSessionId.current === record.sessionId) refreshSequence.current++
      if (updated.sessionId !== record.sessionId || updated.id !== record.id) throw new Error('补充要求回执身份不一致')
      setState((current) => currentSessionId.current === record.sessionId && current.sessionId === record.sessionId
        ? { sessionId: current.sessionId, records: current.records.map((item) => item.id === updated.id ? updated : item) }
        : current)
      if (action === 'apply') await useStore.getState().syncSession(record.sessionId)
      if ((updated.phase === 'requirements_applied' || updated.phase === 'goal_revised')) announceRequirementRevision(record.sessionId)
    } catch (cause) {
      if (currentSessionId.current === sessionId) setErrorState({ sessionId, message: errorText(cause) })
    } finally {
      operation.current = false
      setBusy(null)
    }
  }

  return { records, queue, queueRecord, busy, error, behavior, setBehavior, preferenceRevision, ready: loadedGeneration === sessionGeneration.current && state.sessionId === sessionId, refresh,
    apply: (record: SessionInputRecord) => act(record, 'apply'), cancel: (record: SessionInputRecord) => act(record, 'cancel') }
}

function errorText(cause: unknown): string { return cause instanceof Error ? cause.message : String(cause) }
