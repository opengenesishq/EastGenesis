import { AUTO_MODEL, type CreateSessionOptions, type HistoryEntry, type SessionMeta } from '../shared/types'

/** A canonical planning Session can exist before any execution target is selected. */
export function isUnroutedLocalPlan(meta: Pick<SessionMeta,
  'taskStrategy' | 'model' | 'providerId' | 'routingScope' | 'workspaceId' | 'goalId' | 'workItemId' | 'parentSessionId'
>): boolean {
  return meta.taskStrategy === 'plan' && meta.model === AUTO_MODEL && !meta.providerId &&
    meta.routingScope === 'global' && Boolean(meta.workspaceId && meta.goalId && meta.workItemId) && !meta.parentSessionId
}

/** A caller cannot turn a regular history entry into a local plan by supplying
 * missing fields. The archive and canonical owners are checked at activation. */
export function assertLocalPlanResumeRequest(history: HistoryEntry, input: CreateSessionOptions, parent?: SessionMeta): void {
  const route = history.routingControl
  const fixed = ['providerId', 'model', 'routingScope', 'engine', 'executorEngine', 'taskStrategy', 'permissionMode',
    'workspaceId', 'goalId', 'workItemId', 'projectId', 'businessLineId', 'personalWorkspaceId', 'budgetUsd'] as const
  if (history.providerId !== '' || history.engine !== 'openai' || history.permissionMode !== 'default' ||
      !isUnroutedLocalPlan({ ...history, taskStrategy: history.taskStrategy ?? 'view' }) ||
      history.orchestrationId || history.childTaskId || history.childRole || history.sideChat ||
      history.conversationForkSourceSdkSessionId || history.conversationForkSourceSessionId ||
      history.modelRoutingDecision || history.modelChange || history.responsesContext || history.runtimeContinuation ||
      (route && (route.kind !== 'auto' || (route.scope && route.scope.kind !== 'global'))) ||
      parent || input.parentSessionId || input.childTaskId || input.childRole || input.orchestrationId ||
      input.initialPrompt || input.sideChat || input.resumeSessionAt || history.resumeSessionAt ||
      input.resumeSdkSessionId !== history.sdkSessionId ||
      (input.unassigned !== undefined && input.unassigned !== Boolean(history.unassigned)) ||
      fixed.some(key => input[key] !== undefined && input[key] !== history[key])) {
    throw new Error('本地计划只能按原任务、原权限和未绑定连接的状态重新打开。')
  }
}
