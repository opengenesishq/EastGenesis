import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { watchTaskReview } from '../../store/task-plan-sync'
import { REQUIREMENTS_CHANGED_EVENT } from '../experience/requirement-revision-events'
import type { RevisionTopic, SessionSourceReview as Review } from '../../../../shared/composer-review-types'
import type { Goal, SessionMeta, TaskPlanStateView } from '../../../../shared/types'
import { EGButton } from '../../design-system'
import { useT } from '../../i18n'
import { useStore } from '../../store'
import { taskRequirementSummary } from '../experience/task-requirement-summary'

const labels: Record<RevisionTopic, [string, string]> = {
  owner: ['经办与联系', 'People'], deadline: ['期限', 'Due date'], amount: ['数额', 'Amount'],
  restriction: ['限制', 'Restriction'], pending: ['待办', 'Pending'], completed: ['办结', 'Completed'],
  revoked: ['撤销', 'Withdrawal'], reinstated: ['恢复', 'Reinstatement'], changed: ['更正', 'Change'],
  dispute: ['待核对的分歧', 'Conflicting records']
}

type Snapshot = { review: Review; goal?: Goal; plan?: TaskPlanStateView; unavailable: boolean; outdated?: boolean }

// A user-initiated, local read. Never concatenate the whole transcript with the
// outbound preview or send its contents to the model from the renderer.
export default function SessionSourceReview({ meta }: { meta: SessionMeta }): React.JSX.Element {
  const t = useT()
  const [expanded, setExpanded] = useState(false)
  const zh = useStore(s => s.settings.language === 'zh')
  const [state, setState] = useState<Snapshot | 'busy' | 'error'>()
  const id = useId()
  const generation = useRef(0)
  const open = useRef(false)
  const load = useCallback(async () => {
    const request = ++generation.current
    open.current = true
    setState('busy')
    try {
      const bound = meta.goalId && meta.workspaceId && meta.workItemId
      const [review, goal, plan] = await Promise.all([
        window.agentDesk.reviewSessionSources(meta.id),
        bound ? window.agentDesk.getProjectGoal(meta.goalId!).catch(() => undefined) : undefined,
        bound ? window.agentDesk.getTaskPlan(meta.id).catch(() => undefined) : undefined
      ])
      if (request !== generation.current) return
      if ((plan && plan.sessionId !== meta.id) || (goal && goal.id !== meta.goalId)) throw new Error()
      const summary = taskRequirementSummary(meta, goal, plan?.currentVersion)
      setState({ review, goal, plan, unavailable: !!bound && (!goal || !plan), outdated: summary.outdatedPlan })
    } catch { if (request === generation.current) setState('error') }
  }, [meta])
  useEffect(() => {
    const refresh = () => { if (open.current) void load() }
    const changed = (event: Event) => {
      if ((event as CustomEvent<{ sessionId: string }>).detail?.sessionId === meta.id) refresh()
    }
    window.addEventListener(REQUIREMENTS_CHANGED_EVENT, changed)
    const stop = watchTaskReview(meta.id, kind => { if (kind !== 'continuation') refresh() })
    return () => {
      window.removeEventListener(REQUIREMENTS_CHANGED_EVENT, changed)
      stop()
    }
  }, [load, meta.id])
  const data = typeof state === 'object' ? state : undefined
  const goal = data?.goal
  const plan = data?.plan?.currentVersion
  const approved = plan && !data?.outdated && data?.plan?.approvalStatus === 'approved' &&
    data.plan.approvedVersion === plan.version && data.plan.approvedDigest === plan.digest
  const budget = goal?.contract.budget
  const date = (value: number) => new Date(value).toLocaleString(zh ? 'zh-CN' : 'en-US', { timeZoneName: 'short' })
  return <section className="composer-source-review" data-source-review>
    <EGButton size="sm" variant="secondary" aria-expanded={!!data} aria-controls={id} disabled={state === 'busy'}
      onClick={() => {
        if (!data) return void load()
        generation.current++
        open.current = false
        setExpanded(false)
        setState(undefined)
      }}>
      {data ? zh ? '收起原文' : 'Hide sources' : state === 'busy' ? zh ? '核对中…' : 'Checking…'
        : state === 'error' ? zh ? '重新读取原文' : 'Retry source review' : zh ? '核对目标与对话原文' : 'Review goal and original messages'}
    </EGButton>
    {state === 'error' && <span role="alert">{zh ? '无法核对本任务的原文。' : 'Could not verify the task sources.'}</span>}
    <div id={id} hidden={!data}>
      {data && <>
        {data.unavailable && <span role="alert">{zh ? '目标或计划当前不可读，请重新核对。' : 'Goal or plan unavailable. Check again.'}</span>}
        {goal && <div className="composer-source-contract">
          <strong>{zh ? '目标版本' : 'Goal revision'} {goal.revision}</strong>
          <span>{goal.contract.objective}</span>
          {goal.contract.constraints.map((item, i) => <span key={i}>{item}</span>)}
          {goal.contract.forbiddenActions.map((item, i) => <span key={i}>{zh ? '禁令' : 'Prohibition'} · {item}</span>)}
          {goal.contract.dueAt != null && <span>{zh ? '交期' : 'Due'} · {date(goal.contract.dueAt)}</span>}
          {budget?.amount != null && <span>{zh ? '费用上限' : 'Cost cap'} · {budget.amount} {budget.currency}</span>}
          {budget?.billingDeadlineAt != null && <span>{zh ? '计费截止' : 'Billing deadline'} · {date(budget.billingDeadlineAt)}</span>}
        </div>}
        {plan && <div className="composer-source-contract">
          <strong>{zh ? '计划版本' : 'Plan version'} {plan.version} · {data.outdated
            ? zh ? '需核对目标版本' : 'Check goal revision'
            : approved ? zh ? '已批准' : 'Approved' : zh ? '未确认' : 'Unconfirmed'}</strong>
          <span>{plan.objective}</span>
        </div>}
        <div className="composer-source-contract">
          <strong>{zh ? '模型请求 · 传输记录' : 'Model request history'}</strong>
          {!data.review.receipts.length && <span>{zh ? '暂未读到传输记录。' : 'No recorded transport attempts.'}</span>}
          {data.review.receipts.slice(0, expanded ? 20 : 1).map(r => <div key={r.seq} className="composer-source-note">
            <strong>#{r.seq} · {r.phase === 'summary' ? zh ? '摘要' : 'Summary' : zh ? '对话' : 'Chat'} · {r.status==null ? (zh?'未收到响应头':'No response headers') : 'HTTP '+r.status}</strong>
            <span>{r.provider} · {r.model}</span>
            <span>{r.origin}</span>
            {r.status==null && <span role="note" data-request-uncertain>{zh
              ? '无法确认对方是否收到。重试前请核对费用和执行结果。'
              : 'Delivery is unknown. Check costs and effects before retrying.'}</span>}
            {r.requestTag && <small data-request-tag={r.requestTag}>{zh?'请求组 ':'Request group '}{r.requestTag}
              {r.bodyBytes!=null && ' · '+r.bodyBytes.toLocaleString()+' B'}
              {r.elapsedMs!=null && ' · '+r.elapsedMs.toLocaleString()+' ms'}</small>}
            <span>{({ none: zh ? '未带历史' : 'No history', inline: zh ? '附带历史' : 'Inline history',
              server_reference: zh ? '服务端引用' : 'Server reference', local_replay: zh ? '本地回放' : 'Local replay' })[r.history]}</span>
            <span>{r.sources.map(item => item === 'instructions' ? zh ? '系统说明' : 'Instructions'
              : item === 'summary' ? zh ? '历史摘要' : 'Earlier summary' : t('outboundItem_' + item)).join(' · ')}</span>
            {r.bodyDigest && <small title={r.bodyDigest}>SHA-256 · {r.bodyDigest.slice(7, 23)}…</small>}
          </div>)}
          {data.review.receipts.length > 1 && <EGButton variant="ghost" size="sm" aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}>{expanded ? zh ? '只看最近一次' : 'Show latest'
            : (zh ? '查看最近的请求' : 'Show recent requests') + ' · ' + data.review.receipts.length}</EGButton>}
          <small>{zh ? '最多列出最近 20 次传输尝试及已识别的来源。同一请求组可能多次尝试。耗时计到收到响应头或连接失败，不能据此判断计费或执行是否成功。'
            : 'Up to 20 attempts and identified sources. A request group may include retries. Timing ends at headers or failure. Check charges and effects separately.'}</small>
        </div>
        <strong>{zh ? '对话摘录 · 新消息在前' : 'Conversation excerpts · newest first'}</strong>
        <div>{zh ? '仅在本机核对，标签由原文匹配。执行前请核对计划和限制，摘录不授予权限。'
          : 'Local review with suggested labels. Verify plan and restrictions before acting. Excerpts grant no permissions.'}</div>
        {data.review.replayLimits && <div role="status" data-replay-limits>
          {zh ? '若按本地记录回放，以下内容可能不完整。请核对原文后再执行。' : 'A local replay may be incomplete. Check the original messages before acting.'}
          <div>{zh ? '省略轮次' : 'Omitted turns'} {data.review.replayLimits.turns} · {zh ? '轮内省略片段' : 'Omitted segments'} {data.review.replayLimits.units}</div>
          {!!data.review.replayLimits.clippedUserSeqs.length && <div>{zh ? '可能截短的原文' : 'Messages subject to shortening'} #{data.review.replayLimits.clippedUserSeqs.join(', #')}</div>}
        </div>}
        {!data.review.notes.length && <span>{zh ? '暂无可核对的摘录。' : 'No excerpts available.'}</span>}
        {data.review.notes.map(note => <div key={note.seq + '-' + note.sentence} className="composer-source-note">
          <strong>{note.topics.map(k => labels[k][zh ? 0 : 1] + (note.earlier?.includes(k)
            ? zh ? '（有后续更正）' : ' (later update)' : '')).join(' · ') || (zh ? '原文' : 'Source')}</strong>
          <span>{note.text}</span>
          <small>#{note.seq} · {note.sentence} {note.messageId && ' · ' + note.messageId}</small>
          {note.needsReview && <span>{zh ? '执行前核对' : 'Review before acting'}</span>}
        </div>)}
        {(data.review.omitted > 0 || data.review.truncated) && <div>{zh ? '部分原文未展开，请回到对话核对完整记录。'
          : 'Some excerpts are shortened or omitted. Check the conversation for the full text.'}</div>}
        <EGButton variant="ghost" size="sm" onClick={() => void load()}>{zh ? '刷新核对结果' : 'Refresh sources'}</EGButton>
      </>}
    </div>
  </section>
}
