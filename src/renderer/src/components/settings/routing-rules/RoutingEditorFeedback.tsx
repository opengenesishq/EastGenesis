import { useRoutingReport } from './routing-report'
import { useT } from '../../../i18n'
import { EGButton } from '../../../design-system'
import type { RoutingDiagnostic } from '../../../../../shared/routing-policy-types'
import type { RoutingRuleEditorShellProps } from './routing-editor-props'

export function EditorDiagnostics({ diagnostics }: { diagnostics: readonly RoutingDiagnostic[] }): React.JSX.Element {
  const { diagnostic } = useRoutingReport()
  return <div className="rr-editor-diagnostics">{diagnostics.map((item, index) => <p key={`${item.code}:${item.path}:${index}`}
    className={`rr-editor-${item.severity}`} role={item.severity === 'error' ? 'alert' : 'status'} data-routing-editor-diagnostic={item.code}>{diagnostic(item)}</p>)}</div>
}
export function InvalidRead({ busy, onReread }: Pick<RoutingRuleEditorShellProps, 'busy' | 'onReread'>): React.JSX.Element {
  const t = useT()
  return <div role="alert" className="rr-editor-error" data-routing-invalid-read>
    <p>{t('rrReadFailedDraft')}</p>
    <EGButton variant="secondary" size="sm" type="button" data-routing-editor-reread disabled={Boolean(busy)} onClick={onReread}>{t('rrReloadRules')}</EGButton>
  </div>
}
export default function SaveFeedback(props: RoutingRuleEditorShellProps): React.JSX.Element | null {
  const t = useT()
  const { lastSave, dirty, busy, onReviewConflict } = props
  if (!lastSave) return null
  switch (lastSave.status) {
    case 'saved': return <p role="status">{t('rrSaved')}{dirty ? t('rrEditedSince') : ''}</p>
    case 'conflict': return <div role="alert" className="rr-editor-error">
      <p>{t('rrChanged')}</p>
      <EGButton variant="secondary" size="sm" type="button" data-routing-editor-review-conflict disabled={Boolean(busy)} onClick={onReviewConflict}>{t('rrReviewChanges')}</EGButton>
    </div>
    case 'invalid': return <div role="alert" className="rr-editor-error"><p>{t('rrNotSaved')}</p><EditorDiagnostics diagnostics={lastSave.diagnostics} /></div>
    case 'storage_error': return <StorageFeedback {...props} result={lastSave} />
  }
}
function StorageFeedback({ result, busy, onReread }: Pick<RoutingRuleEditorShellProps, 'busy' | 'onReread'> & {
  result: Extract<NonNullable<RoutingRuleEditorShellProps['lastSave']>, { status: 'storage_error' }>
}): React.JSX.Element {
  const t = useT()
  return <div role="alert" className="rr-editor-error" data-routing-storage-error={result.commitState}>
    <p>{storageMessage(result.commitState, t)}</p>
    {result.commitState === 'unknown' && <EGButton variant="secondary" size="sm" type="button" data-routing-editor-reread disabled={Boolean(busy)} onClick={onReread}>{t('rrVerifySave')}</EGButton>}
    <EditorDiagnostics diagnostics={result.diagnostics} />
  </div>
}
function storageMessage(state: 'not_attempted' | 'not_committed' | 'unknown', t: ReturnType<typeof useT>): string {
  switch (state) {
    case 'not_attempted': return t('rrNotStarted')
    case 'not_committed': return t('rrNotCommitted')
    case 'unknown': return t('rrUnknownCommit')
  }
}
