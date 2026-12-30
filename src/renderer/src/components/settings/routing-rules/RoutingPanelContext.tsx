import { useT } from '../../../i18n'
import { EGSelect, EGTextarea } from '../../../design-system'
import { useId } from 'react'
import type { RoutingPreviewContext } from '../../../../../shared/routing-policy-types'

export default function RoutingPanelContext({ context, active, defaultLineId, disabled, onChange }: {
  context?: RoutingPreviewContext
  active?: { id: string; title: string }
  defaultLineId: string
  disabled: boolean
  onChange(context: RoutingPreviewContext): void
}): React.JSX.Element {
  const t = useT()
  const id = useId()
  const missingSession = context?.kind === 'session' && context.sessionId !== active?.id
  return <fieldset className="rr-panel-context" data-routing-preview-context disabled={disabled}>
    <legend>{t('rrPreviewTask')}</legend>
    <label htmlFor={`${id}-scope`}>{t('rrSource')}<EGSelect native id={`${id}-scope`} data-routing-preview-kind value={context?.kind ?? 'new_task'}
      onChange={(event) => {
        const prompt = context?.prompt ?? ''
        if (event.target.value === 'session' && active) onChange({ kind: 'session', sessionId: active.id, prompt })
        else onChange({ kind: 'new_task', businessLineId: defaultLineId, prompt, routingIntent: { kind: 'global' } })
      }}>
      <option value="new_task">{t('rrNewTask')}</option>
      <option value="session" disabled={!active}>{t('rrCurrent')}{active?.title ? ` · ${active.title}` : ''}</option>
    </EGSelect></label>
    {missingSession && <p role="alert">{t('rrOriginalGone')}</p>}
    <label htmlFor={`${id}-prompt`}>{t('rrPrompt')}<EGTextarea id={`${id}-prompt`} data-routing-preview-prompt rows={3} value={context?.prompt ?? ''}
      onChange={(event) => {
        if (context) onChange({ ...context, prompt: event.target.value })
      }} /></label>
  </fieldset>
}
