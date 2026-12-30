import { DisclosureSummary } from '../DisclosureSummary'
import { Download, Wrench } from 'lucide-react'
import { EGActionIcon, EGButton, EGInput, EGSelect, EGTextarea } from '../../design-system'
import { StudioResultSummary, resultStatusLabel } from './StudioResultSummary'
import './StudioResultPanel.css'
import { artifactCategoryLabel, artifactVerificationStatus } from './studio-result-artifact-labels'
import OfficeArtifactRevision from './office-revision/OfficeArtifactRevision'
import StudioResultFileChanges from './StudioResultFileChanges'
import ResearchSourceDetails from './ResearchSourceDetails'
import TaskEffectRecoveryPanel from '../TaskEffectRecoveryPanel'
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import type {
  StudioAuditTimelineItem,
  StudioAuditTimelinePage,
  StudioResultArtifact,
  StudioResultArtifactLocation,
  StudioResultSaveResult,
  StudioResultSnapshot,
  WorkflowAcceptanceRecord,
  WorkflowEvidenceRecord
} from '../../../../shared/types'
import type { DeliveryVerdictDetail } from '../../store/delivery-verdict'
import { useStore } from '../../store'
import { deriveDeliveryVerdict } from '../../store'
import { DeliveryVerdictBanner } from './DeliveryVerdictBanner'
import { AcceptanceSummary } from './AcceptanceSummary'
import { TraceabilityView } from './TraceabilityView'
import { HeaderIcon } from '../ChatHeaderIcons'
import { hasCurrentResult } from '../experience/first-task-result'
import { PanelTabs } from './PanelTabs'
import { WorkflowAcceptanceRow } from '../WorkflowAcceptanceRow'
import {
  isActiveFirstTaskCandidate,
  isFirstTaskComplete,
  patchFirstTaskOnboardingRecord,
  readFirstTaskOnboardingRecord
} from '../experience/first-task-onboarding'

type ResultTab = 'summary' | 'artifacts' | 'evidence' | 'timeline'
type ResultTool = 'diff' | 'files' | 'preview' | 'browser' | 'terminal' | 'tasks'
type OpenResultTool = (tool: ResultTool, value?: string) => Promise<void>

interface StudioResultPanelProps {
  sessionId: string | null
  standalone?: boolean
  onOpenSessionSurface?: () => void
  onShowTerminal?: () => void
}

export default function StudioResultPanel({
  sessionId,
  standalone = false,
  onOpenSessionSurface,
  onShowTerminal
}: StudioResultPanelProps): React.JSX.Element {
  return <BoundStudioResultPanel key={sessionId ?? 'empty'} sessionId={sessionId} standalone={standalone}
    onOpenSessionSurface={onOpenSessionSurface} onShowTerminal={onShowTerminal} />
}

function BoundStudioResultPanel({ sessionId, standalone, onOpenSessionSurface, onShowTerminal }: StudioResultPanelProps): React.JSX.Element {
  const language = useStore((state) => state.settings.language)
  const openDiffPanel = useStore((state) => state.openDiffPanel)
  const openFilesPanel = useStore((state) => state.openFilesPanel)
  const openPreviewPanel = useStore((state) => state.openPreviewPanel)
  const openBrowserPanel = useStore((state) => state.openBrowserPanel)
  const openTerminalPanel = useStore((state) => state.openTerminalPanel)
  const openSubagentPanel = useStore((state) => state.openSubagentPanel)
  const labels = language === 'zh' ? ZH : EN
  const [tab, setTab] = useState<ResultTab>('summary')
  const [toolsOpen, setToolsOpen] = useState(false)
  const toolsId = useId()
  const tabPrefix = useId()
  const { snapshot, loading, saving, error, saveError, message, savedResult, refresh, save } = useStudioResult(sessionId, labels)
  const acceptanceReview = useResultAcceptanceReview(snapshot, refresh)
  const inlineTabs = !standalone && snapshot?.state === 'ready' && !hasCurrentResult(snapshot)

  const openTool: OpenResultTool = async (tool, value) => {
    if (!sessionId || useStore.getState().activeId !== sessionId) return
    if (tool === 'diff') await openDiffPanel()
    if (tool === 'files') await openFilesPanel()
    if (tool === 'preview') await openPreviewPanel(value)
    if (tool === 'browser') await openBrowserPanel(value)
    if (tool === 'terminal') {
      if (onShowTerminal) onShowTerminal()
      else await openTerminalPanel()
    }
    if (tool === 'tasks') openSubagentPanel()
    setToolsOpen(false)
    onOpenSessionSurface?.()
  }

  const tabs = useMemo(() => [
    { id: 'summary' as const, label: labels.summary },
    { id: 'artifacts' as const, label: `${labels.artifacts}${snapshot?.summary.artifacts ? ` ${snapshot.summary.currentArtifacts}/${snapshot.summary.artifacts}` : ''}` },
    { id: 'evidence' as const, label: `${labels.evidence}${snapshot?.summary.evidence ? ` ${snapshot.summary.evidence}` : ''}` },
    { id: 'timeline' as const, label: labels.timeline }
  ], [labels, snapshot])

  return (
    <article
      aria-label={labels.title}
      className={`studio-result-panel ${standalone ? 'studio-result-panel-standalone' : ''}`}
      data-studio-result-panel
      data-studio-result-session={sessionId ?? ''}
      data-studio-result-state={snapshot?.state ?? (loading ? 'loading' : 'empty')}
    >
      <header className="studio-result-header" data-inline-tabs={inlineTabs || undefined}>
        <div className="studio-result-heading">
          <h2 title={bindingLabel(snapshot, labels)}>{snapshot?.goal?.title || snapshot?.workItems[0]?.title || labels.title}</h2>
        </div>
        {inlineTabs && <PanelTabs idPrefix={tabPrefix} className="studio-result-tabs" label={labels.resultViews}
          tabs={tabs} selected={tab} onSelect={setTab} tabAttribute="data-studio-result-tab" />}
        <div className="studio-result-header-actions">
          {snapshot?.state === 'ready' && (
            <EGButton size="sm" variant="ghost" icon={<Wrench size={15} />} aria-expanded={toolsOpen}
              aria-controls={toolsId} aria-label={labels.quickActions} onClick={() => setToolsOpen(value => !value)}>
              {language === 'en' ? 'Tools' : '工具'}
            </EGButton>
          )}
          <EGButton variant="ghost" size="sm" icon={<EGActionIcon name={loading ? 'loading' : 'refresh'} />}
            aria-label={labels.refresh} title={labels.refresh} disabled={loading || !sessionId}
            onClick={() => void refresh()} data-studio-result-refresh />
          <EGButton variant="ghost" size="sm" icon={<Download size={16} />}
            aria-label={labels.export} title={labels.export} disabled={snapshot?.state !== 'ready' || saving}
            aria-busy={saving} onClick={() => void save()} data-studio-result-export />
        </div>
      </header>
      {snapshot?.state === 'ready' && <div id={toolsId} hidden={!toolsOpen} className="studio-result-tools" role="group" aria-label={labels.quickActions}>
        <ResultToolButton tool="diff" icon="review" label={labels.changes} onClick={() => void openTool('diff')} />
        <ResultToolButton tool="files" icon="files" label={labels.workspaceFiles} onClick={() => void openTool('files')} />
        <ResultToolButton tool="preview" icon="summary" label={labels.preview} onClick={() => void openTool('preview')} />
        <ResultToolButton tool="browser" icon="browser" label={labels.browser} onClick={() => void openTool('browser')} />
        <ResultToolButton tool="terminal" icon="terminal" label={labels.terminal} onClick={() => void openTool('terminal')} />
        <ResultToolButton tool="tasks" icon="subagents" label={labels.tasks} onClick={() => void openTool('tasks')} />
      </div>}
      {error && <div className="studio-result-notice studio-result-notice-error" role="alert">{labels.loadFailed}</div>}
      {saveError && <div className="studio-result-notice studio-result-notice-error" role="alert">{language === 'en' ? 'Export failed: ' : '导出失败：'}{saveError}</div>}
      {saving && <div className="studio-result-notice" role="status">{language === 'en' ? 'Preparing the delivery package…' : '正在准备交付包…'}</div>}
      {message && <div className="studio-result-notice" role="status">{message}</div>}
      {savedResult?.filePath && <div className="studio-result-notice" data-studio-delivery-receipt>
        <code className="preparation-directory">{savedResult.filePath}</code>
        <p>{language === 'en'
          ? `Included files: ${savedResult.includedArtifacts ?? '—'} · Omitted files: ${savedResult.omittedArtifacts ?? '—'} · Audit entries: ${savedResult.auditItems ?? '—'}`
          : `已包含文件：${savedResult.includedArtifacts ?? '—'} · 未包含文件：${savedResult.omittedArtifacts ?? '—'} · 审计记录：${savedResult.auditItems ?? '—'}`}</p>
        <p>{savedResult.acceptanceSummary?.total
          ? language === 'en'
            ? `Acceptance at export: ${savedResult.acceptanceSummary.passed} passed · ${savedResult.acceptanceSummary.waived} waived · ${savedResult.acceptanceSummary.pending + savedResult.acceptanceSummary.verifying} pending review · ${savedResult.acceptanceSummary.failed} failed`
            : `导出时验收：${savedResult.acceptanceSummary.passed} 项通过 · ${savedResult.acceptanceSummary.waived} 项豁免 · ${savedResult.acceptanceSummary.pending + savedResult.acceptanceSummary.verifying} 项待处理 · ${savedResult.acceptanceSummary.failed} 项失败`
          : (language === 'en' ? 'No acceptance decisions were recorded in this export.' : '本次导出没有验收记录。')}</p>
        <p>{language === 'en' ? 'Open DELIVERY.md in the package for acceptance, sources, costs and outstanding work.' : '打开包内 DELIVERY.md 查看验收、来源、费用和待处理事项。'}</p>
      </div>}
      {sessionId && snapshot?.state !== 'unbound' && <StudioResultFileChanges
        sessionId={sessionId} snapshot={snapshot} language={language} onRefresh={refresh} />}
      {sessionId && <TaskEffectRecoveryPanel sessionId={sessionId} onChanged={refresh} />}

      {!sessionId ? (
        <ResultEmpty title={labels.noConversation} detail={labels.noConversationDetail} />
      ) : loading && !snapshot ? (
        <div className="studio-result-loading">{labels.loading}</div>
      ) : snapshot?.state === 'unbound' ? (
        <ResultEmpty title={labels.unbound} detail={labels.unboundDetail} />
      ) : snapshot ? (
        <ReadyResult
          snapshot={snapshot}
          sessionId={sessionId}
          labels={labels}
          tabs={inlineTabs ? undefined : tabs}
          tabPrefix={tabPrefix}
          tab={tab}
          onTab={setTab}
          openTool={openTool}
          acceptanceReview={acceptanceReview}
          language={language}
        />
      ) : error ? (
        <ResultEmpty title={labels.unavailable} detail={labels.tryRefresh} />
      ) : null}
    </article>
  )
}

function useStudioResult(sessionId: string | null, labels: Labels) {
  const [snapshot, setSnapshot] = useState<StudioResultSnapshot>()
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string>()
  const [saveError, setSaveError] = useState<string>()
  const [message, setMessage] = useState<string>()
  const [savedResult, setSavedResult] = useState<StudioResultSaveResult>()
  const saveInFlight = useRef(false)
  const saveRequest = useRef(0)
  const refreshTimer = useRef<number | undefined>()
  const refreshRequest = useRef(0)
  useEffect(() => () => { refreshRequest.current++; saveRequest.current++ }, [])
  const savedLabel = labels.saved
  const refresh = useCallback(async (): Promise<void> => {
    const request = ++refreshRequest.current
    if (!sessionId) {
      setSnapshot(undefined)
      setError(undefined)
      return
    }
    setLoading(true)
    setError(undefined)
    try {
      const snapshot = await window.agentDesk.getStudioResultSnapshot(sessionId)
      if (request === refreshRequest.current) setSnapshot(snapshot)
    } catch (cause) {
      if (request === refreshRequest.current) setError(errorMessage(cause))
    } finally {
      if (request === refreshRequest.current) setLoading(false)
    }
  }, [sessionId])
  useEffect(() => {
    setMessage(undefined)
    void refresh()
  }, [refresh])

  // Repair/retest projections are emitted by the main process after the
  // Session event that started them. Keep the result surface on the same
  // canonical snapshot without refreshing on every streamed token.
  useEffect(() => {
    if (!sessionId) return
    const scheduleRefresh = (): void => {
      if (refreshTimer.current !== undefined) window.clearTimeout(refreshTimer.current)
      refreshTimer.current = window.setTimeout(() => {
        refreshTimer.current = undefined
        void refresh()
      }, 250)
    }
    const unsubscribe = window.agentDesk.onSessionEvent((eventSessionId, event) => {
      if (eventSessionId !== sessionId) return
      if (event.kind === 'turn-result' || event.kind === 'status' || event.kind === 'checkpoint-restore' || event.kind === 'meta') {
        scheduleRefresh()
      }
    })
    return () => {
      unsubscribe()
      if (refreshTimer.current !== undefined) {
        window.clearTimeout(refreshTimer.current)
        refreshTimer.current = undefined
      }
    }
  }, [refresh, sessionId])

  useEffect(() => {
    if (!sessionId || snapshot?.state !== 'ready') return
    const hasActiveWorkflow = snapshot.acceptances.some((acceptance) =>
      acceptance.deliveryScope !== 'historical' &&
      (acceptance.status === 'pending' || acceptance.status === 'verifying' || acceptance.status === 'failed')) ||
      snapshot.workItems.some((item) => !['done', 'failed', 'cancelled'].includes(item.status))
    if (!hasActiveWorkflow) return
    const interval = window.setInterval(() => { void refresh() }, 2500)
    return () => window.clearInterval(interval)
  }, [refresh, sessionId, snapshot])

  const save = useCallback(async (): Promise<void> => {
    if (!sessionId || snapshot?.state !== 'ready' || saveInFlight.current) return
    saveInFlight.current = true
    const request = ++saveRequest.current
    setSaving(true)
    setMessage(undefined)
    setSaveError(undefined)
    setSavedResult(undefined)
    try {
      const result = await window.agentDesk.saveStudioResultSnapshot(sessionId)
      if (request !== saveRequest.current) return
      if (!result.canceled) {
        setSavedResult(result)
        setMessage(savedLabel)
      }
    } catch (cause) {
      if (request === saveRequest.current) setSaveError(errorMessage(cause))
    } finally {
      saveInFlight.current = false
      if (request === saveRequest.current) setSaving(false)
    }
  }, [savedLabel, sessionId, snapshot?.state])
  useEffect(() => {
    const record = readFirstTaskOnboardingRecord()
    if (snapshot && isActiveFirstTaskCandidate(record, sessionId) && isFirstTaskComplete(snapshot, record)) {
      patchFirstTaskOnboardingRecord({ completedAt: Date.now() })
    }
  }, [sessionId, snapshot])
  return { snapshot, loading, saving, error, saveError, message, savedResult, refresh, save }
}

interface ResultAcceptanceReviewState {
  acceptances: WorkflowAcceptanceRecord[]
  evidence: WorkflowEvidenceRecord[]
  refresh: () => Promise<void>
}

function useResultAcceptanceReview(
  snapshot: StudioResultSnapshot | undefined,
  refreshSnapshot: () => Promise<void>
): ResultAcceptanceReviewState {
  const [acceptances, setAcceptances] = useState<WorkflowAcceptanceRecord[]>([])
  const [evidence, setEvidence] = useState<WorkflowEvidenceRecord[]>([])
  const acceptanceIds = snapshot?.acceptances.map((acceptance) => acceptance.id).join('\n') ?? ''
  const projectId = snapshot?.scope.workspaceId
  const refresh = useCallback(async (): Promise<void> => {
    const ids = new Set(acceptanceIds ? acceptanceIds.split('\n') : [])
    if (ids.size === 0 || !projectId) {
      setAcceptances([])
      setEvidence([])
      await refreshSnapshot()
      return
    }
    const [nextAcceptances, nextEvidence] = await Promise.all([
      loadResultAcceptances(projectId, ids),
      loadResultEvidence(projectId)
    ])
    setAcceptances(nextAcceptances)
    setEvidence(nextEvidence)
    await refreshSnapshot()
  }, [acceptanceIds, projectId, refreshSnapshot])
  useEffect(() => { void refresh() }, [refresh])
  return { acceptances, evidence, refresh }
}

async function loadResultAcceptances(
  projectId: string,
  ids: ReadonlySet<string>
): Promise<WorkflowAcceptanceRecord[]> {
  const found = new Map<string, WorkflowAcceptanceRecord>()
  let cursor: string | undefined
  do {
    const selection = await window.agentDesk.listWorkflowLedger({
      projectId,
      limit: 250,
      ...(cursor ? { cursor } : {})
    })
    for (const acceptance of selection.acceptances.items) {
      if (ids.has(acceptance.id)) found.set(acceptance.id, acceptance)
    }
    if (found.size === ids.size || !selection.acceptances.hasMore) break
    cursor = selection.acceptances.nextCursor
  } while (cursor)
  return [...found.values()].sort((left, right) => left.createdAt - right.createdAt || left.id.localeCompare(right.id))
}

async function loadResultEvidence(projectId: string): Promise<WorkflowEvidenceRecord[]> {
  const records: WorkflowEvidenceRecord[] = []
  let cursor: string | undefined
  do {
    const page = await window.agentDesk.queryWorkflowEvidence({
      projectId,
      limit: 500,
      ...(cursor ? { cursor } : {})
    })
    records.push(...page.items)
    cursor = page.nextCursor
  } while (cursor)
  return records
}

function errorMessage(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause)
}

function ReadyResult({
  snapshot,
  sessionId,
  labels,
  tabs,
  tabPrefix,
  tab,
  onTab,
  openTool,
  acceptanceReview,
  language
}: {
  snapshot: StudioResultSnapshot
  labels: Labels
  tabs?: Array<{ id: ResultTab; label: string }>
  tabPrefix: string
  tab: ResultTab
  onTab: (tab: ResultTab) => void
  openTool: OpenResultTool
  acceptanceReview: ResultAcceptanceReviewState
  sessionId: string | null
  language: 'zh' | 'en'
}): React.JSX.Element {
  const verdict = useMemo(() => deriveDeliveryVerdict(snapshot), [snapshot])
  const hasReview = hasCurrentResult(snapshot)
  const [evidenceDrill, setEvidenceDrill] = useState<{
    artifactId: string
    evidenceIds: string[]
    acceptanceIds: string[]
  } | undefined>()
  const [reportedRepairByAcceptanceId, setReportedRepairByAcceptanceId] = useState<Record<string, string>>({})
  const repairByAcceptanceId = useMemo(() => ({
    ...Object.fromEntries(snapshot.acceptances.flatMap((acceptance) =>
      acceptance.repairWorkItemId ? [[acceptance.id, acceptance.repairWorkItemId]] : [])),
    ...reportedRepairByAcceptanceId
  }), [reportedRepairByAcceptanceId, snapshot.acceptances])

  // T07:Artifact → Evidence 下钻:切到 evidence Tab 并高亮/滚动
  const handleDrillEvidence = useCallback((artifact: StudioResultArtifact) => {
    setEvidenceDrill({ artifactId: artifact.id, evidenceIds: artifact.evidenceIds, acceptanceIds: artifact.acceptanceIds })
    onTab('evidence')
  }, [onTab])

  // T06:review 产生 repair 时回填映射,供 failed 行渲染 repair 入口
  const handleRepairReported = useCallback((repair: { acceptanceId: string; workItemId: string }) => {
    setReportedRepairByAcceptanceId((prev) => ({ ...prev, [repair.acceptanceId]: repair.workItemId }))
  }, [])

  // T06:repair 入口跳转(复用 openTool('tasks')/openSubagentPanel 契约,不新增 IPC)
  const handleOpenRepair = useCallback(async (workItemId: string): Promise<void> => {
    const acceptanceId = Object.entries(repairByAcceptanceId)
      .find(([, candidateWorkItemId]) => candidateWorkItemId === workItemId)?.[0]
    const acceptance = acceptanceReview.acceptances.find((candidate) => candidate.id === acceptanceId)
    if (!acceptance) {
      throw new Error(language === 'en'
        ? 'The failed Acceptance is no longer available for this repair.'
        : '当前返工对应的失败验收记录 已不可用。')
    }
    const started = await window.agentDesk.startWorkflowAcceptanceRepair(acceptance.id)
    if (started.workItemId !== workItemId) {
      throw new Error(language === 'en'
        ? 'The repair WorkItem changed while it was starting.'
        : '返工任务在启动时发生了身份变化。')
    }
    await acceptanceReview.refresh()
  }, [acceptanceReview, language, repairByAcceptanceId])

  // T09(P1-1):把 Evidence 关联到 Artifact(复用 createWorkflowEvidence + createWorkflowEvidenceLink, relation=verifies)
  const evidenceProjectId = acceptanceReview.acceptances[0]?.projectId
  const handleAttachEvidence = useCallback(async (artifactId: string, payload: { title: string; summary?: string }): Promise<void> => {
    if (!evidenceProjectId) {
      throw new Error(language === 'en' ? 'Current result lacks Project ownership; cannot attach Evidence' : '当前结果缺少项目归属，无法关联证据')
    }
    const evidenceId = `evidence-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
    await window.agentDesk.createWorkflowEvidence({
      evidenceId,
      projectId: evidenceProjectId,
      ...(snapshot.scope.goalId ? { goalId: snapshot.scope.goalId } : {}),
      ...(snapshot.scope.workItemId ? { workItemId: snapshot.scope.workItemId } : {}),
      artifactId,
      kind: 'observation',
      title: payload.title,
      ...(payload.summary ? { summary: payload.summary } : {}),
      contentDigest: await sha256Rendered(`${payload.title}\n${artifactId}`)
    })
    await window.agentDesk.createWorkflowEvidenceLink({
      id: `link-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
      evidenceId,
      projectId: evidenceProjectId,
      artifactId,
      relation: 'verifies'
    })
    await acceptanceReview.refresh()
  }, [acceptanceReview, evidenceProjectId, language, snapshot.scope])

  return (
    <>
      {/* T03:交付判定横幅(头部下方、Tab 之上),取值仅由 acceptances 派生 */}
      {hasReview && <DeliveryVerdictBanner detail={verdict} language={language} />}
      {tabs && <PanelTabs idPrefix={tabPrefix} className="studio-result-tabs" label={labels.resultViews}
        tabs={tabs} selected={tab} onSelect={onTab} tabAttribute="data-studio-result-tab" />}
      <div className="studio-result-view" role="tabpanel" id={`${tabPrefix}-panel`} aria-labelledby={`${tabPrefix}-tab-${tab}`}>
      {tab === 'summary' && <StudioResultSummary snapshot={snapshot} language={language} verdict={verdict} hasReview={hasReview} />}
      {tab === 'artifacts' && (
        <ArtifactView
          snapshot={snapshot}
          labels={labels}
          language={language}
          evidenceProjectId={evidenceProjectId}
          onAttachEvidence={handleAttachEvidence}
          onDrillEvidence={handleDrillEvidence}
          onOpen={(location) => {
            void openLocation(location, openTool).then(async () => {
              const record = readFirstTaskOnboardingRecord()
              if (!sessionId || record.candidateSessionId !== sessionId) return
              patchFirstTaskOnboardingRecord({ artifactLocationIds: [location.id] })
              const latest = await window.agentDesk.getStudioResultSnapshot(sessionId)
              if (isFirstTaskComplete(latest, readFirstTaskOnboardingRecord())) {
                patchFirstTaskOnboardingRecord({ completedAt: Date.now() })
              }
            })
          }}
        />
      )}
      {tab === 'evidence' && (
        <EvidenceView
          snapshot={snapshot}
          labels={labels}
          language={language}
          acceptanceReview={acceptanceReview}
          verdict={verdict}
          drill={evidenceDrill}
          repairByAcceptanceId={repairByAcceptanceId}
          onRepairReported={handleRepairReported}
          onOpenRepair={handleOpenRepair}
          onOpenSource={(url) => openTool('browser', url)}
        />
      )}
      {tab === 'timeline' && <TimelineView snapshot={snapshot} sessionId={sessionId} labels={labels} />}
      {/* T10(P1-4):跨实体追溯视图,挂在 evidence Tab 之下作为总览 */}
      {tab === 'evidence' && snapshot.artifacts.length > 0 && (
        <TraceabilityView
          snapshot={snapshot}
          language={language}
          onDrill={(kind) => onTab(kind === 'artifact' ? 'artifacts' : 'evidence')}
        />
      )}
      </div>
    </>
  )
}

function ResultToolButton({
  tool,
  icon,
  label,
  onClick
}: {
  tool: ResultTool
  icon: 'review' | 'files' | 'summary' | 'browser' | 'terminal' | 'subagents'
  label: string
  onClick: () => void
}): React.JSX.Element {
  return (
    <EGButton size="sm" variant="ghost" icon={<HeaderIcon name={icon} />} aria-label={label}
      title={label} onClick={onClick} data-studio-result-tool={tool}>{label}</EGButton>
  )
}

function ResultEmpty({ title, detail }: { title: string; detail: string }): React.JSX.Element {
  return (
    <div className="studio-result-empty">
      <HeaderIcon name="summary" />
      <strong>{title}</strong>
      <span>{detail}</span>
    </div>
  )
}

function ArtifactView({
  snapshot,
  labels,
  language,
  evidenceProjectId,
  onAttachEvidence,
  onDrillEvidence,
  onOpen
}: ResultViewProps & {
  language: 'zh' | 'en'
  evidenceProjectId?: string
  onAttachEvidence?: (artifactId: string, payload: { title: string; summary?: string }) => Promise<void>
  onDrillEvidence: (artifact: StudioResultArtifact) => void
  onOpen: (location: StudioResultArtifactLocation) => void
}): React.JSX.Element {
  const currentArtifacts = snapshot.artifacts.filter((artifact) => artifact.deliveryScope === 'current')
  const historicalArtifacts = snapshot.artifacts.filter((artifact) => artifact.deliveryScope === 'historical')
  return (
    <div className="studio-result-content" data-studio-result-view="artifacts">
      <OfficeArtifactRevision snapshot={snapshot} />
      {snapshot.artifacts.length === 0 ? <div className="studio-result-muted studio-result-list-empty">{labels.noArtifacts}</div> : (
        <>
          {currentArtifacts.length > 0 && <section className="studio-result-section studio-result-current-artifacts" data-studio-result-current-artifacts>
            <h3>{language === 'en' ? 'Current deliverables' : '当前交付版本'}</h3>
            <div className="studio-result-artifact-list">
              {currentArtifacts.map((artifact) => (
                <ArtifactRow
                  key={artifact.id}
                  artifact={artifact}
                  labels={labels}
                  language={language}
                  evidenceProjectId={evidenceProjectId}
                  onAttachEvidence={onAttachEvidence}
                  onDrillEvidence={onDrillEvidence}
                  onOpen={onOpen}
                />
              ))}
            </div>
          </section>}
          {historicalArtifacts.length > 0 && (
            <section className="studio-result-section studio-result-historical-artifacts" data-studio-result-historical-artifacts>
              <h3>{language === 'en' ? 'Historical versions' : '历史版本'}</h3>
              <div className="studio-result-artifact-list">
                {historicalArtifacts.map((artifact) => (
                  <ArtifactRow
                    key={artifact.id}
                    artifact={artifact}
                    labels={labels}
                    language={language}
                    evidenceProjectId={evidenceProjectId}
                    onAttachEvidence={onAttachEvidence}
                    onDrillEvidence={onDrillEvidence}
                    onOpen={onOpen}
                  />
                ))}
              </div>
            </section>
          )}
        </>
      )}
    </div>
  )
}

function ArtifactRow({
  artifact,
  labels,
  language,
  evidenceProjectId,
  onAttachEvidence,
  onDrillEvidence,
  onOpen
}: {
  artifact: StudioResultArtifact
  labels: Labels
  language: 'zh' | 'en'
  evidenceProjectId?: string
  onAttachEvidence?: (artifactId: string, payload: { title: string; summary?: string }) => Promise<void>
  onDrillEvidence: (artifact: StudioResultArtifact) => void
  onOpen: (location: StudioResultArtifactLocation) => void
}): React.JSX.Element {
  const [attachOpen, setAttachOpen] = useState(false)
  const [attachTitle, setAttachTitle] = useState('')
  const [attachSummary, setAttachSummary] = useState('')
  const [attachBusy, setAttachBusy] = useState(false)
  const [attachError, setAttachError] = useState('')
  const verification = artifactVerificationStatus(artifact, language)

  const submitAttach = async (event: React.FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault()
    if (!onAttachEvidence) return
    const title = attachTitle.trim()
    if (!title) {
      setAttachError(language === 'en' ? 'Evidence title is required' : '证据标题不能为空')
      return
    }
    setAttachBusy(true)
    setAttachError('')
    try {
      await onAttachEvidence(artifact.id, { title, summary: attachSummary.trim() || undefined })
      setAttachTitle('')
      setAttachSummary('')
      setAttachOpen(false)
    } catch (cause) {
      setAttachError(errorMessage(cause))
    } finally {
      setAttachBusy(false)
    }
  }

  return (
    <section
      className={`studio-result-artifact studio-result-artifact-${artifact.deliveryScope}`}
      data-studio-result-artifact={artifact.id}
      data-studio-result-artifact-scope={artifact.deliveryScope}
    >
      <div className="studio-result-row-head">
        <div>
          <div className="studio-result-artifact-badges">
            <span className="studio-result-artifact-category">{artifactCategoryLabel(artifact, language)}</span>
            <span className={`studio-result-status status-${verification.tone}`}>{verification.label}</span>
          </div>
          <h3>{artifact.title}</h3>
          <span>
            {artifact.kind} · v{artifact.version}
            {' · '}
            {artifact.deliveryScope === 'current'
              ? (language === 'en' ? 'current deliverable' : '当前可交付版本')
              : (language === 'en' ? 'superseded historical version' : '已被替代的历史版本')}
          </span>
        </div>
        <code>{shortDigest(artifact.digest)}</code>
      </div>
      {artifact.deliveryScope === 'historical' && artifact.currentArtifactIds.length > 0 && (
        <div className="studio-result-artifact-successor">
          {language === 'en' ? 'Replaced by' : '已由当前版本替代'}: {artifact.currentArtifactIds.map(shortId).join(', ')}
        </div>
      )}
      <div className="studio-result-location-list">
        {artifact.locations.length === 0 ? <span className="studio-result-muted">{labels.noLocation}</span> : artifact.locations.map((location) => (
          <div key={location.id} className="studio-result-location">
            <span className={`studio-result-status status-${statusTone(location.availability)}`}>{resultStatusLabel(location.availability, language)}</span>
            <span className="studio-result-location-value" title={location.path ?? location.uri}>{location.path ?? location.uri ?? location.kind}</span>
            {location.availability === 'available' && (location.path || location.uri) && (
              <EGButton variant="secondary" size="sm" onClick={() => onOpen(location)}>{labels.open}</EGButton>
            )}
          </div>
        ))}
      </div>
      {/* T07:Artifact → Evidence 可追溯;展示 evidence/acceptance 计数与验证状态 + 下钻 */}
      <div className="studio-result-artifact-evidence" data-studio-result-artifact-evidence={artifact.id}>
        <span>
          {language === 'en' ? 'Evidence' : '证据'} {artifact.evidenceIds.length}
          {' · '}
          {language === 'en' ? 'Acceptance' : '验收'} {artifact.acceptanceIds.length}
        </span>
        <EGButton size="sm" variant="secondary" data-artifact-drill onClick={() => onDrillEvidence(artifact)}>
          {language === 'en' ? 'View evidence' : '查看证据'}
        </EGButton>
        {onAttachEvidence && evidenceProjectId && (
          <EGButton size="sm" variant="secondary" aria-expanded={attachOpen} data-artifact-attach onClick={() => setAttachOpen((v) => !v)}>
            {language === 'en' ? 'Attach Evidence' : '关联证据'}
          </EGButton>
        )}
      </div>
      {/* T09(P1-1):把 Evidence 关联到 Artifact 的内联表单,relation 默认 verifies */}
      {attachOpen && onAttachEvidence && (
        <form className="studio-result-artifact-attach" onSubmit={submitAttach}>
          <label className="field-label">
            {language === 'en' ? 'Evidence title' : '证据标题'}
            <EGInput
              value={attachTitle}
              onChange={(event) => setAttachTitle(event.target.value)}
              disabled={attachBusy}
              required
              data-artifact-attach-title
            />
          </label>
          <label className="field-label">
            {language === 'en' ? 'Summary (optional)' : '摘要（可选）'}
            <EGTextarea
              value={attachSummary}
              onChange={(event) => setAttachSummary(event.target.value)}
              disabled={attachBusy}
              rows={2}
              data-artifact-attach-summary
            />
          </label>
          <EGButton type="submit" variant="primary" size="sm" disabled={attachBusy} data-artifact-attach-save>
            {attachBusy ? (language === 'en' ? 'Saving…' : '保存中…') : (language === 'en' ? 'Save Evidence' : '保存证据')}
          </EGButton>
          {attachError && <div className="notice notice-error" role="alert">{attachError}</div>}
        </form>
      )}
    </section>
  )
}

function EvidenceView({
  snapshot,
  labels,
  language,
  acceptanceReview,
  verdict,
  drill,
  repairByAcceptanceId,
  onRepairReported,
  onOpenRepair,
  onOpenSource
}: ResultViewProps & {
  language: 'zh' | 'en'
  acceptanceReview: ResultAcceptanceReviewState
  verdict: DeliveryVerdictDetail
  drill?: { artifactId: string; evidenceIds: string[]; acceptanceIds: string[] }
  repairByAcceptanceId: Record<string, string>
  onRepairReported: (repair: { acceptanceId: string; workItemId: string }) => void
  onOpenRepair: (workItemId: string) => Promise<void> | void
  onOpenSource: (url: string) => Promise<void>
}): React.JSX.Element {
  const drillEvidenceSet = useMemo(() => new Set(drill?.evidenceIds ?? []), [drill])
  const drillAcceptanceSet = useMemo(() => new Set(drill?.acceptanceIds ?? []), [drill])
  const [highlightId, setHighlightId] = useState<string | undefined>()
  const acceptanceScope = useMemo(() => new Map(
    snapshot.acceptances.map((acceptance) => [acceptance.id, acceptance.deliveryScope])
  ), [snapshot.acceptances])
  useEffect(() => {
    if (!drill) return
    const target = drill.evidenceIds[0] ?? drill.acceptanceIds[0]
    if (!target) return
    const el = document.querySelector(
      `[data-studio-result-evidence="${target}"],[data-studio-result-acceptance="${target}"],[data-acceptance-review="${target}"]`
    )
    if (el) (el as HTMLElement).scrollIntoView({ block: 'center' })
    setHighlightId(target)
    const timer = window.setTimeout(() => setHighlightId(undefined), 2200)
    return () => window.clearTimeout(timer)
  }, [drill])

  const drillHighlight = (id: string, drilled: boolean): React.CSSProperties | undefined =>
    drilled ? { background: highlightId === id ? 'rgba(59,130,246,0.18)' : 'rgba(59,130,246,0.08)', borderRadius: 4, padding: '2px 4px' } : undefined

  if (!snapshot.acceptances.length && !snapshot.tests.length && !snapshot.evidence.length) {
    return <div className="studio-result-content" data-studio-result-view="evidence">
      <p className="studio-result-muted">{language === 'en' ? 'No evidence, acceptance or test records yet.' : '暂无证据、验收或测试记录。'}</p>
    </div>
  }

  return (
    <div className="studio-result-content" data-studio-result-view="evidence">
      <section className="studio-result-section">
        <h3>{labels.acceptance}</h3>
        {/* T05:Acceptance 聚合条(pending/verifying/passed/failed/waived 计数) */}
        {snapshot.acceptances.length > 0 && <AcceptanceSummary detail={verdict} language={language} />}
        {snapshot.acceptances.length === 0 ? <div className="studio-result-muted">{labels.noAcceptance}</div> : acceptanceReview.acceptances.length > 0 ? acceptanceReview.acceptances.map((acceptance) => (
          acceptanceScope.get(acceptance.id) === 'historical' ? (
            <HistoricalAcceptanceRow key={acceptance.id} id={acceptance.id} status={acceptance.status} language={language} />
          ) : (
            <WorkflowAcceptanceRow
              key={acceptance.id}
              acceptance={acceptance}
              evidence={acceptanceReview.evidence}
              onRefresh={acceptanceReview.refresh}
              repairWorkItemId={repairByAcceptanceId[acceptance.id]}
              onOpenRepair={onOpenRepair}
              onRepairReported={onRepairReported}
            />
          )
        )) : snapshot.acceptances.map((acceptance) => (
          <div
            key={acceptance.id}
            className="studio-result-evidence-row"
            data-studio-result-acceptance={acceptance.id}
            style={drillHighlight(acceptance.id, drillAcceptanceSet.has(acceptance.id))}
          >
            <span className={`studio-result-status status-${statusTone(acceptance.status)}`}>{resultStatusLabel(acceptance.status, language)}</span>
            <strong>{acceptance.criteria.length} {labels.criteria}</strong>
            {acceptance.criteria.length > 0 && <span>{acceptance.coveredCriteria}/{acceptance.criteria.length} {labels.covered}</span>}
            {acceptance.deliveryScope === 'historical' && (
              <span>{language === 'en' ? 'historical superseded version' : '已被新版本取代的历史记录'}</span>
            )}
          </div>
        ))}
      </section>
      <section className="studio-result-section">
        <h3>{labels.evidence}</h3>
        {snapshot.evidence.length === 0 ? <div className="studio-result-muted">{labels.noEvidence}</div> : snapshot.evidence.map((evidence) => (
          <div
            key={`${evidence.origin}:${evidence.id}`}
            className="studio-result-evidence-row"
            data-studio-result-evidence={evidence.id}
            style={drillHighlight(evidence.id, drillEvidenceSet.has(evidence.id))}
          >
            <span>{evidence.kind ?? evidence.origin}</span>
            <strong>{evidence.title}</strong>
            <code>{shortDigest(evidence.contentDigest)}</code>
            <ResearchSourceDetails evidence={evidence} language={language} onOpen={onOpenSource} />
          </div>
        ))}
      </section>
      <section className="studio-result-section">
        <h3>{labels.tests}</h3>
        {snapshot.tests.length === 0 ? <div className="studio-result-muted">{labels.noTests}</div> : snapshot.tests.map((test) => (
          <div key={test.id} className="studio-result-evidence-row" data-studio-result-test={test.id}>
            <span className={`studio-result-status status-${statusTone(test.status)}`}>{resultStatusLabel(test.status, language)}</span>
            <strong>{test.title}</strong>
            <code>{shortDigest(test.digest)}</code>
          </div>
        ))}
      </section>
    </div>
  )
}

function HistoricalAcceptanceRow({
  id,
  status,
  language
}: {
  id: string
  status: string
  language: 'zh' | 'en'
}): React.JSX.Element {
  return (
    <div className="studio-result-evidence-row" data-studio-result-acceptance={id}>
      <span className={`studio-result-status status-${statusTone(status)}`}>{resultStatusLabel(status, language)}</span>
      <strong>{id}</strong>
      <span>{language === 'en' ? 'Historical superseded Artifact version' : '已被新版产物取代，不阻塞当前交付'}</span>
    </div>
  )
}

function TimelineView({
  snapshot,
  sessionId,
  labels
}: ResultViewProps & { sessionId: string | null }): React.JSX.Element {
  const [runId, setRunId] = useState('')
  const [page, setPage] = useState<StudioAuditTimelinePage>()
  const [items, setItems] = useState<StudioAuditTimelineItem[]>([])
  const [loading, setLoading] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [failed, setFailed] = useState(false)
  const requestRef = useRef(0)

  useEffect(() => {
    if (runId && !snapshot.runs.some((run) => run.id === runId)) setRunId('')
  }, [runId, snapshot.runs])

  useEffect(() => {
    if (!sessionId) return
    const request = ++requestRef.current
    setLoading(true)
    setFailed(false)
    setPage(undefined)
    setItems([])
    void window.agentDesk.queryStudioAuditTimeline(sessionId, {
      limit: 25,
      ...(runId ? { runId } : {})
    }).then((next) => {
      if (requestRef.current !== request) return
      setPage(next)
      setItems(next.items)
    }).catch(() => {
      if (requestRef.current === request) setFailed(true)
    }).finally(() => {
      if (requestRef.current === request) setLoading(false)
    })
    return () => {
      if (requestRef.current === request) requestRef.current += 1
    }
  }, [runId, sessionId, snapshot.verification.aggregateDigest])

  const loadMore = async (): Promise<void> => {
    if (!sessionId || page?.state !== 'ready' || !page.nextCursor || loadingMore) return
    const request = requestRef.current
    setLoadingMore(true)
    setFailed(false)
    try {
      const next = await window.agentDesk.queryStudioAuditTimeline(sessionId, {
        limit: 25,
        cursor: page.nextCursor,
        ...(runId ? { runId } : {})
      })
      if (requestRef.current !== request) return
      setPage(next)
      if (next.state !== 'ready') {
        setItems([])
        return
      }
      setItems((current) => {
        const ids = new Set(current.map((item) => item.id))
        return [...current, ...next.items.filter((item) => !ids.has(item.id))]
      })
    } catch {
      if (requestRef.current === request) setFailed(true)
    } finally {
      if (requestRef.current === request) setLoadingMore(false)
    }
  }

  const integrityMessage = page?.state === 'integrity_error'
    ? page.errorCode === 'PROJECT_INTEGRITY'
      ? labels.projectAuditIntegrityError
      : labels.modelAttemptAuditIntegrityError
    : undefined

  return (
    <div
      className="studio-result-content studio-result-audit"
      data-studio-result-view="timeline"
      data-studio-audit-state={failed ? 'failed' : page?.state ?? (loading ? 'loading' : 'empty')}
    >
      <div className="studio-result-audit-toolbar">
        <label htmlFor="studio-result-audit-run">{labels.filterRun}</label>
        <EGSelect
          id="studio-result-audit-run" value={runId} disabled={loading || loadingMore}
          options={[{ value: '', label: labels.allRuns }, ...snapshot.runs.map(run => ({
            value: run.id, label: `${shortId(run.id)} · ${resultStatusLabel(run.status, labels.language)}`
          }))]}
          onChange={setRunId} data-studio-audit-run-filter
        />
        {page?.state === 'ready' && page.total > 0 && (
          <span className="studio-result-audit-count" data-studio-audit-total={page.total}>
            {items.length}/{page.total}
          </span>
        )}
      </div>

      {failed && <div className="studio-result-audit-alert" role="alert" data-studio-audit-error>{labels.auditLoadFailed}</div>}
      {integrityMessage && (
        <div className="studio-result-audit-alert" role="alert" data-studio-audit-integrity-state={page?.errorCode}>
          {integrityMessage}
        </div>
      )}
      {page?.state === 'ready' && page.integrity.missingReferences > 0 && (
        <div className="studio-result-audit-alert" role="status" data-studio-audit-missing-count={page.integrity.missingReferences}>
          {labels.missingReferences.replace('{count}', String(page.integrity.missingReferences))}
        </div>
      )}

      {loading ? <div className="studio-result-muted studio-result-list-empty">{labels.auditLoading}</div> :
        page?.state === 'unbound' ? <div className="studio-result-muted studio-result-list-empty">{labels.auditUnbound}</div> :
          page?.state === 'integrity_error' ? null :
            items.length === 0 ? <div className="studio-result-muted studio-result-list-empty">{labels.noTimeline}</div> : (
              <div className="studio-result-audit-list">
                {items.map((item) => <AuditTimelineRow key={item.id} item={item} labels={labels} />)}
              </div>
            )}

      {page?.state === 'ready' && page.hasMore && (
        <div className="studio-result-audit-more">
          <EGButton variant="secondary" size="sm" disabled={loadingMore} onClick={() => void loadMore()} data-studio-audit-load-more>
            {loadingMore ? labels.auditLoading : labels.loadMore}
          </EGButton>
        </div>
      )}
    </div>
  )
}

function auditPermissionText(outcome: NonNullable<StudioAuditTimelineItem['permissionOutcome']>, language: 'zh' | 'en'): string {
  const zh = language === 'zh'
  const reasons = {
    'user-denied': zh ? '用户拒绝' : 'Declined by user',
    policy: zh ? '策略阻止' : 'Blocked by policy',
    'authorization-lost': zh ? '授权已失效' : 'Authorization expired or changed',
    'runtime-interrupted': zh ? '执行中断' : 'Interrupted',
    unknown: zh ? '未获授权，原因未知' : 'Authorization unavailable, reason unknown'
  }
  const choice = outcome.userDecision === 'allow' ? (zh ? '用户同意' : 'Approved by user') : undefined
  const result = outcome.reasonKind ? reasons[outcome.reasonKind]
    : outcome.finalDecision !== 'allowed' ? (zh ? '未获授权' : 'Not authorized')
    : choice ? undefined : (zh ? '权限检查通过' : 'Permission check passed')
  return [choice, result].filter(Boolean).join(' · ')
}

function AuditTimelineRow({ item, labels }: { item: StudioAuditTimelineItem; labels: Labels }): React.JSX.Element {
  return (
    <article
      className={`studio-result-audit-row category-${item.category} integrity-${item.integrity}`}
      data-studio-audit-item={item.id}
      data-studio-audit-category={item.category}
      data-studio-audit-integrity={item.integrity}
      data-studio-audit-run={item.runId}
    >
      <div className="studio-result-audit-head">
        <time dateTime={new Date(item.occurredAt).toISOString()}>{formatTime(item.occurredAt)}</time>
        <span className={`studio-result-status status-${statusTone(item.status)}`}>{resultStatusLabel(item.status, labels.language)}</span>
        <strong>{item.action}</strong>
        <span
          className="studio-result-audit-actor"
          title={labels.actor}
          data-studio-audit-actor={item.actor.kind}
          data-studio-audit-role={item.actor.role}
        >
          {item.actor.label}{item.actor.role ? ` · ${item.actor.role}` : ''}
        </span>
      </div>
      <div className="studio-result-audit-meta">
        {item.runId && <code title={labels.run}>Run {shortId(item.runId)}</code>}
        {item.providerId && <span title={labels.provider} data-studio-audit-provider={item.providerId}>{item.providerId}</span>}
        {item.model && <span title={labels.model} data-studio-audit-model={item.model}>{item.model}</span>}
        {item.protocol && <span title={labels.protocol} data-studio-audit-protocol={item.protocol}>{item.protocol}</span>}
        {item.adapterVersion && <span title={labels.adapter} data-studio-audit-adapter={item.adapterVersion}>{item.adapterVersion}</span>}
        {item.category === 'model_attempt' && (item.executorReceipt ? <>
          <span title={labels.executor} data-studio-audit-executor={item.executorReceipt.executorId} data-studio-audit-executor-state="recorded">
            {labels.executor}: {item.executorReceipt.executorId}
          </span>
          <span title={labels.executorVersion} data-studio-audit-executor-version={item.executorReceipt.executorVersion}>
            {labels.executorVersion}: {item.executorReceipt.executorVersion}
          </span>
          <span title={labels.engineKind} data-studio-audit-executor-engine={item.executorReceipt.engineKind}>
            {labels.engineKind}: {item.executorReceipt.engineKind}
          </span>
          <span title={labels.executorComponent} data-studio-audit-executor-component={item.executorReceipt.component}>
            {labels.executorComponent}: {item.executorReceipt.component}
          </span>
        </> : <span title={labels.executorMissing} data-studio-audit-executor-state="unknown">
          {labels.executor}: {labels.unknown}
        </span>)}
        {item.executionDomain && <span title={labels.executionDomain} data-studio-audit-domain={item.executionDomain}>{item.executionDomain}</span>}
        {item.keyLabel && <code title={labels.keyLabel} data-studio-audit-key-label={item.keyLabel}>{item.keyLabel}</code>}
        {item.toolName && <span title={labels.tool} data-studio-audit-tool={item.toolName}>{item.toolName}</span>}
        {item.targetKind && <span title={labels.effectTarget} data-studio-audit-target={item.targetKind}>{item.targetKind}</span>}
        {item.evidenceId && <code title={labels.evidence}>Evidence {shortId(item.evidenceId)}</code>}
        {item.acceptanceId && <code title={labels.acceptance}>Acceptance {shortId(item.acceptanceId)}</code>}
        {item.entityId && <code title={item.entityType}>{item.entityType ?? 'entity'} {shortId(item.entityId)}</code>}
        {item.costUsd !== undefined && <span title={labels.recordedCost} data-studio-audit-cost={item.costUsd}>${formatCost(item.costUsd)}{item.costCoverage === 'partial' ? ` (${labels.partialCost})` : ''}</span>}
        {item.resultDigest && <code title={labels.resultDigest} data-studio-audit-digest={item.resultDigest}>{shortDigest(item.resultDigest)}</code>}
      </div>
      {item.reason && <p className="studio-result-audit-reason" data-studio-audit-reason>{item.reason}</p>}
      {item.permissionOutcome && <p className="studio-result-audit-reason" data-studio-audit-permission={item.permissionOutcome.finalDecision}>
        {auditPermissionText(item.permissionOutcome, labels.language)}
      </p>}
      {item.permissionOutcome?.auditWriteFailed && <p className="studio-result-audit-reason" role="status">
        {labels.language === 'zh' ? '权限审计写入失败，请核对操作记录。' : 'Permission audit write failed. Review the operation record.'}
      </p>}
      {(item.requestId || item.effectId || item.approvalResolvedEventId || item.toolUseId) && <details>
        <DisclosureSummary>{labels.operationReferences}</DisclosureSummary>
        {item.toolUseId && <p>{labels.tool} <code>{item.toolUseId}</code></p>}
        {item.requestId && <p>{labels.request}: <code>{item.requestId}</code></p>}
        {item.effectId && <p>{labels.effect}: <code>{item.effectId}</code></p>}
        {item.approvalResolvedEventId && <p>{labels.permissionDecision}: <code>{item.approvalResolvedEventId}</code></p>}
      </details>}
    </article>
  )
}

async function openLocation(
  location: StudioResultArtifactLocation,
  openTool: (tool: 'diff' | 'files' | 'preview' | 'browser', value?: string) => Promise<void>
): Promise<void> {
  if (location.uri && ['url', 'external'].includes(location.kind)) return openTool('browser', location.uri)
  if (location.kind === 'git') return openTool('diff')
  if (location.path) return openTool('preview', location.path)
  return openTool('files')
}

function bindingLabel(snapshot: StudioResultSnapshot | undefined, labels: Labels): string {
  if (!snapshot) return labels.resultPending
  if (snapshot.state === 'unbound') return labels.conversation
  return [...new Set([snapshot.workspace?.name, snapshot.goal?.title, snapshot.workItems[0]?.title].filter(Boolean))].join(' / ')
}

function statusTone(status: string): 'good' | 'warn' | 'bad' | 'neutral' {
  if (['done', 'completed', 'passed', 'available', 'recorded'].includes(status)) return 'good'
  if (['failed', 'blocked', 'deleted', 'unavailable', 'waiting_reconciliation'].includes(status)) return 'bad'
  if (['waiting_approval', 'pending', 'verifying', 'waived', 'partial'].includes(status)) return 'warn'
  return 'neutral'
}

function shortDigest(value: string | undefined): string {
  if (!value) return '—'
  const normalized = value.replace(/^sha256:/, '')
  return `sha256:${normalized.slice(0, 12)}`
}

function shortId(value: string): string {
  return value.length > 12 ? value.slice(0, 12) : value
}

function formatCost(value: number): string {
  return value.toFixed(6).replace(/\.?0+$/, '') || '0'
}

async function sha256Rendered(value: string): Promise<string> {
  const bytes = new TextEncoder().encode(value)
  const result = await crypto.subtle.digest('SHA-256', bytes)
  return [...new Uint8Array(result)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

function formatTime(value: number): string {
  return new Intl.DateTimeFormat(undefined, { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).format(value)
}

interface ResultViewProps {
  snapshot: StudioResultSnapshot
  labels: Labels
}

interface Labels {
  language: 'zh' | 'en'
  title: string; refresh: string; export: string; saved: string; loading: string; loadFailed: string
  noConversation: string; noConversationDetail: string; unbound: string; unboundDetail: string
  unavailable: string; tryRefresh: string; resultViews: string; quickActions: string
  summary: string; artifacts: string; evidence: string; timeline: string; changes: string
  workspaceFiles: string; preview: string; browser: string; terminal: string; tasks: string; acceptance: string
  tests: string; unknown: string; noArtifacts: string; noLocation: string; open: string; criteria: string
  covered: string; noAcceptance: string; noEvidence: string; noTests: string; noTimeline: string
  resultPending: string; conversation: string; filterRun: string; allRuns: string; loadMore: string
  auditLoading: string; auditLoadFailed: string; auditUnbound: string; projectAuditIntegrityError: string
  modelAttemptAuditIntegrityError: string; missingReferences: string; actor: string; run: string
  provider: string; model: string; protocol: string; keyLabel: string; tool: string
  adapter: string; executionDomain: string; recordedCost: string; partialCost: string
  executor: string; executorVersion: string; engineKind: string; executorComponent: string; executorMissing: string
  operationReferences: string; request: string; effect: string; permissionDecision: string
  effectTarget: string; resultDigest: string
}

const ZH: Labels = {
  language: 'zh',
  title: '结果', refresh: '刷新结果', export: '导出可移植交付包', saved: '可移植交付包已导出', loading: '正在校验结果…', loadFailed: '结果校验失败',
  noConversation: '没有当前对话', noConversationDetail: '选择一个对话后查看结果。', unbound: '当前是对话分组',
  unboundDetail: '该对话尚未关联项目、目标或任务。', unavailable: '结果暂不可用', tryRefresh: '刷新后重试。',
  resultViews: '结果视图', quickActions: '结果工具', summary: '摘要', artifacts: '产物', evidence: '证据', timeline: '时间线',
  changes: '变更', workspaceFiles: '文件', preview: '预览', browser: '浏览器', terminal: '终端', tasks: '任务', acceptance: '验收', tests: '测试',
  unknown: '未知',
  noArtifacts: '暂无产物。', noLocation: '没有可用位置', open: '打开', criteria: '项标准', covered: '已覆盖',
  noAcceptance: '没有验收记录', noEvidence: '暂无证据。', noTests: '没有测试证据', noTimeline: '没有审计事件',
  resultPending: '等待结果', conversation: '对话', filterRun: '运行筛选', allRuns: '全部运行', loadMore: '加载更多',
  auditLoading: '正在校验审计记录…', auditLoadFailed: '审计记录加载失败，请重新打开时间线。', auditUnbound: '当前对话没有可审计的项目归属。',
  projectAuditIntegrityError: '项目审计账本完整性校验失败。', modelAttemptAuditIntegrityError: '模型调用账本完整性校验失败。',
  missingReferences: '发现 {count} 条缺失引用', actor: '执行者', run: '运行', provider: 'Provider', model: '模型', protocol: '协议',
  keyLabel: 'Key 标签', tool: '工具', effectTarget: 'Effect 目标类型', resultDigest: '结果摘要',
  adapter: '适配器版本', executionDomain: '执行域', recordedCost: '已记录费用，可能包含估算', partialCost: '部分记录',
  executor: '已记录执行器', executorVersion: '执行器版本', engineKind: '引擎', executorComponent: '运行组件',
  executorMissing: '该模型调用没有保存执行器记录。',
  operationReferences: '查看操作关联', request: '请求', effect: '操作记录', permissionDecision: '权限决定记录'
}

const EN: Labels = {
  language: 'en',
  title: 'Results', refresh: 'Refresh results', export: 'Export portable delivery package', saved: 'Portable delivery package exported', loading: 'Verifying results…', loadFailed: 'Result verification failed',
  noConversation: 'No active conversation', noConversationDetail: 'Select a conversation to inspect its results.', unbound: 'Conversation group',
  unboundDetail: 'This conversation is not bound to a canonical Project, Goal, or WorkItem.', unavailable: 'Results unavailable', tryRefresh: 'Refresh to try again.',
  resultViews: 'Result views', quickActions: 'Result tools', summary: 'Summary', artifacts: 'Artifacts', evidence: 'Evidence', timeline: 'Timeline',
  changes: 'Changes', workspaceFiles: 'Files', preview: 'Preview', browser: 'Browser', terminal: 'Terminal', tasks: 'Tasks', acceptance: 'Acceptance', tests: 'Tests',
  unknown: 'Unknown',
  noArtifacts: 'No artifacts yet.', noLocation: 'No available location', open: 'Open', criteria: 'criteria', covered: 'covered',
  noAcceptance: 'No acceptance records', noEvidence: 'No evidence yet.', noTests: 'No test evidence', noTimeline: 'No audit events',
  resultPending: 'Results pending', conversation: 'Conversation', filterRun: 'Run filter', allRuns: 'All Runs', loadMore: 'Load more',
  auditLoading: 'Verifying audit records…', auditLoadFailed: 'Audit records failed to load. Reopen the timeline to retry.',
  auditUnbound: 'This conversation has no auditable Project ownership.', projectAuditIntegrityError: 'Project audit ledger integrity verification failed.',
  modelAttemptAuditIntegrityError: 'Model attempt ledger integrity verification failed.', missingReferences: '{count} missing references found',
  actor: 'Actor', run: 'Run', provider: 'Provider', model: 'Model', protocol: 'Protocol', keyLabel: 'Key label', tool: 'Tool',
  adapter: 'Adapter version', executionDomain: 'Execution domain', recordedCost: 'Recorded cost; may include estimates', partialCost: 'partial records',
  executor: 'Recorded executor', executorVersion: 'Executor version', engineKind: 'Engine', executorComponent: 'Runtime component',
  executorMissing: 'No executor record was saved for this model call.',
  operationReferences: 'Operation references', request: 'Request', effect: 'Effect', permissionDecision: 'Permission decision record',
  effectTarget: 'Effect target kind', resultDigest: 'Result digest'
}
