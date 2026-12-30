import { createHash } from 'node:crypto'
import { lstat } from 'node:fs/promises'
import { resolve } from 'node:path'
import type { ProjectTestRunResult } from '../shared/types'
import type { TestRecheck } from './agent/project-test-feedback'
import { gitStatus } from './git/git-helper'
import { isolatedLocalGitEnv, withSafeLocalGitConfig } from './git/safe-git'
import { isRuntimePath } from './git/runtime-paths'
import { discoverProjectTests, projectTestEvidenceMatches, takePassedProjectTest } from './projectTestRunner'
import { resolveWritableProjectPath, ensureInsideRoot } from './utils/safe-project-path'
import { execFileSyncInExecutionEnvironment as execFileSync } from './wsl/process'
import { observeLocalFile } from './studio-result/studio-result-file-changes'

interface ProjectTestRevision {
  cwd: string
  repoRoot: string
  head: string
  staged: number
  unstaged: number
  untracked: number
  digest: string
  mixedIndex: boolean
  omittedChanges: boolean
}

// Matches the lifetime of the review panel. Reopening the application never
// grants a commit based on a raw JSON file or a renderer-provided run ID.
type VerifiedTest = NonNullable<ReturnType<typeof takePassedProjectTest>>
const reviews = new Map<string, { cwd: string; digest?: string; passed?: VerifiedTest;
  recheck?: TestRecheck; stale?: () => void }>()

export function clearProjectTestReview(sessionId: string): void {
  const review = reviews.get(sessionId)
  // Remember that tests were present even after invalidation. Removing the
  // test command must not turn the same session into a no-tests project.
  if (review) reviews.set(sessionId, { cwd: review.cwd })
}

/** HEAD plus actual bytes of changed and untracked files. Staging the same
 * bytes leaves the revision stable. A partial index is reported separately. */
export async function projectTestRevision(cwd: string): Promise<ProjectTestRevision | undefined> {
  try {
    const status = gitStatus(cwd)
    if (!status.ok || status.conflicted || status.files.length > 4096) return
    const root = status.repoRoot
    const head = execFileSync('git', withSafeLocalGitConfig(['-C', root, 'rev-parse', '--verify', 'HEAD']), {
      encoding: 'utf8', env: isolatedLocalGitEnv(process.env), timeout: 10000, stdio: ['ignore', 'pipe', 'pipe']
    }).trim()
    if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(head)) return
    const stat = await lstat(root, { bigint: true })
    const hash = createHash('sha256').update(JSON.stringify([resolve(cwd), root, String(stat.dev), String(stat.ino), status.branch, head]))
    const paths = new Set(status.files.flatMap(file => file.oldPath ? [file.path, file.oldPath] : [file.path]))
    let budget = 512 * 1024 * 1024
    for (const path of [...paths].sort()) {
      if (isRuntimePath(path) || path.includes('\uFFFD')) return
      const { fullPath } = await resolveWritableProjectPath(root, path)
      ensureInsideRoot(resolve(cwd), fullPath)
      const observed = await observeLocalFile(fullPath, Math.min(budget, 128 * 1024 * 1024))
      if ('reason' in observed) {
        if (observed.reason !== 'missing') return
        hash.update(JSON.stringify([path, 'absent']))
      } else {
        budget -= observed.bytesRead
        hash.update(JSON.stringify([path, observed.digest, (await lstat(fullPath)).mode & 0o111]))
      }
    }
    return {
      cwd: resolve(cwd),
      repoRoot: root,
      head,
      staged: status.staged,
      unstaged: status.unstaged,
      untracked: status.untracked,
      digest: hash.digest('hex'),
      mixedIndex: status.files.some(file => file.staged && file.unstaged),
      omittedChanges: status.staged > 0 && status.files.some(file => !file.staged)
    }
  } catch { return }
}

export function rememberProjectTest(sessionId: string, result: ProjectTestRunResult, revision?: ProjectTestRevision,
  recheck?: TestRecheck, stale?: () => void): void {
  clearProjectTestReview(sessionId)
  const passed = takePassedProjectTest(sessionId, result)
  if (!revision) return
  reviews.delete(sessionId)
  if (reviews.size >= 512) reviews.delete(reviews.keys().next().value!)
  reviews.set(sessionId, passed && passed.cwd === revision.cwd && passed.testedDigest === revision.digest
    ? { cwd: revision.cwd, digest: revision.digest, passed, recheck, stale }
    : { cwd: revision.cwd })
}

type Review = { ok: true; runId?: string } | { ok: false; error: string }

/** Apply the same rule as the commit panel at the main-process boundary. */
export async function projectTestCommitReadiness(cwd: string, sessionId: string): Promise<Review> {
  const proof = reviews.get(sessionId)
  // A different worktree or a newer pass cannot inherit this check. The
  // status is advisory and never supplies evidence for the commit gate.
  function report(reason?: TestRecheck['reason']): void {
    if (!proof?.passed || proof.cwd !== resolve(cwd) || reviews.get(sessionId) !== proof) return
    if (proof.recheck) proof.recheck.reason = reason
    if (reason && proof.stale) {
      const notify = proof.stale
      proof.stale = undefined
      try { notify() } catch { /* Closing a renderer does not change the preflight. */ }
    }
  }
  const discovery = discoverProjectTests(cwd)
  if (!discovery.ok) {
    report('unknown')
    return { ok: false, error: '无法核对项目测试命令，请刷新后重新检查。' }
  }
  if (!discovery.commands.length) {
    if (proof?.cwd !== resolve(cwd)) return { ok: true }
    report('command')
    clearProjectTestReview(sessionId)
    return { ok: false, error: '原项目测试命令已消失，请检查项目配置后重新运行测试。' }
  }
  const passed = proof?.passed
  if (!passed || passed.cwd !== resolve(cwd) || !discovery.commands.some(c => c.id === passed.commandId)) {
    report('command')
    return { ok: false, error: '当前会话还没有可核对的通过记录，请运行项目测试。' }
  }
  const current = await projectTestRevision(cwd)
  if (reviews.get(sessionId) !== proof) return { ok: false, error: '项目测试记录已更换，请重新核对。' }
  if (!current || current.digest !== proof?.digest || !projectTestEvidenceMatches(passed)) {
    report(current && current.digest !== proof?.digest ? 'revision' : 'unknown')
    clearProjectTestReview(sessionId)
    return { ok: false, error: '项目内容或测试记录已变化或无法核对，请检查改动并重新运行测试。' }
  }
  report()
  if (current.mixedIndex) {
    return { ok: false, error: '同一文件的暂存内容与已测试的工作区版本不同，请先核对暂存范围。' }
  }
  if (current.omittedChanges) {
    return { ok: false, error: '已测试的工作区还有未暂存或未跟踪的文件，请核对提交范围。若要排除这些改动，请在预期版本上重新测试。' }
  }
  return { ok: true, runId: passed.runId }
}
