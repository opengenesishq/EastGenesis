import type {
  SessionMeta,
  TaskPlanApprovalInput,
  TaskPlanDispatchResult,
  TaskPlanDraftInput,
  TaskPlanGenerateInput,
  TaskPlanMissionCompileInput,
  TaskPlanStateView,
  TaskStrategy
} from '../../../shared/types'
import { notifyTaskReview } from './task-plan-sync'

export interface TaskPlanSlice {
  taskPlans: Record<string, TaskPlanStateView | undefined>
  taskPlanBusy: Record<string, boolean | undefined>
  taskPlanErrors: Record<string, string | undefined>
  refreshTaskPlan(sessionId: string): Promise<TaskPlanStateView | undefined>
  generateTaskPlan(sessionId: string, input: TaskPlanGenerateInput): Promise<TaskPlanStateView | undefined>
  compileMissionTaskPlan(sessionId: string, input: TaskPlanMissionCompileInput): Promise<TaskPlanStateView | undefined>
  createTaskPlanVersion(sessionId: string, draft: TaskPlanDraftInput): Promise<TaskPlanStateView | undefined>
  approveTaskPlan(sessionId: string, input: TaskPlanApprovalInput): Promise<TaskPlanStateView | undefined>
  dispatchApprovedTaskPlan(sessionId: string, input: TaskPlanApprovalInput): Promise<TaskPlanDispatchResult | undefined>
  revokeTaskPlanApproval(sessionId: string, input: TaskPlanApprovalInput): Promise<TaskPlanStateView | undefined>
  setTaskStrategy(strategy: TaskStrategy): Promise<void>
  setTaskPlanError(sessionId: string, error?: string): void
}

type TaskPlanSliceUpdate = Partial<Pick<TaskPlanSlice, 'taskPlans' | 'taskPlanBusy' | 'taskPlanErrors'>>
type TaskPlanSliceSet = (
  update: TaskPlanSliceUpdate | ((state: TaskPlanSlice) => TaskPlanSliceUpdate)
) => void

interface TaskPlanSliceContext extends TaskPlanSlice {
  activeId: string | null
  sessions: Record<string, { meta: SessionMeta } | undefined>
}

export function createTaskPlanSlice(
  set: TaskPlanSliceSet,
  get: () => TaskPlanSliceContext
): TaskPlanSlice {
  // A slow focus read must never rewind a newer edit, approval or revoke.
  const pending = new Map<string, { write: boolean; refresh: boolean }>()
  const run = async (
    sessionId: string,
    operation: () => Promise<TaskPlanStateView>,
    write = true
  ): Promise<TaskPlanStateView | undefined> => {
    const previous = pending.get(sessionId)
    if (previous?.write) {
      if (!write) previous.refresh = true
      return
    }
    const request = { write, refresh: false }
    pending.set(sessionId, request)
    set((state) => ({
      taskPlanBusy: { ...state.taskPlanBusy, [sessionId]: true },
      taskPlanErrors: { ...state.taskPlanErrors, [sessionId]: undefined }
    }))
    try {
      const plan = await operation()
      if (pending.get(sessionId) !== request) return
      const meta = get().sessions[sessionId]?.meta
      const version = plan?.currentVersion
      if (plan?.sessionId !== sessionId || (version && (version.binding?.sessionId !== sessionId ||
          (meta && (version.binding.workspaceId !== meta.workspaceId || version.binding.goalId !== meta.goalId ||
            version.binding.workItemId !== meta.workItemId))))) {
        throw new Error('计划回执与当前会话不一致。 / Plan session mismatch.')
      }
      if (plan.approvalStatus === 'approved' && (!version || plan.approvedDigest !== version.digest ||
          plan.approvedVersion !== version.version)) {
        throw new Error('批准回执与计划版本不一致。 / Plan approval mismatch.')
      }
      set((state) => ({
        taskPlans: { ...state.taskPlans, [sessionId]: plan },
        taskPlanBusy: { ...state.taskPlanBusy, [sessionId]: false }
      }))
      if (write) notifyTaskReview(sessionId, 'plan')
      return plan
    } catch (error) {
      if (pending.get(sessionId) !== request) return
      set((state) => ({
        taskPlanBusy: { ...state.taskPlanBusy, [sessionId]: false },
        taskPlanErrors: { ...state.taskPlanErrors, [sessionId]: errorMessage(error) }
      }))
      return undefined
    } finally {
      if (pending.get(sessionId) === request) {
        pending.delete(sessionId)
        if (request.refresh && !get().taskPlanErrors[sessionId]) void get().refreshTaskPlan(sessionId)
      }
    }
  }

  return {
    taskPlans: {},
    taskPlanBusy: {},
    taskPlanErrors: {},
    refreshTaskPlan: (sessionId) => run(sessionId, () => window.agentDesk.getTaskPlan(sessionId), false),
    generateTaskPlan: (sessionId, input) =>
      run(sessionId, () => window.agentDesk.generateTaskPlan(sessionId, input)),
    compileMissionTaskPlan: (sessionId, input) =>
      run(sessionId, () => window.agentDesk.compileMissionTaskPlan(sessionId, input)),
    createTaskPlanVersion: (sessionId, draft) =>
      run(sessionId, () => window.agentDesk.createTaskPlanVersion(sessionId, draft)),
    approveTaskPlan: (sessionId, input) =>
      run(sessionId, () => window.agentDesk.approveTaskPlan(sessionId, input)),
    async dispatchApprovedTaskPlan(sessionId, input) {
      if (pending.has(sessionId)) return
      const expected = get().taskPlans[sessionId]?.expectedExecutionId
      const request = { write: true, refresh: false }
      pending.set(sessionId, request)
      set((state) => ({
        taskPlanBusy: { ...state.taskPlanBusy, [sessionId]: true },
        taskPlanErrors: { ...state.taskPlanErrors, [sessionId]: undefined }
      }))
      try {
        const result = await window.agentDesk.dispatchApprovedTaskPlan(sessionId, input)
        if (!result?.executionId?.trim() || (expected && result.executionId !== expected) ||
            !['waiting', 'running', 'success', 'failed'].includes(result.status)) {
          throw new Error('未收到有效执行回执，请核对执行记录。 / Check execution history for the missing receipt.')
        }
        set((state) => ({ taskPlanBusy: { ...state.taskPlanBusy, [sessionId]: false } }))
        return result
      } catch (error) {
        set((state) => ({
          taskPlanBusy: { ...state.taskPlanBusy, [sessionId]: false },
          taskPlanErrors: { ...state.taskPlanErrors, [sessionId]: errorMessage(error) }
        }))
        return undefined
      } finally {
        pending.delete(sessionId)
        if (request.refresh && !get().taskPlanErrors[sessionId]) void get().refreshTaskPlan(sessionId)
      }
    },
    revokeTaskPlanApproval: (sessionId, input) =>
      run(sessionId, () => window.agentDesk.revokeTaskPlanApproval(sessionId, input)),
    async setTaskStrategy(strategy) {
      const sessionId = get().activeId
      if (!sessionId) return
      try {
        await window.agentDesk.setTaskStrategy(sessionId, strategy)
        get().setTaskPlanError(sessionId, undefined)
      } catch (error) {
        get().setTaskPlanError(sessionId, errorMessage(error))
        throw error
      }
    },
    setTaskPlanError(sessionId, error) {
      set((state) => ({ taskPlanErrors: { ...state.taskPlanErrors, [sessionId]: error } }))
    }
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
