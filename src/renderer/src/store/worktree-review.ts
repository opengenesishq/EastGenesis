import type { ManagedWorktreeView, WorktreeApplyCheckResult, WorktreeMergeSummary, WorktreePatchResult } from '../../../shared/types'

/** Summaries and patches are fetched independently. Compare their canonical
 * locations and commits before a successful check can enable Apply. */
export function matchingWorktreeReview(
  record: ManagedWorktreeView,
  summary?: WorktreeMergeSummary,
  patch?: WorktreePatchResult
): boolean {
  return !!summary?.ok && !!patch?.ok && !!summary.headSha && !!record.baseSha &&
    !!record.repoRoot && !!record.worktreePath && summary.baseSha === record.baseSha &&
    summary.repoRoot === record.repoRoot && summary.worktreePath === record.worktreePath &&
    summary.repoRoot === patch.repoRoot && summary.worktreePath === patch.worktreePath &&
    summary.baseSha === patch.baseSha && summary.headSha === patch.headSha
}

export function canApplyWorktreeReview(
  record: ManagedWorktreeView | undefined,
  summary?: WorktreeMergeSummary,
  patch?: WorktreePatchResult,
  check?: WorktreeApplyCheckResult
): boolean {
  return record?.state === 'active' && !!check?.ok && check.canApply && matchingWorktreeReview(record, summary, patch)
}
