import { useCallback, useEffect, useRef, useState } from 'react'
import type { Goal, TaskPlanVersion } from '../../../../shared/types'
import type { SessionInputRecord } from '../../../../shared/session-input-types'
import { REQUIREMENTS_CHANGED_EVENT } from './requirement-revision-events'
import { taskRequirementSummary, type RequirementBinding } from './task-requirement-summary'

interface Requirements {
  goal?: Goal
  revisionEvent?: string
  loading: boolean
  error?: string
}

function latestRevision(records: SessionInputRecord[], binding: RequirementBinding): string | undefined {
  let latest: { goalRevision: number; sourceEventId: string } | undefined
  for (const row of records) {
    if (row.sessionId !== binding.id || row.workspaceId !== binding.workspaceId || row.goalId !== binding.goalId ||
        row.workItemId !== binding.workItemId) continue
    const receipt = row.phase === 'goal_revised' ? row.goalRevision :
      row.phase === 'requirements_applied' ? row.requirementRevision : undefined
    if (receipt && (!latest || receipt.goalRevision >= latest.goalRevision)) latest = receipt
  }
  return latest?.sourceEventId
}

/** Share one validated goal and revision snapshot between the summary, editor and plan review. */
export function useTaskRequirements(binding: RequirementBinding, plan: TaskPlanVersion | undefined, running: boolean, zh: boolean) {
  const { id, goalId, workspaceId, workItemId } = binding
  const bound = Boolean(goalId && workspaceId && workItemId)
  const [state, setState] = useState<Requirements>({ loading: bound })
  const sequence = useRef(0)
  const refresh = useCallback(async (): Promise<void> => {
    if (!goalId || !workspaceId || !workItemId) return
    const request = ++sequence.current
    setState(previous => ({ ...previous, loading: true }))
    try {
      const [goal, records] = await Promise.all([window.agentDesk.getProjectGoal(goalId), window.agentDesk.listSessionInputs(id)])
      if (!goal) throw new Error(zh ? '当前目标不可用。' : 'The goal is unavailable.')
      const owner = { id, goalId, workspaceId, workItemId }
      taskRequirementSummary(owner, goal)
      if (sequence.current === request) setState({ goal, revisionEvent: latestRevision(records, owner), loading: false })
    } catch (cause) {
      if (sequence.current === request) setState({ loading: false, error: cause instanceof Error ? cause.message : String(cause) })
    }
  }, [id, goalId, workspaceId, workItemId, zh])

  useEffect(() => {
    if (!bound) return
    const focused = (): void => { void refresh() }
    const changed = (event: Event): void => {
      if ((event as CustomEvent<{ sessionId?: string }>).detail?.sessionId === id) void refresh()
    }
    void refresh()
    window.addEventListener('focus', focused)
    window.addEventListener(REQUIREMENTS_CHANGED_EVENT, changed)
    return () => {
      sequence.current++
      window.removeEventListener('focus', focused)
      window.removeEventListener(REQUIREMENTS_CHANGED_EVENT, changed)
    }
  }, [bound, id, refresh, running, plan?.digest])

  const summary = taskRequirementSummary(binding, state.goal, plan)
  // A normal status transition may bump the goal revision. Compare the saved amendment event itself.
  const needsPlanUpdate = Boolean(state.revisionEvent && plan?.requirementSource?.eventId !== state.revisionEvent)
  return { ...state, bound, summary, needsPlanUpdate, refresh }
}
