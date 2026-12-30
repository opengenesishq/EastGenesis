import { useLayoutEffect, useRef, useState } from 'react'
import { EGButton } from '../../design-system'
import { useStore } from '../../store'
import { inspectLegacyWelcomeFork } from '../../store/welcome-draft'
import { WELCOME_DRAFT_STORAGE_KEY } from '../../store/welcome-draft-persistence'
import { COMPOSER_DRAFTS_DELETED_EVENT } from '../../store/composer-draft-persistence'

/** The original text is never copied into an input, attached to a task or sent to a provider. */
export function WelcomeLegacyDraftNotice({ zh }: { zh: boolean }) {
  const history = useStore(state => state.history)
  const version = useStore(state => state.welcomeDraft.draftVersion)
  const [text, setText] = useState<string>()
  const [blocked, setBlocked] = useState(false)
  const generation = useRef(0)
  const close = (): void => {
    generation.current++
    setText(undefined)
    setBlocked(false)
  }
  useLayoutEffect(() => {
    close()
    const changed = (event: StorageEvent): void => {
      if (!event.key || event.key === WELCOME_DRAFT_STORAGE_KEY) close()
    }
    window.addEventListener('storage', changed)
    window.addEventListener(COMPOSER_DRAFTS_DELETED_EVENT, close)
    return () => {
      generation.current++
      window.removeEventListener('storage', changed)
      window.removeEventListener(COMPOSER_DRAFTS_DELETED_EVENT, close)
    }
  }, [history, version])
  const reveal = async (): Promise<void> => {
    const request = ++generation.current
    let content: string | undefined
    try {
      const fresh = await window.agentDesk.listHistory()
      if (request !== generation.current || useStore.getState().history !== history) return
      content = inspectLegacyWelcomeFork(history, fresh)
    } catch { /* Do not reveal on a stale or unavailable history projection. */ }
    if (request !== generation.current) return
    setBlocked(content === undefined)
    setText(content)
  }
  const available = inspectLegacyWelcomeFork(history, history) !== undefined
  return (
    <div className="welcome-fork-source" style={{ whiteSpace: 'normal' }} data-welcome-pending-draft>
      <span role="status">{blocked ? zh
        ? '来源记录已变更或暂时无法核实，仍保留本机草稿。'
        : 'Source records changed or cannot be checked. The draft is still saved locally.'
        : zh ? '一份旧分叉草稿无法确认归属，已单独保存在本机。'
          : 'An older fork draft has no verified owner. It is saved separately on this device.'}</span>
      {available && <EGButton type="button" variant="text" size="sm" data-welcome-pending-toggle
        aria-expanded={text !== undefined} onClick={() => text === undefined ? void reveal() : close()}>
        {text === undefined ? zh ? '只读查看' : 'View read-only' : zh ? '收起' : 'Hide'}
      </EGButton>}
      {available && text !== undefined && <div role="region" aria-label={zh ? '旧草稿原文' : 'Original draft'}
        tabIndex={0} data-welcome-pending-text style={{
          maxHeight: 'min(22vh, 160px)', overflow: 'auto', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere',
          userSelect: 'text', color: 'var(--text)'
        }}>{text}</div>}
    </div>
  )
}
