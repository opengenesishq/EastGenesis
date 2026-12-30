import type {
  ProviderApiKey,
  ProviderCredentialBlockCode,
  ProviderCredentialPolicy,
  ProviderCredentialRoutingMode
} from '../shared/types'
import type { FailureClass } from './providerHealth'

export const PROVIDER_KEY_FAILURE_COOLDOWN_MS = 5 * 60_000
export const DEFAULT_PROVIDER_CREDENTIAL_POLICY: ProviderCredentialPolicy = Object.freeze({
  priority: 50,
  monthlyBudgetUsd: 0,
  minimumBalanceUsd: 0,
  failureCooldownMinutes: 5
})

export interface ProviderCredentialMetrics {
  monthlySpendUsd?: number
  balanceRemainingUsd?: number
}

export interface ProviderCredentialRoutingDecision {
  key?: ProviderApiKey
  reason: string
  blocked: ReadonlyMap<string, string>
  issues: ReadonlyMap<string, ProviderCredentialIssue>
  issue?: ProviderCredentialIssue
}

export interface ProviderCredentialIssue {
  code: ProviderCredentialBlockCode
  retryAt?: number
  outcome?: ProviderApiKey['lastFailureOutcome']
}

const blockLabels: Record<ProviderCredentialBlockCode, string> = {
  missing: '缺少凭据', migration: '凭据需要迁移', unreadable: '凭据当前不可解密',
  disabled: '已禁用', cooldown: '失败冷却中', budget: '已达到月度预算',
  balance: '余额低于保留底线', attempted: '本次请求已尝试或失败',
  manual: '手动模式未指定可用凭据', binding_changed: '原凭据绑定已变化', authorization: '授权账号不可用'
}

/** Use the same safe, actionable reason in the settings, preflight and send paths. */
export function credentialIssueMessage(issue: ProviderCredentialIssue): string {
  const label = blockLabels[issue.code]
  switch (issue.code) {
    case 'missing': return '缺少 API Key，请在设置中填写密钥'
    case 'migration': return label + '，请在设置中完成迁移'
    case 'unreadable': return label + '，请检查本机凭据存储，或在设置中为原连接重新输入并保存密钥'
    case 'disabled': return '凭据已禁用，请在设置中启用或选择其它凭据'
    case 'cooldown': {
      const deadline = new Date(Math.ceil((issue.retryAt ?? NaN) / 1000) * 1000)
      if (!Number.isFinite(deadline.getTime())) return label + '，请稍后重试'
      const time = deadline.toLocaleString('zh-CN', { month: 'numeric', day: 'numeric',
        hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })
      return label + '，请在本地时间 ' + time + ' 后重试'
    }
    case 'budget': return label + '，请核对本月用量和预算'
    case 'balance': return label + '，请核对账户余额'
    case 'manual': return label + '，请在设置中选择凭据'
    case 'binding_changed': return label + '，请重新确认连接'
    case 'authorization': return label + '，请检查账号授权'
    default: return label
  }
}

export function normalizeProviderCredentialRoutingMode(value: unknown): ProviderCredentialRoutingMode {
  return value === 'manual' || value === 'automatic' ? value : 'preferred'
}

export function normalizeProviderCredentialPolicy(value: unknown): ProviderCredentialPolicy {
  const policy = value && typeof value === 'object' ? value as Partial<ProviderCredentialPolicy> : {}
  return {
    priority: boundedInteger(policy.priority, 1, 100, DEFAULT_PROVIDER_CREDENTIAL_POLICY.priority),
    monthlyBudgetUsd: nonNegative(policy.monthlyBudgetUsd),
    minimumBalanceUsd: nonNegative(policy.minimumBalanceUsd),
    failureCooldownMinutes: boundedInteger(
      policy.failureCooldownMinutes,
      1,
      1440,
      DEFAULT_PROVIDER_CREDENTIAL_POLICY.failureCooldownMinutes
    )
  }
}

export function selectProviderKey(
  keys: ProviderApiKey[],
  options: {
    activeKeyId?: string
    routingMode?: ProviderCredentialRoutingMode
    excludedKeyIds?: ReadonlySet<string>
    metrics?: ReadonlyMap<string, ProviderCredentialMetrics>
    available?: (key: ProviderApiKey) => boolean
    now?: number
  } = {}
): ProviderCredentialRoutingDecision {
  const now = options.now ?? Date.now()
  const mode = normalizeProviderCredentialRoutingMode(options.routingMode)
  const excluded = options.excludedKeyIds ?? new Set<string>()
  const blocked = new Map<string, string>()
  const issues = new Map<string, ProviderCredentialIssue>()
  const candidates = keys.flatMap((key) => {
    const issue = credentialIssue(key, {
      now,
      excluded,
      metrics: options.metrics?.get(key.id),
      available: options.available
    })
    if (issue) {
      issues.set(key.id, issue)
      blocked.set(key.id, blockLabels[issue.code])
      return []
    }
    return [{ key, policy: normalizeProviderCredentialPolicy(key.policy), metrics: options.metrics?.get(key.id) }]
  })
  const active = candidates.find((candidate) => candidate.key.id === options.activeKeyId)
  if (keys.length === 0) return { reason: blockLabels.missing, blocked, issues, issue: { code: 'missing' } }
  if (mode === 'manual') {
    return active
      ? { key: active.key, reason: '手动模式使用指定凭据', blocked, issues }
      : { reason: options.activeKeyId ? blocked.get(options.activeKeyId) ?? '手动凭据不可用' : '手动模式未指定凭据',
        blocked, issues, issue: issues.get(options.activeKeyId ?? '') ?? { code: 'manual' } }
  }
  if (mode === 'preferred' && active) {
    return { key: active.key, reason: '首选模式使用指定凭据', blocked, issues }
  }
  candidates.sort(compareCandidates)
  const selected = candidates[0]
  if (!selected) {
    // Manual mode was handled above. Otherwise the first possible retry of
    // any eligible key is more useful than a stale or disabled active ID.
    const all = [...issues.values()]
    const next = all.filter((item) => item.retryAt !== undefined).sort((a, b) => a.retryAt! - b.retryAt!)[0]
    const issue = next ?? issues.get(options.activeKeyId ?? '') ?? all[0]
    return { reason: blockLabels[issue.code], blocked, issues, issue }
  }
  const spend = nonNegative(selected.metrics?.monthlySpendUsd)
  const budget = selected.policy.monthlyBudgetUsd
  const budgetText = budget > 0 ? `，本月 $${spend.toFixed(2)} / $${budget.toFixed(2)}` : ''
  const prefix = mode === 'preferred' ? '首选凭据不可用，自动切换' : '自动路由'
  return {
    key: selected.key,
    reason: `${prefix}到优先级 ${selected.policy.priority}${budgetText}`,
    blocked, issues
  }
}

export function canRotateProviderKey(failure: FailureClass): boolean {
  return ['quota', 'rate_limit', 'auth', 'forbidden'].includes(failure.kind)
}

export function pickNextProviderKey(
  keys: ProviderApiKey[],
  options: {
    activeKeyId?: string
    failedKeyId?: string
    excludedKeyIds?: ReadonlySet<string>
    now?: number
    cooldownMs?: number
    routingMode?: ProviderCredentialRoutingMode
    metrics?: ReadonlyMap<string, ProviderCredentialMetrics>
    available?: (key: ProviderApiKey) => boolean
  }
): ProviderApiKey | undefined {
  const now = options.now ?? Date.now()
  const failedKeyId = options.failedKeyId || options.activeKeyId
  const excluded = new Set(options.excludedKeyIds ?? [])
  if (failedKeyId) excluded.add(failedKeyId)
  const adjusted = options.cooldownMs === undefined ? keys : keys.map((key) => ({
    ...key,
    policy: { ...normalizeProviderCredentialPolicy(key.policy), failureCooldownMinutes: options.cooldownMs! / 60_000 }
  }))
  return selectProviderKey(adjusted, {
    activeKeyId: options.activeKeyId,
    routingMode: options.routingMode === 'manual' ? 'manual' : 'automatic',
    excludedKeyIds: excluded,
    metrics: options.metrics,
    available: options.available,
    now
  }).key
}

function credentialIssue(
  key: ProviderApiKey,
  options: {
    now: number
    excluded: ReadonlySet<string>
    metrics?: ProviderCredentialMetrics
    available?: (key: ProviderApiKey) => boolean
  }
): ProviderCredentialIssue | undefined {
  if (key.disabled) return { code: 'disabled' }
  if (!key.encryptedToken && key.sessionOnly !== true) return { code: 'missing' }
  if (options.excluded.has(key.id)) return { code: 'attempted' }
  if (options.available && !options.available(key)) return { code: 'unreadable' }
  const policy = normalizeProviderCredentialPolicy(key.policy)
  const cooldownMs = policy.failureCooldownMinutes * 60_000
  if (key.lastFailureAt !== undefined && options.now - key.lastFailureAt < cooldownMs) {
    return { code: 'cooldown', retryAt: key.lastFailureAt + cooldownMs, outcome: key.lastFailureOutcome }
  }
  const spend = nonNegative(options.metrics?.monthlySpendUsd)
  if (policy.monthlyBudgetUsd > 0 && spend >= policy.monthlyBudgetUsd) return { code: 'budget' }
  const balance = optionalNonNegative(options.metrics?.balanceRemainingUsd)
  if (balance !== undefined && policy.minimumBalanceUsd > 0 && balance < policy.minimumBalanceUsd) {
    return { code: 'balance' }
  }
  return undefined
}

function compareCandidates(
  left: { key: ProviderApiKey; policy: ProviderCredentialPolicy; metrics?: ProviderCredentialMetrics },
  right: { key: ProviderApiKey; policy: ProviderCredentialPolicy; metrics?: ProviderCredentialMetrics }
): number {
  const priority = left.policy.priority - right.policy.priority
  if (priority !== 0) return priority
  const utilization = budgetUtilization(left.policy, left.metrics) - budgetUtilization(right.policy, right.metrics)
  if (utilization !== 0) return utilization
  const balance = (right.metrics?.balanceRemainingUsd ?? 0) - (left.metrics?.balanceRemainingUsd ?? 0)
  if (balance !== 0) return balance
  const lastUsed = (left.key.lastUsedAt ?? 0) - (right.key.lastUsedAt ?? 0)
  if (lastUsed !== 0) return lastUsed
  const created = left.key.createdAt - right.key.createdAt
  return created !== 0 ? created : left.key.id.localeCompare(right.key.id)
}

function budgetUtilization(policy: ProviderCredentialPolicy, metrics: ProviderCredentialMetrics | undefined): number {
  if (policy.monthlyBudgetUsd <= 0) return 0
  return nonNegative(metrics?.monthlySpendUsd) / policy.monthlyBudgetUsd
}

function boundedInteger(value: unknown, min: number, max: number, fallback: number): number {
  const number = Number(value)
  return Number.isFinite(number) ? Math.min(max, Math.max(min, Math.round(number))) : fallback
}

function nonNegative(value: unknown): number {
  const number = Number(value)
  return Number.isFinite(number) && number > 0 ? number : 0
}

function optionalNonNegative(value: unknown): number | undefined {
  if (value === undefined || value === null) return undefined
  return nonNegative(value)
}
