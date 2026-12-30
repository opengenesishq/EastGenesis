import { DisclosureSummary } from '../DisclosureSummary'
import type { StudioResultIssue, StudioResultSnapshot } from '../../../../shared/studio-result-types'
import type { DeliveryVerdictDetail } from '../../store/delivery-verdict'

type Language = 'zh' | 'en'
const statuses: Record<string, string> = {
  draft: '草稿', planned: '已计划', backlog: '待安排', ready: '就绪', running: '进行中',
  waiting_approval: '待审批', blocked: '受阻', verifying: '核验中', done: '已完成', completed: '已完成',
  failed: '失败', cancelled: '已取消', archived: '已归档', queued: '排队中', planning: '规划中',
  executing: '执行中', waiting_reconciliation: '待核对', recovering: '恢复中', passed: '已通过',
  pending: '待验收', waived: '已豁免', recorded: '已记录', available: '可用', unavailable: '不可用',
  deleted: '已删除', unknown: '未知', partial: '部分记录'
}

export function resultStatusLabel(status: string, language: Language): string {
  if (language === 'zh' && Object.hasOwn(statuses, status)) return statuses[status]
  return status.replaceAll('_', ' ').replace(/^./, letter => letter.toUpperCase())
}

interface Props {
  snapshot: StudioResultSnapshot
  language: Language
  verdict: DeliveryVerdictDetail
  hasReview: boolean
}

export function StudioResultSummary({ snapshot, language, verdict, hasReview }: Props): React.JSX.Element {
  const en = language === 'en'
  const { summary, goal, workItems } = snapshot
  const title = goal?.title || workItems[0]?.title
  // A routine open-item row repeats the work item in the same snapshot.
  // Never collapse approvals, failures, disputed actions or other warning rows.
  const workById = new Map(workItems.map(item => [item.id, item]))
  const openItems = snapshot.openItems.filter(issue => {
    const item = workById.get(issue.refId)
    return !(issue.severity === 'info' && issue.refType === 'work_item' &&
      item && item.status === issue.status && item.title === issue.title)
  })
  const backgroundRisk = (issue: StudioResultIssue): boolean =>
    issue.refType === 'goal' && issue.refId === goal?.id && goal?.riskLevel === 'medium' &&
    issue.severity !== 'critical' && issue.title === 'Goal 风险级别：medium'
  const counts = [
    [en ? 'Ready to deliver' : '可交付', summary.currentArtifacts && `${summary.readyArtifacts}/${summary.currentArtifacts}`],
    [en ? 'Needs attention' : '需处理产物', summary.attentionArtifacts],
    [en ? 'Accepted' : '验收通过', summary.acceptances && `${summary.passedAcceptances}/${summary.acceptances}`],
    [en ? 'Tests' : '测试', summary.tests]
  ].filter(([, value]) => value)
  return (
    <div className="studio-result-content" data-studio-result-view="summary">
      {!hasReview && (
        <p role="status" className="studio-result-quiet" data-studio-result-verdict={verdict.verdict}>
          {en ? 'No current deliverables or acceptance records.' : '当前没有待查看的产物或验收记录。'}
        </p>
      )}
      {counts.length > 0 && <dl className="studio-result-counts">
        {counts.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
      </dl>}
      <IssueSection title={en ? 'Approvals' : '审批'} items={snapshot.approvals} language={language} />
      <IssueSection title={en ? 'Risks' : '风险'} items={snapshot.risks.filter(item => !backgroundRisk(item))} language={language} />
      <IssueSection title={en ? 'Open items' : '未完成'} items={openItems} language={language} />
      <details className="studio-result-details">
        <DisclosureSummary>{en ? 'Task details and cost' : '任务详情与费用'}</DisclosureSummary>
        {snapshot.workspace && <p>{snapshot.workspace.name}</p>}
        {goal?.objective && goal.objective.trim() !== title?.trim() && <p>{goal.objective}</p>}
        {workItems.map(item => (
          <div key={item.id} className="studio-result-item" data-studio-result-work-item={item.id}>
            <strong>{workItems.length === 1 && item.title.trim() === title?.trim() ? (en ? 'Current task' : '当前任务') : item.title}</strong>
            <span>{resultStatusLabel(item.status, language)}</span>
            {item.description && ![title, goal?.objective, item.title].some(text => text?.trim() === item.description?.trim()) &&
              <p>{item.description}</p>}
          </div>
        ))}
        <IssueSection title="" items={snapshot.risks.filter(backgroundRisk)} language={language} />
        <RunDetails snapshot={snapshot} language={language} />
      </details>
    </div>
  )
}

function RunDetails({ snapshot, language }: Pick<Props, 'snapshot' | 'language'>): React.JSX.Element {
  const en = language === 'en'
  const { cost, summary, verification } = snapshot
  return (
    <>
      {summary.runs > 0 && <p>{en ? 'Runs' : '运行次数'} · {summary.runs}</p>}
      <p data-studio-result-cost-coverage={cost.coverage}>
        {cost.coverage === 'unavailable' ? (en ? 'No model cost recorded.' : '暂无模型费用记录。') : <>
          {en ? 'Model cost' : '模型费用'} · ${cost.knownUsd.toFixed(4)}<br />
          {cost.coverage === 'partial'
            ? (en ? 'Recorded portion only. May include estimates.' : '仅包含已记录的费用，可能含估算值。')
            : (en ? 'Based on call records. May include estimates.' : '按模型调用记录汇总，可能含估算值。')}
        </>}
      </p>
      <p data-studio-result-digest={verification.resultDigest}>
        {verification.canonicalAggregateVerified
          ? (en ? 'Record verified' : '记录已校验')
          : (en ? 'Record not verified' : '记录未经校验')}
        {verification.aggregateDigest && <code> · sha256:{verification.aggregateDigest.replace(/^sha256:/, '').slice(0, 12)}</code>}
      </p>
    </>
  )
}

function IssueSection({ title, items, language }: {
  title: string
  items: StudioResultIssue[]
  language: Language
}): React.JSX.Element | null {
  if (items.length === 0) return null
  return (
    <section className="studio-result-section">
      {title && <h3>{title}</h3>}
      <div className="studio-result-issue-list">
        {items.map(item => (
          <div key={item.id} className={`studio-result-issue severity-${item.severity}`}>
            <span className="studio-result-issue-marker" aria-hidden="true" />
            <strong>{issueTitle(item, language)}</strong>
            <span>{resultStatusLabel(item.status, language)}</span>
          </div>
        ))}
      </div>
    </section>
  )
}

function issueTitle(item: StudioResultIssue, language: Language): string {
  if (item.kind !== 'risk' || item.refType !== 'goal') return item.title
  const risk = /^Goal 风险级别：(low|medium|high|critical)$/.exec(item.title)?.[1]
  if (!risk) return item.title
  const names: Record<string, string> = { low: '低', medium: '中等', high: '高', critical: '严重' }
  return language === 'en' ? `Goal risk · ${risk}` : `目标风险 · ${names[risk]}`
}
