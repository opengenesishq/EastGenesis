import { useRoutingReport } from './routing-rules/routing-report'
import { useT } from '../../i18n'
import { DisclosureSummary } from '../DisclosureSummary'
import { EGButton } from '../../design-system'
import { useEffect, useRef, useState } from 'react'
import { useStore } from '../../store'
import type { RoutingRuleApi } from '../../../../shared/routing-policy-types'
import { ROUTING_RULE_LIMITS } from '../../../../shared/routing-policy-parser'
import RoutingRuleEditorShell from './routing-rules/RoutingRuleEditorShell'
import RoutingRuleForm from './routing-rules/RoutingRuleForm'
import { createRoutingControllerRunner } from './routing-rules/routing-controller-runner'
import type { RoutingControllerState } from './routing-rules/routing-controller-types'
import { createRoutingControllerState, routingOutcomeUnknown } from './routing-rules/routing-controller-state'
import { initialRoutingPreviewContext, resolvePanelLegacy, reviewedPanelDraft } from './routing-rules/routing-panel-state'
import RoutingPanelContext from './routing-rules/RoutingPanelContext'
import RoutingPanelComparison from './routing-rules/RoutingPanelComparison'
import RoutingPreviewRuleSources from './routing-rules/RoutingPreviewRuleSources'
import RoutingPreviewExplanation from './routing-rules/RoutingPreviewExplanation'
import { routingProviderOptions } from './routing-rules/routing-provider-options'
import { createRoutingRuleDraft } from './routing-rules/routing-rule-templates'
import './routing-rules/routing-panel.css'

export default function RoutingRulesPanel(): React.JSX.Element {
  const t = useT()
  const language = useStore((s) => s.settings.language)
  const { message } = useRoutingReport()
  const providers = useStore((s) => s.providers)
  const activeId = useStore((s) => s.activeId)
  const activeSession = useStore((s) => activeId ? s.sessions[activeId] : undefined)
  const active = activeSession?.meta
  const activePrompt = [...(activeSession?.items ?? [])].reverse().find((item) => item.kind === 'user')
  // Routing is a single conversation-wide policy in the simplified assistant
  // projection. Keep the legacy identity in preview requests for compatibility
  // without exposing a custom business-line picker in settings.
  const businessLineId = 'assistant'
  const [state, setState] = useState<RoutingControllerState>(() => ({ ...createRoutingControllerState(),
    context: initialRoutingPreviewContext(active?.id, businessLineId, activePrompt?.kind === 'user' ? activePrompt.text : '') }))
  const retained = useRef(state)
  const runnerRef = useRef<ReturnType<typeof createRoutingControllerRunner> | null>(null)
  const [reviewOpen, setReviewOpen] = useState(false)
  useEffect(() => {
    const api: RoutingRuleApi = {
      getRoutingRuleSet: () => window.agentDesk.getRoutingRuleSet(),
      previewRoutingRuleSet: (input) => window.agentDesk.previewRoutingRuleSet(input),
      saveRoutingRuleSet: (input) => window.agentDesk.saveRoutingRuleSet(input)
    }
    const runner = createRoutingControllerRunner({ api, initialState: retained.current, onStateChange: setState })
    runnerRef.current = runner
    setState(runner.getSnapshot())
    void runner.read()
    return () => {
      retained.current = runner.dispose()
      runnerRef.current = null
    }
  }, [])
  const reread = (): void => { setReviewOpen(true); void runnerRef.current?.read() }
  const read = state.read
  const draft = state.draft
  if (!read || !draft) return <RoutingPanelReadState state={state} onReread={reread} />
  const lines: never[] = []
  const providerOptions = routingProviderOptions(providers, language)
  const providerName = (id: string): string => providers.find((provider) => provider.id === id)?.name ?? id
  const lineName = (_id: string): string => t('rrGlobal')
  const selected = draft.rules.find((rule) => rule.id === state.selectedRuleId) ?? draft.rules[0]
  const limits = ROUTING_RULE_LIMITS
  const edit = selected ? <RoutingRuleForm draft={selected} providers={providerOptions} businessLines={lines} limits={limits} diagnostics={state.preview?.diagnostics}
    onChange={(next) => runnerRef.current?.editDraft({ ...draft, rules: draft.rules.map((rule) => rule.id === next.id ? next : rule) })} /> : undefined
  const locked = Boolean(state.pending) || routingOutcomeUnknown(state) || read.mode === 'invalid_v1'
  const reviewed = (): void => {
    const result = reviewedPanelDraft(state, t)
    if (result.resolution) { runnerRef.current?.resolveComparison(result.resolution); setReviewOpen(false) }
  }
  return <div className="rr-editor" data-routing-panel>
    {state.error && <div className="rr-panel-error" role="alert" data-routing-panel-error={state.error.kind}>
      <p>{state.error.kind === 'save_outcome_unknown' ? t('rrUnknownSave') : message(state.error.message)}</p>
      <EGButton variant="secondary" size="sm" type="button" disabled={Boolean(state.pending)} onClick={reread}>{t('rrReloadRules')}</EGButton>
    </div>}
    {state.comparison && (reviewOpen || state.comparison.kind !== 'conflict') && <RoutingPanelComparison state={state} providerName={providerName} lineName={lineName}
      onAdopt={() => { runnerRef.current?.resolveComparison({ kind: 'adopt_latest' }); setReviewOpen(false) }} onKeepDraft={reviewed} onReread={reread} />}
    <RoutingRuleEditorShell read={read} draft={draft} selectedRuleId={selected?.id ?? null} businessLines={lines} dirty={state.dirty}
    busy={state.pending?.kind === 'save' ? 'saving' : state.pending?.kind === 'preview' ? 'previewing' : state.pending?.kind === 'read' ? 'loading' : undefined}
    migration={state.migration} lastSave={state.lastSave} diagnostics={state.preview?.diagnostics} editor={edit}
    previewContext={<details className="rr-preview-context" data-routing-preview-context><DisclosureSummary>{t('rrPreviewOptional')}</DisclosureSummary>
      <p>{t('rrPreviewIntro')}</p>
      <RoutingPanelContext context={state.context} active={active} defaultLineId={businessLineId} disabled={locked || Boolean(state.comparison)}
        onChange={(context) => runnerRef.current?.setContext(context)} />
    </details>}
    preview={state.preview && <section data-routing-panel-preview>
      <p role="status">{state.preview.status === 'ready' && state.preview.initialTarget
        ? t('rrInitialTarget', { provider: providerName(state.preview.initialTarget.providerId), model: state.preview.initialTarget.model }) : t('rrBlocked')}</p>
      <RoutingPreviewRuleSources preview={state.preview} rules={draft.rules} />
      <RoutingPreviewExplanation preview={state.preview} providerName={providerName} />
    </section>}
    onSelectRule={(id) => runnerRef.current?.selectRule(id)}
    onAddRule={(template) => {
      const rule = createRoutingRuleDraft(draft.rules, template, language)
      runnerRef.current?.editDraft({ ...draft, rules: [...draft.rules, rule] })
      runnerRef.current?.selectRule(rule.id)
    }}
    onRemoveRule={(id) => runnerRef.current?.editDraft({ ...draft, rules: draft.rules.filter((rule) => rule.id !== id) })}
    onResolveLegacy={(resolution) => { const migration = resolvePanelLegacy(state, resolution); if (migration) runnerRef.current?.editMigration(migration) }}
    onPreview={() => void runnerRef.current?.preview()} onSave={() => void runnerRef.current?.save()} onReviewConflict={() => setReviewOpen(true)} onReread={reread} />
  </div>
}

function RoutingPanelReadState({ state, onReread }: { state: RoutingControllerState; onReread(): void }): React.JSX.Element {
  const t = useT()
  const report = useRoutingReport()
  const problem = state.read?.mode === 'invalid_v1' ? state.read.diagnostics[0] : undefined
  const message = state.error ? report.message(state.error.message) : problem ? report.diagnostic(problem)
    : state.read?.mode === 'invalid_v1' ? t('rrUnreadable') : undefined
  return <section className="settings-section" data-routing-panel-state><h3 className="settings-h3">{t('rrTitle')}</h3>
    {message ? <><p className="settings-hint" role="alert">{message}</p><EGButton variant="ghost" size="sm" type="button" className="btn btn-ghost btn-sm" disabled={Boolean(state.pending)} onClick={onReread}>{t('rrReloadRules')}</EGButton></> : <p className="settings-hint">{t('rrLoading')}</p>}
  </section>
}
