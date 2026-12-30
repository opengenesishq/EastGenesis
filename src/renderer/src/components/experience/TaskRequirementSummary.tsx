import { EGActionIcon, EGButton } from '../../design-system'
import { useId, useRef, useState } from 'react'
import { useStore } from '../../store'
import { DisclosureChevron } from '../DisclosureChevron'
import type { RequirementBinding, TaskRequirementGroup } from './task-requirement-summary'
import type { useTaskRequirements } from './useTaskRequirements'
import { replanAfterRevision } from './replan-after-revision'
import TaskRequirementRevision from './TaskRequirementRevision'
import './task-requirement-summary.css'

interface RequirementProps {
  binding: RequirementBinding
  requirements: ReturnType<typeof useTaskRequirements>
  canUpdate: boolean
  retryableError?: string
  revising: boolean
  onRevising(value: boolean): void
}

export default function TaskRequirementSummary({ binding, requirements, canUpdate, retryableError, revising, onRevising }: RequirementProps): React.JSX.Element {
  const zh = useStore(state => state.settings.language) === 'zh'
  const { goal, summary, error, loading, refresh, needsPlanUpdate } = requirements
  const [expanded, setExpanded] = useState(false)
  const [updating, setUpdating] = useState(false)
  const [failed, setFailed] = useState<{ event?: string; revision: number; version?: number; message: string }>()
  const updateError = failed && failed.event === requirements.revisionEvent && failed.revision === goal?.revision &&
    failed.version === summary.planVersion ? failed.message : undefined
  const canReplan = canUpdate || Boolean(updateError && retryableError === updateError)
  const pending = useRef(false)
  const region = useId()
  const toggleLabel = expanded ? (zh ? '收起交付要求' : 'Collapse requirements') : (zh ? '展开交付要求' : 'Expand requirements')
  const update = async (): Promise<void> => {
    if (!canReplan || !goal || pending.current || loading) return
    pending.current = true
    setUpdating(true)
    setFailed(undefined)
    try { await replanAfterRevision(binding, goal.revision, requirements.revisionEvent) }
    catch (cause) {
      setFailed({ event: requirements.revisionEvent, revision: goal.revision,
        version: useStore.getState().taskPlans[binding.id]?.currentVersion?.version,
        message: cause instanceof Error ? cause.message : String(cause) })
    }
    finally { pending.current = false; setUpdating(false) }
  }
  const retry = <EGButton variant="secondary" size="sm" disabled={!canReplan || !goal || updating || loading}
    onClick={() => void update()}>{updateError ? (zh ? '重试更新计划' : 'Retry plan update') :
      (zh ? '更新修订计划' : 'Update revision plan')}</EGButton>
  return <section className="task-requirement-summary" data-task-requirement-session={binding.id}
    data-goal-requirement-revision={summary.goalRevision} data-plan-requirement-version={summary.planVersion}>
    <header>
      <EGButton variant="text" size="sm" icon={<DisclosureChevron expanded={expanded} />} className="task-plan-toggle"
        aria-expanded={expanded} aria-controls={region} aria-label={toggleLabel} title={toggleLabel} onClick={() => setExpanded(value => !value)} />
      <strong>{zh ? '交付与验收要求' : 'Delivery requirements'}</strong>
      {summary.goalRevision !== undefined && <span>{zh ? '目标' : 'Goal'} v{summary.goalRevision}</span>}
      {requirements.bound && <>
        <EGButton variant="text" size="sm" data-task-requirement-edit disabled={!canUpdate || !goal || updating || revising}
          onClick={() => onRevising(true)}>{zh ? '修改要求' : 'Revise'}</EGButton>
        <EGButton variant="text" size="sm" aria-label={zh ? '刷新交付要求' : 'Refresh requirements'}
          title={zh ? '刷新交付要求' : 'Refresh requirements'} disabled={loading || updating} onClick={() => void refresh()}
          icon={<EGActionIcon name={loading ? 'loading' : 'refresh'} />} />
      </>}
    </header>
    {revising && <TaskRequirementRevision sessionId={binding.id} onClose={() => onRevising(false)} />}
    {(error || updateError) && <p role="alert">{error || updateError}</p>}
    {!error && updateError && !needsPlanUpdate && !revising && retry}
    {needsPlanUpdate && !revising && <p role="status" data-task-requirement-plan-outdated>
      {zh ? '目标或交付要求已修改，原批准已失效。请更新计划后重新核对。' : 'The goal or requirements changed. Any previous approval is invalid. Update the plan and review it again.'}{' '}
      {retry}
    </p>}
    {!needsPlanUpdate && summary.outdatedPlan && <p role="status" data-task-requirement-plan-outdated>
      {zh ? `目标版本已更新，计划依据目标 v${summary.planGoalRevision}。` : `Goal changed. Plan based on goal v${summary.planGoalRevision}.`}
    </p>}
    <div id={region} hidden={!expanded}>
      {!summary.groups.length && <p role="status">{loading ? (zh ? '正在读取要求…' : 'Loading requirements…') :
        (zh ? '尚未记录具体交付或验收要求。' : 'No requirements have been recorded.')}</p>}
      {summary.groups.map((group, index) => <div key={`${group.kind}:${index}`} className="task-requirement-group" data-task-requirement-group={group.kind}>
        <strong>{group.title ?? requirementLabel(group.kind, zh)}</strong>
        <ul>{group.values.map(value => <li key={value}>{value}</li>)}</ul>
      </div>)}
    </div>
  </section>
}

function requirementLabel(kind: TaskRequirementGroup['kind'], zh: boolean): string {
  return ({ success: ['成功标准', 'Success criteria'], constraints: ['约束', 'Constraints'], goalAcceptance: ['目标验收', 'Goal acceptance'],
    artifacts: ['计划交付物', 'Planned deliverables'], planAcceptance: ['计划验收', 'Plan acceptance'], stepAcceptance: ['步骤验收', 'Step acceptance'] })[kind][zh ? 0 : 1]
}
