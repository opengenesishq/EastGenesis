import type { ProjectTestActivity, SessionMeta } from '../../shared/types'
import { taskRuntimeRegistry } from '../task/task-runtime-registry'

type Outcome = NonNullable<ProjectTestActivity['outcome']>
type Version = 'matched' | 'changed' | 'unknown'
/** An individual test owns this object. A later commit review can mark the
 * same historical receipt stale without retaining a session, log or path. */
export type TestRecheck = { reason?: 'revision' | 'command' | 'unknown' }
type Test = {
  runId: string
  writes: number
  status: Outcome | 'running'
  version: Version
  recheck: TestRecheck
  exitCode?: number
}
type Review = { owner: string; writes: number; test?: Test }

// SessionManager exposes the live engine's metadata object. A snapshot, a
// replay or another session with the same path cannot attach a test. Keep
// only bounded facts for this turn, never a command, log or proof of access.
const reviews = new WeakMap<SessionMeta, Review>()

function owner(meta: SessionMeta): string {
  return JSON.stringify([meta.id, meta.createdAt, meta.cwd, meta.workspaceId, meta.projectId,
    meta.goalId, meta.workItemId, meta.parentSessionId, meta.orchestrationId, meta.childTaskId])
}

function live(meta: SessionMeta, review: Review): boolean {
  return reviews.get(meta) === review && meta.status !== 'closed' && !meta.sideChat &&
    meta.taskStrategy === 'execute' && review.owner === owner(meta)
}

export function beginCodeTestReview(meta: SessionMeta, enabled: boolean) {
  reviews.delete(meta)
  if (!enabled) return
  const review: Review = { owner: owner(meta), writes: 0 }
  reviews.set(meta, review)
  return {
    confirmedWrite() {
      if (live(meta, review)) review.writes++
    },
    notice(zh: boolean) {
      const test = review.test
      if (!test || !live(meta, review) || taskRuntimeRegistry.get(meta.id)?.id !== test.runId) return
      return describe(test, test.writes !== review.writes, zh)
    }
  }
}

// Capture the turn before queueing. Publish only after the existing IPC
// authorization check. A late start or finish must not change a newer review.
export function captureProjectTest(meta: SessionMeta) {
  const review = reviews.get(meta)
  const runId = taskRuntimeRegistry.get(meta.id)?.id
  if (!review || !runId || !live(meta, review)) return
  const prior = review.test
  const test: Test = { runId, writes: review.writes, status: 'running', version: 'unknown', recheck: {} }
  const current = () => live(meta, review) && taskRuntimeRegistry.get(meta.id)?.id === runId
  let done = false
  return {
    recheck: test.recheck,
    start() {
      if (done || !current() || review.test !== prior) return
      test.writes = review.writes
      review.test = test
    },
    revision(version: Version) {
      if (!done && current() && review.test === test) test.version = version
    },
    finish(status: Outcome, exitCode?: number | null) {
      if (done) return
      done = true
      if (!current()) return
      // A queued request can be explicitly cancelled before execution.
      // Do not leave an earlier green result attached to the new request.
      if (status === 'cancelled' && review.test === prior) review.test = test
      if (review.test !== test) return
      test.status = status === 'passed' && exitCode !== 0 ? 'unverified' : status
      if (typeof exitCode === 'number' && Number.isSafeInteger(exitCode)) test.exitCode = exitCode
    }
  }
}

const labels: Record<Test['status'], [string, string]> = {
  running: ['所选项目测试仍在处理中', 'The selected project test is still in progress'],
  cancelled: ['所选项目测试已取消', 'The selected project test was cancelled'],
  failed: ['所选项目测试未通过', 'The selected project test failed'],
  launch_failed: ['所选项目测试未能启动', 'The selected project test could not start'],
  timed_out: ['所选项目测试超时', 'The selected project test timed out'],
  output_limit: ['项目测试因输出超限而停止', 'The project test stopped at the output limit'],
  unverified: ['所选项目测试结果无法核实', 'The selected project test could not be verified'],
  passed: ['所选项目测试在当时通过', 'The selected project test passed at the time of testing']
}

function describe(test: Test, writtenLater: boolean, zh: boolean) {
  const recheck = test.status === 'passed' ? test.recheck.reason : undefined
  const issue = test.status !== 'passed' || writtenLater || test.version === 'changed' || !!recheck
  const status = labels[test.status][zh ? 0 : 1]
  const code = test.status === 'failed' && test.exitCode !== undefined
    ? (zh ? '（退出码 ' + test.exitCode + '）' : ' (exit code ' + test.exitCode + ')') : ''
  const revision = test.version === 'changed'
    ? zh ? '测试期间项目版本发生了变化。' : 'The project revision changed during the test. '
    : test.version === 'matched'
      ? zh ? '结果只对应测试时的版本。' : 'This applies only to the tested revision. '
      : test.status === 'running' ? ''
        : zh ? '没有可核对的项目版本。' : 'The tested revision could not be verified. '
  const changes = !writtenLater ? '' : zh ? '测试开始后还有文件写入，新版本尚未核实。'
    : 'Files were written after the test started. The newer version remains unverified. '
  const later = !recheck ? '' : zh
    ? '后续核对' + (recheck === 'revision' ? '发现项目内容或版本已变' : recheck === 'command'
      ? '发现原命令已变更或移除' : '无法确认项目版本或测试证据') + '，当前版本尚未核实。'
    : 'Later verification ' + (recheck === 'revision' ? 'found a project revision change' : recheck === 'command'
      ? 'found the command changed or missing' : 'could not confirm the revision or evidence') +
      '. The current revision is unverified. '
  const scope = test.status !== 'passed' ? '' : zh ? '仅所选命令通过，未核对测试覆盖范围或修复是否正确。'
    : 'Only the selected command passed. Test coverage and correctness of the fix were not verified. '
  const text = zh
    ? '本机记录显示，' + status + code + '。' + revision + changes + later + scope +
      '读回只核对写入内容。模型说明不能作为验收结论，请以项目测试记录为准。'
    : status + code + '. ' + revision + changes + later + scope +
      'Readback checks saved contents only. Use the local project test record for acceptance. The model’s explanation is advisory.'
  return { issue, text }
}
