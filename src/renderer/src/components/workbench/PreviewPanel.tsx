import { PanelClose, PanelHeader, PanelRefresh } from './PanelHeader'
import { EGButton, EGTextarea } from '../../design-system'
import './file-workspace-controls.css'
import { useEffect, useState } from 'react'
import { useT } from '../../i18n'
import { useStore } from '../../store'
import PreviewRenderer from './PreviewRenderer'
import type { OfficePreviewUnit } from './officePreviewUtils'
import { buildPreviewAgentPrompt, getPreviewAgentPromptSource, previewAnnotationLabel } from './previewPrompt'
import { canSendToSession, isSessionBusy } from './session-send-availability'

export default function PreviewPanel(): React.JSX.Element {
  const t = useT()
  const activeId = useStore((s) => s.activeId)
  const {
    preview,
    previewAnnotations,
    previewError,
    previewLoading,
    previewPath,
    previewVisual,
    previewVisualError,
    previewVisualLoading
  } = useStore((s) => s.workbench)
  const sessionStatus = useStore((s) => activeId ? s.sessions[activeId]?.meta.status : undefined)
  const refresh = useStore((s) => s.refreshPreviewPanel)
  const close = useStore((s) => s.closePreviewPanel)
  const sendMessage = useStore((s) => s.sendMessage)
  const saveAnnotation = useStore((s) => s.savePreviewAnnotation)
  const [note, setNote] = useState('')
  const [sendState, setSendState] = useState<'idle' | 'sent' | 'error'>('idle')
  const [sendError, setSendError] = useState('')
  const [sendScope, setSendScope] = useState<'document' | 'unit'>('document')
  const [officeUnit, setOfficeUnit] = useState<OfficePreviewUnit | null>(null)
  const promptSource = getPreviewAgentPromptSource(previewPath, preview, previewError)
  const sessionBusy = isSessionBusy(sessionStatus)
  const canSendPreview = canSendToSession(activeId, sessionStatus, Boolean(promptSource))
  const canSendCurrentUnit = Boolean(canSendPreview && preview?.type === 'office' && officeUnit)
  // Opening the panel already requests this file. Mounting must not replay
  // the last path in another workspace (or read it twice in StrictMode).
  const current = (): boolean => {
    const state = useStore.getState()
    return Boolean(activeId && state.activeId === activeId && !state.showNewSession &&
      state.workbench.previewPath === previewPath && state.workbench.preview === preview)
  }
  useEffect(() => {
    setSendState('idle')
    setSendError('')
  }, [previewPath, preview, previewError])
  useEffect(() => {
    setNote('')
    setOfficeUnit(null)
  }, [activeId, previewPath])
  const saveNote = async (): Promise<void> => {
    if (!current()) return
    const locator =
      preview?.type === 'office' && officeUnit
        ? {
            page: officeUnit.position,
            quote: officeUnit.quote || undefined,
            selector: `office:${officeUnit.kind}:${officeUnit.position}:${officeUnit.title}`
          }
        : undefined
    await saveAnnotation(note, locator)
    if (current() && !useStore.getState().workbench.previewError) setNote(value => value === note ? '' : value)
  }

  const sendPreviewToAgent = async (
    annotations = previewAnnotations,
    currentUnit?: OfficePreviewUnit
  ): Promise<void> => {
    if (!promptSource || !activeId || !current()) return
    setSendState('idle')
    setSendError('')
    setSendScope(currentUnit ? 'unit' : 'document')
    try {
      await sendMessage(
        buildPreviewAgentPrompt(previewPath, promptSource, annotations, {
          currentUnit
        }), activeId
      )
      if (current()) setSendState('sent')
    } catch (err) {
      if (!current()) return
      setSendState('error')
      setSendError(err instanceof Error ? err.message : String(err))
    }
  }

  return (
    <div
      className="preview-panel"
      data-preview-agent-sendable={canSendPreview ? 1 : 0}
      data-preview-agent-source-type={promptSource?.type ?? ''}
      data-preview-agent-source-mode={promptSource?.mode ?? ''}
      data-preview-agent-busy={Number(sessionBusy)}
      data-preview-annotations={previewAnnotations.length}
      data-preview-current-unit={officeUnit?.position ?? ''}
      data-preview-current-unit-kind={officeUnit?.kind ?? ''}
      data-preview-current-unit-title={officeUnit?.title ?? ''}
      data-preview-current-unit-total={officeUnit?.total ?? ''}
      data-preview-send-scope={sendScope}
      data-preview-send-state={sendState}
    >
      <PanelHeader title={t('previewPanelTitle')} subtitle={previewPath ?? ''}>
        <PanelRefresh label={t('refresh')} loading={previewLoading} loadingLabel={t('loadingDiff')}
          disabled={!previewPath} onClick={() => void refresh()} />
        <EGButton variant="ghost" size="sm"
          className="btn btn-ghost btn-sm"
          data-preview-send-document="1"
          disabled={!canSendPreview}
          onClick={() => void sendPreviewToAgent()}
        >
          {t('sendToAgent')}
        </EGButton>
        {preview?.type === 'office' && (
          <EGButton variant="ghost" size="sm"
            className="btn btn-ghost btn-sm"
            data-preview-send-current-unit="1"
            disabled={!canSendCurrentUnit}
            onClick={() => {
              if (!officeUnit) return
              const annotations = previewAnnotations.filter(
                (item) => !item.locator?.page || item.locator.page === officeUnit.position
              )
              void sendPreviewToAgent(annotations, officeUnit)
            }}
          >
            {t('sendCurrentPreviewUnit')}
          </EGButton>
        )}
        <PanelClose label={t('close')} onClick={close} />
      </PanelHeader>

      {previewError && <div className="notice notice-error workspace-diff-notice">{previewError}</div>}
      {sendState === 'sent' && <div className="notice notice-info workspace-diff-notice">{t('previewSentToAgent')}</div>}
      {sendState === 'error' && (
        <div className="notice notice-error workspace-diff-notice">
          {t('previewSendFailed')}
          {sendError ? `: ${sendError}` : ''}
        </div>
      )}
      {previewLoading && !preview ? (
        <div className="workspace-diff-empty">{t('previewLoading')}</div>
      ) : preview ? (
        <div className="preview-panel-body">
          <PreviewRenderer
            className="preview-panel-renderer"
            displayedPath={previewPath ?? undefined}
            officeLabels={{
              fidelity: t('previewVisualFidelity'),
              loading: t('previewVisualLoading'),
              modeLabel: t('previewOfficeModeLabel'),
              nextUnit: t('previewNextUnit'),
              previousUnit: t('previewPreviousUnit'),
              structure: t('previewStructureMode'),
              thumbnailFidelity: t('previewThumbnailFidelity'),
              unitSelector: t('previewUnitSelector'),
              unavailable: t('previewVisualUnavailable'),
              visual: t('previewVisualMode')
            }}
            officeVisual={previewVisual}
            officeVisualError={previewVisualError}
            officeVisualLoading={previewVisualLoading}
            onOfficeUnitChange={setOfficeUnit}
            preview={{ ...preview }}
          />
          <aside className="browser-annotations preview-annotations">
            <div className="browser-annotation-editor">
              <EGTextarea
                className="input browser-note"
                aria-label={t('previewAnnotationPlaceholder')}
                value={note}
                placeholder={t('previewAnnotationPlaceholder')}
                onChange={(e) => setNote(e.target.value)}
              />
              <div className="browser-annotation-actions">
                <EGButton variant="primary" size="sm" className="btn btn-primary btn-sm" disabled={!note.trim()} onClick={() => void saveNote()}>
                  {t('browserCapture')}
                </EGButton>
              </div>
            </div>
            <div className="browser-annotation-list">
              {previewAnnotations.length === 0 ? (
                <div className="workspace-diff-empty">{t('previewNoAnnotations')}</div>
              ) : (
                previewAnnotations.map((item) => (
                  <div key={item.id} className="browser-annotation-item" title={item.path}>
                    <div className="browser-annotation-note">{previewAnnotationLabel(item.note)}</div>
                    <div className="browser-annotation-url">{item.path}</div>
                    <EGButton variant="ghost" size="sm"
                      className="btn btn-ghost btn-sm browser-annotation-send"
                      disabled={!canSendPreview}
                      onClick={() => void sendPreviewToAgent([item])}
                    >
                      {t('sendToAgent')}
                    </EGButton>
                  </div>
                ))
              )}
            </div>
          </aside>
        </div>
      ) : (
        <div className="workspace-diff-empty">{t('previewEmpty')}</div>
      )}
    </div>
  )
}
