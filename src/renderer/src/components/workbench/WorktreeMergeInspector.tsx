import { moveViewTabFocus } from './view-tab-keys'
import { EGButton } from '../../design-system'
import { useMemo, useState, type ReactNode } from 'react'

const PATCH_PREVIEW_LIMIT = 12_000

export type WorktreeMergeConflictRisk = 'low' | 'medium' | 'unknown'

export interface WorktreeMergeFailure {
  ok: false
  error: string
}

/** 冲突三栏:单文件的 基线/worktree/主工作区 三份内容 */
export interface WorktreeMergeConflictFile {
  path: string
  base: string
  worktree: string
  main: string
  baseMissing?: boolean
  worktreeMissing?: boolean
  mainMissing?: boolean
  truncated?: boolean
}

/** 单对象可选字段形态,与主进程 WorktreeConflictFilesResult 对齐 */
export interface WorktreeMergeConflictFilesResult {
  ok: boolean
  files?: WorktreeMergeConflictFile[]
  truncatedList?: boolean
  error?: string
}

export interface WorktreeMergeSummarySuccess {
  ok: true
  repoRoot: string
  worktreePath: string
  baseSha: string
  headSha: string
  changedFiles: number
  insertions: number
  deletions: number
  conflictRisk: WorktreeMergeConflictRisk
}

export type WorktreeMergeSummaryResult = WorktreeMergeSummarySuccess | WorktreeMergeFailure

export interface WorktreeMergePatchSuccess {
  ok: true
  repoRoot?: string
  worktreePath?: string
  baseSha?: string
  headSha?: string
  path?: string
  patchText?: string
  bytes?: number
}

export type WorktreeMergePatchResult = WorktreeMergePatchSuccess | WorktreeMergeFailure

export type WorktreeMergeApplyCheckResult =
  | { ok: true; canApply: true }
  | { ok: true; canApply: false; error: string }
  | WorktreeMergeFailure

export type WorktreeMergePullRequestResult =
  | {
      ok: true
      created: true
      tool: 'gh' | 'glab'
      branch: string
      url: string
      pushed: boolean
    }
  | { ok: true; created: false; message: string }
  | WorktreeMergeFailure

export interface WorktreeMergeInspectorLabels {
  title?: string
  subtitle?: string
  inspect?: string
  inspecting?: string
  apply?: string
  applying?: string
  createPr?: string
  creatingPr?: string
  summary?: string
  patch?: string
  applyCheck?: string
  emptySummary?: string
  emptyPatch?: string
  emptyApplyCheck?: string
  viewConflicts?: string
  loadingConflicts?: string
  conflictTitle?: string
  conflictColumnBase?: string
  conflictColumnWorktree?: string
  conflictColumnMain?: string
  conflictMissing?: string
  conflictTruncated?: string
  conflictListTruncated?: string
  conflictEmpty?: string
}

export interface WorktreeMergeInspectorProps {
  zh?: boolean
  summary?: WorktreeMergeSummaryResult
  patch?: WorktreeMergePatchResult
  applyCheck?: WorktreeMergeApplyCheckResult
  prResult?: WorktreeMergePullRequestResult
  conflictFiles?: WorktreeMergeConflictFilesResult
  isInspecting?: boolean
  isApplying?: boolean
  isCreatingPr?: boolean
  isLoadingConflicts?: boolean
  inspectDisabled?: boolean
  applyDisabled?: boolean
  createPrDisabled?: boolean
  labels?: WorktreeMergeInspectorLabels
  className?: string
  onInspect?: () => void | Promise<void>
  onApply?: () => void | Promise<void>
  onCreatePr?: () => void | Promise<void>
  onLoadConflicts?: () => void | Promise<void>
}

function cx(...classes: Array<string | false | undefined>): string {
  return classes.filter(Boolean).join(' ')
}

function shortSha(sha?: string): string {
  return sha ? sha.slice(0, 8) : ''
}

function formatBytes(bytes: number | undefined): string {
  if (bytes === undefined) return ''
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

function riskLabel(risk: WorktreeMergeConflictRisk, zh: boolean): string {
  if (risk === 'low') return zh ? '低风险' : 'Low risk'
  if (risk === 'medium') return zh ? '有冲突风险' : 'Conflict risk'
  return zh ? '风险未知' : 'Unknown risk'
}

function riskWarning(
  summary: WorktreeMergeSummaryResult | undefined,
  patch: WorktreeMergePatchResult | undefined,
  applyCheck: WorktreeMergeApplyCheckResult | undefined,
  zh: boolean
): { tone: 'safe' | 'medium' | 'unknown'; message: string } | undefined {
  if (applyCheck?.ok && !applyCheck.canApply) {
    return { tone: 'medium', message: zh ? `可能存在冲突。git apply --check 未通过。\n${applyCheck.error}`
      : `Conflicts likely. git apply --check failed.\n${applyCheck.error}` }
  }
  if (applyCheck && !applyCheck.ok) {
    return { tone: 'unknown', message: zh ? `无法检查补丁。\n${applyCheck.error}` : `Patch check failed.\n${applyCheck.error}` }
  }
  if (!summary?.ok) return undefined
  if (summary.conflictRisk === 'medium') {
    return { tone: 'medium', message: zh ? '可能存在冲突。应用到主工作区前请核对补丁。'
      : 'Conflicts likely. Review the patch before applying it to the main workspace.' }
  }
  if (summary.conflictRisk === 'unknown') {
    return { tone: 'unknown', message: zh ? '无法确定冲突风险，请先核对补丁。' : 'Conflict risk is unknown. Review the patch first.' }
  }
  if (!applyCheck?.canApply || !patch?.ok) return undefined
  return { tone: 'safe', message: zh ? '补丁检查通过。应用前请核对改动和目标工作区。'
    : 'Patch check passed. Review the changes and destination workspace before applying.' }
}

function patchPreview(patchText: string | undefined): { text: string; truncated: boolean } | undefined {
  if (patchText === undefined) return undefined
  if (patchText.length <= PATCH_PREVIEW_LIMIT) return { text: patchText, truncated: false }
  return { text: patchText.slice(0, PATCH_PREVIEW_LIMIT), truncated: true }
}

function KeyValue({
  label,
  value,
  mono = false
}: {
  label: string
  value: ReactNode
  mono?: boolean
}): React.JSX.Element {
  const displayValue = value === undefined || value === null || value === '' ? '-' : value
  return (
    <div className="worktree-merge-stat">
      <span className="worktree-merge-label">{label}</span>
      <b className={cx('worktree-merge-value', mono && 'worktree-merge-code')}>{displayValue}</b>
    </div>
  )
}

function Section({
  title,
  tone,
  status,
  children
}: {
  title: string
  tone: string
  status: string
  children: ReactNode
}): React.JSX.Element {
  return (
    <section className="worktree-merge-section">
      <header className="worktree-merge-section-head">
        <h3 className="worktree-merge-section-title">{title}</h3>
        <span className={cx('worktree-merge-pill', `worktree-merge-pill-${tone}`)}>{status}</span>
      </header>
      {children}
    </section>
  )
}

function ErrorBlock({ error }: { error: string }): React.JSX.Element {
  return <div className="worktree-merge-error">{error}</div>
}

function EmptyBlock({ children }: { children: ReactNode }): React.JSX.Element {
  return <div className="worktree-merge-empty">{children}</div>
}

function SummarySection({
  result,
  title,
  zh,
  emptyLabel
}: {
  result?: WorktreeMergeSummaryResult
  title: string
  zh: boolean
  emptyLabel: string
}): React.JSX.Element {
  if (!result) {
    return (
      <Section title={title} tone="idle" status={zh ? '待检查' : 'Pending'}>
        <EmptyBlock>{emptyLabel}</EmptyBlock>
      </Section>
    )
  }

  if (!result.ok) {
    return (
      <Section title={title} tone="error" status={zh ? '失败' : 'Failed'}>
        <ErrorBlock error={result.error} />
      </Section>
    )
  }

  return (
    <Section title={title} tone={result.conflictRisk} status={riskLabel(result.conflictRisk, zh)}>
      <div className="worktree-merge-grid">
        <KeyValue label={zh ? '文件' : 'Files'} value={result.changedFiles} />
        <KeyValue label={zh ? '新增行' : 'Insertions'} value={`+${result.insertions}`} />
        <KeyValue label={zh ? '删除行' : 'Deletions'} value={`-${result.deletions}`} />
        <KeyValue label={zh ? '当前提交' : 'Head'} value={shortSha(result.headSha)} mono />
        <KeyValue label={zh ? '基线' : 'Base'} value={shortSha(result.baseSha)} mono />
        <KeyValue label={zh ? '风险' : 'Risk'} value={riskLabel(result.conflictRisk, zh)} />
      </div>
      <div className="worktree-merge-paths">
        <div className="worktree-merge-path-row">
          <span className="worktree-merge-label">{zh ? '仓库' : 'Repo'}</span>
          <code className="worktree-merge-code">{result.repoRoot}</code>
        </div>
        <div className="worktree-merge-path-row">
          <span className="worktree-merge-label">{zh ? '工作树' : 'Worktree'}</span>
          <code className="worktree-merge-code">{result.worktreePath}</code>
        </div>
      </div>
    </Section>
  )
}

function PatchSection({
  result,
  title,
  zh,
  emptyLabel
}: {
  result?: WorktreeMergePatchResult
  title: string
  zh: boolean
  emptyLabel: string
}): React.JSX.Element {
  if (!result) {
    return (
      <Section title={title} tone="idle" status={zh ? '待检查' : 'Pending'}>
        <EmptyBlock>{emptyLabel}</EmptyBlock>
      </Section>
    )
  }

  if (!result.ok) {
    return (
      <Section title={title} tone="error" status={zh ? '失败' : 'Failed'}>
        <ErrorBlock error={result.error} />
      </Section>
    )
  }

  const preview = patchPreview(result.patchText)
  const previewText = preview?.text.trim() ? preview.text : ''

  return (
    <Section title={title} tone="ready" status={formatBytes(result.bytes) || (zh ? '已生成' : 'Ready')}>
      <div className="worktree-merge-grid">
        <KeyValue label={zh ? '大小' : 'Bytes'} value={formatBytes(result.bytes)} />
        <KeyValue label={zh ? '当前提交' : 'Head'} value={shortSha(result.headSha)} mono />
        <KeyValue label={zh ? '基线' : 'Base'} value={shortSha(result.baseSha)} mono />
      </div>
      {result.path && (
        <div className="worktree-merge-paths">
          <div className="worktree-merge-path-row">
            <span className="worktree-merge-label">{zh ? '补丁' : 'Patch'}</span>
            <code className="worktree-merge-code">{result.path}</code>
          </div>
        </div>
      )}
      {preview ? (
        previewText ? (
          <pre className="worktree-merge-pre">
            {preview.text}
            {preview.truncated ? (zh ? '\n… 内容已截断' : '\n... truncated') : ''}
          </pre>
        ) : (
          <EmptyBlock>{zh ? '空补丁' : 'Empty patch'}</EmptyBlock>
        )
      ) : null}
    </Section>
  )
}

function ApplyCheckSection({
  result,
  title,
  zh,
  emptyLabel,
  conflictAction
}: {
  result?: WorktreeMergeApplyCheckResult
  title: string
  zh: boolean
  emptyLabel: string
  conflictAction?: ReactNode
}): React.JSX.Element {
  if (!result) {
    return (
      <Section title={title} tone="idle" status={zh ? '待检查' : 'Pending'}>
        <EmptyBlock>{emptyLabel}</EmptyBlock>
      </Section>
    )
  }

  if (!result.ok) {
    return (
      <Section title={title} tone="error" status={zh ? '失败' : 'Failed'}>
        <ErrorBlock error={result.error} />
      </Section>
    )
  }

  if (!result.canApply) {
    return (
      <Section title={title} tone="blocked" status={zh ? '已阻止' : 'Blocked'}>
        <ErrorBlock error={result.error} />
        {conflictAction}
      </Section>
    )
  }

  return (
    <Section title={title} tone="clean" status={zh ? '通过' : 'Clean'}>
      <div className="worktree-merge-check-message">{zh ? 'git apply --check 已通过。' : 'git apply --check passed.'}</div>
    </Section>
  )
}

/**
 * 冲突三栏视图:每个冲突文件展示 基线/Worktree/主工作区 三列纯文本。
 * 多文件时顶部提供文件选择列表;非合并编辑器,只做只读对照。
 */
function ConflictThreePane({
  result,
  labels
}: {
  result: WorktreeMergeConflictFilesResult
  labels?: WorktreeMergeInspectorLabels
}): React.JSX.Element {
  const files = useMemo(() => result.files ?? [], [result.files])
  const [selectedPath, setSelectedPath] = useState<string | undefined>(undefined)
  const selected = files.find((file) => file.path === selectedPath) ?? files[0]

  if (!result.ok) {
    return <ErrorBlock error={result.error ?? 'unknown error'} />
  }
  if (files.length === 0) {
    return <EmptyBlock>{labels?.conflictEmpty ?? 'No conflicted files detected.'}</EmptyBlock>
  }

  const missingLabel = labels?.conflictMissing ?? '(missing)'
  const columns: Array<{ key: string; title: string; text: string; missing: boolean }> = selected
    ? [
        {
          key: 'base',
          title: labels?.conflictColumnBase ?? 'Base',
          text: selected.base,
          missing: selected.baseMissing === true
        },
        {
          key: 'worktree',
          title: labels?.conflictColumnWorktree ?? 'Worktree',
          text: selected.worktree,
          missing: selected.worktreeMissing === true
        },
        {
          key: 'main',
          title: labels?.conflictColumnMain ?? 'Main workspace',
          text: selected.main,
          missing: selected.mainMissing === true
        }
      ]
    : []

  return (
    <div className="worktree-conflict">
      {files.length > 1 && (
        <div className="worktree-conflict-files eg-view-tabs" role="tablist" onKeyDown={moveViewTabFocus} aria-label={labels?.conflictTitle ?? 'Conflicted files'}>
          {files.map((file) => (
            <EGButton bare
              key={file.path}
              type="button"
              title={file.path}
              tabIndex={file.path === selected?.path ? 0 : -1}
              role="tab"
              aria-selected={file.path === selected?.path}
              className={cx(
                'worktree-conflict-file',
                file.path === selected?.path && 'worktree-conflict-file-active'
              )}
              onClick={() => setSelectedPath(file.path)}
            >
              {file.path}
            </EGButton>
          ))}
        </div>
      )}
      {result.truncatedList && (
        <div className="worktree-conflict-note">
          {labels?.conflictListTruncated ?? 'Only the first 20 conflicted files are shown.'}
        </div>
      )}
      {selected && (
        <>
          <div className="worktree-conflict-path">
            <code className="worktree-merge-code">{selected.path}</code>
            {selected.truncated && (
              <span className="worktree-conflict-note">
                {labels?.conflictTruncated ?? 'Content truncated (200KB cap).'}
              </span>
            )}
          </div>
          <div className="worktree-conflict-columns">
            {columns.map((column) => (
              <div key={column.key} className="worktree-conflict-column">
                <div className="worktree-conflict-column-title">{column.title}</div>
                {column.missing ? (
                  <div className="worktree-conflict-missing">{missingLabel}</div>
                ) : (
                  <pre className="worktree-conflict-pre">{column.text}</pre>
                )}
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  )
}

function PrResultBlock({ result }: { result: WorktreeMergePullRequestResult }): React.JSX.Element {
  if (!result.ok) {
    return <div className="notice notice-error worktree-merge-pr-result">{result.error}</div>
  }
  if (!result.created) {
    return <div className="notice notice-info worktree-merge-pr-result">{result.message}</div>
  }
  return (
    <div className="notice notice-info worktree-merge-pr-result">
      {result.tool.toUpperCase()} · {result.branch} → <code className="worktree-merge-code">{result.url}</code>
    </div>
  )
}

export default function WorktreeMergeInspector({
  zh = false,
  summary,
  patch,
  applyCheck,
  prResult,
  conflictFiles,
  isInspecting = false,
  isApplying = false,
  isCreatingPr = false,
  isLoadingConflicts = false,
  inspectDisabled = false,
  applyDisabled = false,
  createPrDisabled = false,
  labels,
  className,
  onInspect,
  onApply,
  onCreatePr,
  onLoadConflicts
}: WorktreeMergeInspectorProps): React.JSX.Element {
  const applyBlockedByCheck = !summary?.ok || !patch?.ok || !applyCheck?.ok || !applyCheck.canApply
  // 仅在 apply-check 明确 Blocked(有冲突)时提供"查看冲突文件"入口。
  const conflictBlocked = applyCheck?.ok === true && applyCheck.canApply === false
  const inspectLabel = isInspecting ? (labels?.inspecting ?? 'Inspecting...') : (labels?.inspect ?? 'Inspect')
  const applyLabel = isApplying ? (labels?.applying ?? 'Applying...') : (labels?.apply ?? 'Apply')
  const createPrLabel = isCreatingPr
    ? (labels?.creatingPr ?? 'Creating PR...')
    : (labels?.createPr ?? 'Create PR')
  const viewConflictsLabel = isLoadingConflicts
    ? (labels?.loadingConflicts ?? 'Loading conflicts...')
    : (labels?.viewConflicts ?? 'View conflicted files')
  const warning = riskWarning(summary, patch, applyCheck, zh)

  const conflictAction = conflictBlocked ? (
    <div className="worktree-conflict-launch">
      <EGButton variant="ghost" size="sm"
        className="btn btn-ghost btn-sm"
        disabled={!onLoadConflicts || isLoadingConflicts}
        onClick={() => void onLoadConflicts?.()}
      >
        {viewConflictsLabel}
      </EGButton>
    </div>
  ) : undefined

  return (
    <div className={cx('worktree-merge-inspector', className)}>
      <header className="worktree-merge-header">
        <div className="worktree-merge-heading">
          <h2 className="worktree-merge-title">{labels?.title ?? 'Worktree merge'}</h2>
          {labels?.subtitle && <div className="worktree-merge-subtitle">{labels.subtitle}</div>}
        </div>
        <div className="worktree-merge-actions">
          <EGButton variant="ghost" size="sm"
            className="btn btn-ghost btn-sm worktree-merge-action"
            disabled={!onInspect || inspectDisabled || isInspecting}
            onClick={() => void onInspect?.()}
          >
            {inspectLabel}
          </EGButton>
          <EGButton variant="primary" size="sm"
            className="btn btn-primary btn-sm worktree-merge-action"
            disabled={!onApply || applyDisabled || isApplying || applyBlockedByCheck}
            onClick={() => void onApply?.()}
          >
            {applyLabel}
          </EGButton>
          <EGButton variant="ghost" size="sm"
            className="btn btn-ghost btn-sm worktree-merge-action"
            disabled={!onCreatePr || createPrDisabled || isCreatingPr}
            onClick={() => void onCreatePr?.()}
          >
            {createPrLabel}
          </EGButton>
        </div>
      </header>

      {warning && (
        <div
          className={cx(
            'worktree-merge-risk',
            `worktree-merge-pill-${warning.tone}`,
            'notice',
            warning.tone === 'safe' ? 'notice-info' : 'notice-error'
          )}
          role={warning.tone === 'safe' ? undefined : 'alert'}
        >
          {warning.message}
        </div>
      )}

      {prResult && <PrResultBlock result={prResult} />}

      <div className="worktree-merge-content">
        <SummarySection
          zh={zh}
          result={summary}
          title={labels?.summary ?? 'Summary'}
          emptyLabel={labels?.emptySummary ?? 'No summary result.'}
        />
        <PatchSection
          zh={zh}
          result={patch}
          title={labels?.patch ?? 'Patch'}
          emptyLabel={labels?.emptyPatch ?? 'No patch result.'}
        />
        <ApplyCheckSection
          zh={zh}
          result={applyCheck}
          title={labels?.applyCheck ?? 'Apply check'}
          emptyLabel={labels?.emptyApplyCheck ?? 'No apply check result.'}
          conflictAction={conflictAction}
        />
        {conflictBlocked && conflictFiles && (
          <Section
            title={labels?.conflictTitle ?? 'Conflicted files'}
            tone={conflictFiles.ok ? 'blocked' : 'error'}
            status={conflictFiles.ok ? String(conflictFiles.files?.length ?? 0) : (zh ? '失败' : 'Failed')}
          >
            <ConflictThreePane result={conflictFiles} labels={labels} />
          </Section>
        )}
      </div>
    </div>
  )
}
