import { EGButton } from '../../design-system'
import type { Goal, SessionMeta } from '../../../../shared/types'
import { useStore } from '../../store'
import { useGoalControlNavigation, type GoalControlAction } from '../../store/goal-control-navigation'
import TaskDecisionActions from './TaskDecisionActions'
import './task-goal-bar.css'

export default function TaskGoalBar({ meta, goal, expanded = true, reviewing = false, editable = true }: {
  meta: SessionMeta
  goal?: Goal
  expanded?: boolean
  reviewing?: boolean
  editable?: boolean
}): React.JSX.Element | null {
  const zh = useStore(state => state.settings.language === 'zh')
  const hasContinuation = useStore(state => state.workbench.routines.some(routine =>
    routine.goalContinuation && routine.executionTarget?.sessionId === meta.id && routine.goalContinuationState?.status !== 'exited'))
  if (!meta.goalId || !meta.workItemId || !meta.workspaceId || meta.parentSessionId) return null
  const open = (action: GoalControlAction): void => {
    if (useStore.getState().activeId !== meta.id) return
    useGoalControlNavigation.getState().open(meta.id, action)
    useStore.getState().openPanel('execution')
  }
  const details = zh ? '查看目标' : 'View goal'
  const edit = zh ? '编辑目标' : 'Edit goal'
  return <TaskDecisionActions key={goal?.revision} className="task-goal-bar" data-task-goal-bar={meta.id} role="group" aria-label={details}>
    <EGButton variant="text" size="sm" className="task-goal-summary" onClick={() => open('details')}
      title={goal?.objective ?? details} aria-label={!reviewing && goal ? `${details} · ${goal.objective}` : details}>
      {reviewing || !goal ? details : (zh ? '目标' : 'Goal') + ' · ' + goal.objective}
    </EGButton>
    <EGButton variant="text" size="sm" data-task-goal-edit disabled={!goal || !editable} onClick={() => open('edit')}>{edit}</EGButton>
    {expanded && hasContinuation && <EGButton variant="ghost" size="sm" data-task-goal-clear disabled={!editable}
      onClick={() => open('clear')}>{zh ? '退出持续模式' : 'Exit goal mode'}</EGButton>}
  </TaskDecisionActions>
}
