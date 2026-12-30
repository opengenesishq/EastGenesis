import { useT } from '../../../i18n'
import { EGButton, EGSelect } from '../../../design-system'
import type { RoutingRuleEditorShellProps } from './routing-editor-props'
import { editorLocked, saveBlocked } from './routing-editor-state'
import SaveFeedback, { EditorDiagnostics, InvalidRead } from './RoutingEditorFeedback'
import LegacyReview from './RoutingLegacyReview'
import { ROUTING_RULE_TEMPLATES, type RoutingRuleTemplateId } from './routing-rule-templates'
import './routing-rule-editor-shell.css'
export type { RoutingRuleEditorShellProps } from './routing-editor-props'

/** Presentation only. A future controller owns reads, persistence, CAS and conflict handling. */
export default function RoutingRuleEditorShell(props: RoutingRuleEditorShellProps): React.JSX.Element {
  const t = useT()
  const { read, busy } = props, locked = editorLocked(props)
  return <section className="rr-editor" data-routing-editor aria-busy={Boolean(busy)}>
    <header><h2>{t('rrTitle')}</h2><p>{t('rrIntro')}</p></header>
    <p className="rr-editor-scope">{t('rrScopeIntro')}</p>
    {read.mode === 'invalid_v1' && <InvalidRead {...props} />}
    <div className="rr-editor-layout">
      <RuleList {...props} />
      <fieldset className="rr-editor-detail" data-routing-editor-detail disabled={locked}><legend className="rr-editor-sr-only">{t('rrSelectedRule')}</legend>
        {props.editor ?? <p>{t('rrSelectRule')}</p>}
      </fieldset>
    </div>
    {read.mode === 'legacy_active' && read.legacyCount > 0 && <LegacyReview {...props} read={read} />}
    <EditorDiagnostics diagnostics={props.diagnostics ?? read.diagnostics} />
    <SaveFeedback {...props} />
    {props.previewContext}
    <EditorFooter {...props} />
    {props.preview}
  </section>
}
function RuleList(props: RoutingRuleEditorShellProps): React.JSX.Element {
  const t = useT()
  const locked = editorLocked(props)
  return <nav aria-label={t('rrListLabel')} className="rr-rule-list">
    <label className="rr-template-picker">{t('rrFromTemplate')}
      <EGSelect native data-routing-editor-template aria-label={t('rrTemplateLabel')} defaultValue="" disabled={locked}
        onChange={(event) => {
          const template = event.currentTarget.value as RoutingRuleTemplateId
          if (!locked && ROUTING_RULE_TEMPLATES.some(item => item.id === template)) props.onAddRule(template)
          event.currentTarget.value = ''
        }}>
        <option value="">{t('rrSelectTemplate')}</option>
        {ROUTING_RULE_TEMPLATES.map(template => <option key={template.id} value={template.id}>{t(template.label)} · {t(template.description)}</option>)}
      </EGSelect>
      <small>{t('rrTemplateHelp')}</small>
    </label>
    <EGButton variant="secondary" size="sm" type="button" data-routing-editor-add disabled={locked} onClick={() => { if (!locked) props.onAddRule() }}>{t('rrAddRule')}</EGButton>
    {props.draft.rules.map((rule) => <EGButton bare type="button" key={rule.id} data-routing-editor-rule={rule.id}
      aria-current={props.selectedRuleId === rule.id ? 'true' : undefined} disabled={Boolean(props.busy)} onClick={() => props.onSelectRule(rule.id)}>
      <strong>{rule.name || t('rrUntitled')}</strong><span>{t('rrGlobal')} · {rule.enabled ? t('rrEnabled') : t('rrDisabled')}</span>
    </EGButton>)}
    {!props.draft.rules.length && <p>{t('rrNoRules')}</p>}
  </nav>
}
function EditorFooter(props: RoutingRuleEditorShellProps): React.JSX.Element {
  const t = useT()
  const locked = editorLocked(props), blocked = saveBlocked(props)
  return <footer className="rr-editor-footer">
    <p>{props.dirty ? t('rrDirty') : t('rrClean')}</p>
    <p>{t('rrExistingRuns')}</p>
    <div className="rr-editor-actions">
      <EGButton variant="secondary" size="sm" type="button" data-routing-editor-preview disabled={locked} onClick={() => { if (!locked) props.onPreview() }}>{t('rrPreview')}</EGButton>
      <EGButton variant="secondary" size="sm" type="button" data-routing-editor-save disabled={blocked} onClick={() => { if (!blocked) props.onSave() }}>{props.busy === 'saving' ? t('rrSaving') : t('rrSave')}</EGButton>
      {props.selectedRuleId && <EGButton variant="secondary" size="sm" type="button" data-routing-editor-remove disabled={locked}
        onClick={() => { if (!locked && props.selectedRuleId) props.onRemoveRule(props.selectedRuleId) }}>{t('rrRemoveRule')}</EGButton>}
    </div>
    <p>{t('rrPreviewHelp')}</p>
  </footer>
}
