import { isBillingDeadlineAt } from '../../../../shared/goal-billing-deadline'
import type { TaskBudgetView } from '../../../../shared/task-budget-types'
import { DisclosureSummary } from '../DisclosureSummary'
import { PanelRefresh } from './PanelHeader'
import { useTaskBudget, type BudgetBinding } from './use-task-budget'
import { TaskChargeReview } from './TaskChargeReview'
import './TaskBudgetSummary.css'

const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 6 })
const amount = (value?: number): value is number => value !== undefined && Number.isFinite(value) && value >= 0
const count = (value?: number): value is number => amount(value) && Number.isSafeInteger(value)
const formatUsd = (value: number): string => value > 0 && value < 0.000001 ? '<$0.000001' : usd.format(value)

interface Props {
  meta: BudgetBinding
  goalRevision?: number
  language: 'zh' | 'en'
}

export default function TaskBudgetSummary({ meta, goalRevision, language }: Props): React.JSX.Element {
  const zh = language === 'zh'
  const { view, busy, failed, refresh } = useTaskBudget(meta, goalRevision)
  const title = zh ? '目标预算' : 'Goal budget'
  return <section className="task-budget-summary no-drag" data-task-budget-session={meta.id} aria-label={title}>
    <header>
      <div><strong>{title} · USD</strong>
        {view?.state === 'ready' && amount(view.limitUsd) &&
          <span>{zh ? '当前上限' : 'Current cap'} {formatUsd(view.limitUsd)}</span>}
      </div>
      <PanelRefresh label={zh ? '刷新目标预算' : 'Refresh goal budget'} loading={busy} onClick={refresh} />
    </header>
    <div className="task-budget-body">
      {view?.state === 'ready' ? <>
        <BudgetFigures view={view} zh={zh}/>
        <TaskChargeReview key={JSON.stringify([meta.id, meta.createdAt, meta.workspaceId, meta.goalId, meta.workItemId, goalRevision])}
          view={view} zh={zh} refresh={refresh}/>
      </> :
        failed ? <p role="alert">{zh ? '预算记录无法核对，时间和金额未知。请刷新重试。' :
          'Could not verify the budget. Times and amounts are unknown. Refresh to retry.'}</p> :
        <p role="status">{view?.state === 'unbound' ? (zh ? '当前会话尚未关联目标。' : 'This session has no goal.') :
          (zh ? '正在读取目标预算…' : 'Loading goal budget…')}</p>}
    </div>
  </section>
}

function BudgetFigures({ view, zh }: { view: TaskBudgetView; zh: boolean }): React.JSX.Element {
  const unknown = zh ? '未知' : 'Unknown'
  const unset = zh ? '未设置' : 'Not set'
  const money = (value?: number): string => amount(value) ? formatUsd(value) : unknown
  const localTime = (value?: number): React.JSX.Element | string => {
    if (!isBillingDeadlineAt(value)) return unknown
    const date = new Date(value)
    const locale = zh ? 'zh-CN' : 'en-US'
    return <time dateTime={date.toISOString()} title={date.toLocaleString(locale, { dateStyle: 'long', timeStyle: 'long' })}>
      {date.toLocaleString(locale, { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })}
    </time>
  }

  const { reservedCount, unpricedReservedCount, uncertainCount, missingUsageRunCount } = view
  // Unpriced reservations already count as uncertain. Held estimates are not actual spend.
  const unresolved = count(uncertainCount) && count(missingUsageRunCount) && count(unpricedReservedCount) &&
    count(reservedCount) && unpricedReservedCount <= Math.min(reservedCount, uncertainCount)
    ? uncertainCount + missingUsageRunCount : undefined
  const incomplete = unresolved !== 0 || !amount(view.recordedSpentUsd) || !amount(view.reservedUsd)
  const noLimit = view.remainingState === 'unlimited' && view.limitUsd === undefined
  const hasBalance = amount(view.limitUsd) && amount(view.remainingUsd) && view.remainingUsd <= view.limitUsd &&
    ((view.remainingState === 'available' && view.remainingUsd > 0) || (view.remainingState === 'exhausted' && view.remainingUsd === 0))
  const needsReview = incomplete || (!noLimit && !hasBalance)
  const remaining = needsReview ? (zh ? '待核对' : 'Unconfirmed') : noLimit ? (zh ? '未设上限' : 'No cap set') : money(view.remainingUsd)
  const deadline = isBillingDeadlineAt(view.billingDeadlineAt) && view.billingDeadlineState !== 'unknown' ? view.billingDeadlineAt : undefined
  const expired = view.billingDeadlineState === 'expired' || (deadline !== undefined && deadline <= Math.max(Date.now(), view.observedAt))
  const balanceOnly = expired || (deadline === undefined && view.billingDeadlineState !== 'unset')
  const frozenCap = view.frozenRunLimitUsd !== undefined && view.frozenRunLimitUsd === view.limitUsd &&
    (view.goalLimitUsd === undefined || view.frozenRunLimitUsd < view.goalLimitUsd)
  const frozenTime = view.frozenRunBillingDeadlineAt !== undefined &&
    (view.goalBillingDeadlineAt === undefined || view.frozenRunBillingDeadlineAt < view.goalBillingDeadlineAt)

  return <>
    <dl className="task-budget-amounts">
      <div data-budget-field="spent"><dt>{zh ? '已知费用' : 'Recorded'}</dt><dd>{money(view.recordedSpentUsd)}</dd></div>
      <div data-budget-field="reserved"><dt>{zh ? '执行中预留' : 'Reserved'}</dt><dd>
        {unpricedReservedCount && unpricedReservedCount === reservedCount ?
          (zh ? `${unpricedReservedCount} 笔未定价` : `${unpricedReservedCount} unpriced`) : unpricedReservedCount ? <>
            {zh ? `已知 ${money(view.reservedUsd)}` : `Known ${money(view.reservedUsd)}`}
            <small>{zh ? `另有 ${unpricedReservedCount} 笔未定价` : `${unpricedReservedCount} unpriced`}</small>
          </> : money(view.reservedUsd)}
      </dd></div>
      <div data-budget-field="pending" className={needsReview ? 'task-budget-warning' : undefined}>
        <dt>{zh ? '待核对费用' : 'Unresolved'}</dt><dd>
          {unresolved ? (zh ? `${unresolved} 项 · 金额未知` : `${unresolved} · unknown amount`) :
            needsReview ? unknown : (zh ? '无' : 'None')}
        </dd>
      </div>
      <div data-budget-field="remaining" className={needsReview || view.remainingState === 'exhausted' ? 'task-budget-warning' : undefined}>
        <dt>{balanceOnly ? (zh ? '账面剩余' : 'Balance') : (zh ? '扣除预留后可用' : 'Available after holds')}</dt>
        <dd>{remaining}</dd>
      </div>
    </dl>
    <dl className="task-budget-times">
      <div data-budget-field="started"><dt>{zh ? '任务首次执行' : 'Task first started'}</dt><dd>
        {view.startState === 'pending' ? (zh ? '暂无启动记录' : 'No start recorded') :
          view.startState === 'started' ? localTime(view.startedAt) : unknown}
      </dd></div>
      <div data-budget-field="deadline" className={expired ? 'task-budget-warning' : undefined}>
        <dt>{zh ? '本次收费截止' : 'Billing deadline'}</dt><dd>{deadline !== undefined ? localTime(deadline) :
          view.billingDeadlineState === 'unset' ? unset : unknown}</dd>
      </div>
    </dl>
    {expired && <p className="task-budget-warning" role="status">{zh ? '已到收费截止时间，不能新增收费请求。' :
      'Billing deadline reached. New paid requests are blocked.'}</p>}
    <details>
      <DisclosureSummary>{zh ? '预算明细' : 'Budget details'}</DisclosureSummary>
      {count(reservedCount) && reservedCount > 0 &&
        <p>{zh ? `执行中共预留 ${reservedCount} 笔。` : `In-flight reservations · ${reservedCount}`}</p>}
      {frozenCap && <p>{zh ? '本次运行沿用启动时较低的上限。' : 'This run retains its original lower cap.'}</p>}
      {frozenTime && <p>{zh ? '本次运行沿用启动时较早的收费截止时间。' : 'This run keeps its original earlier billing deadline.'}</p>}
      {needsReview && <p className="task-budget-warning">{zh ? '费用核清前，可用金额未知。' : 'Available funds are unknown until costs are reconciled.'}
        {Boolean(unpricedReservedCount) && (zh ? ' 未定价的预留已计入待核对项。' : ' Unpriced reservations are included in unresolved costs.')}
        {Boolean(missingUsageRunCount) && (zh ? ` ${missingUsageRunCount} 次运行缺少用量记录。` :
          missingUsageRunCount === 1 ? ' One run lacks a usage record.' : ` ${missingUsageRunCount} runs lack usage records.`)}
        {amount(view.uncertainHeldUsd) && view.uncertainHeldUsd > 0 &&
          (zh ? ` 暂留 ${money(view.uncertainHeldUsd)}，最终金额待核对。` : ` ${money(view.uncertainHeldUsd)} held pending final costs.`)}</p>}
      <p>{zh ? '同一目标的任务、重试和媒体请求共用预算。供应商余额、会话及月度上限另计。' :
        'Tasks, retries and media requests share this goal budget. Provider balances, session and monthly limits apply separately.'}</p>
      <p>{zh ? '本地账本读取于' : 'Local ledger checked'} {localTime(view.observedAt)}</p>
    </details>
  </>
}
