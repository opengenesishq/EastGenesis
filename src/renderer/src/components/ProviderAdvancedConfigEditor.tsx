import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type {
  EngineKind,
  ProviderAdvancedConfig,
  ProviderAppBinding,
  ProviderEndpointProfile,
  ProviderModelProfile,
  ProviderRuntimeConfig
} from '../../../shared/types'
import {
  mergeCatalogPricing,
  syncDiscoveredModelProfiles
} from '../../../shared/provider-pricing-catalog'
import { useT } from '../i18n'
import { EGActionIcon, EGButton, EGCheck, EGInput, EGSelect, EGTextarea } from '../design-system'
import ProviderAnthropicRuntimeSection from './ProviderAnthropicRuntimeSection'
import ProviderGeminiRuntimeSection from './ProviderGeminiRuntimeSection'
import ProviderMediaModelFields from './ProviderMediaModelFields'
import ProviderModelCapabilitySummary from './ProviderModelCapabilitySummary'

interface Props {
  value: string
  onChange: (value: string) => void
  availableModels: string[]
  engine: EngineKind
}

type Draft = ProviderAdvancedConfig & Record<string, unknown>
type ProviderReliabilityConfig = NonNullable<ProviderAdvancedConfig['reliability']>
type ProviderBillingQueryConfig = NonNullable<ProviderAdvancedConfig['billingQuery']>

const DEFAULT_BILLING_QUERY: ProviderBillingQueryConfig = {
  path: '/v1/billing',
  method: 'GET',
  credentialMode: 'provider',
  periodStart: { target: 'query', name: 'start_time', format: 'unix-seconds' },
  periodEnd: { target: 'query', name: 'end_time', format: 'unix-seconds' },
  response: { amountPath: '/amount', currency: 'USD' }
}

const DEFAULT_CIRCUIT_BREAKER: NonNullable<ProviderReliabilityConfig['circuitBreaker']> = {
  failureThreshold: 4,
  successThreshold: 2,
  timeoutSeconds: 60,
  errorRateThreshold: 0.6,
  minRequests: 10
}

export default function ProviderAdvancedConfigEditor({ value, onChange, availableModels, engine }: Props): React.JSX.Element {
  const t = useT()
  const parsed = useMemo(() => parseDraft(value), [value])
  const [mode, setMode] = useState<'structured' | 'json'>(() => parsed.error ? 'json' : 'structured')
  const editor = useRef<HTMLDivElement>(null)
  const errorId = useId()
  const version = useRef(0)
  const modelKey = JSON.stringify(availableModels)
  const [catalogBusy, setCatalogBusy] = useState(false)
  const [modelNotice, setModelNotice] = useState<{ tone: 'ok' | 'warning'; text: string } | null>(null)
  useLayoutEffect(() => {
    version.current++
    if (parsed.error) setMode('json')
  }, [value, engine, modelKey, parsed.error])
  const selectMode = (next: 'structured' | 'json'): void => {
    const invalid = editor.current?.querySelector<HTMLElement>('[aria-invalid="true"], input:invalid')
    if (invalid) {
      invalid.focus()
      if (invalid instanceof HTMLInputElement && !invalid.validity.valid) invalid.reportValidity()
      return
    }
    setMode(next)
  }
  const update = (mutate: (draft: Draft) => void): void => {
    const next = parseDraft(value).draft
    mutate(next)
    onChange(JSON.stringify(next, null, 2))
  }

  const draft = parsed.draft
  const syncModels = (): void => {
    let added = 0
    update((next) => {
      const result = syncDiscoveredModelProfiles(next.modelProfiles ?? [], availableModels)
      next.modelProfiles = result.profiles
      added = result.added
    })
    setModelNotice({
      tone: 'ok',
      text: added > 0 ? t('providerModelsSynced', { n: added }) : t('providerModelsAlreadySynced')
    })
  }

  const importCatalogPricing = async (): Promise<void> => {
    const requested = version.current
    const requestedModels = Array.from(new Set([
      ...availableModels,
      ...(draft.modelProfiles ?? []).flatMap((profile) => [profile.model, ...(profile.aliases ?? [])])
    ].map((model) => model.trim()).filter(Boolean)))
    if (requestedModels.length === 0) {
      setModelNotice({ tone: 'warning', text: t('providerPricingNoModels') })
      return
    }
    setCatalogBusy(true)
    setModelNotice(null)
    try {
      const catalog = await window.agentDesk.fetchProviderPricingCatalog(requestedModels)
      if (version.current !== requested) {
        setModelNotice({ tone: 'warning', text: t('providerCatalogDraftChanged') })
        return
      }
      let added = 0
      let imported = 0
      let protectedUserPrices = 0
      update((next) => {
        const synced = syncDiscoveredModelProfiles(next.modelProfiles ?? [], availableModels)
        const merged = mergeCatalogPricing(synced.profiles, catalog.matched, catalog.fetchedAt)
        next.modelProfiles = merged.profiles
        added = synced.added
        imported = merged.imported
        protectedUserPrices = merged.protectedUserPrices
      })
      setModelNotice({
        tone: imported > 0 || added > 0 ? 'ok' : 'warning',
        text: t('providerPricingImported', { imported, added, protected: protectedUserPrices })
      })
    } catch (error) {
      setModelNotice({
        tone: 'warning',
        text: t('providerPricingImportFailed', { error: error instanceof Error ? error.message : String(error) })
      })
    } finally {
      setCatalogBusy(false)
    }
  }

  return (
    <div ref={editor} className="provider-advanced-editor" data-provider-advanced-editor>
      <div className="provider-advanced-tabs" role="group" aria-label={t('providerAdvancedViewAria')}>
        <EGButton variant={mode === 'structured' ? 'primary' : 'ghost'} aria-pressed={mode === 'structured'} size="sm" type="button" onClick={() => selectMode('structured')}>
          {t('providerAdvancedStructured')}
        </EGButton>
        <EGButton variant={mode === 'json' ? 'primary' : 'ghost'} aria-pressed={mode === 'json'} size="sm" type="button" onClick={() => selectMode('json')}>
          JSON
        </EGButton>
      </div>
      {mode === 'json' ? (
        <>
          <EGTextarea code
            className="input-block provider-advanced-config"
            data-provider-field="advanced-config"
            aria-label={t('providerAdvancedConfigLabel')}
            error={parsed.error} aria-describedby={parsed.error ? errorId : undefined}
            value={value}
            rows={14}
            placeholder={'{\n  "schemaVersion": 1,\n  "modelProfiles": []\n}'}
            onChange={(event) => onChange(event.target.value)}
          />
          {parsed.error && <div role="alert" id={errorId} className="field-hint field-hint-warning">{t('providerAdvancedConfigInvalid')}</div>}
        </>
      ) : parsed.error ? (
        <div className="notice notice-error">
          {t('providerAdvancedInvalidRepair')}
        </div>
      ) : (
        <>
          <EndpointSection endpoints={draft.endpoints ?? []} update={update} />
          <ModelSection
            models={draft.modelProfiles ?? []}
            availableModelCount={availableModels.length}
            catalogBusy={catalogBusy}
            notice={modelNotice}
            onSync={syncModels}
            onImport={() => void importCatalogPricing()}
            update={update}
          />
          <ProviderRuntimeSections runtime={draft.runtime} update={update} engine={engine} />
          <ReliabilitySection reliability={draft.reliability} update={update} />
          <AppBindingSection bindings={draft.appBindings ?? {}} update={update} />
          <RequestSection request={draft.request} update={update} />
          <BalanceSection balanceQuery={draft.balanceQuery} update={update} />
          <BillingQuerySection billingQuery={draft.billingQuery} update={update} />
          <section className="provider-advanced-section">
            <MapField label={t('providerMetadata')} value={draft.metadata} onChange={metadata => update(next => setOptional(next, 'metadata', metadata))} />
          </section>
        </>
      )}
    </div>
  )
}

function RuntimeSection({
  runtime,
  update,
  engine
}: {
  runtime: ProviderRuntimeConfig | undefined
  update: (mutate: (draft: Draft) => void) => void
  engine: EngineKind
}): React.JSX.Element {
  const t = useT()
  return (
    <section className="provider-advanced-section provider-runtime-section" data-provider-runtime-config>
      <div className="provider-advanced-section-title">
        <div>
          <strong>{t('providerRuntimeTitle')}</strong>
          <div className="field-hint">{t('providerRuntimeHint')}</div>
        </div>
        {runtime && Object.keys(runtime).length > 0 && (
          <EGButton variant="ghost" size="sm" type="button" onClick={() => update((draft) => { delete draft.runtime })}>
            {t('providerRuntimeReset')}
          </EGButton>
        )}
      </div>
      <div className="provider-runtime-grid">
        {engine === 'openai' && <SelectField label={t('providerRuntimeReasoning')} value={runtime?.reasoningEffort ?? ''} options={['none', 'minimal', 'low', 'medium', 'high', 'xhigh']} inheritLabel={t('providerRuntimeInherit')} onChange={(value) => update((draft) => updateRuntime(draft, { reasoningEffort: value as ProviderRuntimeConfig['reasoningEffort'] || undefined }))} />}
        {engine === 'openai' && <SelectField label={t('providerRuntimeVerbosity')} value={runtime?.verbosity ?? ''} options={['low', 'medium', 'high']} inheritLabel={t('providerRuntimeInherit')} onChange={(value) => update((draft) => updateRuntime(draft, { verbosity: value as ProviderRuntimeConfig['verbosity'] || undefined }))} />}
        <NumberField label={t('providerRuntimeTemperature')} value={runtime?.temperature} onChange={(value) => update((draft) => updateRuntime(draft, { temperature: value }))} />
        <NumberField label={t('providerRuntimeTopP')} value={runtime?.topP} onChange={(value) => update((draft) => updateRuntime(draft, { topP: value }))} />
        <NumberField label={t('providerRuntimeMaxOutput')} value={runtime?.maxOutputTokens} onChange={(value) => update((draft) => updateRuntime(draft, { maxOutputTokens: value }))} />
        {engine === 'openai' && <SelectField
          label={t('providerRuntimeServiceTier')}
          value={runtime?.serviceTier ?? ''}
          options={['auto', 'default', 'flex', 'priority']}
          inheritLabel={t('providerRuntimeInherit')}
          onChange={(value) => update((draft) => updateRuntime(draft, { serviceTier: value as ProviderRuntimeConfig['serviceTier'] || undefined }))}
        />}
        {engine === 'openai' && <BooleanField label={t('providerRuntimeParallelTools')} value={runtime?.parallelToolCalls} onChange={(value) => update((draft) => updateRuntime(draft, { parallelToolCalls: value }))} />}
        {engine === 'openai' && <BooleanField label={t('providerRuntimeStoreResponses')} value={runtime?.storeResponses} onChange={(value) => update((draft) => updateRuntime(draft, { storeResponses: value }))} />}
      </div>
    </section>
  )
}

function ProviderRuntimeSections({
  runtime,
  update,
  engine
}: {
  runtime: ProviderRuntimeConfig | undefined
  update: (mutate: (draft: Draft) => void) => void
  engine: EngineKind
}): React.JSX.Element {
  return (
    <>
      <RuntimeSection runtime={runtime} update={update} engine={engine} />
      {engine === 'anthropic' && (
        <ProviderAnthropicRuntimeSection
          value={runtime?.anthropic}
          onChange={(anthropic) => update((draft) => updateRuntime(draft, { anthropic }))}
        />
      )}
      {engine === 'gemini' && (
        <ProviderGeminiRuntimeSection
          value={runtime?.gemini}
          onChange={(gemini) => update((draft) => updateRuntime(draft, { gemini }))}
        />
      )}
    </>
  )
}

function EndpointSection({ endpoints, update }: { endpoints: ProviderEndpointProfile[]; update: (mutate: (draft: Draft) => void) => void }): React.JSX.Element {
  const t = useT()
  return (
    <section className="provider-advanced-section" data-provider-endpoint-config>
      <div className="provider-advanced-section-title"><strong>{t('providerEndpointProfiles')}</strong><EGButton variant="ghost" size="sm" type="button" icon={<EGActionIcon name="add" />} onClick={() => update((draft) => {
        const next = [...(draft.endpoints ?? [])]
        next.push({ id: nextId('endpoint', next.map(item => item.id)), url: 'https://api.example.com/v1', enabled: true })
        draft.endpoints = next
      })}>{t('providerAddEndpoint')}</EGButton></div>
      {endpoints.length === 0 && <div className="field-hint">{t('providerEndpointEmpty')}</div>}
      {endpoints.map((endpoint, index) => (
        <div className="provider-advanced-row" key={index}>
          <EGInput bare required aria-label={t('providerEndpointId')} value={endpoint.id} onChange={(event) => update((draft) => updateEndpoint(draft, index, { id: event.target.value }))} placeholder="id" />
          <EGInput bare className="provider-advanced-url" required type="url" aria-label={t('providerEndpointUrl')} value={endpoint.url} onChange={(event) => update((draft) => updateEndpoint(draft, index, { url: event.target.value }))} placeholder="https://api.example.com/v1" />
          <EGSelect native aria-label={t('providerEndpointProtocol')} value={endpoint.protocol ?? ''} onChange={(event) => update((draft) => updateEndpoint(draft, index, { protocol: event.target.value ? event.target.value as ProviderEndpointProfile['protocol'] : undefined }))}>
            <option value="">{t('providerDefault')}</option><option value="responses">Responses</option><option value="chat">Chat</option>
          </EGSelect>
          <EGInput bare aria-label={t('providerEndpointRegion')} value={endpoint.region ?? ''} onChange={(event) => update((draft) => updateEndpoint(draft, index, { region: event.target.value || undefined }))} placeholder={t('providerEndpointRegion')} />
          <EGInput bare aria-label={t('providerEndpointDomain')} value={endpoint.domain ?? ''} onChange={(event) => update((draft) => updateEndpoint(draft, index, { domain: event.target.value || undefined }))} placeholder={t('providerEndpointDomain')} />
          <ListField label={t('providerEndpointPermissionTags')} value={endpoint.permissionTags} onChange={permissionTags => update(draft => updateEndpoint(draft, index, { permissionTags }))} />
          <EGInput bare type="number" step="1" aria-label={t('providerEndpointPriority')} value={endpoint.priority ?? ''} onChange={(event) => update((draft) => updateEndpoint(draft, index, { priority: numberOrUndefined(event.target.value) }))} placeholder={t('providerEndpointPriority')} />
          <label className="settings-check"><EGCheck bare checked={endpoint.enabled !== false} onChange={(event) => update((draft) => updateEndpoint(draft, index, { enabled: event.target.checked }))} /> {t('providerEnabled')}</label>
          <EGButton variant="danger" size="sm" type="button" aria-label={t('providerRemoveEndpoint')} onClick={() => update((draft) => removeAt(draft, 'endpoints', index))}>{t('providerRemoveEndpoint')}</EGButton>
        </div>
      ))}
    </section>
  )
}

function ReliabilitySection({
  reliability,
  update
}: {
  reliability: ProviderReliabilityConfig | undefined
  update: (mutate: (draft: Draft) => void) => void
}): React.JSX.Element {
  const t = useT()
  const circuit = reliability?.circuitBreaker
  return (
    <section className="provider-advanced-section provider-reliability-section" data-provider-reliability-config>
      <div className="provider-advanced-section-title">
        <div>
          <strong>{t('providerReliabilityTitle')}</strong>
          <div className="field-hint">{t('providerReliabilityHint')}</div>
        </div>
        {reliability && Object.keys(reliability).length > 0 && (
          <EGButton variant="ghost" size="sm" type="button" onClick={() => update((draft) => { delete draft.reliability })}>
            {t('providerReliabilityReset')}
          </EGButton>
        )}
      </div>
      <div className="provider-reliability-grid">
        <BooleanField
          label={t('providerReliabilityFailover')}
          value={reliability?.failoverEnabled}
          onChange={(value) => update((draft) => updateReliability(draft, { failoverEnabled: value }))}
        />
        <NumberField
          label={t('providerReliabilityMaxRetries')}
          value={reliability?.maxRetries}
          min={0}
          max={20}
          step={1}
          onChange={(value) => update((draft) => updateReliability(draft, { maxRetries: value }))}
        />
        <NumberField
          label={t('providerReliabilityFirstByteTimeout')}
          value={reliability?.streamingFirstByteTimeoutSeconds}
          min={1}
          max={3600}
          step={1}
          onChange={(value) => update((draft) => updateReliability(draft, { streamingFirstByteTimeoutSeconds: value }))}
        />
        <NumberField
          label={t('providerReliabilityIdleTimeout')}
          value={reliability?.streamingIdleTimeoutSeconds}
          min={1}
          max={3600}
          step={1}
          onChange={(value) => update((draft) => updateReliability(draft, { streamingIdleTimeoutSeconds: value }))}
        />
        <NumberField
          label={t('providerReliabilityRequestTimeout')}
          value={reliability?.requestTimeoutSeconds}
          min={1}
          max={3600}
          step={1}
          onChange={(value) => update((draft) => updateReliability(draft, { requestTimeoutSeconds: value }))}
        />
      </div>
      <label className="provider-reliability-toggle">
        <EGCheck
          bare
          checked={Boolean(circuit)}
          onChange={(event) => update((draft) => setReliabilityCircuit(draft, event.target.checked))}
        />
        <span><strong>{t('providerReliabilityCircuitOverride')}</strong><small>{t('providerReliabilityCircuitHint')}</small></span>
      </label>
      {circuit && (
        <div className="provider-reliability-grid provider-circuit-grid" data-provider-circuit-config>
          <NumberField label={t('providerCircuitFailureThreshold')} value={circuit.failureThreshold} min={1} max={20} step={1} onChange={(value) => update((draft) => updateReliabilityCircuit(draft, { failureThreshold: value ?? DEFAULT_CIRCUIT_BREAKER.failureThreshold }))} />
          <NumberField label={t('providerCircuitSuccessThreshold')} value={circuit.successThreshold} min={1} max={10} step={1} onChange={(value) => update((draft) => updateReliabilityCircuit(draft, { successThreshold: value ?? DEFAULT_CIRCUIT_BREAKER.successThreshold }))} />
          <NumberField label={t('providerCircuitTimeout')} value={circuit.timeoutSeconds} min={0} max={300} step={1} onChange={(value) => update((draft) => updateReliabilityCircuit(draft, { timeoutSeconds: value ?? DEFAULT_CIRCUIT_BREAKER.timeoutSeconds }))} />
          <PercentField label={t('providerCircuitErrorRate')} value={circuit.errorRateThreshold} onChange={(value) => update((draft) => updateReliabilityCircuit(draft, { errorRateThreshold: value }))} />
          <NumberField label={t('providerCircuitMinRequests')} value={circuit.minRequests} min={1} max={100} step={1} onChange={(value) => update((draft) => updateReliabilityCircuit(draft, { minRequests: value ?? DEFAULT_CIRCUIT_BREAKER.minRequests }))} />
        </div>
      )}
    </section>
  )
}

function ModelSection({
  models,
  availableModelCount,
  catalogBusy,
  notice,
  onSync,
  onImport,
  update
}: {
  models: ProviderModelProfile[]
  availableModelCount: number
  catalogBusy: boolean
  notice: { tone: 'ok' | 'warning'; text: string } | null
  onSync: () => void
  onImport: () => void
  update: (mutate: (draft: Draft) => void) => void
}): React.JSX.Element {
  const t = useT()
  return (
    <section className="provider-advanced-section provider-model-catalog" data-provider-model-catalog>
      <div className="provider-advanced-section-title">
        <div>
          <strong>{t('providerModelProfilesTitle')}</strong>
          <div className="field-hint">{t('providerModelProfilesSummary', { profiles: models.length, discovered: availableModelCount })}</div>
        </div>
        <div className="provider-model-actions">
          <EGButton variant="ghost" size="sm" type="button" icon={<EGActionIcon name="refresh" />} onClick={onSync} disabled={availableModelCount === 0} title={t('providerSyncModelsTitle')}>
            {t('providerSyncModels')}
          </EGButton>
          <EGButton variant="ghost" size="sm" type="button" icon={<EGActionIcon name="download" />} onClick={onImport} loading={catalogBusy} title={t('providerImportPricingTitle')}>
            {catalogBusy ? t('providerImportingPricing') : t('providerImportPricing')}
          </EGButton>
          <EGButton variant="ghost" size="sm" type="button" onClick={() => update((draft) => {
            const next = [...(draft.modelProfiles ?? [])]
            next.push({ model: nextId('new-model', next.flatMap(item => [item.model, ...(item.aliases ?? [])])) })
            draft.modelProfiles = next
          })} icon={<EGActionIcon name="add" />} title={t('providerAddModel')}>
            {t('providerAddModel')}
          </EGButton>
        </div>
      </div>
      <div className="provider-model-catalog-note">{t('providerPricingCatalogPrivacy')}</div>
      <ProviderModelCapabilitySummary profiles={models} compact />
      {notice && <div role="status" className={`field-hint ${notice.tone === 'ok' ? 'field-hint-ok' : 'field-hint-warning'}`}>{notice.text}</div>}
      {models.length === 0 && <div className="field-hint">{t('providerModelProfilesEmpty')}</div>}
      {models.map((model, index) => (
        <div className="provider-advanced-model" key={index}>
          <div className="provider-advanced-row">
            <EGInput bare required aria-label={t('providerModelId')} value={model.model} onChange={(event) => update((draft) => updateModel(draft, index, { model: event.target.value }))} placeholder="model id" />
            <EGInput bare aria-label={t('providerModelDisplayName')} value={model.displayName ?? ''} onChange={(event) => update((draft) => updateModel(draft, index, { displayName: event.target.value || undefined }))} placeholder={t('providerModelDisplayName')} />
            <EGButton variant="danger" size="sm" type="button" icon={<EGActionIcon name="remove" />} aria-label={t('providerRemoveModel')} title={t('providerRemoveModel')} onClick={() => update((draft) => removeAt(draft, 'modelProfiles', index))} />
          </div>
          <div className="provider-advanced-row">
            <ListField label={t('providerModelAliases')} value={model.aliases} onChange={aliases => update(draft => updateModel(draft, index, { aliases }))} placeholder={t('providerModelAliasesPlaceholder')} />
            <EGInput bare type="number" min="1" aria-label={t('providerModelContextWindow')} value={model.contextWindow ?? ''} onChange={(event) => update((draft) => updateModel(draft, index, { contextWindow: numberOrUndefined(event.target.value) }))} placeholder={t('providerModelContextWindow')} />
            <ListField label={t('providerModelCapabilities')} value={model.capabilities} onChange={capabilities => update(draft => updateModel(draft, index, { capabilities }))} placeholder={t('providerModelCapabilitiesPlaceholder')} />
          </div>
          <ProviderMediaModelFields model={model} onChange={(patch) => update((draft) => updateModel(draft, index, patch))} />
          <div className="provider-advanced-pricing">
            <div className="provider-pricing-meta">
              <span className="provider-pricing-unit">USD / 1M tokens</span>
              {model.pricing && <span className={`provider-pricing-source provider-pricing-source-${model.pricing.source}`}>{t(`providerPricingSource_${model.pricing.source}`)}</span>}
            </div>
            <div className="provider-pricing-fields">
              <NumberField label={t('providerPricingInput')} value={model.pricing?.inputPerMillion} onChange={(value) => update((draft) => updatePricing(draft, index, 'inputPerMillion', value))} />
              <NumberField label={t('providerPricingOutput')} value={model.pricing?.outputPerMillion} onChange={(value) => update((draft) => updatePricing(draft, index, 'outputPerMillion', value))} />
              <NumberField label={t('providerPricingCacheRead')} value={model.pricing?.cacheReadPerMillion} onChange={(value) => update((draft) => updatePricing(draft, index, 'cacheReadPerMillion', value))} />
              <NumberField label={t('providerPricingCacheWrite')} value={model.pricing?.cacheWritePerMillion} onChange={(value) => update((draft) => updatePricing(draft, index, 'cacheWritePerMillion', value))} />
            </div>
          </div>
        </div>
      ))}
    </section>
  )
}

function AppBindingSection({ bindings, update }: { bindings: Record<string, ProviderAppBinding>; update: (mutate: (draft: Draft) => void) => void }): React.JSX.Element {
  const t = useT()
  // Editable names, including numeric IDs, must not change row identity or order.
  const [ids, setIds] = useState(() => new Map(Object.keys(bindings).map((name, index) => [name, index])))
  const nextRow = useRef(ids.size)
  const entries = Object.entries(bindings).sort(([a], [b]) => (ids.get(a) ?? 0) - (ids.get(b) ?? 0))
  const rename = (from: string, to: string): void => {
    if (!to || from === to || Object.hasOwn(bindings, to)) return
    const rows = new Map(ids)
    rows.set(to, rows.get(from) ?? nextRow.current++)
    rows.delete(from)
    setIds(rows)
    update(draft => {
      draft.appBindings = Object.fromEntries(entries.map(([id, binding]) => [id === from ? to : id, binding]))
    })
  }
  return (
    <section className="provider-advanced-section">
      <div className="provider-advanced-section-title"><strong>{t('providerAppBindings')}</strong><EGButton variant="ghost" size="sm" type="button" icon={<EGActionIcon name="add" />} onClick={() => update((draft) => {
        const next = { ...(draft.appBindings ?? {}) }
        const id = nextId('app', Object.keys(next))
        next[id] = {}
        setIds(new Map(ids).set(id, nextRow.current++))
        draft.appBindings = next
      })}>{t('providerAddAppBinding')}</EGButton></div>
      {entries.map(([app, binding]) => (
        <div className="provider-advanced-row" key={ids.get(app) ?? app}>
          <BindingIdField name={app} bindings={bindings} onChange={newName => rename(app, newName)} />
          <EGInput bare aria-label={t('providerAccountId')} value={binding.accountId ?? ''} onChange={(event) => update((draft) => updateBinding(draft, app, { accountId: event.target.value || undefined }))} placeholder={t('providerAccountId')} />
          <EGInput bare aria-label={t('providerEndpointId')} value={binding.endpointId ?? ''} onChange={(event) => update((draft) => updateBinding(draft, app, { endpointId: event.target.value || undefined }))} placeholder={t('providerEndpointId')} />
          <MapField label={t('providerModelMap')} value={binding.modelMap} placeholder="source=target" onChange={modelMap => update(draft => updateBinding(draft, app, { modelMap }))} />
          <EGButton variant="danger" size="sm" type="button" aria-label={t('providerRemoveAppBinding')} onClick={() => update((draft) => { const next = { ...(draft.appBindings ?? {}) }; delete next[app]; draft.appBindings = next })}>{t('providerRemoveAppBinding')}</EGButton>
        </div>
      ))}
    </section>
  )
}

function RequestSection({ request, update }: { request: ProviderAdvancedConfig['request']; update: (mutate: (draft: Draft) => void) => void }): React.JSX.Element {
  const t = useT()
  return (
    <section className="provider-advanced-section">
      <strong>{t('providerRequestOverrides')}</strong>
      <MapField label={t('providerRequestHeaders')} value={request?.headers} onChange={headers => update(draft => setNested(draft, 'request', 'headers', headers))} />
      <MapField label={t('providerQueryParameters')} value={request?.query} onChange={query => update(draft => setNested(draft, 'request', 'query', query))} />
      <JsonField label={t('providerRequestBodyFields')} value={request?.body} onChange={(value) => update((draft) => setNested(draft, 'request', 'body', value))} />
    </section>
  )
}

function BalanceSection({ balanceQuery, update }: { balanceQuery: ProviderAdvancedConfig['balanceQuery']; update: (mutate: (draft: Draft) => void) => void }): React.JSX.Element {
  const t = useT()
  const response = balanceQuery?.response
  return (
    <section className="provider-advanced-section">
      <strong>{t('providerBalanceQuery')}</strong>
      <div className="provider-advanced-row">
        <EGInput bare aria-label={t('providerBalancePath')} value={balanceQuery?.path ?? ''} onChange={(event) => update((draft) => setBalance(draft, { path: event.target.value }))} placeholder="/v1/balance" />
        <EGSelect native aria-label={t('providerBalanceMethod')} value={balanceQuery?.method ?? 'GET'} onChange={(event) => update((draft) => setBalance(draft, { method: event.target.value as 'GET' | 'POST' }))}><option>GET</option><option>POST</option></EGSelect>
        <EGSelect native aria-label={t('providerBalanceCredentialMode')} value={balanceQuery?.credentialMode ?? 'provider'} onChange={(event) => update((draft) => setBalance(draft, { credentialMode: event.target.value as 'provider' | 'none' }))}><option value="provider">{t('providerBalanceUseKey')}</option><option value="none">{t('providerBalanceNoCredentials')}</option></EGSelect>
      </div>
      <div className="provider-advanced-row">
        <EGInput bare aria-label={t('providerBalanceRemainingPath')} value={response?.remainingPath ?? ''} onChange={(event) => update((draft) => setBalanceResponse(draft, { remainingPath: event.target.value || undefined }))} placeholder="remainingPath /data/remaining" />
        <EGInput bare aria-label={t('providerBalanceTotalPath')} value={response?.totalPath ?? ''} onChange={(event) => update((draft) => setBalanceResponse(draft, { totalPath: event.target.value || undefined }))} placeholder="totalPath /data/total" />
        <EGInput bare aria-label={t('providerBalanceUsedPath')} value={response?.usedPath ?? ''} onChange={(event) => update((draft) => setBalanceResponse(draft, { usedPath: event.target.value || undefined }))} placeholder="usedPath /data/used" />
        <NumberField label={t('providerBalanceScale')} value={response?.scale} onChange={(value) => update((draft) => setBalanceResponse(draft, { scale: value }))} />
      </div>
      <MapField label={t('providerQueryParameters')} value={balanceQuery?.query} onChange={query => update(draft => setBalance(draft, { query }))} />
    </section>
  )
}

function BillingQuerySection({
  billingQuery,
  update
}: {
  billingQuery: ProviderAdvancedConfig['billingQuery']
  update: (mutate: (draft: Draft) => void) => void
}): React.JSX.Element {
  const t = useT()
  if (!billingQuery) {
    return (
      <section className="provider-advanced-section" data-provider-billing-query>
        <div className="provider-advanced-section-title">
          <div><strong>{t('providerBillingQueryTitle')}</strong><div className="field-hint">{t('providerBillingQueryHint')}</div></div>
          <EGButton variant="ghost" size="sm" type="button" icon={<EGActionIcon name="add" />} onClick={() => update((draft) => { draft.billingQuery = structuredClone(DEFAULT_BILLING_QUERY) })}>
            {t('providerBillingQueryEnable')}
          </EGButton>
        </div>
      </section>
    )
  }
  const response = billingQuery.response
  return (
    <section className="provider-advanced-section" data-provider-billing-query>
      <div className="provider-advanced-section-title">
        <div><strong>{t('providerBillingQueryTitle')}</strong><div className="field-hint">{t('providerBillingQueryHint')}</div></div>
        <EGButton variant="danger" size="sm" type="button" icon={<EGActionIcon name="remove" />} onClick={() => update((draft) => { delete draft.billingQuery })}>
          {t('providerBillingQueryClear')}
        </EGButton>
      </div>
      <div className="provider-advanced-row">
        <EGInput bare aria-label={t('providerBillingQueryPath')} value={billingQuery.path} onChange={(event) => update((draft) => setBilling(draft, { path: event.target.value }))} placeholder="/v1/billing" />
        <EGSelect native aria-label={t('providerBillingQueryMethod')} value={billingQuery.method ?? 'GET'} onChange={(event) => update((draft) => setBillingMethod(draft, event.target.value as 'GET' | 'POST'))}><option>GET</option><option>POST</option></EGSelect>
        <EGSelect native aria-label={t('providerBillingQueryCredential')} value={billingQuery.credentialMode ?? 'provider'} onChange={(event) => update((draft) => setBilling(draft, { credentialMode: event.target.value as 'provider' | 'none', ...(event.target.value === 'none' ? { keyLabel: undefined } : {}) }))}><option value="provider">{t('providerBalanceUseKey')}</option><option value="none">{t('providerBalanceNoCredentials')}</option></EGSelect>
        <EGInput bare aria-label={t('providerBillingQueryKeyLabel')} disabled={(billingQuery.credentialMode ?? 'provider') === 'none'} value={billingQuery.keyLabel ?? ''} onChange={(event) => update((draft) => setBilling(draft, { keyLabel: event.target.value || undefined }))} placeholder={t('providerBillingQueryKeyLabel')} />
      </div>
      <BillingPeriodField kind="periodStart" value={billingQuery.periodStart} method={billingQuery.method ?? 'GET'} update={update} />
      <BillingPeriodField kind="periodEnd" value={billingQuery.periodEnd} method={billingQuery.method ?? 'GET'} update={update} />
      <div className="provider-advanced-row">
        <EGInput bare aria-label={t('providerBillingItemsPath')} value={response.itemsPath ?? ''} onChange={(event) => update((draft) => setBillingResponse(draft, { itemsPath: event.target.value || undefined }))} placeholder="/data/items" />
        <EGInput bare aria-label={t('providerBillingAmountPath')} value={response.amountPath} onChange={(event) => update((draft) => setBillingResponse(draft, { amountPath: event.target.value }))} placeholder="/amount" />
        <EGInput bare aria-label={t('providerBillingCurrencyPath')} disabled={response.currency === 'USD'} value={response.currencyPath ?? ''} onChange={(event) => update((draft) => setBillingResponse(draft, { currencyPath: event.target.value || undefined }))} placeholder="/currency" />
        <label className="provider-advanced-field"><span>{t('providerBillingCurrency')}</span><EGSelect native value={response.currency ?? 'path'} onChange={(event) => update((draft) => setBillingResponse(draft, event.target.value === 'USD' ? { currency: 'USD', currencyPath: undefined } : { currency: undefined, currencyPath: response.currencyPath ?? '/currency' }))}><option value="USD">USD</option><option value="path">{t('providerBillingCurrencyFromPath')}</option></EGSelect></label>
        <NumberField label={t('providerBillingScale')} value={response.scale} min={0.000001} max={1000000} onChange={(value) => update((draft) => setBillingResponse(draft, { scale: value }))} />
      </div>
      <MapField label={t('providerQueryParameters')} value={billingQuery.query} onChange={query => update(draft => setBilling(draft, { query }))} />
      <MapField label={t('providerRequestHeaders')} value={billingQuery.headers} onChange={headers => update(draft => setBilling(draft, { headers }))} />
      <JsonField label={t('providerRequestBodyFields')} value={billingQuery.body} onChange={(value) => update((draft) => setBilling(draft, { body: value }))} />
    </section>
  )
}

function BillingPeriodField({
  kind,
  value,
  method,
  update
}: {
  kind: 'periodStart' | 'periodEnd'
  value: ProviderBillingQueryConfig['periodStart']
  method: 'GET' | 'POST'
  update: (mutate: (draft: Draft) => void) => void
}): React.JSX.Element {
  const t = useT()
  const isStart = kind === 'periodStart'
  const location = value.target === 'query' ? value.name : value.path
  return (
    <div className="provider-advanced-row provider-billing-period-config">
      <strong>{t(isStart ? 'providerBillingPeriodStart' : 'providerBillingPeriodEnd')}</strong>
      <EGSelect native aria-label={t('providerBillingPeriodTarget')} value={value.target} onChange={(event) => update((draft) => setBillingPeriod(draft, kind, event.target.value as 'query' | 'body'))}>
        <option value="query">{t('providerBillingPeriodQuery')}</option>
        <option value="body" disabled={method !== 'POST'}>{t('providerBillingPeriodBody')}</option>
      </EGSelect>
      <EGInput bare aria-label={t(value.target === 'query' ? 'providerBillingPeriodName' : 'providerBillingPeriodBodyPath')} value={location} onChange={(event) => update((draft) => setBillingPeriodLocation(draft, kind, event.target.value))} placeholder={value.target === 'query' ? (isStart ? 'start_time' : 'end_time') : (isStart ? '/period/start' : '/period/end')} />
      <EGSelect native aria-label={t('providerBillingPeriodFormat')} value={value.format} onChange={(event) => update((draft) => setBillingPeriodFormat(draft, kind, event.target.value as ProviderBillingQueryConfig['periodStart']['format']))}><option value="unix-seconds">Unix s</option><option value="unix-ms">Unix ms</option><option value="iso">ISO 8601</option></EGSelect>
    </div>
  )
}

// Retain separators, cursor position and invalid partial input across unrelated
// edits. Replace the buffer only when a different semantic value arrives.
function useRawText(value: string) {
  const [local, setLocal] = useState<{ text: string; normalized: string; invalid: boolean }>()
  const current = local?.normalized === value ? local : undefined
  useLayoutEffect(() => {
    if (local && !current) setLocal(undefined)
  }, [local, current])
  return {
    text: current?.text ?? value,
    invalid: current?.invalid ?? false,
    keep: (text: string, normalized: string | null) => setLocal({ text, normalized: normalized ?? value, invalid: normalized === null })
  }
}

function ListField({ label, value, placeholder, onChange }: {
  label: string; value?: string[]; placeholder?: string; onChange: (items: string[] | undefined) => void
}): React.JSX.Element {
  const draft = useRawText(value?.join(', ') ?? '')
  return <EGInput bare aria-label={label} value={draft.text} placeholder={placeholder ?? label}
    onChange={event => {
      const next = splitList(event.target.value)
      draft.keep(event.target.value, next?.join(', ') ?? '')
      onChange(next)
    }} />
}

function BindingIdField({ name, bindings, onChange }: {
  name: string; bindings: Record<string, ProviderAppBinding>; onChange: (id: string) => void
}): React.JSX.Element {
  const t = useT()
  const errorId = useId()
  const draft = useRawText(name)
  return <div className="provider-advanced-field">
    <EGInput bare aria-label={t('providerAppId')} required placeholder="app id"
      error={draft.invalid} aria-describedby={draft.invalid ? errorId : undefined} value={draft.text}
      onChange={event => {
        const value = event.target.value
        const next = value.trim()
        if (!next || next === '__proto__' || (next !== name && Object.hasOwn(bindings, next))) {
          draft.keep(value, null)
          return
        }
        draft.keep(value, next)
        if (next !== name) onChange(next)
      }} />
    {draft.invalid && <span id={errorId} className="field-hint-warning" role="alert">{t('providerAppIdUnique')}</span>}
  </div>
}

interface ObjectFieldProps<T> {
  label: string
  value?: T
  onChange: (value?: T) => void
  placeholder?: string
}

function ObjectField<T>({ label, value, onChange, placeholder, format, parse, error }: ObjectFieldProps<T> & {
  format: (value?: T) => string
  parse: (text: string) => T | undefined | null
  error: string
}): React.JSX.Element {
  const errorId = useId()
  const draft = useRawText(format(value))
  return <label className="provider-advanced-field">
    <span>{label}</span>
    <EGTextarea code className="input-block" rows={placeholder ? 2 : 4} placeholder={placeholder}
      aria-label={label} error={draft.invalid} aria-describedby={draft.invalid ? errorId : undefined} value={draft.text}
      onChange={event => {
        const text = event.target.value
        const next = parse(text)
        draft.keep(text, next === null ? null : format(next))
        if (next !== null) onChange(next)
      }} />
    {draft.invalid && <span id={errorId} role="alert" className="field-hint-warning">{error}</span>}
  </label>
}

function MapField(props: ObjectFieldProps<Record<string, string>>): React.JSX.Element {
  const t = useT()
  return <ObjectField placeholder="key=value" {...props} format={mapToLines} parse={linesToMap} error={t('providerMapFormat')} />
}

function JsonField(props: ObjectFieldProps<Record<string, unknown>>): React.JSX.Element {
  const t = useT()
  return <ObjectField {...props} format={data => data ? JSON.stringify(data, null, 2) : ''} parse={parseObject} error={t('providerFormObject')} />
}

function NumberField({ label, value, min = 0, max, step = 'any', onChange }: { label: string; value: number | undefined; min?: number; max?: number; step?: number | 'any'; onChange: (value: number | undefined) => void }): React.JSX.Element {
  return <label className="provider-advanced-number"><span>{label}</span><EGInput bare type="number" min={min} max={max} step={step} value={value ?? ''} onChange={(event) => onChange(numberOrUndefined(event.target.value))} /></label>
}

function PercentField({ label, value, onChange }: { label: string; value: number; onChange: (value: number) => void }): React.JSX.Element {
  return <label className="provider-advanced-number"><span>{label}</span><EGInput bare type="number" min="1" max="100" step="1" value={Math.round(value * 100)} onChange={(event) => { const percent = numberOrUndefined(event.target.value); if (percent !== undefined) onChange(percent / 100) }} /></label>
}

function SelectField({ label, value, options, inheritLabel, onChange }: { label: string; value: string; options: string[]; inheritLabel: string; onChange: (value: string) => void }): React.JSX.Element {
  return <label className="provider-advanced-field"><span>{label}</span><EGSelect native value={value} onChange={(event) => onChange(event.target.value)}><option value="">{inheritLabel}</option>{options.map((option) => <option key={option} value={option}>{option}</option>)}</EGSelect></label>
}

function BooleanField({ label, value, onChange }: { label: string; value: boolean | undefined; onChange: (value: boolean | undefined) => void }): React.JSX.Element {
  const t = useT()
  return <label className="provider-advanced-field"><span>{label}</span><EGSelect native value={value === undefined ? '' : String(value)} onChange={(event) => onChange(event.target.value === '' ? undefined : event.target.value === 'true')}><option value="">{t('providerRuntimeInherit')}</option><option value="true">{t('providerRuntimeEnabled')}</option><option value="false">{t('providerRuntimeDisabled')}</option></EGSelect></label>
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

// Empty means "remove this optional field". Invalid text must never remove
// an existing value or silently save the previous valid draft.
function parseObject(text: string): Record<string, unknown> | null | undefined {
  if (!text.trim()) return undefined
  try {
    const value: unknown = JSON.parse(text)
    return isObject(value) ? value : null
  } catch {
    return null
  }
}

// The main process validates protocol rules. Check container shapes here so
// malformed JSON can be repaired without crashing the visual editor.
function isRenderable(value: Record<string, unknown>): boolean {
  const list = (items: unknown): boolean => items === undefined ||
    (Array.isArray(items) && items.every(item => typeof item === 'string'))
  const { endpoints, modelProfiles, appBindings, billingQuery } = value
  if (endpoints !== undefined && (!Array.isArray(endpoints) || !endpoints.every(item =>
    isObject(item) && typeof item.id === 'string' && typeof item.url === 'string' && list(item.permissionTags)))) return false
  if (modelProfiles !== undefined && (!Array.isArray(modelProfiles) || !modelProfiles.every(item =>
    isObject(item) && typeof item.model === 'string' && list(item.aliases) && list(item.capabilities)))) return false
  if (appBindings !== undefined && (!isObject(appBindings) || !Object.values(appBindings).every(isObject))) return false
  if (billingQuery !== undefined && (!isObject(billingQuery) || !isObject(billingQuery.response) ||
    !isObject(billingQuery.periodStart) || !isObject(billingQuery.periodEnd))) return false
  for (const key of ['request', 'runtime', 'metadata', 'reliability', 'balanceQuery']) {
    if (value[key] !== undefined && !isObject(value[key])) return false
  }
  return true
}

function parseDraft(value: string): { draft: Draft; error?: boolean } {
  const parsed = parseObject(value)
  if (parsed === null || (parsed && !isRenderable(parsed))) return { draft: { schemaVersion: 1 }, error: true }
  return { draft: { schemaVersion: 1, ...parsed } as Draft }
}

function nextId(prefix: string, existing: string[]): string {
  const used = new Set(existing.map(id => id.toLowerCase()))
  let n = existing.length + 1
  while (used.has(`${prefix}-${n}`)) n++
  return `${prefix}-${n}`
}

function updateEndpoint(draft: Draft, index: number, patch: Partial<ProviderEndpointProfile>): void { draft.endpoints = (draft.endpoints ?? []).map((item, i) => i === index ? { ...item, ...patch } : item) }
function updateModel(draft: Draft, index: number, patch: Partial<ProviderModelProfile>): void { draft.modelProfiles = (draft.modelProfiles ?? []).map((item, i) => i === index ? { ...item, ...patch } : item) }
function updatePricing(draft: Draft, index: number, key: keyof NonNullable<ProviderModelProfile['pricing']>, value: number | undefined): void {
  const models = [...(draft.modelProfiles ?? [])]
  const current = models[index]?.pricing ?? { currency: 'USD' as const, inputPerMillion: 0, outputPerMillion: 0, source: 'user' as const }
  models[index] = { ...models[index], pricing: { ...current, [key]: value, source: 'user', updatedAt: Date.now() } }
  draft.modelProfiles = models
}
function updateBinding(draft: Draft, app: string, patch: Partial<ProviderAppBinding>): void { draft.appBindings = { ...(draft.appBindings ?? {}), [app]: { ...(draft.appBindings?.[app] ?? {}), ...patch } } }
function updateRuntime(draft: Draft, patch: Partial<ProviderRuntimeConfig>): void {
  const next = Object.fromEntries(Object.entries({ ...(draft.runtime ?? {}), ...patch }).filter(([, value]) => value !== undefined)) as ProviderRuntimeConfig
  if (Object.keys(next).length === 0) delete draft.runtime
  else draft.runtime = next
}
function updateReliability(draft: Draft, patch: Partial<ProviderReliabilityConfig>): void {
  const next = Object.fromEntries(Object.entries({ ...(draft.reliability ?? {}), ...patch }).filter(([, value]) => value !== undefined)) as ProviderReliabilityConfig
  if (Object.keys(next).length === 0) delete draft.reliability
  else draft.reliability = next
}
function setReliabilityCircuit(draft: Draft, enabled: boolean): void {
  if (enabled) updateReliability(draft, { circuitBreaker: { ...DEFAULT_CIRCUIT_BREAKER } })
  else updateReliability(draft, { circuitBreaker: undefined })
}
function updateReliabilityCircuit(draft: Draft, patch: Partial<NonNullable<ProviderReliabilityConfig['circuitBreaker']>>): void {
  updateReliability(draft, { circuitBreaker: { ...(draft.reliability?.circuitBreaker ?? DEFAULT_CIRCUIT_BREAKER), ...patch } })
}
function setNested(draft: Draft, parent: 'request', key: string, value: unknown): void {
  const next = { ...(draft[parent] as Record<string, unknown> ?? {}) }
  if (value === undefined) delete next[key]
  else next[key] = value
  if (Object.keys(next).length === 0) delete draft[parent]
  else draft[parent] = next as Draft['request']
}
function setBalance(draft: Draft, patch: Record<string, unknown>): void { draft.balanceQuery = { ...(draft.balanceQuery ?? { path: '', response: { remainingPath: '/remaining' } }), ...patch } }
function setBalanceResponse(draft: Draft, patch: Record<string, unknown>): void { draft.balanceQuery = { ...(draft.balanceQuery ?? { path: '', response: { remainingPath: '/remaining' } }), response: { ...(draft.balanceQuery?.response ?? {}), ...patch } } }
function setBilling(draft: Draft, patch: Partial<ProviderBillingQueryConfig>): void {
  draft.billingQuery = cleanObject<ProviderBillingQueryConfig>({
    ...(draft.billingQuery ?? structuredClone(DEFAULT_BILLING_QUERY)), ...patch
  })
}
function setBillingResponse(draft: Draft, patch: Partial<ProviderBillingQueryConfig['response']>): void {
  const current = draft.billingQuery ?? structuredClone(DEFAULT_BILLING_QUERY)
  draft.billingQuery = {
    ...current,
    response: cleanObject<ProviderBillingQueryConfig['response']>({ ...current.response, ...patch })
  }
}
function setBillingMethod(draft: Draft, method: 'GET' | 'POST'): void {
  const current = draft.billingQuery ?? structuredClone(DEFAULT_BILLING_QUERY)
  draft.billingQuery = {
    ...current,
    method,
    ...(method === 'GET' ? {
      periodStart: toQueryPeriod(current.periodStart, 'start_time'),
      periodEnd: toQueryPeriod(current.periodEnd, 'end_time')
    } : {})
  }
}
function setBillingPeriod(draft: Draft, kind: 'periodStart' | 'periodEnd', target: 'query' | 'body'): void {
  const current = draft.billingQuery ?? structuredClone(DEFAULT_BILLING_QUERY)
  const previous = current[kind]
  const next = target === 'query'
    ? { target, name: kind === 'periodStart' ? 'start_time' : 'end_time', format: previous.format } as const
    : { target, path: kind === 'periodStart' ? '/period/start' : '/period/end', format: previous.format } as const
  draft.billingQuery = { ...current, [kind]: next }
}
function setBillingPeriodLocation(draft: Draft, kind: 'periodStart' | 'periodEnd', location: string): void {
  const current = draft.billingQuery ?? structuredClone(DEFAULT_BILLING_QUERY)
  const previous = current[kind]
  draft.billingQuery = { ...current, [kind]: previous.target === 'query' ? { ...previous, name: location } : { ...previous, path: location } }
}
function setBillingPeriodFormat(draft: Draft, kind: 'periodStart' | 'periodEnd', format: ProviderBillingQueryConfig['periodStart']['format']): void {
  const current = draft.billingQuery ?? structuredClone(DEFAULT_BILLING_QUERY)
  draft.billingQuery = { ...current, [kind]: { ...current[kind], format } }
}
function toQueryPeriod(period: ProviderBillingQueryConfig['periodStart'], fallback: string): ProviderBillingQueryConfig['periodStart'] {
  return period.target === 'query' ? period : { target: 'query', name: fallback, format: period.format }
}
function cleanObject<T extends object>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined)) as T
}
function removeAt(draft: Draft, key: 'endpoints' | 'modelProfiles', index: number): void { draft[key] = (draft[key] as unknown[] ?? []).filter((_, i) => i !== index) as never }
function setOptional(draft: Draft, key: string, value: unknown): void { if (value && typeof value === 'object' && Object.keys(value).length > 0) draft[key] = value; else delete draft[key] }
function splitList(value: string): string[] | undefined { const result = value.split(',').map((item) => item.trim()).filter(Boolean); return result.length ? result : undefined }
function numberOrUndefined(value: string): number | undefined { const n = Number(value); return value.trim() && Number.isFinite(n) ? n : undefined }
function mapToLines(value: Record<string, string> | undefined): string { return Object.entries(value ?? {}).map(([key, item]) => `${key}=${item}`).join('\n') }
function linesToMap(value: string): Record<string, string> | null | undefined {
  const result = new Map<string, string>()
  for (const line of value.split(/\r?\n/)) {
    if (!line.trim()) continue
    const index = line.indexOf('=')
    const key = line.slice(0, index).trim()
    const text = line.slice(index + 1).trim()
    if (index < 1 || !key || key === '__proto__' || !text || result.has(key)) return null
    result.set(key, text)
  }
  return result.size ? Object.fromEntries(result) : undefined
}
