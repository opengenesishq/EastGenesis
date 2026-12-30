import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import { COMPOSER_DRAFT_DELIVERED_EVENT, COMPOSER_DRAFTS_DELETED_EVENT, isDeletedComposerDraft, readComposerDraft, writeComposerDraft } from '../../store/composer-draft-persistence'
import { COMPOSER_SEND_RECOVERED_EVENT, cancelPendingComposerRecovery, forgetRecoveredText, recoveredComposerText } from '../../store/composer-send-recovery'

interface SessionDraftState {
  sessionId: string | null
  text: string
}

function draftText(storage: Storage | undefined, sessionId: string | null): string {
  return recoveredComposerText(sessionId) ?? readComposerDraft(storage, sessionId)
}

export function useSessionComposerDraft(sessionId: string | null): [string, Dispatch<SetStateAction<string>>, (submitted: string) => void] {
  const storage = browserStorage()
  const [draft, setDraft] = useState<SessionDraftState>(() => ({
    sessionId,
    text: draftText(storage, sessionId)
  }))
  const text = draft.sessionId === sessionId ? draft.text : draftText(storage, sessionId)
  const edits = useRef(new Map<string, number>())
  const revision = sessionId ? edits.current.get(sessionId) : undefined

  useEffect(() => {
    if (draft.sessionId === sessionId) return
    setDraft({ sessionId, text: draftText(storage, sessionId) })
  }, [draft.sessionId, sessionId, storage])

  useEffect(() => {
    const clear = (): void => {
      if (sessionId && isDeletedComposerDraft(sessionId)) setDraft({ sessionId, text: '' })
    }
    window.addEventListener(COMPOSER_DRAFTS_DELETED_EVENT, clear)
    return () => window.removeEventListener(COMPOSER_DRAFTS_DELETED_EVENT, clear)
  }, [sessionId])

  useEffect(() => {
    const reload = (event: Event): void => {
      const detail = (event as CustomEvent<{ sessionId?: string }>).detail
      if (!sessionId || detail?.sessionId !== sessionId || isDeletedComposerDraft(sessionId)) return
      edits.current.set(sessionId, (edits.current.get(sessionId) ?? 0) + 1)
      const persisted = readComposerDraft(storage, sessionId)
      setDraft({ sessionId, text: persisted })
    }
    const recover = (event: Event): void => {
      if (!sessionId || (event as CustomEvent<string>).detail !== sessionId) return
      const text = recoveredComposerText(sessionId)
      if (text !== undefined) setDraft({ sessionId, text })
    }
    window.addEventListener(COMPOSER_DRAFT_DELIVERED_EVENT, reload)
    window.addEventListener(COMPOSER_SEND_RECOVERED_EVENT, recover)
    return () => {
      window.removeEventListener(COMPOSER_DRAFT_DELIVERED_EVENT, reload)
      window.removeEventListener(COMPOSER_SEND_RECOVERED_EVENT, recover)
    }
  }, [sessionId, storage])

  const setText = useCallback<Dispatch<SetStateAction<string>>>((action) => {
    if (sessionId) {
      edits.current.set(sessionId, (edits.current.get(sessionId) ?? 0) + 1)
      cancelPendingComposerRecovery(sessionId)
      forgetRecoveredText(sessionId)
    }
    setDraft((current) => {
      const base = current.sessionId === sessionId
        ? current.text
        : readComposerDraft(storage, sessionId)
      const next = sessionId && isDeletedComposerDraft(sessionId) ? '' : typeof action === 'function' ? action(base) : action
      writeComposerDraft(storage, sessionId, next)
      return { sessionId, text: next }
    })
  }, [sessionId, storage])

  const clearSubmitted = useCallback((submitted: string) => {
    // An IPC receipt belongs to the submitted version, not to edits made
    // while waiting. Clearing that version must not cancel later recovery.
    if (sessionId && edits.current.get(sessionId) !== revision) return
    if (draftText(storage, sessionId) === submitted) {
      forgetRecoveredText(sessionId)
      writeComposerDraft(storage, sessionId, '')
    }
    setDraft(current => current.sessionId === sessionId && current.text === submitted
      ? { sessionId, text: '' } : current)
  }, [sessionId, storage, revision])

  return [text, setText, clearSubmitted]
}

function browserStorage(): Storage | undefined {
  try {
    return window.localStorage
  } catch {
    return undefined
  }
}
