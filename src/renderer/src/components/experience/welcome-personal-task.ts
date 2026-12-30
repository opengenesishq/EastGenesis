import { resolveWelcomeComputeSelection } from './welcome-session-projection'
import { useLayoutEffect, useRef } from 'react'
import { historyResumeOptions } from '../../store/session-experience'
import { clearSubmittedPersonalTask, freezePersonalTaskInput, type PersonalTaskDraftInput } from '../../lib/personal-task-submission-storage'
import { requestTaskPlanNavigation } from './task-plan-navigation'
import { AUTO_PROVIDER_ID, type AppSettings, type CreateSessionOptions, type TaskStrategy } from '../../../../shared/types'
import type { PersonalTaskSubmissionView } from '../../../../shared/personal-task-types'
import { resolveSelectedBusinessLine } from '../../../../shared/business-line-types'
import { initialPersonalTaskStrategy } from '../../../../shared/business-line-policy-types'
import { useStore } from '../../store'
import { createPersonalTaskSubmissionClient, PersonalTaskSubmissionError } from '../../lib/personal-task-submission'

export const WELCOME_PERSONAL_SUBMISSION_KEY = 'caogen.personal-task-submission.welcome.v1'

export function welcomeTaskStrategy(
  settings: AppSettings,
  draft: Pick<CreateSessionOptions, 'forkFromSdkSessionId' | 'taskStrategy'>
): TaskStrategy {
  const line = draft.forkFromSdkSessionId ? undefined : resolveSelectedBusinessLine(settings)
  return initialPersonalTaskStrategy(settings.defaultTaskStrategy, line, draft.taskStrategy)
}

export function welcomePersonalTaskClient(storageKey = WELCOME_PERSONAL_SUBMISSION_KEY) {
  return createPersonalTaskSubmissionClient({ storageKey, retainUntilOpened: true })
}

/** Invalidate an in-flight navigation even when the user leaves and returns to the same page. */
export function useWelcomeReceiptOrigin(covered = false): () => () => boolean {
  const generation = useRef(0)
  useLayoutEffect(() => {
    const unsubscribe = useStore.subscribe((next, prev) => {
      if (next.activeId !== prev.activeId || next.showNewSession !== prev.showNewSession ||
          next.showSettings !== prev.showSettings || next.view !== prev.view ||
          next.newSessionProjectId !== prev.newSessionProjectId ||
          next.welcomeDraft.draftVersion !== prev.welcomeDraft.draftVersion ||
          next.welcomeDraft.text !== prev.welcomeDraft.text ||
          resolveSelectedBusinessLine(next.settings).id !== resolveSelectedBusinessLine(prev.settings).id) generation.current++
    })
    return () => { generation.current++; unsubscribe() }
  }, [covered])
  return () => {
    const version = generation.current
    return () => !covered && generation.current === version
  }
}

export async function startWelcomeLocalPlan(prompt: string, isCurrent: () => boolean): Promise<string> {
  const state = useStore.getState()
  const draft = state.welcomeDraft
  if (!isCurrent() || !draft.localPlanOnly || draft.cwd || (draft.projectChoice && draft.projectChoice !== '__unassigned__') ||
      draft.forkFromSdkSessionId || draft.forkCheckpointId || draft.text.trim() !== prompt ||
      welcomeTaskStrategy(state.settings, draft) === 'view') {
    throw new PersonalTaskSubmissionError('input_invalid', '任务内容或权限已变化，请重新确认。')
  }
  const input: PersonalTaskDraftInput = {
    localPlanOnly: true, text: prompt, driveMode: 'core', taskStrategy: 'plan',
    businessLineId: resolveSelectedBusinessLine(state.settings).id
  }
  const { receipt } = await welcomePersonalTaskClient().submit(input)
  if (receipt.status !== 'planned') throw new PersonalTaskSubmissionError(
    'receipt_pending', personalTaskReceiptMessage(receipt), receipt.clientRequestId)
  return openPersonalTaskReceipt(receipt, isCurrent, input)
}

/** Personal first text owns a canonical task before sending; explicit project/fork keeps its existing entry point. */
export async function startWelcomeTask(options: CreateSessionOptions, prompt: string, isCurrent: () => boolean): Promise<string> {
  const state = useStore.getState()
  if (!isCurrent() || state.welcomeDraft.localPlanOnly || state.welcomeDraft.text.trim() !== prompt) {
    throw new PersonalTaskSubmissionError('input_invalid', '任务内容或发送方式已变化，请重新确认。')
  }
  if (!options.unassigned) return state.startSessionWithPrompt(options, prompt)
  // The default may have tightened while the local model was starting.
  const taskStrategy = welcomeTaskStrategy(state.settings, options)
  if (options.forkFromSdkSessionId) return state.startSessionWithPrompt({ ...options, taskStrategy }, prompt)
  const result = await welcomePersonalTaskClient().submit({
    text: prompt, businessLineId: resolveSelectedBusinessLine(state.settings).id,
    providerId: options.providerId, model: options.model, routingScope: options.routingScope,
    driveMode: options.driveMode, taskStrategy, budgetUsd: options.budgetUsd
  })
  if (result.receipt.status !== 'submitted') {
    throw new PersonalTaskSubmissionError('receipt_pending', personalTaskReceiptMessage(result.receipt), result.receipt.clientRequestId)
  }
  const sessionId = await openPersonalTaskReceipt(result.receipt, isCurrent)
  // Personal-task submission intentionally owns the idempotency payload and
  // therefore does not include presentation-only title text. Preserve the
  // welcome preset label after the canonical Session binding is confirmed;
  // a rename failure must not turn a submitted task into a retry.
  if (options.title?.trim()) {
    try {
      await state.renameSession(sessionId, options.title.trim())
    } catch {
      // The canonical submission is already durable; presentation metadata is
      // best-effort and must not trigger a second send.
    }
  }
  return sessionId
}

export async function openPersonalTaskReceipt(
  receipt: PersonalTaskSubmissionView, isCurrent: () => boolean, recoveredInput?: PersonalTaskDraftInput,
  storageKey = WELCOME_PERSONAL_SUBMISSION_KEY
): Promise<string> {
  if ((receipt.status !== 'submitted' && receipt.status !== 'planned') || !receipt.binding) throw new Error('任务尚未确认提交，请查询原回执。')
  const id = receipt.binding.sessionId
  const state = useStore.getState()
  if (!isCurrent()) return id
  let loaded = await state.syncSession(id)
  if (!isCurrent()) return id
  if (!loaded && receipt.status === 'planned') {
    const history = await window.agentDesk.listHistory()
    if (!isCurrent()) return id
    const entry = history.find(item => item.id === id && item.workspaceId === receipt.binding!.workspaceId &&
      item.goalId === receipt.binding!.goalId && item.workItemId === receipt.binding!.workItemId &&
      item.sdkSessionId && item.taskStrategy === 'plan' && item.providerId === '' && item.routingScope === 'global')
    if (entry) loaded = await state.createSession(historyResumeOptions(entry), { activate: false }) === id
    if (!isCurrent()) return id
  }
  if (!loaded) throw new PersonalTaskSubmissionError('receipt_pending', '任务已保存，暂时无法载入。请从任务历史继续，勿重复创建。')
  if (receipt.status === 'planned') {
    const meta = useStore.getState().sessions[id]?.meta
    if (meta?.id !== id || meta.workspaceId !== receipt.binding.workspaceId || meta.goalId !== receipt.binding.goalId ||
        meta.workItemId !== receipt.binding.workItemId || meta.status === 'closed') {
      throw new PersonalTaskSubmissionError('receipt_invalid', '本地计划与原任务不符，请从历史记录核对。')
    }
    requestTaskPlanNavigation(id)
  }
  clearSubmittedPersonalTask(window.localStorage, storageKey, receipt.clientRequestId)
  if (storageKey === WELCOME_PERSONAL_SUBMISSION_KEY) {
    if (recoveredInput) clearRecoveredWelcomeInput(recoveredInput)
    else state.clearWelcomeDraft()
  }
  state.selectSession(id)
  void state.refreshProjects()
  return id
}

export function personalTaskReceiptMessage(receipt: PersonalTaskSubmissionView): string {
  const messages = {
    preparing: '任务正在准备。可以查询回执或重试原提交，不会创建第二个任务。',
    planned: '本地计划已保存，未发送给模型。可打开原任务继续审核。',
    ready: '任务已准备，尚未确认发送。请重试原提交。',
    submitted: '任务已提交；完成状态请查看任务进度。',
    not_sent: '任务未发送。请重试原提交。',
    needs_reconciliation: '发送结果待核对。保留原提交，查询回执后继续，勿重复发送。'
  }
  return receipt.error?.message ?? messages[receipt.status]
}

/** Recovery may clear only the still-matching personal draft, never text edited for another target. */
export function clearRecoveredWelcomeInput(input: PersonalTaskDraftInput): void {
  const state = useStore.getState()
  const draft = state.welcomeDraft
  if (draft.forkFromSdkSessionId || draft.forkCheckpointId || (draft.projectChoice && draft.projectChoice !== '__unassigned__') ||
      Boolean(draft.localPlanOnly) !== Boolean(input.localPlanOnly)) return
  if (input.localPlanOnly) {
    if (!draft.cwd && draft.text.trim() === input.text && resolveSelectedBusinessLine(state.settings).id === input.businessLineId &&
        input.taskStrategy === 'plan' && input.driveMode === 'core' && input.budgetUsd === undefined) state.clearWelcomeDraft()
    return
  }
  const compute = resolveWelcomeComputeSelection(state.providers, state.settings.defaultProviderId,
    state.settings.defaultModel, draft, state.providersLoaded)
  const current = {
    text: draft.text.trim(), businessLineId: resolveSelectedBusinessLine(state.settings).id,
    providerId: compute.routingMode === 'global' ? AUTO_PROVIDER_ID : compute.providerId,
    model: compute.model, routingScope: compute.routingMode, driveMode: 'core' as const,
    taskStrategy: welcomeTaskStrategy(state.settings, draft)
  }
  if (!current.text) return
  if (JSON.stringify(freezePersonalTaskInput(current)) === JSON.stringify(freezePersonalTaskInput(input))) state.clearWelcomeDraft()
}
