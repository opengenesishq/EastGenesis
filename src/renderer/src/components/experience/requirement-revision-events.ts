import { notifyTaskReview } from '../../store/task-plan-sync'

export const REQUIREMENTS_CHANGED_EVENT = 'caogen:task-requirements-changed'

export function announceRequirementRevision(sessionId: string): void {
  notifyTaskReview(sessionId, 'goal')
  window.dispatchEvent(new CustomEvent(REQUIREMENTS_CHANGED_EVENT, { detail: { sessionId } }))
}
