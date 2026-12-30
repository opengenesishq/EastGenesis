import { EGButton } from '../design-system'
import { EGDialogHeader } from '../design-system/components/DialogHeader'
import './desktop-action-surfaces.css'
import { useEffect, useId, useMemo, useState } from 'react'
import { useFocusTrap } from '../hooks/use-focus-trap'
import { useStore } from '../store'
import { useT } from '../i18n'
import type { CheckpointRestoreMode, CheckpointRestoreResult } from '../../../shared/types'

function previewLabel(preview: CheckpointRestoreResult, zh: boolean): string {
  const parts: string[] = []
  if (preview.mode === 'code' || preview.mode === 'both') {
    const files = preview.filesChanged?.length ?? preview.code?.filesChanged?.length ?? 0
    const lines = `+${preview.insertions ?? preview.code?.insertions ?? 0}/-${preview.deletions ?? preview.code?.deletions ?? 0}`
    parts.push(zh ? `将恢复 ${files} 个文件 · ${lines} 行` : `Restore ${files} ${files === 1 ? 'file' : 'files'} · ${lines} lines`)
  }
  if (preview.mode === 'chat' || preview.mode === 'both') {
    const count = preview.chatRemovedEntries ?? preview.chat?.removedEntries ?? 0
    parts.push(zh ? `将移除 ${count} 条对话事件` : `Remove ${count} chat ${count === 1 ? 'event' : 'events'}`)
  }
  return parts.join(' · ')
}

export default function RewindPanel(): React.JSX.Element | null {
  const t = useT()
  const zh = useStore((s) => s.settings.language === 'zh')
  const activeId = useStore((s) => s.activeId)
  const { open, messageId, sourceText } = useStore((s) => s.rewindPanel)
  const close = useStore((s) => s.closeRewindPanel)
  const restoreCheckpoint = useStore((s) => s.restoreCheckpoint)
  const [mode, setMode] = useState<CheckpointRestoreMode>('code')
  const [preview, setPreview] = useState<CheckpointRestoreResult | null>(null)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const [panel, setPanel] = useState<HTMLElement | null>(null)
  const titleId = useId()
  useFocusTrap(panel, open, close)

  useEffect(() => {
    if (!open || !activeId || !messageId) return
    let cancelled = false
    setPreview(null)
    setStatus('')
    setBusy(true)
    void restoreCheckpoint(messageId, mode, true).then((res) => {
      if (cancelled) return
      setPreview(res ?? null)
      setBusy(false)
    }).catch(error => {
      if (cancelled) return
      setStatus(error instanceof Error ? error.message : String(error))
      setBusy(false)
    })
    return () => {
      cancelled = true
    }
  }, [open, activeId, messageId, mode, restoreCheckpoint])

  const files = useMemo(() => preview?.filesChanged ?? preview?.code?.filesChanged ?? [], [preview])

  if (!open) return null

  const apply = async (): Promise<void> => {
    if (!activeId || !messageId || !preview?.previewToken || busy) return
    setBusy(true)
    let res: CheckpointRestoreResult | undefined
    try {
      res = await restoreCheckpoint(messageId, mode, false, preview.previewToken)
    } catch (error) {
      setStatus(error instanceof Error ? error.message : String(error))
      return
    } finally {
      setBusy(false)
      setPreview(null)
    }
    if (!res || res.error || !res.applied) {
      setStatus(res?.error || t('messageRevisionUnavailable'))
      return
    }
    const n = res.filesChanged?.length ?? res.code?.filesChanged?.length ?? 0
    const chatRemoved = res.chatRemovedEntries ?? res.chat?.removedEntries ?? 0
    const lines = `+${res.insertions ?? res.code?.insertions ?? 0}/-${res.deletions ?? res.code?.deletions ?? 0}`
    setStatus(
      [
        n > 0 && (zh ? `已回退 ${n} 个文件 (${lines})` : `Restored ${n} ${n === 1 ? 'file' : 'files'} (${lines})`),
        chatRemoved > 0 && (zh ? `已回退 ${chatRemoved} 条对话事件` : `Removed ${chatRemoved} chat ${chatRemoved === 1 ? 'event' : 'events'}`),
        res.note
      ].filter(Boolean).join(' · ') || (zh ? '无需回退' : 'Nothing to rewind')
    )
    window.setTimeout(close, 1200)
  }

  return (
    <div className="modal-backdrop eg-dialog-backdrop" onMouseDown={close}>
      <section ref={setPanel} role="dialog" aria-modal="true" aria-labelledby={titleId}
        className="modal rewind-panel eg-dialog-frame no-drag" onMouseDown={(e) => e.stopPropagation()}>
        <EGDialogHeader className="rewind-panel-head" titleId={titleId} title={t('rewindPanelTitle')}
          closeLabel={t('close')} onClose={close} />
        <div className="eg-dialog__body">
          <p className="rewind-panel-sub">{t('rewindPanelSub')}</p>
          <div className="rewind-mode-row" role="group" aria-label={t('rewindMode')}>
            <EGButton variant="text" size="sm" aria-pressed={mode === 'code'} className={`rewind-mode ${mode === 'code' ? 'active' : ''}`} onClick={() => setMode('code')}>
              {t('rewindCode')}
            </EGButton>
            <EGButton variant="text" size="sm" aria-pressed={mode === 'chat'} className={`rewind-mode ${mode === 'chat' ? 'active' : ''}`} onClick={() => setMode('chat')}>
              {t('rewindChat')}
            </EGButton>
            <EGButton variant="text" size="sm" aria-pressed={mode === 'both'} className={`rewind-mode ${mode === 'both' ? 'active' : ''}`} onClick={() => setMode('both')}>
              {t('rewindBoth')}
            </EGButton>
          </div>

          {sourceText && <div className="rewind-source">{sourceText}</div>}

          {!messageId ? (
            <div className="notice notice-info">{t('noCheckpointAvailable')}</div>
          ) : busy && !preview ? (
            <div className="rewind-panel-loading">
              <span className="spinner" />
              {t('rewindPreviewing')}
            </div>
          ) : preview?.error ? (
            <div className="notice notice-error">{preview.error}</div>
          ) : preview && !preview.canRewind ? (
            <div className="notice notice-info">{t('nothingToRewind')}</div>
          ) : preview ? (
            <>
              <div className="rewind-summary">{previewLabel(preview, zh)}</div>
              {preview.note && <div className="notice notice-info">{preview.note}</div>}
              <div className="rewind-file-list">
                {files.slice(0, 24).map((file) => (
                  <div key={file} className="rewind-file-row" title={file}>
                    {file}
                  </div>
                ))}
                {files.length > 24 && (
                  <div className="rewind-file-row muted">{t('moreFiles', { n: files.length - 24 })}</div>
                )}
              </div>
            </>
          ) : null}

          {status && (
            <div className={`notice ${status.includes('失败') ? 'notice-error' : 'notice-info'}`}>{status}</div>
          )}
        </div>
        <footer className="modal-actions eg-dialog__foot">
          <EGButton variant="ghost" className="btn btn-ghost" onClick={close}>
            {t('cancel')}
          </EGButton>
          <EGButton variant="danger"
            className="btn btn-danger"
            disabled={busy || !preview?.canRewind || !preview.previewToken || Boolean(preview.error)}
            onClick={() => void apply()}
          >
            {busy ? t('rewindApplying') : t(mode === 'code' ? 'rewindApplyCode' : mode === 'chat' ? 'rewindApplyChat' : 'rewindApplyBoth')}
          </EGButton>
        </footer>
      </section>
    </div>
  )
}
