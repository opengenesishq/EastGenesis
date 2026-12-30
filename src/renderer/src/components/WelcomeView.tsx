import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { EGButton, EGSelect, EGTextarea } from '../design-system'
import { HeaderIcon } from './ChatHeaderIcons'
import ComposerAction from './composer/ComposerAction'
import ComposerMenu from './composer/ComposerMenu'
import { ComposerSurface, ComposerToolbar, ComposerModelLabel } from './composer/ComposerSurface'
import { modelOptionsForProvider, useStore } from '../store'
import { useT } from '../i18n'
import { matchesDesktopShortcut } from '../desktop-keyboard'
import { AUTO_MODEL } from '../../../shared/types'
import type {
  LocalComputeActivationResult,
  LocalComputeUnavailableReason,
  TaskStrategy
} from '../../../shared/types'
import { useExperienceProjection } from './experience/ExperienceProjection'
import { startWelcomeLocalPlan, startWelcomeTask, useWelcomeReceiptOrigin, welcomeTaskStrategy } from './experience/welcome-personal-task'
import PersonalTaskRecoveryPanel from './experience/PersonalTaskRecoveryPanel'
import { PersonalTaskSubmissionError } from '../lib/personal-task-submission'
import { LEGACY_FORK_EXISTS, SESSION_SOURCE_CHANGED } from '../../../shared/session-conversation-source'
import AssistantStartNotice from './experience/AssistantStartNotice'
import FirstLaunchProviderOnboarding from './experience/FirstLaunchProviderOnboarding'
import { useAutosizeTextarea } from './useAutosizeTextarea'
import VoiceDraftInput from './VoiceDraftInput'
import { DesktopAssistButton } from './desktop-assist/DesktopAssist'
import {
  assistantSafeStartError,
  hasAvailableCompute,
  welcomeCredentialIssue,
  welcomeSessionOptions,
  welcomeValidationKey,
  welcomeWorkspaceValidationKey,
  type WelcomeSessionDraft
} from './experience/welcome-session-projection'
import { useWelcomeDraftController } from './experience/useWelcomeDraft'
import { WelcomeLegacyDraftNotice } from './experience/WelcomeLegacyDraftNotice'
import {
  patchFirstTaskOnboardingRecord,
  runFirstTaskSubmissionExclusive
} from './experience/first-task-onboarding'
import './welcome-simple.css'

type WelcomeStoreState = ReturnType<typeof useStore.getState>
const ProjectGoals = lazy(() => import('./studio/ProjectGoals'))
type WelcomeProjection = ReturnType<typeof useExperienceProjection>

function useLocalComputeActivation(
  projection: WelcomeProjection,
  providersLoaded: boolean,
  computeAvailable: boolean,
  activateLocalCompute: (options?: { startInstalled?: boolean }) => Promise<LocalComputeActivationResult>,
  updateWelcomeDraft: WelcomeStoreState['updateWelcomeDraft'],
  enabled = true
) {
  const [status, setStatus] = useState<'idle' | 'checking' | 'ready' | 'unavailable'>('idle')
  const ensure = useCallback(async (startInstalled = false): Promise<LocalComputeActivationResult> => {
    if (!enabled) return { status: 'unavailable', checkedAt: Date.now(), reason: 'runtime-stopped' }
    if (hasAvailableCompute(useStore.getState().providers)) {
      return { status: 'activated', checkedAt: Date.now() }
    }
    setStatus('checking')
    return activateLocalCompute({ startInstalled })
      .then((result) => {
        if (result.status !== 'activated' || !result.provider) {
          setStatus('unavailable')
          return result
        }
        updateWelcomeDraft({
          computeSelectionSource: 'default',
          providerId: result.provider.id,
          model: AUTO_MODEL
        })
        setStatus('ready')
        return result
      })
      .catch((): LocalComputeActivationResult => {
        setStatus('unavailable')
        return { status: 'unavailable', checkedAt: Date.now(), reason: 'runtime-stopped' }
      })
  }, [activateLocalCompute, updateWelcomeDraft, enabled])

  useEffect(() => {
    if (!enabled || !providersLoaded || projection !== 'assistant' || computeAvailable || status !== 'idle') return
    void ensure(false)
  }, [computeAvailable, ensure, projection, providersLoaded, status, enabled])

  return { localComputeStatus: status, ensureLocalCompute: ensure }
}

type WelcomeRecoveryKind = 'compute' | 'provider' | 'workspace'

function welcomeRecoveryKind(validationKey: string): WelcomeRecoveryKind | null {
  if (validationKey === 'errNeedProjectDir') return 'workspace'
  if (validationKey === 'assistantComputeUnavailable') return 'compute'
  return validationKey === 'explicitProviderRequired' ? 'provider' : null
}

interface WelcomeStartActionsInput {
  localPlan: boolean
  localBlock: string
  captureOrigin: () => () => boolean
  canChoosePlan: boolean
  canLeavePlan: boolean
  projection: WelcomeProjection
  sessionDraft: WelcomeSessionDraft
  text: string
  computeAvailable: boolean
  ensureLocalCompute: (startInstalled?: boolean) => Promise<LocalComputeActivationResult>
  startSessionWithPrompt: typeof startWelcomeTask
  refreshProviders: WelcomeStoreState['refreshProviders']
}

interface WelcomeStartFeedback {
  setBusy: (value: boolean) => void
  setComputeReason: (value: LocalComputeUnavailableReason | null) => void
  setError: (value: string) => void
  setRecoveryKind: (value: WelcomeRecoveryKind | null) => void
}

function localComputeValidationKey(reason: LocalComputeUnavailableReason | undefined):
  | 'assistantLocalRuntimeMissing'
  | 'assistantLocalRuntimeStartFailed'
  | 'assistantLocalModelMissing'
  | 'assistantComputeUnavailable' {
  if (reason === 'runtime-missing') return 'assistantLocalRuntimeMissing'
  if (reason === 'runtime-stopped') return 'assistantLocalRuntimeStartFailed'
  if (reason === 'model-missing') return 'assistantLocalModelMissing'
  return 'assistantComputeUnavailable'
}

function safeStartRecoveryKind(
  safeKey: ReturnType<typeof assistantSafeStartError>
): WelcomeRecoveryKind | null {
  if (safeKey === 'assistantWorkspaceUnavailable') return 'workspace'
  return safeKey ? 'compute' : null
}

function useWelcomeSubmitAction(
  input: WelcomeStartActionsInput,
  busy: boolean,
  feedback: WelcomeStartFeedback
) {
  const t = useT()
  return async (): Promise<void> => {
    const prompt = input.text.trim()
    if (!prompt || busy || input.localBlock) return
    const isCurrent = input.captureOrigin()
    await runFirstTaskSubmissionExclusive(async () => {
      if (!isCurrent()) return
      feedback.setBusy(true)
      const draft = input.sessionDraft
      // A work folder is optional context; the first screen always stays in
      // the single assistant conversation path.
      const effectiveProjection: WelcomeProjection = 'assistant'
      try {
        const workspaceValidationKey = welcomeWorkspaceValidationKey(draft)
        if (workspaceValidationKey) {
          feedback.setError(t(workspaceValidationKey))
          feedback.setRecoveryKind('workspace')
          feedback.setComputeReason(null)
          return
        }
        if (input.localPlan) {
          feedback.setError('')
          feedback.setRecoveryKind(null)
          feedback.setComputeReason(null)
          await startWelcomeLocalPlan(prompt, isCurrent)
          return
        }
        let available = input.computeAvailable
        let localResult: LocalComputeActivationResult | undefined
        if (effectiveProjection === 'assistant' && !available) {
          localResult = await input.ensureLocalCompute(true)
          available = localResult.status === 'activated'
        }
        const validationKey = welcomeValidationKey(effectiveProjection, draft, available)
        if (validationKey) {
          feedback.setError(t(localResult ? localComputeValidationKey(localResult.reason) : validationKey))
          feedback.setRecoveryKind(welcomeRecoveryKind(validationKey))
          feedback.setComputeReason(localResult?.reason ?? null)
          return
        }
        feedback.setError('')
        feedback.setRecoveryKind(null)
        feedback.setComputeReason(null)
        const savedDraft = JSON.stringify(useStore.getState().welcomeDraft)
        const options = welcomeSessionOptions(effectiveProjection, draft, prompt)
        const candidateSessionId = await input.startSessionWithPrompt(options, prompt, isCurrent)
        patchFirstTaskOnboardingRecord({
          candidateSessionId,
          // The first screen no longer has preset workflows; every request
          // follows the same direct task path.
          presetKey: 'custom',
          startedAt: Date.now()
        })
        if (options.forkFromSdkSessionId && JSON.stringify(useStore.getState().welcomeDraft) === savedDraft) useStore.getState().clearWelcomeDraft()
      } catch (err) {
        if (!isCurrent()) return
        const safeKey = err instanceof PersonalTaskSubmissionError ? null : assistantSafeStartError(input.projection, err)
        const zh = useStore.getState().settings.language === 'zh'
        const sourceChanged = err instanceof Error && err.message.includes(SESSION_SOURCE_CHANGED)
        const legacyTask = err instanceof Error && err.message.includes(LEGACY_FORK_EXISTS)
        feedback.setError(legacyTask
          ? zh
            ? '旧版本已创建一份个人任务，无法确认是否属于这次分叉。草稿已保留，请先在任务列表核对原任务，勿重复提交。'
            : 'An earlier version created a personal task whose source cannot be verified. Your draft was kept. Check the original task in your task list before trying again.'
          : sourceChanged ? zh
            ? '原任务、工作区或检查点已变更或存在冲突。草稿已保留，请核对历史记录后重试。'
            : 'The source task, workspace or checkpoint changed or conflicts with another record. Your draft was kept. Check your history and retry.'
          : safeKey ? t(safeKey) : err instanceof Error ? err.message : String(err))
        feedback.setRecoveryKind(sourceChanged || legacyTask ? null : safeStartRecoveryKind(safeKey))
        feedback.setComputeReason(null)
      } finally {
        feedback.setBusy(false)
      }
    })
  }
}

function useWelcomeRetryAction(
  input: WelcomeStartActionsInput,
  recoveryKind: WelcomeRecoveryKind | null,
  feedback: WelcomeStartFeedback
) {
  const t = useT()
  const retryLocalCompute = async (): Promise<void> => {
    const result = await input.ensureLocalCompute(true)
    if (result.status !== 'activated') await input.refreshProviders()
    const available = hasAvailableCompute(useStore.getState().providers)
    feedback.setError(available ? '' : t(localComputeValidationKey(result.reason)))
    feedback.setRecoveryKind(available ? null : 'compute')
    feedback.setComputeReason(available ? null : result.reason ?? null)
  }

  const retryProviderCompute = async (): Promise<void> => {
    await input.refreshProviders()
    const available = hasAvailableCompute(useStore.getState().providers)
    feedback.setError(available ? '' : t('explicitProviderRequired'))
    feedback.setRecoveryKind(available ? null : 'provider')
    feedback.setComputeReason(null)
  }

  return async (): Promise<void> => {
    const nextRecovery = recoveryKind ?? (input.projection === 'assistant' ? 'compute' : 'provider')
    feedback.setBusy(true)
    try {
      if (nextRecovery === 'compute') await retryLocalCompute()
      else await retryProviderCompute()
    } catch {
      feedback.setError(t(
        nextRecovery === 'provider' ? 'welcomeProviderRefreshFailed' : 'assistantComputeCheckFailed'
      ))
      feedback.setRecoveryKind(nextRecovery)
      feedback.setComputeReason(null)
    } finally {
      feedback.setBusy(false)
    }
  }
}

function useWelcomeStartActions(input: WelcomeStartActionsInput) {
  const t = useT()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [recoveryKind, setRecoveryKind] = useState<WelcomeRecoveryKind | null>(null)
  const [computeReason, setComputeReason] = useState<LocalComputeUnavailableReason | null>(null)
  const feedback = { setBusy, setComputeReason, setError, setRecoveryKind }
  const submit = useWelcomeSubmitAction(input, busy, feedback)
  const retryCompute = useWelcomeRetryAction(input, recoveryKind, feedback)

  const clearError = (): void => {
    setError('')
    setRecoveryKind(null)
    setComputeReason(null)
  }

  return {
    busy,
    localPlan: input.localPlan,
    localBlock: input.localBlock,
    captureOrigin: input.captureOrigin,
    canChoosePlan: input.canChoosePlan,
    canLeavePlan: input.canLeavePlan,
    taskStrategy: input.sessionDraft.taskStrategy,
    clearError,
    computeReason,
    error,
    recoveryKind,
    retryCompute,
    submit
  }
}

type WelcomeDraftController = ReturnType<typeof useWelcomeDraftController>
type WelcomeModelOptions = ReturnType<typeof modelOptionsForProvider>
type WelcomeStartActions = ReturnType<typeof useWelcomeStartActions>

function buildWelcomeSessionDraft(
  welcome: WelcomeDraftController,
  welcomeDraft: WelcomeStoreState['welcomeDraft'],
  taskStrategy: TaskStrategy
): WelcomeSessionDraft {
  return {
    cwd: welcome.cwd,
    driveMode: welcome.driveMode,
    model: welcome.model,
    taskStrategy,
    projectId: undefined,
    providerId: welcome.providerId,
    routingMode: welcome.routingMode,
    unassigned: true,
    forkFromSdkSessionId: welcomeDraft.forkFromSdkSessionId,
    forkCheckpointId: welcomeDraft.forkCheckpointId
  }
}

function useWelcomeModelOptions(
  welcome: WelcomeDraftController,
  providers: WelcomeStoreState['providers']
): { fixedModelOptions: WelcomeModelOptions; modelOptions: WelcomeModelOptions } {
  const t = useT()
  const modelOptions = useMemo(() => modelOptionsForProvider(
    providers,
    welcome.providerId,
    t('autoRoute'),
    welcome.model
  ), [providers, t, welcome.model, welcome.providerId])
  return {
    fixedModelOptions: modelOptions.filter((option) => option.value !== AUTO_MODEL),
    modelOptions
  }
}

function WelcomeComposerBar({
  actions,
  computeAvailable,
  fixedModelOptions,
  modelOptions,
  primary,
  onOpenSettings,
  providers,
  welcome
}: {
  actions: WelcomeStartActions
  computeAvailable: boolean
  fixedModelOptions: WelcomeModelOptions
  modelOptions: WelcomeModelOptions
  primary: Pick<React.ComponentProps<typeof ComposerAction>, 'action' | 'busy' | 'onClick' | 'labelOverride'>
  onOpenSettings: () => void
  providers: WelcomeStoreState['providers']
  welcome: WelcomeDraftController
}): React.JSX.Element {
  const zh = useStore(state => state.settings.language === 'zh')
  const voiceDraftId = useRef(`draft:${crypto.randomUUID()}`)
  const t = useT()
  const strategyLabel = t(({ view: 'taskStrategyView', plan: 'taskStrategyPlan', execute: 'taskStrategyExecute' } as const)[actions.taskStrategy])
  const strategyHint = t(({ view: 'taskStrategyViewDescription', plan: 'taskStrategyPlanDescription', execute: 'taskStrategyExecuteDescription' } as const)[actions.taskStrategy])
  const hasFixedModels = fixedModelOptions.length > 0
  // A stable "first fixed model" keeps the Fixed-model option re-selectable
  // when the user switches modes without re-picking a specific model.
  const firstFixedModel = fixedModelOptions[0]?.value ?? ''
  const selectedProvider = providers.find(provider => provider.id === welcome.providerId)?.name
  const scopeLabel = primary.labelOverride ? (zh ? '暂不可用' : 'Unavailable')
    : !computeAvailable ? (zh ? '未连接' : 'Not connected') : welcome.routingMode === 'global' ? (zh ? '跨厂商自动' : 'Across providers')
    : welcome.routingMode === 'provider' ? (zh ? '厂商内自动' : 'In provider')
      : welcome.model || (zh ? '固定模型' : 'Fixed model')
  const scopeHintText = welcome.routingMode === 'global'
    ? (zh ? '跨厂商自动 · 主线路不可用将切换到备用线路' : 'Across providers · falls back to backup when primary fails')
    : welcome.routingMode === 'provider'
      ? (zh ? '仅当前厂商 · 主线路' : 'Current provider only')
      : hasFixedModels
        ? (zh ? `固定模型 · ${welcome.model}` : `Fixed model · ${welcome.model}`)
        : ''
  return (
    <ComposerToolbar surface="welcome">
      {computeAvailable && primary.action === 'send' && <EGButton variant="ghost" className="welcome-advanced-trigger"
        aria-label={zh ? '打开模型设置' : 'Open model settings'} title={zh ? '模型与连接设置' : 'Model and connection settings'}
        onClick={onOpenSettings} icon={<HeaderIcon name="modelSettings" />} />}
      <span className="welcome-task-strategy" role="status" data-welcome-task-strategy={actions.taskStrategy}
        title={strategyHint} aria-label={`${t('taskStrategy')} · ${strategyLabel}`}>{strategyLabel}</span>
      {computeAvailable && !actions.localPlan && selectedProvider && welcome.routingMode !== 'global' &&
        <span className="welcome-provider-name" title={selectedProvider}>{selectedProvider}</span>}
      {actions.localPlan ? <div className="welcome-local-actions">
        {actions.canLeavePlan && <EGButton variant="text" size="sm" data-welcome-leave-plan disabled={actions.busy}
          onClick={() => { actions.clearError(); welcome.update({ localPlanOnly: undefined }) }}>
          {zh ? '返回' : 'Back'}
        </EGButton>}
        <EGButton variant="text" size="sm" data-welcome-connect disabled={actions.busy} onClick={onOpenSettings}>
          {zh ? '连接模型' : 'Connect model'}
        </EGButton>
      </div> : actions.canChoosePlan ? <EGButton variant="text" size="sm" data-welcome-choose-plan disabled={actions.busy}
        onClick={() => { actions.clearError(); welcome.update({ localPlanOnly: true }) }}>
        {zh ? '本地规划' : 'Plan locally'}
      </EGButton> : <div className="welcome-model-picker" data-welcome-model-picker>
        <ComposerMenu
          className="welcome-model-menu"
          label={`${zh ? '选择模型与路由' : 'Choose model and routing'} · ${scopeLabel}`}
          trigger={<ComposerModelLabel label={scopeLabel} />}
        >
          <div className="welcome-model-options">
            {welcome.routingMode === 'provider' && providers.length > 1 && (
              <EGSelect native
                className="welcome-model-select welcome-provider-select"
                data-welcome-routing-control="provider"
                aria-label={zh ? '选择模型厂商' : 'Choose provider'}
                value={welcome.providerId}
                onChange={(event) => welcome.setProvider(event.target.value)}
              >
                <option value="" disabled>{zh ? '选择厂商' : 'Choose provider'}</option>
                {providers.map(provider => {
                  const available = hasAvailableCompute([provider])
                  const reason = provider.credentialSelectable === false && provider.credentialRouteReason
                  return <option key={provider.id} value={provider.id} disabled={!available}>{provider.name}
                    {available ? '' : ' · ' + (reason || (zh ? '暂不可用' : 'Unavailable'))}</option>
                })}
              </EGSelect>
            )}
            {welcome.routingMode === 'fixed' && (
              <EGSelect native
                className="welcome-model-select"
                data-welcome-routing-control="model"
                aria-label={zh ? '选择模型' : 'Choose model'}
                value={welcome.model}
                disabled={!hasFixedModels}
                onChange={(event) => welcome.update({ computeSelectionSource: 'user', routingMode: 'fixed', model: event.target.value })}
              >
                <option value="" disabled>{hasFixedModels ? (zh ? '选择模型' : 'Choose a model') : (zh ? '先连接模型' : 'Connect a model first')}</option>
                {hasFixedModels && modelOptions.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
              </EGSelect>
            )}
            <div className="welcome-scope-control" data-welcome-routing-control="scope" role="group" aria-label={zh ? '模型调度范围' : 'Routing scope'}>
              <EGButton bare type="button" className={`welcome-scope-option${welcome.routingMode === 'provider' ? ' is-active' : ''}`} data-welcome-scope="provider" aria-pressed={welcome.routingMode === 'provider'} disabled={!computeAvailable} onClick={() => welcome.setRoutingMode('provider', firstFixedModel)}>{zh ? '厂商内自动' : 'In provider'}</EGButton>
              <EGButton bare type="button" className={`welcome-scope-option${welcome.routingMode === 'global' ? ' is-active' : ''}`} data-welcome-scope="global" aria-pressed={welcome.routingMode === 'global'} disabled={!computeAvailable} onClick={() => welcome.setRoutingMode('global', firstFixedModel)}>{zh ? '跨厂商自动' : 'Across providers'}</EGButton>
              <EGButton bare type="button" className={`welcome-scope-option${welcome.routingMode === 'fixed' ? ' is-active' : ''}`} data-welcome-scope="fixed" aria-pressed={welcome.routingMode === 'fixed'} disabled={!hasFixedModels} onClick={() => welcome.setRoutingMode('fixed', firstFixedModel)}>{zh ? '固定模型' : 'Fixed model'}</EGButton>
            </div>
            <div className="welcome-scope-hint" data-welcome-scope-preview>{scopeHintText}</div>
          </div>
        </ComposerMenu>
      </div>}
      {!actions.localPlan && <DesktopAssistButton text={welcome.text} providerId={welcome.providerId} model={welcome.model} disabled={actions.busy}/>}
      {!actions.localPlan && <VoiceDraftInput contextId={voiceDraftId.current} disabled={actions.busy}
        onOpenSettings={() => useStore.getState().setShowSettings(true, 'voice')}
        onInsert={transcript => {
          const current = useStore.getState().welcomeDraft.text
          welcome.update({ text: current ? `${current}\n${transcript}` : transcript })
        }} />}
      <ComposerAction
        surface="welcome" {...primary}
        disabled={!!actions.localBlock || (primary.action !== 'connect' && !welcome.text.trim())}
      />
    </ComposerToolbar>
  )
}

function WelcomeComposer({
  actions,
  computeAvailable,
  fixedModelOptions,
  modelOptions,
  localComputeStatus,
  onBrowse,
  onOpenSettings,
  providers,
  textareaRef,
  welcome,
  welcomeDraft
}: {
  actions: WelcomeStartActions
  computeAvailable: boolean
  fixedModelOptions: WelcomeModelOptions
  modelOptions: WelcomeModelOptions
  localComputeStatus: ReturnType<typeof useLocalComputeActivation>['localComputeStatus']
  onBrowse: () => void
  onOpenSettings: () => void
  providers: WelcomeStoreState['providers']
  textareaRef: React.RefObject<HTMLTextAreaElement>
  welcome: WelcomeDraftController
  welcomeDraft: WelcomeStoreState['welcomeDraft']
}): React.JSX.Element {
  const t = useT()
  const zh = useStore(state => state.settings.language === 'zh')
  const shortcuts = useStore(state => state.settings.desktopShortcuts)
  const pendingFork = useStore(state => state.welcomeForkPending)
  const issue = welcomeCredentialIssue(providers, welcome.providerId, welcome.routingMode)
  const awaitingModel = !!issue || (!computeAvailable && localComputeStatus !== 'ready')
  const busy = actions.busy || (!actions.localPlan && !computeAvailable && localComputeStatus === 'checking')
  const activate = (): void => {
    if (busy || actions.localBlock) return
    if (awaitingModel && !actions.localPlan) onOpenSettings()
    else void actions.submit()
  }
  const onKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>): void => {
    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return
    if (!matchesDesktopShortcut(event.nativeEvent, 'sendMessage', shortcuts)) return
    event.preventDefault()
    if (!event.repeat && welcome.text.trim()) activate()
  }

  useAutosizeTextarea(textareaRef, welcome.text)
  return (
    <div className="welcome-compose-dock">
      <ComposerSurface surface="welcome">
        {pendingFork && <WelcomeLegacyDraftNotice zh={zh} />}
        {welcomeDraft.forkFromSdkSessionId ? <div className="welcome-fork-source">{t('conversationForkSource', { title: welcomeDraft.forkSourceTitle ?? t('conversation') })}</div> : null}
        <EGTextarea
          ref={textareaRef}
          aria-label={zh ? '新任务' : 'New task'}
          className="welcome-composer-input"
          placeholder={zh ? '输入任务或问题…' : 'Describe a task or ask a question…'}
          value={welcome.text}
          rows={1}
          onChange={(event) => welcome.update({ text: event.target.value, ...(actions.localPlan ? { localPlanOnly: true } : {}) })}
          onKeyDown={onKeyDown}
          data-composer-autosize="true"
          autoFocus
        />
        <WelcomeComposerBar
          actions={actions}
          computeAvailable={computeAvailable}
          fixedModelOptions={fixedModelOptions}
          modelOptions={modelOptions}
          primary={{ action: actions.localPlan ? 'local-plan' : awaitingModel ? 'connect' : 'send', busy, onClick: activate,
            labelOverride: actions.localPlan ? (zh ? '生成本地计划' : 'Create local plan') :
              issue ? (zh ? '连接设置' : 'Settings') : undefined }}
          onOpenSettings={onOpenSettings}
          providers={providers}
          welcome={welcome}
        />
      </ComposerSurface>
      {actions.localPlan && <p id="welcome-local-note" data-welcome-local-note data-welcome-local-blocked={!!actions.localBlock || undefined} role="status">
        {actions.localBlock || (zh ? '只在本机生成待审核计划，不发送给模型，也不执行任务。' : 'Creates a plan locally for review. Nothing is sent to a model or executed.')}
      </p>}
      <PersonalTaskRecoveryPanel refreshKey={actions.busy} captureOrigin={actions.captureOrigin} />
      <AssistantStartNotice
        busy={actions.busy}
        computeReason={actions.computeReason}
        error={actions.error || (actions.localPlan ? '' : issue) || ''}
        recoveryKind={actions.error ? actions.recoveryKind : issue ? 'provider' : null}
        configurationInComposer={!!issue && !actions.error}
        onChooseWorkspace={onBrowse}
        onOpenSettings={onOpenSettings}
        onRetry={() => {
          if (issue && !actions.error) void useStore.getState().refreshProviders().catch(() => {})
          else void actions.retryCompute()
        }}
      />
    </div>
  )
}

/** 首屏打开即输入，任务策略决定后端派生的权限模式。 */
export default function WelcomeView(): React.JSX.Element {
  const [goalsOpen, setGoalsOpen] = useState(false)
  const captureOrigin = useWelcomeReceiptOrigin(goalsOpen)
  const t = useT()
  const projection = useExperienceProjection()
  const settings = useStore((state) => state.settings)
  const providers = useStore((state) => state.providers)
  const providersLoaded = useStore((state) => state.providersLoaded)
  const projects = useStore((state) => state.projects)
  const welcomeDraft = useStore((state) => state.welcomeDraft)
  const requestedProjectId = useStore((state) => state.newSessionProjectId)
  const startSessionWithPrompt = startWelcomeTask
  const refreshProviders = useStore((state) => state.refreshProviders)
  const activateLocalCompute = useStore((state) => state.activateLocalCompute)
  const setShowSettings = useStore((state) => state.setShowSettings)
  const welcome = useWelcomeDraftController({
    projects,
    providers,
    requestedProjectId,
    settings,
    preferInitialProject: projection !== 'assistant'
  })
  const { text } = welcome
  const strategy = welcomeTaskStrategy(settings, welcomeDraft)
  const taRef = useRef<HTMLTextAreaElement>(null)
  const computeAvailable = hasAvailableCompute(providers)
  const issue = welcomeCredentialIssue(providers, welcome.providerId, welcome.routingMode)
  const availableForDraft = computeAvailable && !issue
  const personalText = !welcomeDraft.forkFromSdkSessionId && !welcomeDraft.forkCheckpointId &&
    !welcome.cwd && (!welcomeDraft.projectChoice || welcomeDraft.projectChoice === '__unassigned__')
  const supportsLocalPlan = personalText && strategy !== 'view'
  const offline = providersLoaded && !availableForDraft
  // An offline draft stays offline when a folder, policy or provider changes.
  const localPlan = !!welcomeDraft.localPlanOnly || (supportsLocalPlan && offline && strategy === 'plan')
  const zh = settings.language === 'zh'
  const localBlock = !localPlan ? '' : strategy === 'view'
    ? (zh ? '当前只能查看，无法生成计划。草稿已保留，未发送。' : 'View only. Your draft is saved locally and has not been sent.')
    : !personalText ? (zh ? '本地规划仅支持个人文本任务。草稿已保留，未发送。' : 'Local planning requires a personal text task. Your draft was not sent.')
    : text.trim().length > 20_000 ? (zh ? '请将目标缩短到 2 万字以内。草稿未发送。' : 'Shorten the goal to 20,000 characters or fewer. Nothing was sent.')
    : ''
  const taskStrategy = localPlan && supportsLocalPlan ? 'plan' : strategy
  useEffect(() => {
    if (localPlan && text.trim() && !welcomeDraft.localPlanOnly) welcome.update({ localPlanOnly: true })
  }, [localPlan, text, welcomeDraft.localPlanOnly, welcome.update])
  const retryAt = Math.min(...providers.map(provider => provider.credentialRetryAt ?? Infinity))
  useEffect(() => {
    if (!Number.isFinite(retryAt)) return
    // Refresh the local catalog only. Retrying a message needs user input.
    const timer = window.setTimeout(() => { void refreshProviders().catch(() => {}) }, Math.max(100, retryAt - Date.now() + 50))
    return () => window.clearTimeout(timer)
  }, [retryAt, refreshProviders])
  const { localComputeStatus, ensureLocalCompute } = useLocalComputeActivation(
    projection,
    providersLoaded,
    computeAvailable,
    activateLocalCompute,
    welcome.update,
    !issue && !localPlan
  )
  const sessionDraft = buildWelcomeSessionDraft(
    welcome,
    welcomeDraft,
    taskStrategy
  )
  const actions = useWelcomeStartActions({
    localPlan,
    localBlock,
    captureOrigin,
    canChoosePlan: offline && supportsLocalPlan && strategy === 'execute',
    canLeavePlan: !supportsLocalPlan || strategy === 'execute' || availableForDraft,
    projection,
    sessionDraft,
    text,
    computeAvailable,
    ensureLocalCompute,
    startSessionWithPrompt,
    refreshProviders
  })
  const { fixedModelOptions, modelOptions } = useWelcomeModelOptions(welcome, providers)

  const browse = async (): Promise<void> => {
    const dir = await window.agentDesk.pickDirectory()
    if (!dir) return
    welcome.setPickedDirectory(dir)
    actions.clearError()
  }

  return (
    <div className="welcome welcome-hero welcome-simple-shell">
      <FirstLaunchProviderOnboarding />
      <div className="welcome-stage">
        <div className="welcome-hero-inner">
          <h1 className="welcome-ask" data-welcome-heading="true">{t('welcomeAsk')}</h1>
          <WelcomeComposer
            actions={actions}
            computeAvailable={computeAvailable}
            fixedModelOptions={fixedModelOptions}
            modelOptions={modelOptions}
            localComputeStatus={localComputeStatus}
            onBrowse={() => void browse()}
            onOpenSettings={() => setShowSettings(true, 'providers', 'welcome-provider-recovery')}
            providers={providers}
            textareaRef={taRef}
            welcome={welcome}
            welcomeDraft={welcomeDraft}
          />
          <EGButton variant="text" size="sm" data-open-goals aria-haspopup="dialog"
            onClick={() => setGoalsOpen(true)}>{settings.language === 'zh' ? '项目目标' : 'Project goals'}</EGButton>
          {goalsOpen && <Suspense fallback={null}>
            <ProjectGoals zh={settings.language === 'zh'} initialObjective={text} onClose={() => setGoalsOpen(false)} />
          </Suspense>}
        </div>
      </div>
    </div>
  )
}
