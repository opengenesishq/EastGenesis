import type { SessionMeta, TaskPlanVersion } from '../../../../shared/types'
import { useT } from '../../i18n'
import { DisclosureSummary } from '../DisclosureSummary'
import { planEgressText } from './task-plan-egress'

/** The mission template repeats the entire objective in every title. Keep
 * the original text in the details, and leave custom titles untouched. */
function stepSummary(step: TaskPlanVersion['steps'][number], objective: string): string {
  const titleSuffix = '：' + objective
  const descriptionSuffix = '。目标：' + objective
  if (!objective || !step.role || !step.title.endsWith(titleSuffix) ||
      !step.description?.endsWith(descriptionSuffix)) return step.title
  const role = step.title.slice(0, -titleSuffix.length).trim()
  const purpose = step.description.slice(0, -descriptionSuffix.length).trim()
  return role && purpose ? role + ' · ' + purpose : step.title
}

export default function TaskPlanReview({ plan, meta, goal }: { plan: TaskPlanVersion; meta: SessionMeta; goal?: string }): React.JSX.Element {
  const t = useT()
  const egress = (lines: string[]) => lines.map(line => planEgressText(line, plan, meta, t)).join(' / ')
  const risk = { low: 'taskPlanRiskLow', medium: 'taskPlanRiskMedium', high: 'taskPlanRiskHigh', critical: 'taskPlanRiskCritical' } as const
  const declaredEgress = [...new Set([...plan.dataEgress, ...plan.steps.flatMap(step => step.dataEgress)])]
  const elevated = plan.riskLevel === 'high' || plan.riskLevel === 'critical'
  const stepRisks = [...new Set(plan.steps.map(step => step.riskLevel)
    .filter(level => level === 'high' || level === 'critical'))]
  const artifacts = plan.requirementSource?.artifacts
  const criteria = plan.acceptanceCriteria
  // Only collapse literal equality. Preserve the full contract in the editor and requirements.
  const compareGoal = !!goal && goal !== plan.objective
  const sameOutput = plan.expectedArtifacts.length === 1 && plan.expectedArtifacts[0] === plan.objective
  const objectiveLabel = compareGoal ? t(sameOutput ? 'taskPlanPlannedOutput' : 'taskPlanPlannedGoal')
    : t(sameOutput ? 'taskPlanGoalOutput' : 'taskPlanObjective')
  const longAcceptance = criteria.length > 2 || criteria.join(' / ').length > 100
  const steps = plan.steps.map(step => ({ ...step, summary: stepSummary(step, plan.objective) }))
  const dependencies = new Map(steps.map((step, index) => [step.id, (index + 1) + '. ' + step.summary]))
  return <div className="task-plan-review" data-task-plan-review>
    {(elevated || stepRisks.length > 0) && <p className="task-plan-notices" data-task-plan-notices>
      {elevated && <strong>{t('taskPlanRisk')} · {t(risk[plan.riskLevel])}</strong>}
      {stepRisks.length > 0 && <strong>{t('taskPlanStepRisk')} · {stepRisks.map(level => t(risk[level])).join(' / ')}</strong>}
    </p>}
    {declaredEgress.length > 0 && <p data-task-plan-egress><strong>{t('taskPlanDataEgress')}</strong>　{egress(declaredEgress)}</p>}
    {compareGoal && <p data-task-plan-current-goal>
      <strong>{t('taskPlanCurrentGoal')}</strong>　{goal}
    </p>}
    <p className="task-plan-review-objective" data-task-plan-objective-label>
      <strong>{objectiveLabel}</strong>　{plan.objective}
    </p>
    <ol aria-label={t('taskPlanSteps')}>{steps.map(step => <li key={step.id}>
      <details>
        <DisclosureSummary>
          {step.summary}
          {(step.riskLevel === 'high' || step.riskLevel === 'critical') &&
            <strong className="task-step-risk"> · {t(risk[step.riskLevel])}</strong>}
        </DisclosureSummary>
        {step.summary !== step.title && <p>{step.title}</p>}
        {step.description && <p>{step.description}</p>}
        {step.dependsOn.length > 0 && <p>{t('taskPlanDependencies')} · {step.dependsOn.map(id => dependencies.get(id) ?? id).join(' / ')}</p>}
        {step.expectedArtifacts.length > 0 && <p>{t('taskPlanStepArtifacts')} · {step.expectedArtifacts.join(' / ')}</p>}
        {step.dataEgress.length > 0 && <p data-task-plan-step-egress>{t('taskPlanStepDataEgress')} · {egress(step.dataEgress)}</p>}
        <p>{t('taskPlanStepRisk')} · {t(risk[step.riskLevel])}
          {' · '}{t('taskPlanStepCost')} · {step.estimatedCostUsd ?? t('taskPlanCostUnknown')}</p>
      </details>
    </li>)}</ol>
    {!sameOutput && plan.expectedArtifacts.length > 0 && <p data-task-plan-outputs><strong>{t('taskPlanArtifacts')}</strong>　{plan.expectedArtifacts.join(' / ')}</p>}
    {longAcceptance ? <details data-task-plan-acceptance>
      <DisclosureSummary>{t('taskPlanAcceptance')} · {criteria.length}</DisclosureSummary>
      <ul>{criteria.map((criterion, index) => <li key={index}>{criterion}</li>)}</ul>
    </details> : <p><strong>{t('taskPlanAcceptance')}</strong>　{criteria.join(' / ')}</p>}
    {!declaredEgress.length && <p><strong>{t('taskPlanDataEgress')}</strong>　{t('taskPlanEgressUndeclared')}</p>}
    <p><strong>{t('taskPlanRisk')}</strong>　{t(risk[plan.riskLevel])}　<strong>{t('taskPlanCost')}</strong>　{plan.estimatedCostUsd === null ? t('taskPlanCostUnknown') : 'USD ' + plan.estimatedCostUsd}</p>
    {!!artifacts?.length && <details data-task-plan-revision-inputs>
      <DisclosureSummary>{t('taskPlanRevisionArtifacts')} · {artifacts.length}</DisclosureSummary>
      <ul>{artifacts.map(file => <li key={file.artifactId}>{file.title} · v{file.version}
        <small> · {file.digest.replace(/^sha256:/, '').slice(0, 12)}</small>
      </li>)}</ul>
    </details>}
  </div>
}
