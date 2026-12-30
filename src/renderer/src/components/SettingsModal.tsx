import { DisclosureSummary } from './DisclosureSummary'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeft,
  Bell,
  Blocks,
  Clock3,
  Coins,
  Database,
  FolderCog,
  LayoutDashboard,
  Mic,
  Monitor,
  Ghost,
  Cpu,
  Palette,
  Plug,
  Search,
  Settings2,
  ShieldCheck,
  Sparkles
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { DRIVE_MODE_OPTIONS, modelOptionsForProvider, PERMISSION_OPTIONS, STRATEGY_OPTIONS, useStore } from '../store'
import type { SettingsTab } from '../store/settings-navigation'
import { useT } from '../i18n'
import { useTemporaryToolGrants } from '../hooks/use-temporary-tool-grants'
import { EGActionIcon, EGButton, EGCheck, EGInput, EGModal, EGSelect } from '../design-system'
import { AUTO_MODEL } from '../../../shared/types'
import { validateDesktopShortcuts } from '../../../shared/desktop-shortcuts'
import GitPreferences from './settings/GitPreferences'
import type {
  CaoGenDriveMode,
  EngineInfo,
  McpProbeResult,
  PermissionRuleConfig,
  PermissionRuleRiskOperator,
  PermissionModeId,
  PluginRegistryItem,
  PluginRegistryView,
  ProviderHealthView,
  ProviderModelFetchError,
  ProviderView,
  SchedulerStrategy,
  SessionMeta,
  ToolRiskLevel,
  ToolSemanticCapability
} from '../../../shared/types'
import ProviderEditor from './ProviderEditor'
import type { ProviderExitGuard } from './use-provider-exit'
import ControlCenter from './ControlCenterWithWorkflow'
import ProviderList from './settings/ProviderList'
import { useProviderRecoverySettings } from './settings/useProviderRecoverySettings'
import MigrationManager from './settings/MigrationManager'
import { requireMcpProbeResults } from '../store/task-recovery-actions'
import NotificationConnectorManager from './settings/NotificationConnectorManager'
import UsageAndCosts from './settings/UsageAndCosts'
import ProviderGatewayPanel from './settings/ProviderGatewayPanel'
import DataRetentionSettings from './settings/DataRetentionSettings'
import RoutingRulesPanel from './settings/RoutingRulesPanel'
import DesktopPreferences from './settings/DesktopPreferences'
import VoiceInputSettings from './settings/VoiceInputSettings'
import NotificationPreferences from './settings/NotificationPreferences'
import TerminalPreferences from './settings/TerminalPreferences'
import WorkspaceBehaviorPreferences from './settings/WorkspaceBehaviorPreferences'
import ArchivedTaskSettings from './settings/ArchivedTaskSettings'
import LocalProfileSettings from './settings/LocalProfileSettings'
import LocalRuntimeSettings from './settings/LocalRuntimeSettings'
import WslSettings from './settings/WslSettings'
import FeedbackSettings from './settings/FeedbackSettings'
import DesktopStatus from './settings/DesktopStatus'
import BrowserPreferences from './settings/BrowserPreferences'
import './settings/desktop-settings.css'
import './settings/settings-layout.css'
type ProviderSettingsSurface = 'configuration' | 'gateway' | 'usage'
type ProviderProbeState = {
  providerId: string
  ok: boolean
  message: string
  error?: ProviderModelFetchError
} | null

/** Keep old deep links usable after retiring the project/persona/companion and 1.0 scope-cut tabs. */
function normalizeSettingsTab(value: SettingsTab | string): SettingsTab {
  if (value === 'office') return 'appearance'
  if (value === 'project' || value === 'persona' || value === 'companion' || value === 'appshots' || value === 'remote' || value === 'ssh' || value === 'remote-hosts' || value === 'computer-history') return 'general'
  return value as SettingsTab
}
const PERMISSION_CAPABILITY_OPTIONS: Array<{ value: ToolSemanticCapability; labelKey: string }> = [
  { value: 'workspaceRead', labelKey: 'permissionCapabilityWorkspaceRead' },
  { value: 'workspaceWrite', labelKey: 'permissionCapabilityWorkspaceWrite' },
  { value: 'terminal', labelKey: 'permissionCapabilityTerminal' },
  { value: 'browser', labelKey: 'permissionCapabilityBrowser' },
  { value: 'network', labelKey: 'permissionCapabilityNetwork' }
]

const PERMISSION_RISK_LEVELS: ToolRiskLevel[] = ['low', 'medium', 'high', 'critical']

function permissionRuleMissingSelector(rule: PermissionRuleConfig): boolean {
  return !rule.toolPattern.trim() && !rule.pathPattern.trim() && !rule.commandPattern.trim() &&
    !rule.networkHostPattern.trim() && !rule.guiApplicationPattern.trim() &&
    !rule.guiWindowPattern.trim() && !rule.mcpToolPattern.trim() &&
    !rule.mcpArgumentPointer.trim() && !rule.mcpArgumentPattern.trim() &&
    rule.capabilityScope.length === 0 && !rule.requirePostcondition && !rule.riskLevel
}

const TASK_MODEL_ROLE_OPTIONS = [
  { labelKey: 'modelRoleResearch', providerKey: 'researchProviderId', modelKey: 'researchModel' },
  { labelKey: 'modelRolePlanning', providerKey: 'planningProviderId', modelKey: 'planningModel' },
  { labelKey: 'modelRoleCoding', providerKey: 'codingProviderId', modelKey: 'codingModel' },
  { labelKey: 'modelRoleTesting', providerKey: 'testingProviderId', modelKey: 'testingModel' },
  { labelKey: 'modelRoleDocumentation', providerKey: 'documentationProviderId', modelKey: 'documentationModel' }
] as const

function uniqueModelOptions(
  providers: ProviderView[],
  providerId: string,
  currentModel: string
): Array<{ value: string; label: string }> {
  const seen = new Set<string>()
  const options: Array<{ value: string; label: string }> = []
  const add = (value: string, label = value): void => {
    const clean = value.trim()
    if (!clean || seen.has(clean)) return
    seen.add(clean)
    options.push({ value: clean, label })
  }
  const scopedProviders = providerId ? providers.filter((provider) => provider.id === providerId) : providers
  for (const provider of scopedProviders) {
    for (const model of provider.models) add(model)
  }
  add(currentModel)
  return options
}

function ProviderSettingsSection({ surface, providers, health, providerProbe, checkingProviderId, onSurfaceChange, onAdd, onProbe, onEdit, onRemove }: {
  surface: ProviderSettingsSurface
  providers: ProviderView[]
  health: ProviderHealthView[]
  providerProbe: ProviderProbeState
  checkingProviderId: string
  onSurfaceChange: (surface: ProviderSettingsSurface) => void
  onAdd: () => void
  onProbe: (provider: ProviderView) => void
  onEdit: (provider: ProviderView | 'new') => void
  onRemove: (provider: ProviderView) => void
}): React.JSX.Element {
  const t = useT()
  const surfaces: Array<[ProviderSettingsSurface, string]> = [
    ['configuration', t('providerSettingsConfiguration')],
    ['gateway', t('providerSettingsGateway')],
    ['usage', t('providerSettingsUsage')]
  ]
  return <>
    <nav className="provider-settings-surfaces" aria-label={t('providerSettingsViews')}>
      {surfaces.map(([value, label]) => (
        <EGButton
          type="button"
          variant="text"
          key={value}
          className={surface === value ? 'active' : ''}
          aria-current={surface === value ? 'page' : undefined}
          data-provider-surface={value}
          onClick={() => onSurfaceChange(value)}
        >
          {label}
        </EGButton>
      ))}
    </nav>
    {surface === 'configuration' && <ProviderList providers={providers} health={health} providerProbe={providerProbe} checkingProviderId={checkingProviderId} onAdd={onAdd} onProbe={onProbe} onEdit={onEdit} onRemove={onRemove} />}
    {surface === 'usage' && <UsageAndCosts providers={providers} />}
    {surface === 'gateway' && <ProviderGatewayPanel />}
  </>
}

export default function SettingsPage(): React.JSX.Element {
  const t = useT()
  const settings = useStore((s) => s.settings)
  const providers = useStore((s) => s.providers)
  const history = useStore((s) => s.history)
  const sessionOrder = useStore((s) => s.order)
  const sessions = useStore((s) => s.sessions)
  const updateSettings = useStore((s) => s.updateSettings)
  const updateProvider = useStore((s) => s.updateProvider)
  const deleteProvider = useStore((s) => s.deleteProvider)
  const refreshProviders = useStore((s) => s.refreshProviders)
  const setShowSettings = useStore((s) => s.setShowSettings)
  const { closeEditor, editing, setEditing } = useProviderRecoverySettings(providers)
  const exitGuard = useRef<ProviderExitGuard>(null)
  const [removeTarget, setRemoveTarget] = useState<ProviderView | null>(null)
  const [removeError, setRemoveError] = useState(false)
  const [removing, setRemoving] = useState(false)
  const removePending = useRef(false)
  const removeStale = removeTarget && !providers.some(p => p.id === removeTarget.id &&
    p.createdAt === removeTarget.createdAt && p.name === removeTarget.name &&
    p.baseUrl === removeTarget.baseUrl && p.engine === removeTarget.engine)
  const settingsTab = useStore((s) => s.settingsTab)
  // The experimental palace surface is paused. Keep old deep links readable,
  // but send them to the normal appearance settings instead of exposing a
  // dormant 3D entry point in the product shell.
  const [tab, setTab] = useState<SettingsTab>(() => normalizeSettingsTab(settingsTab))
  const [settingsSearch, setSettingsSearch] = useState('')
  const [providerSurface, setProviderSurface] = useState<ProviderSettingsSurface>('configuration')
  const tabsRef = useRef<HTMLElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const paneRef = useRef<HTMLElement>(null)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const directoryScroll = useRef(0)
  const restoreDirectory = useRef(false)
  // 宽窗同时显示两栏。窄窗普通入口先显示目录，深链直接进入对应详情。
  const [settingsView, setSettingsView] = useState<'directory' | 'detail'>(() =>
    !editing && settingsTab === 'general' ? 'directory' : 'detail'
  )
  // 本地草稿,保存时统一提交
  const [draft, setDraft] = useState(settings)
  const draftBaseline = useRef(settings)
  const draftChanges = Object.fromEntries(Object.entries(draft).filter(([key, value]) =>
    key !== 'modelRoutingRules' && JSON.stringify(value) !== JSON.stringify(draftBaseline.current[key as keyof typeof draft])
  )) as Partial<typeof draft>
  const hasDraftChanges = Object.keys(draftChanges).length > 0
  const [health, setHealth] = useState<ProviderHealthView[]>([])
  const temporary = useTemporaryToolGrants('all', tab === 'permissions')
  const [checkingProviderId, setCheckingProviderId] = useState('')
  const [providerProbe, setProviderProbe] = useState<ProviderProbeState>(null)
  const [engines, setEngines] = useState<EngineInfo[]>([])
  const [pluginRegistry, setPluginRegistry] = useState<PluginRegistryView | undefined>(undefined)
  const [mcpProbeResults, setMcpProbeResults] = useState<Record<string, McpProbeResult>>({})
  const [controlLoading, setControlLoading] = useState(false)
  const [controlMcpProbing, setControlMcpProbing] = useState(false)
  const [controlError, setControlError] = useState('')
  const [saving, setSaving] = useState(false)
  const [saveIssue, setSaveIssue] = useState<{ kind: 'emptyRule' } | { kind: 'other'; message: string } | null>(null)
  const hasEmptyRule = draft.permissionRules.some(permissionRuleMissingSelector)
  const saveError = saveIssue?.kind === 'emptyRule' ? t('permissionRuleMissingSelector') : saveIssue?.message
  const activeSession = useStore((s) => (s.activeId ? s.sessions[s.activeId] : undefined))
  const activeId = useStore((s) => s.activeId)
  const projects = useStore((s) => s.projects)
  const selectedDrive = DRIVE_MODE_OPTIONS.find((option) => option.value === draft.driveMode) ?? DRIVE_MODE_OPTIONS[1]
  const activeSessions = useMemo<SessionMeta[]>(
    () => sessionOrder.flatMap((sessionId) => {
      const session = sessions[sessionId]
      return session ? [session.meta] : []
    }),
    [sessionOrder, sessions]
  )

  useEffect(() => {
    void window.agentDesk.listProviderHealth().then(setHealth)
  }, [])

  useEffect(() => {
    if (!settingsTab) return
    setTab(normalizeSettingsTab(settingsTab))
    setSettingsView(settingsTab === 'general' ? 'directory' : 'detail')
  }, [settingsTab])

  useEffect(() => {
    if (tab === 'control') void refreshControlCenter()
  }, [tab, activeId])

  useLayoutEffect(() => {
    if (paneRef.current) paneRef.current.scrollTop = 0
  }, [tab, editing])

  useLayoutEffect(() => {
    const directory = tabsRef.current
    if (!directory) return
    const selected = directory.querySelector<HTMLButtonElement>(`[data-settings-tab="${tab}"]`)
    if (restoreDirectory.current) {
      restoreDirectory.current = false
      directory.scrollTop = directoryScroll.current
      ;(selected ?? searchRef.current)?.focus({ preventScroll: true })
    }
    if (directory.clientWidth) selected?.scrollIntoView({ block: 'nearest' })
    else if (!editing) headingRef.current?.focus({ preventScroll: true })
  }, [settingsView, tab, editing])

  // 仅在点击保存后定位空规则。修改或移除最后一条空规则时清除这一类提示，保留真实保存失败。
  useLayoutEffect(() => {
    if (saveIssue?.kind !== 'emptyRule') return
    if (!hasEmptyRule) {
      setSaveIssue(null)
      return
    }
    paneRef.current?.querySelector<HTMLInputElement>('[data-rule-missing-selector] .permission-rule-targets input')?.focus()
  }, [saveIssue, hasEmptyRule])

  const selectTab = (next: SettingsTab): void => {
    if (exitGuard.current && !exitGuard.current()) return
    directoryScroll.current = tabsRef.current?.scrollTop ?? 0
    setEditing(null)
    setTab(next)
    setSettingsView('detail')
  }

  const set = <K extends keyof typeof draft>(key: K, val: (typeof draft)[K]): void =>
    setDraft((d) => ({ ...d, [key]: val }))
  const patchDraft = (patch: Partial<typeof draft>): void =>
    setDraft((d) => ({ ...d, ...patch }))
  const setBudget = (value: string): void => {
    const budget = Number(value)
    set('budgetUsdPerSession', Number.isFinite(budget) && budget > 0 ? budget : 0)
  }
  const setMonthlyBudget = (value: string): void => {
    const budget = Number(value)
    set('budgetUsdPerMonth', Number.isFinite(budget) && budget > 0 ? budget : 0)
  }
  const setProviderCircuitBreaker = (patch: Partial<typeof draft.providerCircuitBreaker>): void =>
    setDraft((d) => ({
      ...d,
      providerCircuitBreaker: { ...d.providerCircuitBreaker, ...patch }
    }))
  const setRoutingExpertPolicy = (patch: Partial<typeof draft.routingExpertPolicy>): void =>
    setDraft((d) => ({
      ...d,
      routingExpertPolicy: { ...d.routingExpertPolicy, ...patch }
    }))
  const setRoutingProviderAllowed = (providerId: string, allowed: boolean): void => {
    setDraft((d) => {
      const allIds = providers.map((provider) => provider.id)
      const current = d.routingExpertPolicy.allowedProviderIds
      const effective = current.length === 0 ? allIds : current
      const next = allowed
        ? [...new Set([...effective, providerId])]
        : effective.filter((id) => id !== providerId)
      return {
        ...d,
        routingExpertPolicy: {
          ...d.routingExpertPolicy,
          allowedProviderIds: next.length === allIds.length ? [] : next
        }
      }
    })
  }
  const updatePermissionRule = (id: string, patch: Partial<PermissionRuleConfig>): void =>
    setDraft((d) => ({
      ...d,
      permissionRules: d.permissionRules.map((rule) => rule.id === id ? { ...rule, ...patch } : rule)
    }))
  const addPermissionRule = (): void =>
    setDraft((d) => ({ ...d, permissionRules: [...d.permissionRules, createPermissionRule()] }))
  const deletePermissionRule = (id: string): void =>
    setDraft((d) => ({
      ...d,
      permissionRules: d.permissionRules.filter((rule) => rule.id !== id)
    }))

  const closeSettings = (): void => {
    if (saving) return
    void refreshProviders().catch(() => undefined)
    setShowSettings(false)
  }

  const save = async (): Promise<void> => {
    if (saving) return
    try { if (draft.desktopShortcuts) validateDesktopShortcuts(draft.desktopShortcuts) }
    catch (error) { setSaveIssue({ kind: 'other', message: error instanceof Error ? error.message : String(error) }); return }
    if (hasEmptyRule) {
      selectTab('permissions')
      setSaveIssue({ kind: 'emptyRule' })
      return
    }
    setSaving(true)
    setSaveIssue(null)
    try {
      // Routing rules have their own versioned CAS editor. Do not include the
      // legacy field in ordinary settings writes: once V1 is active, the main
      // process intentionally rejects that domain on this path.
      await updateSettings(draftChanges)
      await refreshProviders()
      setShowSettings(false)
    } catch (error) {
      setSaveIssue({ kind: 'other', message: error instanceof Error && error.message ? error.message : t('settingsSaveFailed') })
    } finally {
      setSaving(false)
    }
  }

  const refreshControlCenter = async (): Promise<void> => {
    setControlLoading(true)
    setControlError('')
    try {
      await refreshProviders()
      const [nextHealth, nextEngines, nextPluginRegistry] = await Promise.all([
        window.agentDesk.listProviderHealth(),
        window.agentDesk.listEngines(),
        window.agentDesk.scanPluginRegistry(activeId ?? undefined)
      ])
      setHealth(nextHealth)
      setEngines(nextEngines)
      setPluginRegistry(nextPluginRegistry)
    } catch (err) {
      setControlError(err instanceof Error ? err.message : String(err))
    } finally {
      setControlLoading(false)
    }
  }

  const probeControlMcp = async (items: PluginRegistryItem[]): Promise<void> => {
    setControlMcpProbing(true)
    setControlError('')
    try {
      const results = await requireMcpProbeResults(await window.agentDesk.probeMcpServers(items, activeId ?? undefined), () => useStore.getState().refreshTaskSnapshots())
      setMcpProbeResults((prev) => {
        const merged = { ...prev }
        for (const result of results) merged[result.id] = result
        return merged
      })
    } catch (err) {
      setControlError(err instanceof Error ? err.message : String(err))
    } finally {
      setControlMcpProbing(false)
    }
  }

  const cancelRemove = (): void => {
    if (removePending.current) return
    setRemoveTarget(null)
    setRemoveError(false)
  }
  const remove = async (): Promise<void> => {
    if (removePending.current || !removeTarget || removeStale) return
    removePending.current = true
    setRemoving(true)
    setRemoveError(false)
    try {
      await deleteProvider(removeTarget.id)
      setRemoveTarget(null)
      // The original trigger leaves the DOM with its row.
      requestAnimationFrame(() => paneRef.current?.querySelector<HTMLButtonElement>('[data-provider-add]')?.focus())
    } catch {
      setRemoveError(true)
    } finally {
      removePending.current = false
      setRemoving(false)
    }
  }

  const openProviderEditor = (target: ProviderView | 'new'): void => {
    setTab('providers')
    setEditing(target)
  }

  const probeProvider = async (p: ProviderView): Promise<void> => {
    setCheckingProviderId(p.id)
    setProviderProbe(null)
    try {
      const result = await window.agentDesk.fetchProviderModels({
        baseUrl: p.baseUrl,
        providerId: p.id,
        engine: p.engine,
        openaiProtocol: p.openaiProtocol
      })
      if (result.ok) {
        await updateProvider(p.id, { models: result.models })
        const nextHealth = await window.agentDesk.listProviderHealth()
        setHealth(nextHealth)
        setProviderProbe({
          providerId: p.id,
          ok: true,
          message: t('providerProbeOk', {
            n: result.models.length,
            latencyMs: result.latencyMs ?? 0
          })
        })
      } else {
        const nextHealth = await window.agentDesk.listProviderHealth()
        setHealth(nextHealth)
        setProviderProbe({
          providerId: p.id,
          ok: false,
          message: t('providerProbeFailed', { message: result.error?.message ?? t('fetchModelsFailed') }),
          error: result.error
        })
      }
    } catch (err) {
      const nextHealth = await window.agentDesk.listProviderHealth().catch(() => health)
      setHealth(nextHealth)
      setProviderProbe({
        providerId: p.id,
        ok: false,
        message: t('providerProbeFailed', { message: err instanceof Error ? err.message : String(err) })
      })
    } finally {
      setCheckingProviderId('')
    }
  }

  const TABS: Array<{ id: SettingsTab; label: string; icon: LucideIcon }> = [
    { id: 'control', label: t('tabControlCenter'), icon: LayoutDashboard },
    { id: 'routing', label: settings.language === 'zh' ? '智能路由' : 'Smart routing', icon: Sparkles },
    { id: 'usage', label: settings.language === 'zh' ? '用量与费用' : 'Usage & costs', icon: Coins },
    { id: 'general', label: t('tabGeneral'), icon: Settings2 },
    { id: 'profile', label: settings.language === 'zh' ? '个人资料' : 'Local profile', icon: Ghost },
    { id: 'appearance', label: settings.language === 'zh' ? '外观' : 'Appearance', icon: Palette },
    { id: 'voice', label: settings.language === 'zh' ? '语音' : 'Voice', icon: Mic },
    { id: 'terminal', label: settings.language === 'zh' ? '文件与终端' : 'Files & terminal', icon: Monitor },
    { id: 'git', label: 'Git', icon: FolderCog },
    { id: 'status', label: settings.language === 'zh' ? '状态' : 'Status', icon: Monitor },
    { id: 'browser', label: settings.language === 'zh' ? '浏览器' : 'Browser', icon: Monitor },
    { id: 'archived', label: settings.language === 'zh' ? '已归档任务' : 'Archived tasks', icon: Clock3 },
    { id: 'models', label: settings.language === 'zh' ? '模型偏好' : 'Model preferences', icon: Cpu },
    { id: 'environment', label: settings.language === 'zh' ? '环境' : 'Environment', icon: Monitor },
    { id: 'permissions', label: t('tabPermissions'), icon: ShieldCheck },
    { id: 'providers', label: settings.language === 'zh' ? '厂商与模型' : 'Providers & models', icon: Plug },
    { id: 'notifications', label: settings.language === 'zh' ? '通知' : 'Notifications', icon: Bell },
    { id: 'plugins', label: t('tabPlugins'), icon: Blocks },
    { id: 'data', label: t('tabDataRetention'), icon: Clock3 },
    { id: 'migrate', label: t('tabMigrate'), icon: Database },
    { id: 'feedback', label: settings.language === 'zh' ? '反馈与诊断' : 'Feedback & diagnostics', icon: Monitor }
  ]
  const TAB_GROUPS: Array<{ label: string; ids: SettingsTab[] }> = [
    { label: settings.language === 'zh' ? '个人' : 'Personal', ids: ['general', 'profile', 'migrate', 'appearance', 'voice', 'usage'] },
    { label: settings.language === 'zh' ? '模型与集成' : 'Models & integrations', ids: ['providers', 'routing', 'models', 'permissions', 'plugins', 'notifications'] },
    { label: settings.language === 'zh' ? '工作空间' : 'Workspace', ids: ['browser', 'environment', 'git', 'terminal', 'control'] },
    { label: t('settingsGroupData'), ids: ['archived', 'data', 'status', 'feedback'] }
  ]
  const searchTerm = settingsSearch.trim().toLocaleLowerCase()
  const searchTerms: Partial<Record<SettingsTab, string>> = {
    control: 'model routing provider health usage control center',
    routing: 'versioned routing rules provider model preview fallback budget business line',
    usage: 'usage costs tokens billing balance quota 用量 费用 国库 户部 余额 额度',
    general: 'language startup notifications permissions 常规 语言 休眠 权限 通知',
    profile: 'profile name avatar emoji 个人资料 显示名 头像 首字 图标',
    appearance: 'theme font layout keyboard shortcuts 外观 主题 字体 布局 缩放 快捷键',
    voice: 'voice microphone audio transcription 语音 麦克风 转写',
    terminal: 'terminal scrollback cursor font size external editor file tabs 终端 回看 光标 字号 外部 编辑器 文件 标签 位置',
    git: 'git branch prefix commit pull request template 分支 前缀 提交 模板',
    archived: 'archive history restore 已归档 历史 恢复 任务',
    models: 'model preferences defaults fallback 模型 偏好 默认 调度 回退',
    environment: 'environment npm pip mirrors 环境 镜像',
    permissions: 'permission access terminal browser workspace',
    providers: 'provider model api key oauth pricing billing usage balance',
    notifications: 'notification message webhook',
    plugins: 'plugin skill mcp',
    data: 'retention legal hold purge delete privacy data lifecycle',
    migrate: 'migration import export data',
    feedback: 'feedback issue diagnostic report export 反馈 问题 诊断 导出',
    status: 'status task health runtime version 状态 任务 运行环境 版本',
    browser: 'browser history download site rules 浏览器 历史 下载 站点 允许 阻止'
  }
  const tabMatches = (item: { id: SettingsTab; label: string }): boolean =>
    !searchTerm || `${item.label} ${searchTerms[item.id] ?? ''}`.toLocaleLowerCase().includes(searchTerm)

  return (
    <section className="settings-page desktop-settings" aria-label={t('settingsTitle')}
      data-settings-view={editing ? 'detail' : settingsView} data-density={settings.layout.chatDensity}>
      <div className="settings-body">
          <nav ref={tabsRef} className="settings-tabs" aria-label={t('settingsNavigation')}>
            <div className="desktop-settings-titlebar drag-region" />
            <EGButton
              type="button"
              variant="text"
              className="settings-page-back no-drag"
              icon={<ArrowLeft size={16} />}
              disabled={saving}
              onClick={() => {
                if (exitGuard.current && !exitGuard.current()) return
                if (!hasDraftChanges || window.confirm(settings.language === 'zh' ? '放弃未保存的设置并返回应用？' : 'Discard unsaved settings and return to the app?')) closeSettings()
              }}
            >
              {settings.language === 'zh' ? '返回应用' : 'Back to app'}
            </EGButton>
            <EGInput
              ref={searchRef}
              className="settings-search"
              inputClassName="settings-search-input"
              prefix={<Search size={14} aria-hidden="true" />}
              suffix={settingsSearch ? (
                <EGButton
                  type="button"
                  variant="text"
                  size="sm"
                  icon={<EGActionIcon name="close" />}
                  className="settings-search-clear"
                  aria-label={t('clearSearch')}
                  title={t('clearSearch')}
                  onClick={() => { setSettingsSearch(''); searchRef.current?.focus() }}
                />
              ) : undefined}
              aria-label={t('settingsSearchPlaceholder')}
              placeholder={t('settingsSearchPlaceholder')}
              value={settingsSearch}
              onChange={(event) => { setSettingsSearch(event.target.value); setSettingsView('directory') }}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing || event.keyCode === 229) return
                const first = tabsRef.current?.querySelector<HTMLButtonElement>('[data-settings-tab]')
                if (event.key === 'ArrowDown' && first) { event.preventDefault(); first.focus() }
                if (event.key === 'Enter' && first) { event.preventDefault(); first.click() }
                if (event.key === 'Escape' && settingsSearch) { event.preventDefault(); setSettingsSearch('') }
              }}
            />
            {TAB_GROUPS.map((group) => {
              const items = group.ids.flatMap(id => TABS.filter(item => item.id === id && tabMatches(item)))
              if (items.length === 0) return null
              return (
                <div className="settings-tab-group" key={group.label}>
                  <span className="settings-tab-group-label">{group.label}</span>
                  {items.map((tb) => (
                    <EGButton
                      type="button"
                      variant="text"
                      icon={<tb.icon size={16} strokeWidth={1.8} />}
                      key={tb.id}
                      data-settings-tab={tb.id}
                      className={`settings-tab ${tab === tb.id ? 'active' : ''}`}
                      aria-current={tab === tb.id ? 'page' : undefined}
                      onClick={() => selectTab(tb.id)}
                    >
                      {tb.label}
                    </EGButton>
                  ))}
                </div>
              )
            })}
            {TABS.every((item) => !tabMatches(item)) && <div className="settings-search-empty" role="status">{t('settingsSearchEmpty')}</div>}
          </nav>

          <div className="settings-detail">
          <div className="settings-detail-bar drag-region">
            {!editing && (
              <EGButton
                type="button"
                variant="text"
                className="settings-directory-back no-drag"
                icon={<ArrowLeft size={16} />}
                onClick={() => { restoreDirectory.current = true; setSettingsView('directory') }}
              >
                {settings.language === 'zh' ? '设置目录' : 'All settings'}
              </EGButton>
            )}
          </div>
          <main ref={paneRef} className="settings-pane" aria-labelledby="settings-page-title" onFocus={() => setSettingsView('detail')}>
            <div className="settings-pane-content">
            <h1 ref={headingRef} id="settings-page-title" tabIndex={-1} className="desktop-settings-page-title">{editing ? (settings.language === 'zh' ? '厂商与模型' : 'Providers & models') : TABS.find(item => item.id === tab)?.label}</h1>
            {editing ? (
              <ProviderEditor
                provider={editing === 'new' ? null : editing}
                exitGuard={exitGuard}
                initialDiagnostic={editing !== 'new' && providerProbe?.providerId === editing.id
                  ? providerProbe.error
                  : undefined}
                onClose={closeEditor}
              />
            ) : (
              <>
            {tab === 'control' && (
              <ControlCenter
                settings={draft}
                providers={providers}
                history={history}
                activeSessions={activeSessions}
                health={health}
                engines={engines}
                pluginRegistry={pluginRegistry}
                mcpProbeResults={mcpProbeResults}
                loading={controlLoading}
                mcpProbing={controlMcpProbing}
                error={controlError}
                onRefresh={() => void refreshControlCenter()}
                onProbeMcp={(items) => void probeControlMcp(items)}
                onSettingsPatch={patchDraft}
                onAddProvider={() => openProviderEditor('new')}
                onEditProvider={(provider) => openProviderEditor(provider)}
              />
            )}

            {tab === 'routing' && <RoutingRulesPanel />}

            {tab === 'general' && <DesktopPreferences draft={draft} onChange={patchDraft} />}
            {tab === 'profile' && <LocalProfileSettings value={draft.desktopPersonalization} language={draft.language} onChange={value => set('desktopPersonalization', value)} />}
            {tab === 'appearance' && <DesktopPreferences draft={draft} onChange={patchDraft} appearance />}
            {tab === 'voice' && <VoiceInputSettings value={draft.voiceInput} providers={providers} zh={settings.language === 'zh'} onChange={value => set('voiceInput', value)} onAddProvider={() => openProviderEditor('new')} />}
            {tab === 'terminal' && <><WorkspaceBehaviorPreferences draft={draft} onChange={patchDraft} /><TerminalPreferences draft={draft} onChange={patchDraft} /></>}
            {tab === 'git' && <GitPreferences draft={draft} onChange={value => set('gitPreferences', value)} />}
            {tab === 'archived' && <ArchivedTaskSettings />}
            {tab === 'feedback' && <FeedbackSettings />}
            {tab === 'status' && <DesktopStatus />}
            {tab === 'browser' && <BrowserPreferences />}
            {tab === 'models' && (
              <>
                <div className="model-settings-intro">
                  <div>
                    <h2 className="settings-h2">{t('modelSettingsIntro')}</h2>
                    <p className="settings-hint">{t('modelSettingsIntroHint')}</p>
                  </div>
                  <EGButton type="button" variant="ghost" size="sm" onClick={() => setTab('providers')}>
                    {t('modelSettingsManageProviders')}
                  </EGButton>
                </div>

                <div className="model-settings-primary">
                <label className="field-label" htmlFor="settings-default-provider">{t('defaultProvider')}</label>
                <EGSelect native
                  id="settings-default-provider"
                  className="select-block"
                  data-settings-field="default-provider"
                  value={draft.defaultProviderId}
                  onChange={(e) => {
                    const defaultProviderId = e.target.value
                    patchDraft({ defaultProviderId, defaultModel: defaultProviderId ? AUTO_MODEL : '' })
                  }}
                >
                  <option value="">{t('noDefaultProvider')}</option>
                  {providers.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </EGSelect>

                <label className="field-label" htmlFor="settings-default-model">{t('defaultModel')}</label>
                <EGSelect native
                  id="settings-default-model"
                  className="select-block"
                  data-settings-field="default-model"
                  value={draft.defaultModel}
                  onChange={(e) => set('defaultModel', e.target.value)}
                >
                  <option value="">{t('noDefaultModel')}</option>
                  {modelOptionsForProvider(
                    providers,
                    draft.defaultProviderId,
                    t('autoRoute'),
                    draft.defaultModel
                  ).map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </EGSelect>
                </div>

                <details className="settings-section model-settings-advanced" data-models-advanced>
                  <DisclosureSummary className="settings-h3">{t('modelSettingsAdvanced')}</DisclosureSummary>
                  <p className="settings-hint">{t('modelSettingsAdvancedHint')}</p>

                  <label className="field-label" htmlFor="settings-drive-mode">{t('driveMode')}</label>
                  <EGSelect native
                    id="settings-drive-mode"
                    aria-describedby="settings-drive-summary settings-drive-hint"
                    className="select-block"
                    value={draft.driveMode}
                    onChange={(e) => set('driveMode', e.target.value as CaoGenDriveMode)}
                  >
                    {DRIVE_MODE_OPTIONS.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </EGSelect>
                  <p className="settings-hint" id="settings-drive-summary">
                    {selectedDrive.summary} · ${selectedDrive.budgetUsd}/session · {selectedDrive.toolPolicySummary}
                  </p>
                  <p className="settings-hint" id="settings-drive-hint">{t('driveModeOrthogonalHint')}</p>

                <div className="settings-section model-settings-advanced-group">
                  <div className="settings-section-head">
                    <h3 className="settings-h3">{t('modelRolesSection')}</h3>
                  </div>
                  <p className="settings-hint">{t('modelRolesHint')}</p>
                  <div className="model-task-role-list">
                    {TASK_MODEL_ROLE_OPTIONS.map((role) => {
                      const providerId = draft[role.providerKey]
                      const model = draft[role.modelKey]
                      return (
                        <div key={role.providerKey} className="settings-grid-2 model-task-role-row">
                          <label className="field-label">
                            {t(role.labelKey)} · {t('modelRoleProvider')}
                            <EGSelect native
                              className="select-block"
                              value={providerId}
                              onChange={(e) =>
                                patchDraft({
                                  [role.providerKey]: e.target.value,
                                  [role.modelKey]: ''
                                })
                              }
                            >
                              <option value="">{t('noRoleProvider')}</option>
                              {providers.map((provider) => (
                                <option key={provider.id} value={provider.id}>
                                  {provider.name}
                                </option>
                              ))}
                            </EGSelect>
                          </label>
                          <label className="field-label">
                            {t(role.labelKey)} · {t('modelRoleModel')}
                            <EGSelect native
                              className="select-block"
                              value={model}
                              onChange={(e) => patchDraft({ [role.modelKey]: e.target.value })}
                            >
                              <option value="">{t('noRoleModel')}</option>
                              {uniqueModelOptions(providers, providerId, model).map((option) => (
                                <option key={option.value} value={option.value}>
                                  {option.label}
                                </option>
                              ))}
                            </EGSelect>
                          </label>
                        </div>
                      )
                    })}
                  </div>
                  <h4 className="settings-h4 model-role-advanced-title">{t('modelRolesAdvanced')}</h4>
                  <div className="settings-grid-2">
                    <label className="field-label">
                      {t('modelRoleLowCost')} · {t('modelRoleProvider')}
                      <EGSelect native
                        className="select-block"
                        value={draft.lowCostProviderId}
                        onChange={(e) => patchDraft({ lowCostProviderId: e.target.value })}
                      >
                        <option value="">{t('noRoleProvider')}</option>
                        {providers.map((provider) => (
                          <option key={provider.id} value={provider.id}>
                            {provider.name}
                          </option>
                        ))}
                      </EGSelect>
                    </label>
                    <label className="field-label">
                      {t('modelRoleLowCost')} · {t('modelRoleModel')}
                      <EGSelect native
                        className="select-block"
                        value={draft.lowCostModel}
                        onChange={(e) => patchDraft({ lowCostModel: e.target.value })}
                      >
                        <option value="">{t('noRoleModel')}</option>
                        {uniqueModelOptions(providers, draft.lowCostProviderId, draft.lowCostModel).map((option) => (
                          <option key={option.value} value={option.value}>
                            {option.label}
                          </option>
                        ))}
                      </EGSelect>
                    </label>
                  </div>
                  <div className="settings-grid-2">
                    <label className="field-label">
                      {t('modelRoleStrongReasoning')} · {t('modelRoleProvider')}
                      <EGSelect native
                        className="select-block"
                        value={draft.strongReasoningProviderId}
                        onChange={(e) => patchDraft({ strongReasoningProviderId: e.target.value })}
                      >
                        <option value="">{t('noRoleProvider')}</option>
                        {providers.map((provider) => (
                          <option key={provider.id} value={provider.id}>
                            {provider.name}
                          </option>
                        ))}
                      </EGSelect>
                    </label>
                    <label className="field-label">
                      {t('modelRoleStrongReasoning')} · {t('modelRoleModel')}
                      <EGSelect native
                        className="select-block"
                        value={draft.strongReasoningModel}
                        onChange={(e) => patchDraft({ strongReasoningModel: e.target.value })}
                      >
                        <option value="">{t('noRoleModel')}</option>
                        {uniqueModelOptions(providers, draft.strongReasoningProviderId, draft.strongReasoningModel).map((option) => (
                          <option key={option.value} value={option.value}>
                            {option.label}
                          </option>
                        ))}
                      </EGSelect>
                    </label>
                  </div>
                  <div className="settings-grid-2">
                    <label className="field-label">
                      {t('modelRoleReview')} · {t('modelRoleProvider')}
                      <EGSelect native
                        className="select-block"
                        value={draft.reviewProviderId}
                        onChange={(e) => patchDraft({ reviewProviderId: e.target.value })}
                      >
                        <option value="">{t('noRoleProvider')}</option>
                        {providers.map((provider) => (
                          <option key={provider.id} value={provider.id}>
                            {provider.name}
                          </option>
                        ))}
                      </EGSelect>
                    </label>
                    <label className="field-label">
                      {t('modelRoleReview')} · {t('modelRoleModel')}
                      <EGSelect native
                        className="select-block"
                        value={draft.reviewModel}
                        onChange={(e) => patchDraft({ reviewModel: e.target.value })}
                      >
                        <option value="">{t('noRoleModel')}</option>
                        {uniqueModelOptions(providers, draft.reviewProviderId, draft.reviewModel).map((option) => (
                          <option key={option.value} value={option.value}>
                            {option.label}
                          </option>
                        ))}
                      </EGSelect>
                    </label>
                  </div>
                  <div className="settings-grid-2">
                    <label className="field-label">
                      {t('modelRoleFallback')} · {t('modelRoleProvider')}
                      <EGSelect native
                        className="select-block"
                        data-settings-field="fallback-provider"
                        value={draft.fallbackProviderId}
                        onChange={(e) => patchDraft({ fallbackProviderId: e.target.value })}
                      >
                        <option value="">{t('noRoleProvider')}</option>
                        {providers.map((provider) => (
                          <option key={provider.id} value={provider.id}>
                            {provider.name}
                          </option>
                        ))}
                      </EGSelect>
                    </label>
                    <label className="field-label">
                      {t('modelRoleFallback')} · {t('modelRoleModel')}
                      <EGSelect native
                        className="select-block"
                        data-settings-field="fallback-model"
                        value={draft.fallbackModel}
                        onChange={(e) => patchDraft({ fallbackModel: e.target.value })}
                      >
                        <option value="">{t('noRoleModel')}</option>
                        {uniqueModelOptions(providers, draft.fallbackProviderId, draft.fallbackModel).map((option) => (
                          <option key={option.value} value={option.value}>
                            {option.label}
                          </option>
                        ))}
                      </EGSelect>
                    </label>
                  </div>
                </div>

                <div className="settings-section" data-routing-legacy-notice>
                  <div className="settings-section-head">
                    <h3 className="settings-h3">{t('customRoutingRules')}</h3>
                    <EGButton type="button" variant="ghost" size="sm" onClick={() => setTab('routing')}>
                      {t('openRoutingRules')}
                    </EGButton>
                  </div>
                  <p className="settings-hint">{t('routingRulesManagedInRoutingTab')}</p>
                </div>

                <label className="field-label" htmlFor="settings-scheduler-strategy">{t('schedulerStrategy')}</label>
                <EGSelect native
                  id="settings-scheduler-strategy"
                  className="select-block"
                  value={draft.schedulerStrategy}
                  onChange={(e) => set('schedulerStrategy', e.target.value as SchedulerStrategy)}
                >
                  {STRATEGY_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </EGSelect>

                <fieldset className="routing-rule-task-field">
                  <legend>{t('routingExpertPolicy')}</legend>
                  <div className="settings-grid-2">
                    <label className="field-label">
                      {t('routingLocality')}
                      <EGSelect native
                        className="select-block"
                        value={draft.routingExpertPolicy.locality}
                        onChange={(event) => setRoutingExpertPolicy({
                          locality: event.target.value === 'prefer_local' || event.target.value === 'local_only'
                            ? event.target.value
                            : 'any'
                        })}
                      >
                        <option value="any">{t('routingLocalityAny')}</option>
                        <option value="prefer_local">{t('routingLocalityPreferLocal')}</option>
                        <option value="local_only">{t('routingLocalityLocalOnly')}</option>
                      </EGSelect>
                    </label>
                    <div className="field-label">
                      <span>{t('routingAllowedProviders')}</span>
                      {providers.length === 0 ? (
                        <small>{t('routingAllowedProvidersAll')}</small>
                      ) : (
                        <div className="routing-rule-task-grid">
                          {providers.map((provider) => (
                            <label key={provider.id} className="routing-rule-task-option">
                              <EGCheck bare
                                checked={draft.routingExpertPolicy.allowedProviderIds.length === 0
                                  || draft.routingExpertPolicy.allowedProviderIds.includes(provider.id)}
                                onChange={(event) => setRoutingProviderAllowed(provider.id, event.target.checked)}
                              />
                              <span>{provider.name}</span>
                            </label>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                </fieldset>

                <label className="settings-check">
                  <EGCheck bare
                    checked={draft.smartModelRoutingEnabled}
                    onChange={(e) => set('smartModelRoutingEnabled', e.target.checked)}
                  />
                  {settings.language === 'zh' ? '多模型智能调度' : 'Automatic model routing'}
                </label>
                <p className="settings-hint">{settings.language === 'zh'
                  ? '默认关闭。开启后，仅自动模式的会话会根据任务类型、预算和手动设置选择厂商与模型，并为关键代码任务生成复核计划。'
                  : 'Off by default. In automatic mode, task type, budget and manual overrides determine the provider and model. Key coding tasks also get a review plan.'}</p>

                <label className="settings-check">
                  <EGCheck bare
                    checked={draft.modelCrossValidationAutoRunEnabled}
                    disabled={!draft.smartModelRoutingEnabled}
                    onChange={(e) => set('modelCrossValidationAutoRunEnabled', e.target.checked)}
                  />
                  {settings.language === 'zh' ? '自动使用第二个模型复核代码' : 'Review code with a second model'}
                </label>
                <p className="settings-hint">
                  {settings.language === 'zh'
                    ? '默认关闭。仅在生成复核计划后启动计划模式的子会话，子会话不会直接修改文件。'
                    : 'Off by default. A review plan starts a sub-session in plan mode, which does not edit files directly.'}
                </p>

                <label className="settings-check">
                  <EGCheck bare
                    data-settings-field="failover-enabled"
                    checked={draft.failoverEnabled}
                    onChange={(e) => set('failoverEnabled', e.target.checked)}
                  />
                  {t('failoverEnabled')}
                </label>
                <p className="settings-hint">{t('failoverHint')}</p>
                <details className="settings-section">
                  <DisclosureSummary className="settings-h3">{t('providerCircuitSettings')}</DisclosureSummary>
                  <div className="settings-grid-2">
                    <label className="field-label">
                      {t('providerCircuitFailureThreshold')}
                      <EGInput bare
                        className="input-block"
                        type="number"
                        min={1}
                        max={20}
                        disabled={!draft.failoverEnabled}
                        value={draft.providerCircuitBreaker.failureThreshold}
                        onChange={(e) => setProviderCircuitBreaker({ failureThreshold: Number(e.target.value) })}
                      />
                    </label>
                    <label className="field-label">
                      {t('providerCircuitSuccessThreshold')}
                      <EGInput bare
                        className="input-block"
                        type="number"
                        min={1}
                        max={10}
                        disabled={!draft.failoverEnabled}
                        value={draft.providerCircuitBreaker.successThreshold}
                        onChange={(e) => setProviderCircuitBreaker({ successThreshold: Number(e.target.value) })}
                      />
                    </label>
                  </div>
                  <div className="settings-grid-2">
                    <label className="field-label">
                      {t('providerCircuitTimeout')}
                      <EGInput bare
                        className="input-block"
                        type="number"
                        min={0}
                        max={300}
                        disabled={!draft.failoverEnabled}
                        value={draft.providerCircuitBreaker.timeoutSeconds}
                        onChange={(e) => setProviderCircuitBreaker({ timeoutSeconds: Number(e.target.value) })}
                      />
                    </label>
                    <label className="field-label">
                      {t('providerCircuitErrorRate')}
                      <EGInput bare
                        className="input-block"
                        type="number"
                        min={1}
                        max={100}
                        disabled={!draft.failoverEnabled}
                        value={Math.round(draft.providerCircuitBreaker.errorRateThreshold * 100)}
                        onChange={(e) => setProviderCircuitBreaker({ errorRateThreshold: Number(e.target.value) / 100 })}
                      />
                    </label>
                  </div>
                  <label className="field-label">
                    {t('providerCircuitMinRequests')}
                    <EGInput bare
                      className="input-block"
                      type="number"
                      min={1}
                      max={100}
                      disabled={!draft.failoverEnabled}
                      value={draft.providerCircuitBreaker.minRequests}
                      onChange={(e) => setProviderCircuitBreaker({ minRequests: Number(e.target.value) })}
                    />
                  </label>
                </details>
                </details>

              </>
            )}
            {tab === 'environment' && (
              <>
                <LocalRuntimeSettings />
                <WslSettings draft={draft} onChange={patchDraft} />
                <label className="settings-check">
                  <EGCheck bare
                    checked={draft.chinaEcosystemMirrorEnabled}
                    onChange={(e) => set('chinaEcosystemMirrorEnabled', e.target.checked)}
                  />
                  {t('chinaMirrorEnabled')}
                </label>
                <p className="settings-hint">{t('chinaMirrorHint')}</p>
                <div className="settings-grid-2">
                  <label className="field-label">
                    {t('chinaNpmRegistry')}
                    <EGInput bare
                      className="input-block"
                      value={draft.chinaNpmRegistry}
                      disabled={!draft.chinaEcosystemMirrorEnabled}
                      placeholder="https://registry.npmmirror.com"
                      onChange={(e) => set('chinaNpmRegistry', e.target.value)}
                    />
                  </label>
                  <label className="field-label">
                    {t('chinaPipIndexUrl')}
                    <EGInput bare
                      className="input-block"
                      value={draft.chinaPipIndexUrl}
                      disabled={!draft.chinaEcosystemMirrorEnabled}
                      placeholder="https://pypi.tuna.tsinghua.edu.cn/simple"
                      onChange={(e) => set('chinaPipIndexUrl', e.target.value)}
                    />
                  </label>
                </div>
              </>
            )}

            {tab === 'permissions' && (
              <>
                <label className="field-label" htmlFor="settings-permission-mode">{t('defaultPermMode')}</label>
                <EGSelect native
                  id="settings-permission-mode"
                  className="select-block"
                  value={draft.defaultPermissionMode}
                  onChange={(e) => set('defaultPermissionMode', e.target.value as PermissionModeId)}
                >
                  {PERMISSION_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </EGSelect>

                <h3 className="field-label">{t('localExecutionLabel')}</h3>
                {draft.sandboxMode === 'disabled' ? (
                  <div className="notice notice-error">
                    <p>{t('legacyDockerMigrationWarning')}</p>
                    <EGButton
                      type="button"
                      variant="approve"
                      size="sm"
                      onClick={() => set('sandboxMode', 'restrictedLocal')}
                    >
                      {t('enableLocalExecution')}
                    </EGButton>
                  </div>
                ) : (
                  <p className="settings-hint">{t('localExecutionHint')}</p>
                )}

                <div className="settings-section permission-rule-section">
                  <div className="settings-section-head">
                    <h3 className="settings-h3">{t('permissionRulesTitle')}</h3>
                    <EGButton type="button" variant="ghost" size="sm" onClick={addPermissionRule}>
                      {t('permissionRuleAdd')}
                    </EGButton>
                  </div>
                  <p className="settings-hint">{t('permissionRulesHint')}</p>
                  {window.agentDesk?.desktopAssistAvailable && <>
                    <label className="settings-check">
                      <EGCheck bare checked={draft.guiAutomationEnabled} onChange={event=>set('guiAutomationEnabled',event.target.checked)}
                        data-desktop-assist-enabled/>
                      {draft.language==='zh'?'桌面协作':'Desktop assistance'}
                    </label>
                    <p className="settings-hint">{draft.language==='zh'
                      ? '每次都要选择一个窗口并核对接收方。单次操作仍需审批，关闭会停止进行中的协作。'
                      : 'Choose a window and confirm a recipient for each task. Approve individual actions. Turning this off stops active assistance.'}</p>
                  </>}
                  <label className="settings-check">
                    <EGCheck bare checked={draft.limitedFileExecutionEnabled} onChange={(event) => set('limitedFileExecutionEnabled', event.target.checked)} data-limited-file-execution />
                    限定文件执行
                  </label>
                  <p className="settings-hint">开启后，正式目录仅允许下面同时指定工具和路径的有效允许规则，支持文本编辑及 Office 文件生成和修订。保存后，停用、删除或到期的规则会阻止后续写入。准备区继续使用单独授权；命令、桌面、连接器和委派操作不可用。此设置适用于所有任务；相对路径以各任务目录为准，需要限定工作目录时请填写绝对路径。</p>
                  <p className="settings-hint">例如：允许工具 write_file，路径 reports/**，能力勾选“工作区写入”。Office 修订输出位于 artifacts/**，需同时勾选工作区读取与写入。关闭时沿用原执行权限，不代表授予新的动作审批。</p>
                  {draft.permissionRules.length === 0 ? (
                    <div className="permission-rule-empty">{t('permissionRulesEmpty')}</div>
                  ) : (
                    <div className="permission-rule-list">
                      {draft.permissionRules.map((rule) => {
                        const missingSelector = permissionRuleMissingSelector(rule)
                        return (
                          <div key={rule.id} className="permission-rule-card" data-permission-rule-id={rule.id}
                            data-rule-missing-selector={missingSelector || undefined}>
                            <div className="permission-rule-head">
                              <label className="settings-check permission-rule-toggle">
                                <EGCheck bare
                                  checked={rule.enabled}
                                  onChange={(event) => updatePermissionRule(rule.id, { enabled: event.target.checked })}
                                />
                                {t('permissionRuleEnabled')}
                              </label>
                              <EGSelect native
                                className={`permission-rule-effect ${rule.effect}`}
                                value={rule.effect}
                                aria-label={t('permissionRuleEffect')}
                                onChange={(event) => updatePermissionRule(rule.id, {
                                  effect: event.target.value === 'allow' ? 'allow' : 'deny'
                                })}
                              >
                                <option value="deny">{t('permissionRuleDeny')}</option>
                                <option value="allow">{t('permissionRuleAllow')}</option>
                              </EGSelect>
                              <EGButton
                                type="button"
                                variant="danger"
                                size="sm"
                                icon={<EGActionIcon name="remove" />}
                                className="permission-rule-delete"
                                title={t('permissionRuleDelete')}
                                aria-label={t('permissionRuleDelete')}
                                onClick={() => deletePermissionRule(rule.id)}
                              />
                            </div>
                            <div className="settings-grid-2 permission-rule-targets">
                              <label className="field-label">
                                {t('permissionRuleTool')}
                                <EGInput bare
                                  className="input-block"
                                  value={rule.toolPattern}
                                  aria-describedby={missingSelector ? `permission-rule-error-${rule.id}` : undefined}
                                  placeholder="write_file / gui_*"
                                  onChange={(event) => updatePermissionRule(rule.id, {
                                    toolPattern: event.target.value
                                  })}
                                />
                              </label>
                              <label className="field-label">
                                {t('permissionRulePath')}
                                <EGInput bare
                                  className="input-block"
                                  value={rule.pathPattern}
                                  placeholder="src/**"
                                  onChange={(event) => updatePermissionRule(rule.id, {
                                    pathPattern: event.target.value
                                  })}
                                />
                              </label>
                            </div>
                            <details className="permission-rule-semantics">
                              <DisclosureSummary>{t('permissionRuleSemanticScope')}</DisclosureSummary>
                              <div className="permission-rule-capability-scope">
                                <div className="field-label">{t('permissionRuleCapabilities')}</div>
                                <div className="permission-rule-capability-grid">
                                  {PERMISSION_CAPABILITY_OPTIONS.map((option) => (
                                    <label key={option.value} className="settings-check">
                                      <EGCheck bare
                                        data-permission-capability={option.value}
                                        checked={rule.capabilityScope.includes(option.value)}
                                        onChange={(event) => updatePermissionRule(rule.id, {
                                          capabilityScope: event.target.checked
                                            ? PERMISSION_CAPABILITY_OPTIONS
                                              .map((candidate) => candidate.value)
                                              .filter((capability) => capability === option.value ||
                                                rule.capabilityScope.includes(capability))
                                            : rule.capabilityScope.filter((capability) => capability !== option.value)
                                        })}
                                      />
                                      {t(option.labelKey)}
                                    </label>
                                  ))}
                                </div>
                              </div>
                              <div className="settings-grid-2 permission-rule-semantic-grid">
                                <label className="field-label">
                                  {t('permissionRuleCommand')}
                                  <EGInput bare
                                    className="input-block"
                                    value={rule.commandPattern}
                                    placeholder="npm test*"
                                    onChange={(event) => updatePermissionRule(rule.id, {
                                      commandPattern: event.target.value
                                    })}
                                  />
                                </label>
                                <label className="field-label">
                                  {t('permissionRuleNetworkHost')}
                                  <EGInput bare
                                    className="input-block"
                                    value={rule.networkHostPattern}
                                    placeholder="*.example.com"
                                    onChange={(event) => updatePermissionRule(rule.id, {
                                      networkHostPattern: event.target.value
                                    })}
                                  />
                                </label>
                                <label className="field-label">
                                  {t('permissionRuleGuiApplication')}
                                  <EGInput bare
                                    className="input-block"
                                    value={rule.guiApplicationPattern}
                                    placeholder="Code.exe"
                                    onChange={(event) => updatePermissionRule(rule.id, {
                                      guiApplicationPattern: event.target.value
                                    })}
                                  />
                                </label>
                                <label className="field-label">
                                  {t('permissionRuleGuiWindow')}
                                  <EGInput bare
                                    className="input-block"
                                    value={rule.guiWindowPattern}
                                    placeholder="*Settings*"
                                    onChange={(event) => updatePermissionRule(rule.id, {
                                      guiWindowPattern: event.target.value
                                    })}
                                  />
                                </label>
                                <label className="field-label">
                                  {t('permissionRuleMcpTool')}
                                  <EGInput bare
                                    className="input-block"
                                    value={rule.mcpToolPattern}
                                    placeholder="read_*"
                                    onChange={(event) => updatePermissionRule(rule.id, {
                                      mcpToolPattern: event.target.value
                                    })}
                                  />
                                </label>
                                <label className="field-label">
                                  {t('permissionRuleMcpArgumentPointer')}
                                  <EGInput bare
                                    className="input-block"
                                    value={rule.mcpArgumentPointer}
                                    placeholder="/scope/project"
                                    onChange={(event) => updatePermissionRule(rule.id, {
                                      mcpArgumentPointer: event.target.value
                                    })}
                                  />
                                </label>
                                <label className="field-label">
                                  {t('permissionRuleMcpArgumentPattern')}
                                  <EGInput bare
                                    className="input-block"
                                    value={rule.mcpArgumentPattern}
                                    placeholder="project-*"
                                    onChange={(event) => updatePermissionRule(rule.id, {
                                      mcpArgumentPattern: event.target.value
                                    })}
                                  />
                                </label>
                                <label className="settings-check permission-rule-postcondition">
                                  <EGCheck bare
                                    checked={rule.requirePostcondition}
                                    onChange={(event) => updatePermissionRule(rule.id, {
                                      requirePostcondition: event.target.checked
                                    })}
                                  />
                                  {t('permissionRuleRequirePostcondition')}
                                </label>
                              </div>
                            </details>
                            <div className="permission-rule-conditions">
                              <label className="field-label">
                                {t('permissionRuleRisk')}
                                <EGSelect native
                                  className="select-block"
                                  value={rule.riskLevel ? rule.riskOperator : 'none'}
                                  onChange={(event) => {
                                    const value = event.target.value
                                    updatePermissionRule(rule.id, value === 'none'
                                      ? { riskLevel: undefined }
                                      : {
                                          riskLevel: rule.riskLevel ?? 'medium',
                                          riskOperator: value as PermissionRuleRiskOperator
                                        })
                                  }}
                                >
                                  <option value="none">{t('permissionRuleRiskAny')}</option>
                                  <option value="exact">{t('permissionRuleRiskExact')}</option>
                                  <option value="atLeast">{t('permissionRuleRiskAtLeast')}</option>
                                  <option value="atMost">{t('permissionRuleRiskAtMost')}</option>
                                </EGSelect>
                              </label>
                              <label className="field-label">
                                {t('permissionRuleLevel')}
                                <EGSelect native
                                  className="select-block"
                                  value={rule.riskLevel ?? 'medium'}
                                  disabled={!rule.riskLevel}
                                  onChange={(event) => updatePermissionRule(rule.id, {
                                    riskLevel: event.target.value as ToolRiskLevel
                                  })}
                                >
                                  {PERMISSION_RISK_LEVELS.map((level) => (
                                    <option key={level} value={level}>{level}</option>
                                  ))}
                                </EGSelect>
                              </label>
                              <label className="field-label">
                                {t('permissionRuleExpiry')}
                                <EGSelect native
                                  className="select-block"
                                  value={rule.expiresAt ? 'timed' : 'permanent'}
                                  onChange={(event) => updatePermissionRule(rule.id, {
                                    expiresAt: event.target.value === 'timed' ? Date.now() + 60 * 60 * 1000 : undefined
                                  })}
                                >
                                  <option value="permanent">{t('permissionRulePermanent')}</option>
                                  <option value="timed">{t('permissionRuleTimed')}</option>
                                </EGSelect>
                              </label>
                            </div>
                            {rule.expiresAt && (
                              <label className="field-label permission-rule-expiry-value">
                                {t('permissionRuleExpiresAt')}
                                <EGInput bare
                                  className="input-block"
                                  type="datetime-local"
                                  value={permissionRuleExpiryValue(rule.expiresAt)}
                                  onChange={(event) => {
                                    const expiresAt = new Date(event.target.value).getTime()
                                    updatePermissionRule(rule.id, {
                                      expiresAt: Number.isFinite(expiresAt) ? expiresAt : rule.expiresAt
                                    })
                                  }}
                                />
                              </label>
                            )}
                            {missingSelector && (
                              <p id={`permission-rule-error-${rule.id}`} className="permission-rule-error">{t('permissionRuleMissingSelector')}</p>
                            )}
                          </div>
                        )
                      })}
                    </div>
                  )}
                </div>

                {temporary.error && <div role="alert" className="gui-grant-heading">
                  <span>{temporary.error}</span>
                  <EGButton type="button" variant="secondary" size="sm" disabled={temporary.busy} onClick={() => void temporary.refresh()}>
                    {settings.language === 'zh' ? '刷新' : 'Refresh'}
                  </EGButton>
                </div>}
                {temporary.notice && <p role="status" className="settings-hint">{temporary.notice}</p>}
                {temporary.grants.length > 0 && (
                  <div className="gui-grant-section">
                    <div className="gui-grant-heading">
                      <span>{t('guiActiveGrants')}</span>
                      <EGButton
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={temporary.busy}
                        onClick={() => void temporary.revoke()}
                      >
                        {t('guiGrantRevokeAll')}
                      </EGButton>
                    </div>
                    <div className="gui-grant-list">
                      {temporary.grants.map((grant) => (
                        <div key={grant.id} className="gui-grant-row">
                          <div>
                            <strong>{grant.toolName}</strong>
                            <span>{grant.scopeLabel}</span>
                            <small>{new Date(grant.expiresAt).toLocaleTimeString()}</small>
                          </div>
                          <EGButton
                            type="button"
                            variant="ghost"
                            size="sm"
                            disabled={temporary.busy}
                            onClick={() => void temporary.revoke(grant)}
                          >
                            {t('guiGrantRevoke')}
                          </EGButton>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </>
            )}


            {tab === 'usage' && <>
              <UsageAndCosts providers={providers} />
              <details className="settings-section"><DisclosureSummary>{settings.language === 'zh' ? '预算上限' : 'Budget limits'}</DisclosureSummary>
                <label className="field-label" htmlFor="settings-session-budget">{settings.language === 'zh' ? '单会话预算上限 ($)' : 'Session budget ($)'}</label>
                <EGInput bare
                  id="settings-session-budget" aria-describedby="settings-session-budget-hint"
                  className="input-block"
                  type="number"
                  min="0"
                  step="0.01"
                  value={draft.budgetUsdPerSession || ''}
                  placeholder={settings.language === 'zh' ? '0 = 不限制' : '0 = unlimited'}
                  onChange={(e) => setBudget(e.target.value)}
                />
                <p id="settings-session-budget-hint" className="settings-hint">{settings.language === 'zh' ? '达到预算后会拦截下一轮发送。0 表示不限制。' : 'Reaching this limit blocks the next turn. Set 0 for no limit.'}</p>

                <label className="field-label" htmlFor="settings-monthly-budget">{settings.language === 'zh' ? '月度预算上限 ($)' : 'Monthly budget ($)'}</label>
                <EGInput bare
                  id="settings-monthly-budget" aria-describedby="settings-monthly-budget-hint"
                  className="input-block"
                  type="number"
                  min="0"
                  step="0.01"
                  value={draft.budgetUsdPerMonth || ''}
                  placeholder={settings.language === 'zh' ? '0 = 不限制' : '0 = unlimited'}
                  onChange={(e) => setMonthlyBudget(e.target.value)}
                />
                <p id="settings-monthly-budget-hint" className="settings-hint">{settings.language === 'zh' ? '按当前自然月统计历史会话费用。达到上限后会拦截下一轮发送，自动调度会优先降级到低成本模型。' : 'Costs include sessions in the current calendar month. Automatic routing prefers a lower-cost model before the limit blocks the next turn.'}</p>

              </details>
            </>}
            {tab === 'providers' && (
              <ProviderSettingsSection surface={providerSurface} providers={providers} health={health} providerProbe={providerProbe} checkingProviderId={checkingProviderId} onSurfaceChange={setProviderSurface} onAdd={() => openProviderEditor('new')} onProbe={(provider) => void probeProvider(provider)} onEdit={openProviderEditor} onRemove={setRemoveTarget} />
            )}

            {tab === 'notifications' && <><NotificationPreferences draft={draft} onChange={patchDraft} /><details className="settings-section"><DisclosureSummary>{settings.language === 'zh' ? '消息连接器' : 'Message connectors'}</DisclosureSummary><NotificationConnectorManager /></details></>}

            {tab === 'plugins' && (
              <>
                <p className="settings-hint">{t('pluginsInfo')}</p>
                <EGButton type="button" variant="primary" onClick={() => {
                  const state = useStore.getState()
                  state.setShowSettings(false)
                  state.setView('list')
                  void state.openPluginRegistryPanel()
                }}>{settings.language === 'zh' ? '管理插件、技能与 MCP' : 'Manage plugins, skills & MCP'}</EGButton>
                <details className="settings-section"><DisclosureSummary>{settings.language === 'zh' ? '本机安装位置' : 'Local installation paths'}</DisclosureSummary><p className="settings-hint">{settings.language === 'zh' ? 'EastGenesis 会从本机扩展目录读取已批准的技能、插件和 MCP 配置。旧版本目录会继续兼容。' : 'EastGenesis reads approved skills, plugins, and MCP configuration from its local extension directories. Legacy directories remain compatible.'}</p></details>
              </>
            )}

            {tab === 'data' && <DataRetentionSettings />}

            {tab === 'migrate' && (
              <MigrationManager defaultDirectory={activeSession?.meta.cwd ?? projects[0]?.path} />
            )}
              </>
            )}
            </div>
          </main>
          </div>
      </div>

        {!editing && (saveError || hasDraftChanges) && <footer className="settings-page-actions">
          {saveError && (
            <div className="settings-save-error" role="alert" data-settings-save-error>
              {saveError}
            </div>
          )}
          <EGButton type="button" variant="ghost" disabled={saving} onClick={closeSettings}>
            {t('cancel')}
          </EGButton>
          <EGButton type="button" variant="primary" data-settings-save loading={saving} disabled={saving} onClick={() => void save()}>
            {saving ? t('saving') : t('save')}
          </EGButton>
        </footer>}
      {removeTarget && (
        <EGModal open title={t('providerRemoveConnection')} lang={settings.language} onClose={cancelRemove}
          footer={<>
            <EGButton variant="ghost" type="button" disabled={removing} onClick={cancelRemove}>{t('cancel')}</EGButton>
            <EGButton variant="danger" type="button" loading={removing} disabled={removing || !!removeStale}
              onClick={() => void remove()}>{t('delete')}</EGButton>
          </>}>
          <strong style={{ overflowWrap: 'anywhere' }}>{removeTarget.name}</strong>
          <p>{t('providerRemoveEffects')}</p>
          {!removing && (removeStale || removeError) && <div className="notice notice-error" role="alert">
            {t(removeStale ? 'providerRemoveStale' : 'providerRemoveRetry')}
          </div>}
        </EGModal>
      )}
    </section>
  )
}

function createPermissionRule(): PermissionRuleConfig {
  const suffix =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  return {
    id: `permission-${suffix}`,
    enabled: true,
    effect: 'deny',
    toolPattern: '',
    pathPattern: '',
    commandPattern: '',
    networkHostPattern: '',
    guiApplicationPattern: '',
    guiWindowPattern: '',
    mcpToolPattern: '',
    mcpArgumentPointer: '',
    mcpArgumentPattern: '',
    capabilityScope: [],
    requirePostcondition: false,
    riskOperator: 'exact'
  }
}

function permissionRuleExpiryValue(expiresAt: number | undefined): string {
  if (!expiresAt) return ''
  const value = new Date(expiresAt)
  return new Date(value.getTime() - value.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
}
