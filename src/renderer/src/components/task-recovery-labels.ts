import type { AgentEvent, EffectRecord, TaskSnapshotRecord } from '../../../shared/types'

type Labels = readonly [string, string]
const statuses: Record<TaskSnapshotRecord['execution']['status'], Labels> = {
  starting: ['正在启动', 'Starting'],
  running: ['运行中', 'Running'],
  idle: ['空闲', 'Idle'],
  error: ['出错', 'Error'],
  closed: ['已关闭', 'Closed']
}
const reasons: Record<TaskSnapshotRecord['reason'], Labels> = {
  created: ['创建时保存', 'Saved on creation'],
  'important-event': ['关键事件后保存', 'Saved after a key event'],
  'event-batch': ['定期保存', 'Periodic snapshot'],
  shutdown: ['退出时保存', 'Saved at shutdown'],
  recovered: ['恢复后保存', 'Saved after recovery']
}
const effects: Record<EffectRecord['status'], Labels> = {
  prepared: ['已准备', 'Prepared'],
  executing: ['执行中', 'In progress'],
  waiting_reconciliation: ['待核对', 'Needs review'],
  confirmed: ['已确认', 'Confirmed'],
  failed: ['失败', 'Failed'],
  compensated: ['已补偿', 'Compensated'],
  abandoned: ['已放弃', 'Abandoned']
}

export function snapshotStatus(value: keyof typeof statuses, zh: boolean): string {
  return statuses[value]?.[zh ? 0 : 1] ?? value
}

export function snapshotReason(value: keyof typeof reasons, zh: boolean): string {
  return reasons[value]?.[zh ? 0 : 1] ?? value
}

export function effectStatus(value: keyof typeof effects, zh: boolean): string {
  return effects[value]?.[zh ? 0 : 1] ?? value
}

export function recoveryTime(value: number, zh: boolean): string {
  try {
    return new Date(value).toLocaleString(zh ? 'zh-CN' : 'en-US')
  } catch {
    return String(value)
  }
}

export function shortId(value: string): string {
  return value.length > 12 ? value.slice(0, 8) + '…' : value
}

export function generationLabel(value: number, zh: boolean): string {
  return zh ? '第 ' + value + ' 代' : 'Generation ' + value
}

function permissionLabel(event: Extract<AgentEvent, { kind: 'permission-resolved' }>, zh: boolean): string {
  switch (event.permissionOutcome?.reasonKind ?? event.reasonKind) {
    case 'authorization-lost': return zh ? '授权已失效' : 'Authorization expired'
    case 'runtime-interrupted': return zh ? '执行已中断' : 'Execution interrupted'
    case 'user-denied': return zh ? '用户已拒绝' : 'Declined by user'
    case 'policy': return zh ? '权限策略已拦截' : 'Blocked by policy'
    default: return event.behavior === 'allow' ? (zh ? '审批允许' : 'Approved') : (zh ? '审批未通过' : 'Not approved')
  }
}

function routingLabel(event: AgentEvent, zh: boolean): string | null {
  switch (event.kind) {
    case 'routing': return [zh ? '路由' : 'Route', (event.providerName ?? event.providerId) + ' / ' + event.model].join(' · ')
    case 'failover': return [zh ? '切换服务商' : 'Provider change', event.fromName + ' → ' + event.toName].join(' · ')
    case 'provider-key-failover': return [zh ? '切换密钥' : 'Key change', event.fromKeyLabel + ' → ' + event.toKeyLabel].join(' · ')
    case 'provider-model-failover': return [zh ? '切换模型' : 'Model change', event.fromModel + ' → ' + event.toModel].join(' · ')
    case 'provider-protocol-failover': return (zh ? '协议降级' : 'Protocol fallback') + ' · Responses → Chat Completions'
    case 'provider-recovery-exhausted': return (zh ? '等待人工接管' : 'Needs manual review') + ' · ' + event.providerName + ' / ' + event.model
    default: return null
  }
}

function toolEventLabel(event: AgentEvent, zh: boolean): string | null {
  switch (event.kind) {
    case 'tool-start': return (zh ? '工具开始' : 'Tool started') + ' · ' + event.name
    case 'tool-result': {
      const label = event.isError ? (zh ? '工具失败' : 'Tool failed') : (zh ? '工具完成' : 'Tool finished')
      return label + ' · ' + shortId(event.toolUseId)
    }
    case 'permission-request': return (zh ? '等待审批' : 'Awaiting approval') + ' · ' + event.request.toolName
    case 'permission-resolved': return permissionLabel(event, zh)
    case 'checkpoint': return (zh ? '检查点' : 'Checkpoint') + ' · ' + shortId(event.messageId)
    case 'checkpoint-restore': return (zh ? '恢复检查点' : 'Restored checkpoint') + ' · ' + shortId(event.messageId)
    case 'hook-event': return event.event === 'context-compressed' ? (zh ? '上下文压缩边界' : 'Context compressed')
      : (zh ? '运行事件' : 'Run event') + ' · ' + event.event
    case 'subagent-result': return event.status === 'done' ? (zh ? '子任务完成' : 'Subtask finished') : (zh ? '子任务失败' : 'Subtask failed')
    case 'task-dag-update': return zh ? '任务图状态更新' : 'Task graph updated'
    default: return null
  }
}

// Localize only application labels. Never translate or infer content from
// a project name, a transcript, a tool error or the user's recovery draft.
export function ledgerEventLabel(event: AgentEvent, zh: boolean): string | null {
  switch (event.kind) {
    case 'init': return (zh ? '执行器恢复' : 'Executor restored') + ' · ' + (event.model || (zh ? '默认模型' : 'Default model'))
    case 'status': return [zh ? '状态' : 'Status', snapshotStatus(event.status, zh),
      event.error && (zh ? '错误' : 'Error')].filter(Boolean).join(' · ')
    case 'meta': return event.meta.responsesContext
      ? (zh ? '服务端上下文' : 'Server context') + ' · ' + generationLabel(event.meta.responsesContext.generation, zh)
      : (zh ? '会话元数据更新' : 'Session details updated')
    case 'user-message': return zh ? '用户消息' : 'User message'
    case 'assistant-message': return event.blocks.some((block) => block.type === 'tool_use')
      ? (zh ? '模型请求工具' : 'Model requested a tool') : (zh ? '模型回复' : 'Model reply')
    case 'turn-result': return event.localOnly && !event.isError ? (zh ? '本机核对，等待选择' : 'Checked locally, awaiting a choice') : event.isError ? (zh ? '本轮失败' : 'Turn failed') : (zh ? '本轮完成' : 'Turn finished')
    case 'text-delta':
    case 'thinking-delta': return null
    default: return routingLabel(event, zh) ?? toolEventLabel(event, zh)
  }
}
