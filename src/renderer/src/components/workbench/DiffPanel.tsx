import { PanelClose, PanelHeader, PanelRefresh } from './PanelHeader'
import { EGActionIcon, EGButton, EGCheck, EGTextarea } from '../../design-system'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { CheckCircle2, FlaskConical, RotateCcw, XCircle } from 'lucide-react'
import { useStore } from '../../store'
import { useT } from '../../i18n'
import { desktopShortcutPlatform, matchesDesktopShortcut } from '../../desktop-keyboard'
import { formatShortcut, shortcutFor } from '../../../../shared/desktop-shortcuts'
import type { GitFileStatus, WorkspaceDiffFile, WorkspaceDiffHunk, WorkspaceDiffLine } from '../../../../shared/types'
import { useProjectTests } from './useProjectTests'
import { DisclosureChevron } from '../DisclosureChevron'
import { expandGitTextTemplate, normalizeDesktopGitPreferences } from '../../../../shared/desktop-git-preferences'
import './file-workspace-controls.css'

function fileLabel(file: WorkspaceDiffFile): string {
  if (file.status === 'renamed') return `${file.oldPath} -> ${file.newPath}`
  return file.newPath && file.newPath !== '/dev/null' ? file.newPath : file.oldPath
}

function Line({ line }: { line: WorkspaceDiffLine }): React.JSX.Element {
  const cls =
    line.type === 'add'
      ? 'workspace-diff-line-add'
      : line.type === 'delete'
        ? 'workspace-diff-line-del'
        : 'workspace-diff-line-context'
  const prefix = line.type === 'add' ? '+' : line.type === 'delete' ? '-' : ' '
  return (
    <div className={`workspace-diff-line ${cls}`}>
      <span className="workspace-diff-num">{line.oldLine ?? ''}</span>
      <span className="workspace-diff-num">{line.newLine ?? ''}</span>
      <span className="workspace-diff-code">
        {prefix}
        {line.text}
      </span>
    </div>
  )
}

function statusLabel(file: GitFileStatus, zh: boolean): string {
  if (file.untracked) return zh ? '未跟踪' : 'untracked'
  const flags = []
  if (file.staged) flags.push(zh ? '已暂存' : 'staged')
  if (file.unstaged) flags.push(zh ? '未暂存' : 'unstaged')
  return flags.join(' + ') || file.kind
}

type ProjectTests = ReturnType<typeof useProjectTests>

function gitTestState(tests: ProjectTests): string {
  if (!tests.runningHere && (tests.otherOutcome === 'cancelled' || tests.result?.status === 'cancelled')) return 'cancelled'
  if (tests.loading || tests.runningHere) return 'loading'
  if (tests.error) return 'failed'
  if (gitTestCommandChanged(tests)) return 'stale'
  if (!tests.commands.length) return 'not-required'
  if (tests.stale) return 'stale'
  if (gitTestEvidenceFailed(tests)) return 'evidence-failed'
  if (gitTestPassed(tests)) return 'passed'
  return tests.result ? 'failed' : 'required'
}

function gitTestLabel(tests: ProjectTests, t: (key: string) => string): string {
  if (tests.finalizing) return t('projectTestsFinalizing')
  if (tests.runningHere) return tests.cancelPending ? t('projectTestsStopping') : t('projectTestsRunning')
  if (tests.error) return tests.error
  if (tests.otherOutcome === 'cancelled' || tests.result?.status === 'cancelled') return t('projectTestStatus_cancelled')
  if (tests.otherOutcome) return t('projectTestsCheckOrigin')
  if (gitTestCommandChanged(tests)) return t('projectReviewCommandChanged')
  if (!tests.commands.length) return t('projectReviewNoTests')
  if (tests.stale) return t('projectReviewTestsStale')
  if (gitTestEvidenceFailed(tests)) return t('projectReviewTestEvidenceFailed')
  if (gitTestPassed(tests)) return t('projectReviewTestsPassed')
  return tests.result ? t('projectReviewTestsFailed') : t('projectReviewNeedsTest')
}

function gitTestCommandChanged(tests: ProjectTests): boolean {
  return Boolean(tests.result && !tests.commands.some(command => command.id === tests.result?.commandId))
}

function gitTestPassed(tests: ProjectTests): boolean {
  return tests.result?.status === 'passed' && tests.result.exitCode === 0 && !gitTestEvidenceFailed(tests) &&
    !gitTestCommandChanged(tests) && !tests.stale
}

function gitTestEvidenceFailed(tests: ProjectTests): boolean {
  return Boolean(tests.result?.evidenceError || (tests.result?.status === 'passed' &&
    (!tests.result.evidenceId || tests.result.evidenceId !== tests.result.runId)))
}

function GitTestIcon({ tests }: { tests: ProjectTests }): React.JSX.Element {
  if (tests.loading || tests.runningHere) return <EGActionIcon name="loading" />
  if (tests.error || gitTestCommandChanged(tests) || gitTestEvidenceFailed(tests)) return <XCircle size={14} />
  if (gitTestPassed(tests) || tests.commands.length === 0) return <CheckCircle2 size={14} />
  if (tests.result && !tests.stale) return <XCircle size={14} />
  return <FlaskConical size={14} />
}

function GitTestReview({
  tests,
  pendingChanges,
  openLatestRewindPanel,
  t
}: {
  tests: ProjectTests
  pendingChanges: number
  openLatestRewindPanel: (source?: 'command' | 'button' | 'shortcut') => void
  t: (key: string) => string
}): React.JSX.Element {
  const defaultTest = tests.commands.find((command) => command.default) ?? tests.commands[0]
  return (
    <div className="project-review-flow" data-project-review-state={gitTestState(tests)}>
      <div className="project-review-status">
        <span className="project-review-status-icon" aria-hidden="true">
          <GitTestIcon tests={tests} />
        </span>
        <span>{gitTestLabel(tests, t)}</span>
        {pendingChanges > 0 && <span className="project-review-pending">{pendingChanges} {t('projectReviewPendingChanges')}</span>}
        {pendingChanges > 0 && tests.commands.length > 0 && gitTestPassed(tests) &&
          <span role="status" className="text-muted" data-project-review-scope>{t('projectReviewScopeMismatch')}</span>}
      </div>
      <div className="project-review-actions">
        {tests.finalizing ? null : tests.runningHere ? <EGButton variant="ghost" size="sm" type="button" data-project-review-stop
          icon={<EGActionIcon name="stop" />} disabled={!tests.canCancel} aria-busy={tests.cancelPending}
          onClick={() => void tests.cancel()}>
          {tests.cancelPending ? t('projectTestsStopping') : t('projectTestsCancel')}
        </EGButton> :
        <EGButton
          variant="ghost" size="sm" type="button"
          icon={<EGActionIcon name={tests.runningHere ? 'loading' : 'run'} />}
          aria-busy={tests.runningHere}
          disabled={!defaultTest || tests.loading || Boolean(tests.runningCommandId)}
          onClick={() => defaultTest && void tests.run(defaultTest)}
        >
          {t('projectReviewRunDefault')}
        </EGButton>}
        <EGButton variant="ghost" size="sm" type="button" icon={<RotateCcw size={14} aria-hidden="true" />} onClick={() => openLatestRewindPanel('button')}>
          {t('projectReviewUndo')}
        </EGButton>
      </div>
    </div>
  )
}

function GitFileSelection({
  files,
  selected,
  allSelected,
  onToggleAll,
  onToggle
}: {
  files: GitFileStatus[]
  selected: Set<string>
  allSelected: boolean
  onToggleAll: () => void
  onToggle: (path: string) => void
}): React.JSX.Element {
  const zh = useStore(s => s.settings.language === 'zh')
  if (files.length === 0) return <div className="git-file-empty">{zh ? '没有 Git 改动' : 'No Git changes'}</div>
  return (
    <div className="git-file-list">
      <label className="git-file-row git-file-row-all">
        <EGCheck bare checked={allSelected} onChange={onToggleAll} />
        <span>{zh ? '全选' : 'Select all'}</span>
        <b>{files.length}</b>
      </label>
      {files.map((file) => (
        <label key={`${file.path}-${file.indexStatus}-${file.worktreeStatus}`} className="git-file-row">
          <EGCheck bare checked={selected.has(file.path)} onChange={() => onToggle(file.path)} />
          <span className="git-file-path" title={file.path}>{file.oldPath ? `${file.oldPath} -> ${file.path}` : file.path}</span>
          <span className="git-file-state">{statusLabel(file, zh)}</span>
        </label>
      ))}
    </div>
  )
}

function GitCommitActions({
  gitBusy,
  selectedCount,
  filesLength,
  onStage,
  onStageAll,
  onUnstage
}: {
  gitBusy: boolean
  selectedCount: number
  filesLength: number
  onStage: () => void
  onStageAll: () => void
  onUnstage: () => void
}): React.JSX.Element {
  const zh = useStore(s => s.settings.language === 'zh')
  return <div className="git-commit-actions">
    <EGButton variant="ghost" size="sm" className="btn btn-ghost btn-sm" disabled={gitBusy || selectedCount === 0} onClick={onStage}>{zh ? '暂存所选' : 'Stage selected'}</EGButton>
    <EGButton variant="ghost" size="sm" className="btn btn-ghost btn-sm" disabled={gitBusy || filesLength === 0} onClick={onStageAll}>{zh ? '全部暂存' : 'Stage all'}</EGButton>
    <EGButton variant="ghost" size="sm" className="btn btn-ghost btn-sm" disabled={gitBusy || selectedCount === 0} onClick={onUnstage}>{zh ? '取消暂存所选' : 'Unstage selected'}</EGButton>
  </div>
}

function GitCommitForm({
  message,
  canCommit,
  onMessageChange,
  onCommit
}: {
  message: string
  canCommit: boolean
  onMessageChange: (message: string) => void
  onCommit: () => void
}): React.JSX.Element {
  const zh = useStore(s => s.settings.language === 'zh')
  const label = zh ? '提交说明' : 'Commit message'
  const shortcuts = useStore(s => s.settings.desktopShortcuts)
  const binding = shortcutFor('submitMultiline', shortcuts)
  const placeholder = binding ? `${label} · ${formatShortcut(binding, desktopShortcutPlatform())}` : label
  return <div className="git-commit-form">
    <EGTextarea className="git-commit-input" rows={2} aria-label={label} value={message} placeholder={placeholder} onChange={(event) => onMessageChange(event.target.value)} onKeyDown={(event) => {
      if (!canCommit || event.defaultPrevented || !matchesDesktopShortcut(event.nativeEvent, 'submitMultiline', shortcuts)) return
      event.preventDefault()
      onCommit()
    }} />
    <EGButton variant="primary" size="sm" className="btn btn-primary btn-sm" disabled={!canCommit} onClick={onCommit}>{zh ? '提交' : 'Commit'}</EGButton>
  </div>
}

function commitAllowed(message: string, staged: number | undefined, busy: boolean, tests: ProjectTests, pending: number): boolean {
  if (!message.trim() || !staged || busy) return false
  const state = gitTestState(tests)
  return state === 'not-required' || (state === 'passed' && pending === 0)
}

function GitCommitBox(): React.JSX.Element {
  const t = useT()
  const controlsId = useId()
  const [expanded, setExpanded] = useState(false)
  const {
    gitBusy,
    gitError,
    gitLoading,
    gitMessage,
    gitStatus
  } = useStore((s) => s.workbench)
  const refreshGitStatus = useStore((s) => s.refreshGitStatus)
  const stageGitFiles = useStore((s) => s.stageGitFiles)
  const stageAllGitFiles = useStore((s) => s.stageAllGitFiles)
  const unstageGitFiles = useStore((s) => s.unstageGitFiles)
  const commitGit = useStore((s) => s.commitGit)
  const openLatestRewindPanel = useStore((s) => s.openLatestRewindPanel)
  const tests = useProjectTests()
  const activeId = useStore(state => state.activeId)
  const meta = useStore(state => state.activeId ? state.sessions[state.activeId]?.meta : undefined)
  const preferences = useStore(state => state.settings.gitPreferences)
  const zh = useStore(state => state.settings.language === 'zh')
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const draftKey = `${activeId ?? ''}:${meta?.cwd ?? ''}:${gitStatus?.branch ?? ''}`
  const ownsStatus = (): boolean => {
    const state = useStore.getState()
    return Boolean(activeId && !state.showNewSession && state.activeId === activeId && state.workbench.gitStatus === gitStatus)
  }
  const message = drafts[draftKey] ?? ''
  const setMessage = (text: string): void => setDrafts(current => ({ ...current, [draftKey]: text }))
  const defaultMessage = expandGitTextTemplate(normalizeDesktopGitPreferences(preferences).commitTemplate, {
    title: meta?.title ?? '', branch: gitStatus?.branch ?? '', baseBranch: '',
    summary: (gitStatus?.files ?? []).slice(0, 20).map(file => file.path).join('\n')
  })
  useEffect(() => {
    if (!activeId || !gitStatus?.branch) return
    setDrafts(current => Object.hasOwn(current, draftKey) ? current : { ...current, [draftKey]: defaultMessage })
  }, [activeId, gitStatus?.branch, draftKey, defaultMessage])

  const files = gitStatus?.files ?? []
  const selectedPaths = useMemo(
    () => files.map((file) => file.path).filter((path) => selected.has(path)),
    [files, selected]
  )
  const allSelected = files.length > 0 && selectedPaths.length === files.length
  const pendingChanges = (gitStatus?.unstaged ?? 0) + (gitStatus?.untracked ?? 0)
  const canCommit = commitAllowed(message, gitStatus?.staged, gitBusy || gitLoading, tests, pendingChanges)

  useEffect(() => {
    setSelected((current) => {
      const available = new Set(files.map((file) => file.path))
      const next = new Set([...current].filter((path) => available.has(path)))
      if (next.size === current.size) return current
      return next
    })
  }, [files])

  const togglePath = (path: string): void => {
    setSelected((current) => {
      const next = new Set(current)
      if (next.has(path)) next.delete(path)
      else next.add(path)
      return next
    })
  }

  const toggleAll = (): void => {
    setSelected(allSelected ? new Set() : new Set(files.map((file) => file.path)))
  }

  const selectedCount = selectedPaths.length
  const refreshGitLabel = zh ? '刷新 Git' : 'Refresh Git'

  return (
    <section className="git-commit-box">
      <div className="git-commit-head">
        <EGButton bare className="git-review-toggle" aria-expanded={expanded} aria-controls={controlsId}
          onClick={() => setExpanded(value => !value)}>
          <DisclosureChevron expanded={expanded} />
          <span className="git-commit-title">{t('projectReviewTitle')}</span>
          {gitStatus && <span className="git-commit-sub" title={gitStatus.branch || 'detached'}>
            <span>{gitStatus.branch || 'detached'}</span>
            <span>{gitStatus.staged ?? 0} {zh ? '已暂存' : 'staged'}</span>
            <span>{gitStatus.unstaged ?? 0} {zh ? '未暂存' : 'unstaged'}</span>
            <span>{gitStatus.untracked ?? 0} {zh ? '未跟踪' : 'untracked'}</span>
          </span>}
        </EGButton>
        <EGButton
          variant="ghost" size="sm"
          icon={<EGActionIcon name={gitLoading ? 'loading' : 'refresh'} />}
          aria-label={refreshGitLabel} title={gitLoading ? t('loadingDiff') : refreshGitLabel}
          aria-busy={Boolean(gitLoading)} disabled={gitLoading || gitBusy}
          onClick={() => { void refreshGitStatus(); void tests.refresh() }}
        />
      </div>

      {gitError && <div className="notice notice-error git-commit-notice">{gitError}</div>}
      {gitMessage && <div className="notice notice-info git-commit-notice">{gitMessage}</div>}

      <div id={controlsId} hidden={!expanded}>
        <GitTestReview tests={tests} pendingChanges={pendingChanges} openLatestRewindPanel={openLatestRewindPanel} t={t} />
        <GitFileSelection files={files} selected={selected} allSelected={allSelected} onToggleAll={toggleAll} onToggle={togglePath} />
        <GitCommitActions gitBusy={gitBusy} selectedCount={selectedCount} filesLength={files.length}
          onStage={() => { if (ownsStatus()) void stageGitFiles(selectedPaths) }}
          onStageAll={() => { if (ownsStatus()) void stageAllGitFiles() }}
          onUnstage={() => { if (ownsStatus()) void unstageGitFiles(selectedPaths) }} />
        {Boolean(defaultMessage) && <EGButton variant="ghost" size="sm" className="btn btn-ghost btn-sm" disabled={gitBusy || Boolean(message.trim())} onClick={() => setMessage(defaultMessage)}>{zh ? '填入提交模板' : 'Fill commit template'}</EGButton>}
        <GitCommitForm message={message} canCommit={canCommit} onMessageChange={setMessage} onCommit={() => {
          if (!ownsStatus()) return
          void commitGit(message).then((result) => {
            if (result?.ok && useStore.getState().activeId === activeId) { setMessage(''); tests.invalidate() }
          })
        }} />
      </div>
    </section>
  )
}

// The hunk header includes unchanged context. Describe the affected lines,
// without attributing any change to a particular person or tool.
function hunkLines(hunk: WorkspaceDiffHunk, zh: boolean): string {
  const ranges = (kind: 'add' | 'delete') => {
    const runs: Array<{ first: number; last: number }> = []
    for (const line of hunk.lines) {
      if (line.type !== kind) continue
      const n = kind === 'add' ? line.newLine : line.oldLine
      if (!n || !Number.isSafeInteger(n) || n < 1) return ''
      const previous = runs.at(-1)
      if (previous && n === previous.last + 1) previous.last = n
      else runs.push({ first: n, last: n })
    }
    if (!runs.length) return ''
    const side = kind === 'add' ? (zh ? '当前文件' : 'current') : (zh ? '原文件' : 'original')
    if (runs.length > 6) return zh ? side + '中 ' + runs.length + ' 处' : runs.length + ' ranges in the ' + side + ' file'
    const numbers = runs.map(({ first, last }) => first === last ? String(first) : first + '–' + last).join(zh ? '、' : ', ')
    return zh ? side + '第 ' + numbers + ' 行' : side + (/^\d+$/.test(numbers) ? ' line ' : ' lines ') + numbers
  }
  return [ranges('add'), ranges('delete')].filter(Boolean).join(zh ? '，' : ', ')
}

function HunkHeader({
  file,
  hunk,
  hunkKey
}: {
  file: WorkspaceDiffFile
  hunk: WorkspaceDiffHunk
  hunkKey: string
}): React.JSX.Element {
  const hunkBusyKey = useStore((s) => s.workbench.hunkBusyKey)
  const pending = useStore(s => s.workbench.gitBusy || s.workbench.diffLoading)
  const [confirming, setConfirming] = useState<WorkspaceDiffHunk>()
  const trigger = useRef<HTMLButtonElement>(null)
  const cancel = useRef<HTMLButtonElement>(null)
  const noticeId = useId()
  const activeId = useStore((s) => s.activeId)
  const ownsHunk = (): boolean => {
    const state = useStore.getState()
    return Boolean(activeId && state.activeId === activeId && !state.showNewSession &&
      state.workbench.diff?.files.includes(file) && file.hunks.includes(hunk))
  }
  const zh = useStore(s => s.settings.language === 'zh')
  const applyWorkspaceHunk = useStore((s) => s.applyWorkspaceHunk)
  const discardWorkspaceHunk = useStore((s) => s.discardWorkspaceHunk)
  const filePath = fileLabel(file)
  const busy = hunkBusyKey === hunkKey
  const canOperate = Boolean(file.reviewDigest && hunk.patch) && !file.binary && !hunkBusyKey && !pending
  const reviewing = confirming === hunk && canOperate
  useEffect(() => {
    if (reviewing) cancel.current?.focus()
    else setConfirming(undefined)
  }, [reviewing])
  const dismiss = () => {
    setConfirming(undefined)
    trigger.current?.focus()
  }
  const lines = useMemo(() => hunkLines(hunk, zh), [hunk, zh])
  const suffix = lines ? (zh ? '，' : ', ') + lines : ''
  const label = filePath + suffix

  return (
    <div className="workspace-diff-hunk-head" data-review-hunk={filePath}
      onKeyDown={event => {
        if (event.key === 'Escape' && reviewing) {
          event.preventDefault()
          event.stopPropagation()
          dismiss()
        }
      }}>
      <span>{hunk.header}</span>
      {hunk.patch && !file.binary && (
        <span className="workspace-diff-hunk-actions">
          <EGButton variant="ghost" size="sm"
            className="btn btn-ghost btn-xs"
            disabled={!canOperate || reviewing}
            title={zh ? '暂存这段改动' : 'Stage this hunk'}
            aria-label={(zh ? '暂存这段改动 ' : 'Stage this hunk ') + label}
            data-hunk-stage
            onClick={() => { if (ownsHunk()) void applyWorkspaceHunk(filePath, hunk.patch ?? '', hunkKey, file.reviewDigest) }}
            icon={<EGActionIcon name={busy ? 'loading' : 'check'} />}
          />
          <EGButton variant="ghost" size="sm"
            className="btn btn-ghost btn-xs"
            disabled={!canOperate}
            ref={trigger} data-hunk-revert
            title={zh ? '撤回这段改动' : 'Revert this hunk'}
            aria-label={(zh ? '撤回这段改动 ' : 'Revert this hunk ') + label}
            aria-expanded={reviewing}
            aria-controls={reviewing ? noticeId : undefined}
            onClick={() => { if (ownsHunk()) setConfirming(reviewing ? undefined : hunk) }}
            icon={<EGActionIcon name="remove" />}
          />
        </span>
      )}
      {reviewing && <div className="workspace-hunk-confirm" role="group" aria-labelledby={noticeId} data-hunk-confirmation>
        <span id={noticeId}>
          {file.status === 'added' ? (zh ? '将移除整个新增文件 ' : 'Remove the entire new file ') :
            file.status === 'deleted' ? (zh ? '将恢复已删除的文件 ' : 'Restore the deleted file ') :
            (zh ? '将撤回整段改动 ' : 'Revert the entire hunk in ')}
          <bdi>{filePath}</bdi>{suffix}{zh ? '。' : '. '}
          <strong>{zh ? '段内的手工修改和他人的改动也会一并撤回。' :
            'This also reverts manual edits and changes by others in this hunk.'}</strong>
          {zh ? '段外的其他改动保留。' : ' Changes outside this hunk are preserved.'}
        </span>
        <EGButton ref={cancel} type="button" variant="ghost" size="sm" data-hunk-cancel onClick={dismiss}>
          {zh ? '取消' : 'Cancel'}
        </EGButton>
        <EGButton type="button" variant="danger" size="sm" data-hunk-confirm onClick={() => {
          setConfirming(undefined)
          if (ownsHunk()) void discardWorkspaceHunk(filePath, hunk.patch ?? '', hunkKey, file.reviewDigest)
        }}>{zh ? '确认撤回' : 'Confirm revert'}</EGButton>
      </div>}
    </div>
  )
}

function FileDiff({ file }: { file: WorkspaceDiffFile }): React.JSX.Element {
  const zh = useStore(s => s.settings.language === 'zh')
  const statuses: Record<string, string> = { modified: '修改', added: '新增', deleted: '删除', renamed: '重命名' }
  return (
    <article className="workspace-diff-file">
      <header className="workspace-diff-file-head">
        <span className={`workspace-diff-status workspace-diff-status-${file.status}`}>
          {zh ? statuses[file.status] ?? file.status : file.status}
        </span>
        <span className="workspace-diff-path" title={fileLabel(file)}>{fileLabel(file)}</span>
      </header>
      {file.binary ? (
        <div className="workspace-diff-empty">{zh ? '二进制文件已变更' : 'Binary file changed'}</div>
      ) : file.hunks.length === 0 ? (
        <div className="workspace-diff-empty">{zh ? '没有文本差异' : 'No textual hunks'}</div>
      ) : (
        file.hunks.map((hunk, idx) => {
          const hunkKey = `${fileLabel(file)}-${idx}-${hunk.header}`
          return (
          <div key={hunkKey} className="workspace-diff-hunk">
            <HunkHeader file={file} hunk={hunk} hunkKey={hunkKey} />
            {hunk.lines.map((line, lineIdx) => (
              <Line key={lineIdx} line={line} />
            ))}
          </div>
          )
        })
      )}
    </article>
  )
}

export default function DiffPanel(): React.JSX.Element {
  const t = useT()
  const activeId = useStore((s) => s.activeId)
  const { diff, diffError, diffLoading, diffMessage } = useStore((s) => s.workbench)
  const refresh = useStore((s) => s.refreshDiffPanel)
  const refreshGitStatus = useStore((s) => s.refreshGitStatus)
  const close = useStore((s) => s.closeDiffPanel)

  useEffect(() => {
    // openPanel loads on explicit activation. Only reload a visible panel
    // after a switch, when the previous workspace's results were cleared.
    const state = useStore.getState()
    const view = state.workbench
    if (!activeId || state.activeId !== activeId || state.showNewSession || view.activePanelId !== 'diff') return
    if (!view.diff && !view.diffLoading && !view.diffError) void refresh()
    if (!view.gitStatus && !view.gitLoading && !view.gitError) void refreshGitStatus()
  }, [activeId, refresh, refreshGitStatus])

  const files = diff?.files ?? []

  return (
    <div className="workspace-diff">
      <PanelHeader title={t('workspaceDiff')} subtitle={diff?.cwd} notice={diff?.truncated ? t('diffTruncated') : undefined}>
        <PanelRefresh label={t('refresh')} loading={diffLoading} loadingLabel={t('loadingDiff')}
          onClick={() => void Promise.all([refresh(), refreshGitStatus()])} />
        <PanelClose label={t('close')} onClick={close} />
      </PanelHeader>

      <GitCommitBox />

      {diffError && <div role="alert" className="notice notice-error workspace-diff-notice">{diffError}</div>}
      {diffMessage && <div role="status" className="notice notice-info workspace-diff-notice">{diffMessage}</div>}
      {diffLoading && !diff && <div className="workspace-diff-empty">{t('loadingDiff')}</div>}
      {!diffLoading && diff && diff.ok && files.length === 0 && (
        <div className="workspace-diff-empty">{t('noWorkspaceChanges')}</div>
      )}
      {files.length > 0 && (
        <div className="workspace-diff-scroll">
          {files.map((file) => (
            <FileDiff key={`${file.oldPath}->${file.newPath}`} file={file} />
          ))}
        </div>
      )}
    </div>
  )
}
