import { PanelClose, PanelHeader, PanelRefresh } from './PanelHeader'
import { EGButton } from '../../design-system'
import './file-workspace-controls.css'
import { useEffect, useState } from 'react'
import { useStore } from '../../store'
import { canApplyWorktreeReview } from '../../store/worktree-review'
import { useT } from '../../i18n'
import { formatTime } from '../../format'
import WorktreeMergeInspector from './WorktreeMergeInspector'
import WorktreePullRequestDraft from './WorktreePullRequestDraft'
import PullRequestWorkspace from './PullRequestWorkspace'

function shortSha(sha?: string): string {
  return sha ? sha.slice(0, 8) : ''
}

export default function WorktreePanel(): React.JSX.Element {
  const t = useT()
  const zh = useStore((s) => s.settings.language === 'zh')
  const activeId = useStore((s) => s.activeId)
  const session = useStore((s) => (s.activeId ? s.sessions[s.activeId] : undefined))
  const {
    worktree,
    worktreeApplyCheck,
    worktreeApplying,
    worktreeError,
    worktreeLoading,
    worktreeMergeInspecting,
    worktreeMergePatch,
    worktreeMergeSummary,
    worktreeMessage,
    worktreeApplyResult,
    worktreePrResult,
    worktreeCreatingPr,
    worktreeConflictFiles,
    worktreeConflictLoading,
    worktreeLastReceipt
  } = useStore((s) => s.workbench)
  const refresh = useStore((s) => s.refreshWorktreePanel)
  const close = useStore((s) => s.closeWorktreePanel)
  const openDiff = useStore((s) => s.openDiffPanel)
  const exportPatch = useStore((s) => s.exportWorktreePatch)
  const inspectMerge = useStore((s) => s.inspectWorktreeMerge)
  const applyPatch = useStore((s) => s.applyWorktreePatch)
  const removeWorktree = useStore((s) => s.removeWorktree)
  const loadConflictFiles = useStore((s) => s.loadWorktreeConflictFiles)
  const [removing, setRemoving] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [handoffBusy, setHandoffBusy] = useState(false)
  const [handoffError, setHandoffError] = useState<string>()
  const [prPreparing, setPrPreparing] = useState(false)
  const [prWorkspaceOpen, setPrWorkspaceOpen] = useState(false)
  const onHandoff = async () => {
    if (!activeId || handoffBusy) return
    const id = activeId
    setHandoffBusy(true)
    setHandoffError(undefined)
    try {
      const meta = await window.agentDesk.handoffWorkspace(id)
      useStore.setState(state => state.sessions[id] ? { sessions: { ...state.sessions, [id]: { ...state.sessions[id], meta } } } : {})
      if (useStore.getState().activeId === id) await refresh()
    } catch (error) {
      if (useStore.getState().activeId === id) setHandoffError(error instanceof Error ? error.message : String(error))
    }
    finally { setHandoffBusy(false) }
  }

  useEffect(() => {
    setHandoffError(undefined)
    setPrPreparing(false)
    setPrWorkspaceOpen(false)
    if (activeId) void refresh()
  }, [activeId, refresh])

  const record = activeId && worktree?.record?.sessionId === activeId ? worktree.record : undefined
  const isolated = Boolean(record)
  const canApply = canApplyWorktreeReview(record, worktreeMergeSummary, worktreeMergePatch, worktreeApplyCheck)
  const applied = worktreeApplyResult?.ok === true
  const busy = removing || exporting || handoffBusy || worktreeLoading || worktreeApplying || worktreeMergeInspecting || worktreeCreatingPr
  const currentTarget = (): boolean => {
    const state = useStore.getState()
    return !!record && record.state === 'active' && state.activeId === activeId && state.workbench.worktree?.record === record
  }

  const onExport = async (): Promise<void> => {
    if (busy || !currentTarget()) return
    setExporting(true)
    setHandoffError(undefined)
    try { await exportPatch() }
    catch (error) { if (currentTarget()) setHandoffError(error instanceof Error ? error.message : String(error)) }
    finally { setExporting(false) }
  }

  const onRemove = async (): Promise<void> => {
    if (busy || !record || !currentTarget()) return
    const ok = window.confirm(t('worktreeRemoveConfirm', { branch: record.branch, path: record.worktreePath }))
    if (!ok || !currentTarget()) return
    setRemoving(true)
    setHandoffError(undefined)
    try {
      const result = await removeWorktree({ deleteBranch: true, force: true })
      if (result?.ok && useStore.getState().activeId === activeId) await refresh()
    } catch (error) {
      if (currentTarget()) setHandoffError(error instanceof Error ? error.message : String(error))
    } finally {
      setRemoving(false)
    }
  }

  const onApply = async (): Promise<void> => {
    if (busy || !record || !canApply || applied || !currentTarget()) return
    const ok = window.confirm(t('worktreeApplyConfirm', { branch: record.branch, path: record.worktreePath, target: record.repoRoot }))
    if (!ok || !currentTarget() || useStore.getState().workbench.worktreeApplyCheck !== worktreeApplyCheck) return
    await applyPatch()
  }

  return (
    <div className="worktree-panel">
      <PanelHeader title={t('worktreePanelTitle')} subtitle={record?.worktreePath ?? session?.meta.cwd}>
        <PanelRefresh label={t('refresh')} loading={worktreeLoading} disabled={busy} loadingLabel={t('loadingDiff')} onClick={() => void refresh()} />
        <PanelClose label={t('close')} onClick={close} />
      </PanelHeader>

      <div className="worktree-panel-body">
        {session && <div className="worktree-actions">
          <EGButton variant="primary" size="sm" type="button" disabled={busy} onClick={() => void onHandoff()}>
            {handoffBusy ? zh ? '正在交接…' : 'Handing off…'
              : session.meta.workspaceHandoffPending ? zh ? '继续上次交接' : 'Resume handoff'
              : session.meta.isolated ? zh ? '交接到本地目录' : 'Move to local directory'
              : zh ? '交接到工作树' : 'Move to worktree'}
          </EGButton>
          <span>{zh ? '保留当前任务、对话、文件与暂存状态' : 'Keep the task, conversation, files and staged changes.'}</span>
          <EGButton variant="ghost" size="sm" type="button" aria-expanded={prWorkspaceOpen} onClick={() => setPrWorkspaceOpen(value => !value)}>{zh ? '浏览 PR/MR' : 'Browse PR/MR'}</EGButton>
        </div>}
        {prWorkspaceOpen && activeId && <PullRequestWorkspace key={activeId} sessionId={activeId} onClose={() => setPrWorkspaceOpen(false)} />}
        {handoffError && <div role="alert" className="notice notice-error">{handoffError}</div>}
        {worktreeError && <div role="alert" className="notice notice-error">{worktreeError}</div>}
        {worktreeMessage && <div role="status" className="notice notice-info">{worktreeMessage}</div>}
        {worktreeLoading && !record && <div className="workspace-diff-empty" role="status">{t('loadingDiff')}</div>}

        {!isolated ? (
          !worktreeLoading && !worktreeError && <div className="workspace-diff-empty">{t('worktreeNotIsolated')}</div>
        ) : record ? (
          <>
            <div className="worktree-stats">
              <div className="worktree-stat">
                <span>{t('worktreeBranch')}</span>
                <b>{record.branch}</b>
              </div>
              <div className="worktree-stat">
                <span>{t('worktreeBase')}</span>
                <b>
                  {record.baseBranch ?? (zh ? '游离提交' : 'detached')} · {shortSha(record.baseSha)}
                </b>
              </div>
              <div className="worktree-stat">
                <span>{t('worktreeChangedFiles')}</span>
                <b>
                  {worktree?.changedFiles ?? 0}
                  {worktree?.insertions !== undefined &&
                    ` · +${worktree.insertions}/-${worktree.deletions ?? 0}`}
                </b>
              </div>
              <div className="worktree-stat">
                <span>{t('worktreeState')}</span>
                <b>{zh ? record.state === 'active' ? '可用' : '已移除' : record.state}</b>
              </div>
            </div>

            <div className="worktree-paths">
              <div>
                <span>{t('worktreeSource')}</span>
                <code>{record.sourceCwd}</code>
              </div>
              <div>
                <span>{t('worktreePath')}</span>
                <code>{record.worktreePath}</code>
              </div>
            </div>

            <div className="worktree-actions">
              <EGButton variant="ghost" className="btn btn-ghost" onClick={() => void openDiff()}>
                {t('worktreeOpenDiff')}
              </EGButton>
              <EGButton variant="ghost" type="button" disabled={busy || record.state !== 'active'} onClick={() => void onExport()}>
                {exporting ? t('exportingPatch') : t('worktreeExportPatch')}
              </EGButton>
              <EGButton variant="danger" type="button" disabled={busy || record.state !== 'active'} onClick={() => void onRemove()}>
                {removing ? t('removingWorktree') : t('worktreeRemove')}
              </EGButton>
            </div>

            {worktreeLastReceipt && (
              <div className="worktree-last-merge">
                {t('worktreeLastMerge', {
                  files: worktreeLastReceipt.filesChanged,
                  insertions: worktreeLastReceipt.insertions,
                  deletions: worktreeLastReceipt.deletions,
                  time: formatTime(worktreeLastReceipt.mergedAt)
                })}
                <code className="worktree-last-merge-sha">
                  sha256:{worktreeLastReceipt.patchSha256.slice(0, 12)}
                </code>
              </div>
            )}

            <WorktreeMergeInspector
              zh={zh}
              summary={worktreeMergeSummary}
              patch={worktreeMergePatch}
              applyCheck={worktreeApplyCheck}
              prResult={worktreePrResult}
              conflictFiles={worktreeConflictFiles}
              isInspecting={worktreeMergeInspecting}
              isApplying={worktreeApplying}
              isCreatingPr={worktreeCreatingPr}
              isLoadingConflicts={worktreeConflictLoading}
              inspectDisabled={busy || record.state !== 'active'}
              applyDisabled={busy || !canApply || applied}
              createPrDisabled={busy || record.state !== 'active'}
              labels={{
                title: t('worktreeMergeTitle'),
                subtitle: t('worktreeMergeSubtitle'),
                inspect: t('worktreeInspectMerge'),
                inspecting: t('worktreeInspectingMerge'),
                apply: t('worktreeApplyPatch'),
                applying: t('worktreeApplyingPatch'),
                createPr: zh ? '准备 PR/MR' : 'Prepare PR/MR',
                creatingPr: t('worktreeCreatingPr'),
                summary: t('worktreeMergeSummary'),
                patch: t('worktreeMergePatch'),
                applyCheck: t('worktreeApplyCheck'),
                emptySummary: t('worktreeEmptySummary'),
                emptyPatch: t('worktreeEmptyPatch'),
                emptyApplyCheck: t('worktreeEmptyApplyCheck'),
                viewConflicts: t('worktreeViewConflicts'),
                loadingConflicts: t('worktreeLoadingConflicts'),
                conflictTitle: t('worktreeConflictTitle'),
                conflictColumnBase: t('worktreeConflictBase'),
                conflictColumnWorktree: t('worktreeConflictWorktree'),
                conflictColumnMain: t('worktreeConflictMain'),
                conflictMissing: t('worktreeConflictMissing'),
                conflictTruncated: t('worktreeConflictTruncated'),
                conflictListTruncated: t('worktreeConflictListTruncated'),
                conflictEmpty: t('worktreeConflictEmpty')
              }}
              onInspect={() => void inspectMerge()}
              onApply={() => void onApply()}
              onCreatePr={() => setPrPreparing(true)}
              onLoadConflicts={() => void loadConflictFiles()}
            />
            {prPreparing && activeId && <WorktreePullRequestDraft key={activeId} sessionId={activeId} onClose={() => setPrPreparing(false)}
              onResult={result => { if (useStore.getState().activeId === activeId) useStore.setState(state => ({ workbench: { ...state.workbench, worktreePrResult: result } })) }} />}
          </>
        ) : null}
      </div>
    </div>
  )
}
