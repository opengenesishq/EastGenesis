import { useState } from 'react'
import type { Goal, GoalContract } from '../../../../shared/project-workspace-types'
import { EGButton, EGField, EGInput, EGSelect, EGTextarea } from '../../design-system'
import { billingDeadlineHint, goalAmountHint, InvalidBillingDeadline, invalidBillingDeadlineMessage, localBillingDeadline } from '../../lib/goal-billing-deadline'
import { deliverablePrefix, goalFormValues, goalLocalDate } from './goal-form'
import { DisclosureSummary } from '../DisclosureSummary'

interface Props {
  zh: boolean
  goal?: Goal
  busy: boolean
  error?: string
  close: () => void
  save: (input: { title: string; contract: GoalContract }) => void
}

export default function ProjectGoalForm({ zh, goal, busy, error, close, save }: Props) {
  const [invalidDeadline, setInvalidDeadline] = useState(false)
  const many = (name: string, label: string, values?: string[]) => (
    <EGField label={label}>
      <EGTextarea name={name} data-goal-field={name} defaultValue={values?.join('\n')} rows={2} />
    </EGField>
  )
  const budget = goal?.budget
  const limit = (name: string, label: string, current?: number, min = 1) => (
    <EGField label={label} hint={name === 'budget-amount' ? goalAmountHint(zh) : undefined}>
      <EGInput type="number" min={min} step={min ? 1 : 'any'} name={name} data-goal-field={name} defaultValue={current} />
    </EGField>
  )
  const constraints = goal?.constraints ?? []
  return (
    <form className="project-goal-form" data-goal-id={goal?.id} data-studio-form={goal ? 'goal-edit' : 'goal'}
      onSubmit={event => {
        event.preventDefault()
        if (busy) return
        try { save(goalFormValues(new FormData(event.currentTarget), goal)) }
        catch (cause) {
          if (!(cause instanceof InvalidBillingDeadline)) throw cause
          setInvalidDeadline(true)
          const options = event.currentTarget.querySelector('details')
          if (options) options.open = true
          event.currentTarget.querySelector<HTMLInputElement>('[name="budget-deadline"]')?.focus()
        }
      }}>
      <EGField label={zh ? '标题' : 'Title'} required>
        <EGInput autoFocus name="title" data-goal-field="title" defaultValue={goal?.title} required pattern=".*\S.*" />
      </EGField>
      <EGField label={zh ? '目标' : 'Objective'} required>
        <EGTextarea name="objective" data-goal-field="objective" defaultValue={goal?.objective} rows={2} required />
      </EGField>
      {many('deliverables', zh ? '交付物，每行一项' : 'Deliverables, one per line',
        constraints.filter(item => item.startsWith(deliverablePrefix)).map(item => item.slice(deliverablePrefix.length)))}
      {many('acceptance', zh ? '验收条件，每行一项' : 'Acceptance criteria, one per line', goal?.acceptance.map(item => item.criterion))}
      <details className="project-goal-options" data-goal-contract-options>
        <DisclosureSummary>{zh ? '约束、风险和预算' : 'Constraints, risks and budget'}</DisclosureSummary>
        <div className="project-goal-fields">
          <EGField label={zh ? '背景' : 'Background'}>
            <EGTextarea name="background" data-goal-field="background" defaultValue={goal?.background} rows={2} />
          </EGField>
          {many('constraints', zh ? '约束条件' : 'Constraints', constraints.filter(item => !item.startsWith(deliverablePrefix)))}
          {many('success', zh ? '成功标准' : 'Success criteria', goal?.successCriteria)}
          {many('forbidden', zh ? '禁止事项' : 'Forbidden actions', goal?.forbiddenActions)}
          <section className="project-goal-pair">
            <EGField label={zh ? '风险等级' : 'Risk level'}>
              <EGSelect native name="risk" data-goal-field="risk" defaultValue={goal?.riskLevel ?? 'medium'}>
                <option value="low">{zh ? '低' : 'Low'}</option>
                <option value="medium">{zh ? '中' : 'Medium'}</option>
                <option value="high">{zh ? '高' : 'High'}</option>
                <option value="critical">{zh ? '极高' : 'Critical'}</option>
              </EGSelect>
            </EGField>
            <EGField label={zh ? '交付日期' : 'Due date'}>
              <EGInput type="date" name="due" data-goal-field="due" defaultValue={goalLocalDate(goal?.dueAt)} />
            </EGField>
            {limit('budget-amount', zh ? '金额上限' : 'Budget limit', budget?.amount, 0)}
            <EGField label={zh ? '币种' : 'Currency'}>
              <EGInput name="budget-currency" data-goal-field="budget-currency" placeholder="USD" defaultValue={budget?.currency} />
            </EGField>
            {limit('budget-runs', zh ? '运行次数上限' : 'Maximum runs', budget?.maxRuns)}
            {limit('budget-tokens', zh ? 'Token 上限' : 'Token limit', budget?.maxTokens)}
          </section>
          <EGField label={zh ? '收费截止时间（可选）' : 'Billing deadline (optional)'} error={invalidDeadline}
            hint={invalidDeadline ? invalidBillingDeadlineMessage(zh) : billingDeadlineHint(zh)}>
            <EGInput type="datetime-local" name="budget-deadline" data-goal-field="budget-deadline"
              defaultValue={localBillingDeadline(budget?.billingDeadlineAt)} onChange={() => setInvalidDeadline(false)} />
          </EGField>
        </div>
      </details>
      {error && <div role="alert" data-goal-control-error>{error}</div>}
      <div className="project-goal-actions">
        <EGButton type="button" disabled={busy} onClick={close}>{zh ? '取消' : 'Cancel'}</EGButton>
        <EGButton variant="primary" type="submit" loading={busy}>{zh ? '保存目标' : 'Save goal'}</EGButton>
      </div>
    </form>
  )
}
