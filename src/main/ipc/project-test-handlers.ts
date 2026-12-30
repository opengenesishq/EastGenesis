import { projectTestReportBytes } from '../projectTestReport'
import { app, BrowserWindow } from 'electron'
import { desktopWindowRole } from '../desktop-window-registry'
import { taskSessionForWindow } from '../task-window'
import type { ProjectTestActivity } from '../../shared/project-test-types'
import type { IpcMainInvokeEvent } from 'electron'
import {
  cancelProjectTest,
  discoverProjectTests,
  runProjectTest
} from '../projectTestRunner'
import { sessionManager } from '../sessionManager'
import { assertTrustedWorkflowLedgerSender } from './workflow-ledger-handlers'
import { registerSessionProducedArtifacts } from '../task/session-artifact-producer'
import type { SessionMeta, TaskRunRecord } from '../../shared/types'
import { withProjectTestRun } from '../task/operation-effect-gateway'
import { getTaskHostExecutionGate, taskHostSubject } from '../task-handoff/execution-gate'
import { withSessionOperationQueue } from '../session-operation-queue'
import { beginProjectTest, cancelPendingProjectTest, projectTestActivity } from '../task/project-test-lifetime'
import { assertTaskExecutionEnvironment } from '../wsl/binding'
import { clearProjectTestReview, projectTestRevision, rememberProjectTest } from '../projectTestReviewGate'
import { captureProjectTest } from '../agent/project-test-feedback'

type ProjectTestAction = 'discover' | 'run' | 'cancel' | 'activity'

function ownsTestWindow(win: BrowserWindow | null, sessionId: string): boolean {
  if (!win || win.isDestroyed()) return false
  const role = desktopWindowRole(win)
  return role === 'main' || (role === 'task' && taskSessionForWindow(win) === sessionId)
}

function notifyTest(activity: ProjectTestActivity | null): void {
  if (!activity) return
  for (const win of BrowserWindow.getAllWindows()) {
    if (!ownsTestWindow(win, activity.sessionId)) continue
    try { win.webContents.send('project-test:activity', activity) }
    catch { /* Closing a view never changes the result or prevents cleanup. */ }
  }
}

// Only the requesting window received the result. Do not keep a window,
// event, source text or test log alive for the lifetime of a commit review.
function staleNotice(win: BrowserWindow, sessionId: string, commandId: string, requestId: string) {
  const original = new WeakRef(win)
  return () => {
    const target = original.deref()
    if (target && ownsTestWindow(target, sessionId)) {
      const activity: ProjectTestActivity = { sessionId, commandId, requestId, phase: 'stale' }
      target.webContents.send('project-test:activity', activity)
    }
  }
}

export async function handleProjectTestIpc(
  event: IpcMainInvokeEvent,
  rawAction: unknown,
  rawSessionId: unknown,
  rawCommandId?: unknown
) {
  assertTrustedWorkflowLedgerSender(event)
  const action = requiredAction(rawAction)
  const sessionId = requiredIdentifier(rawSessionId, 'Session ID')
  const origin = BrowserWindow.fromWebContents(event.sender)
  if (!origin || !ownsTestWindow(origin, sessionId)) {
    throw new Error('请从主工作台或原任务窗口操作项目测试。')
  }
  const session = sessionManager.get(sessionId)
  if (!session) throw new Error('Session was not found')
  if (action === 'discover') return discoverProjectTests(session.meta.cwd)
  if (action === 'activity') return projectTestActivity(sessionId)
  if (action === 'cancel') {
    if (rawCommandId !== undefined) return cancelPendingProjectTest(sessionId, requiredIdentifier(rawCommandId, 'Test request ID'))
    return cancelPendingProjectTest(sessionId) || cancelProjectTest(sessionId)
  }
  const commandId = requiredIdentifier(rawCommandId, 'Test command ID')
  const source = { ...session.meta }
  const gate = getTaskHostExecutionGate(app.getPath('userData'))
  const subject = taskHostSubject(source), claim = gate.claim(subject)
  const authority = sessionManager.projectTestAuthority(sessionId)
  const feedback = captureProjectTest(session.meta)
  const request = beginProjectTest(sessionId, commandId, authority, () => {
    cancelProjectTest(sessionId)
    notifyTest(projectTestActivity(sessionId))
  })
  let outcome: ProjectTestActivity['outcome']
  let exitCode: number | null | undefined
  const authorize = () => authorizeProjectTest(source, request.signal, authority.fingerprint)
  try {
    notifyTest(projectTestActivity(sessionId))
    return await withSessionOperationQueue(sessionId, () => gate.withPermit(subject, async () => {
      await authorize()
      feedback?.start()
      clearProjectTestReview(sessionId)
      const before = await projectTestRevision(source.cwd)
      const execute = async (run?: TaskRunRecord) => {
        await authorize()
        return executeProjectTest(source, commandId, authorize, () => {
          if (request.finalize()) notifyTest(projectTestActivity(sessionId))
        }, before?.digest, run, feedback?.revision)
      }
      const result = source.workspaceId && source.workItemId
        ? await withProjectTestRun(source, execute)
        : await execute(sessionManager.getTaskRun(sessionId))
      if (!request.signal.aborted) rememberProjectTest(sessionId, result, before, feedback?.recheck,
        staleNotice(origin, sessionId, commandId, request.requestId))
      else if (result.status === 'passed' && !result.evidenceError) {
        result.evidenceError = '测试结束时许可已变化，请重新确认后再测试。'
      }
      outcome = result.status === 'passed' && result.evidenceError ? 'unverified' : result.status
      exitCode = result.exitCode
      return { ...result, requestId: request.requestId }
    }, claim))
  } finally {
    const final = outcome ?? (request.signal.aborted ? 'cancelled' : 'unverified')
    feedback?.finish(final, exitCode)
    request.release()
    notifyTest({sessionId, commandId, requestId: request.requestId, phase: 'finished', outcome: final})
  }
}

async function authorizeProjectTest(source: SessionMeta, signal: AbortSignal, fingerprint: string): Promise<void> {
  signal.throwIfAborted()
  await sessionManager.assertInteractiveExecutionAuthorized(source.id, '运行项目测试')
  signal.throwIfAborted()
  const current = sessionManager.get(source.id)?.meta
  if (!current || current.createdAt !== source.createdAt || current.cwd !== source.cwd || current.sideChat ||
      current.workspaceId !== source.workspaceId || current.projectId !== source.projectId ||
      current.goalId !== source.goalId || current.workItemId !== source.workItemId ||
      sessionManager.projectTestAuthority(source.id).fingerprint !== fingerprint) {
    throw new Error('Project test session changed before execution')
  }
  assertTaskExecutionEnvironment(current)
}

async function executeProjectTest(source: SessionMeta, commandId: string, authorize: () => Promise<void>, finalize: () => void,
  testedDigest?: string, creatingRun?: TaskRunRecord, revision?: (state: 'matched' | 'changed' | 'unknown') => void) {
  const sessionId = source.id
  const projectId = source.workspaceId ?? source.projectId
  const result = await runProjectTest(source.cwd, sessionId, commandId, projectId, testedDigest)
  finalize()
  if (testedDigest) {
    const after = await projectTestRevision(source.cwd)
    revision?.(!after ? 'unknown' : after.digest === testedDigest ? 'matched' : 'changed')
    if (after?.digest !== testedDigest) {
      result.evidenceError = appendEvidenceError(result.evidenceError, '测试期间项目内容已变化，请核对改动后重新测试。')
    }
  }
  if (result.status === 'passed') {
    try { await authorize() }
    catch { result.evidenceError = appendEvidenceError(result.evidenceError, '测试所依据的任务或许可已变化，请重新核对。') }
    if (result.evidenceError) return result
  }
  if (!projectId) return result
  if (!creatingRun) {
    result.evidenceError = appendEvidenceError(result.evidenceError, 'Canonical test Artifact lacks current TaskRun')
    return result
  }
  try {
    const [binding] = await registerSessionProducedArtifacts({
      sessionId: creatingRun.sessionId,
      projectId,
      creatingRunId: creatingRun.id,
      producerInvocationId: `project-test:${result.runId}`,
      artifacts: [{
        kind: 'test_report',
        title: `Project test: ${result.label}`,
        content: {
          storageKind: 'blob',
          bytes: projectTestReportBytes(result, testedDigest)
        },
        lineageKey: `project-test:${result.commandId}`,
        mediaType: 'application/vnd.caogen.test-report+json',
        producer: 'project_test_runner',
        metadata: {
          projectTestRunId: result.runId,
          testedDigest,
          commandId: result.commandId,
          status: result.status,
          localEvidenceId: result.evidenceId
        },
        evidenceKind: 'test_result',
        evidenceSummary: result.status === 'passed'
          ? 'The restricted Project test command exited successfully; output digests and execution metadata are retained.'
          : `The restricted Project test command ended with status ${result.status}; failure is retained and blocks handoff.`,
        evidenceVerifier: 'project-test-runner',
        acceptanceStatus: result.status === 'passed' ? 'passed' : 'failed',
        acceptanceCriterion: 'The selected restricted Project test command must complete with passed status.',
        createdAt: Date.parse(result.finishedAt)
      }],
      rootInput: {
        workflowRoot: app.getPath('userData'),
        workspaceRoot: app.getPath('userData')
      }
    })
    result.workflowArtifactId = binding.artifactId
    result.workflowEvidenceId = binding.evidenceId
    result.workflowAcceptanceId = binding.acceptanceId
  } catch (error) {
    result.evidenceError = appendEvidenceError(
      result.evidenceError,
      `Canonical test Artifact finalization failed: ${error instanceof Error ? error.message : String(error)}`
    )
  }
  return result
}

function appendEvidenceError(existing: string | undefined, next: string): string {
  return existing ? `${existing}; ${next}` : next
}

function requiredAction(value: unknown): ProjectTestAction {
  if (value === 'discover' || value === 'run' || value === 'cancel' || value === 'activity') return value
  throw new Error('Project test action is invalid')
}

function requiredIdentifier(value: unknown, label: string): string {
  if (typeof value !== 'string' || !value.trim() || value.includes('\0') || value.length > 256) {
    throw new Error(`${label} is invalid`)
  }
  return value.trim()
}
