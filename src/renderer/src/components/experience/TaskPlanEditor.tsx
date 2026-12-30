import { DisclosureSummary } from '../DisclosureSummary'
import { EGActionIcon, EGButton, EGInput, EGSelect, EGTextarea } from '../../design-system'
import { useMemo } from 'react'
import type { TaskPlanRiskLevel, TaskPlanStateView, TaskPlanVersion } from '../../../../shared/types'
import type { useT } from '../../i18n'
import { useStore } from '../../store'
import {
  dependencyList,
  newPlanStep,
  updatePlanStep,
  type PlanForm,
  type PlanFormSetter
} from './task-plan-form'

type Translator = ReturnType<typeof useT>

// The plan also appears in a narrow panel on wide windows. Size columns to
// the available space in the panel, independently of the viewport.
const fieldGrid = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 132px), 1fr))',
  gap: 'var(--eg-s2)'
}

interface TaskPlanEditorProps {
  t: Translator
  form: PlanForm
  setForm: PlanFormSetter
  state?: TaskPlanStateView
  busy: boolean
  canEdit: boolean
  onSave(): void
  onCancel(): void
}

export default function TaskPlanEditor(props: TaskPlanEditorProps): React.JSX.Element {
  const current = props.state?.currentVersion
  return (
    <form className="task-plan-body" style={{ gridTemplateColumns: 'minmax(0, 1fr)' }}
      onSubmit={event => { event.preventDefault(); if (props.canEdit) props.onSave() }}>
      <TaskPlanObjective t={props.t} form={props.form} setForm={props.setForm} canEdit={props.canEdit} />
      <TaskPlanStepsEditor t={props.t} form={props.form} setForm={props.setForm} canEdit={props.canEdit} />
      <TaskPlanMetadataEditor
        t={props.t}
        form={props.form}
        setForm={props.setForm}
        current={current}
        canEdit={props.canEdit}
      />
      {current && <TaskPlanHistory t={props.t} current={current} versions={props.state?.versions ?? []} />}
      <TaskPlanActions {...props} />
    </form>
  )
}

function TaskPlanObjective({ t, form, setForm, canEdit }: EditorSectionProps): React.JSX.Element {
  return (
    <label className="task-plan-field task-plan-field-wide">
      <span>{t('taskPlanObjective')}</span>
      <EGTextarea
        data-task-plan-objective="true" required maxLength={20_000}
        value={form.objective}
        disabled={!canEdit}
        rows={2}
        onChange={(event) => setForm((value) => ({ ...value, objective: event.target.value }))}
      />
    </label>
  )
}

function TaskPlanStepsEditor({ t, form, setForm, canEdit }: EditorSectionProps): React.JSX.Element {
  const english = useStore(state => state.settings.language) === 'en'
  const stepIds = useMemo(
    () => new Set(form.steps.map((step) => step.id.trim()).filter(Boolean)),
    [form.steps]
  )
  return (
    <div className="task-plan-steps">
      <div className="task-plan-section-heading">
        <span>{t('taskPlanSteps')} · {form.steps.length}</span>
        <EGButton variant="ghost" size="sm" className="task-plan-add-step" style={{ width: 'auto', fontSize: 'inherit' }}
          type="button" disabled={!canEdit}
          title={t('taskPlanAddStep')} aria-label={t('taskPlanAddStep')}
          onClick={() => setForm((value) => ({ ...value, steps: [...value.steps, newPlanStep(value.steps.length + 1)] }))}>
          {t('taskPlanAddStep')}
        </EGButton>
      </div>
      {form.steps.map((step, index) => (
        <div className="task-plan-step" key={step.key} role="group"
          aria-label={`${english ? 'Step' : '步骤'} ${index + 1}`}
          style={{ gridTemplateColumns: 'minmax(0, 1fr)', borderTop: '1px solid var(--border)', paddingTop: 'var(--eg-s2)' }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'min(26%, 96px) minmax(0, 1fr) auto', gap: 'var(--eg-s2)', alignItems: 'center' }}>
            <EGInput bare data-task-plan-step-id={index} required maxLength={200} aria-label={t('taskPlanStepId')} title={t('taskPlanStepId')}
              value={step.id} disabled={!canEdit}
              onChange={(event) => updatePlanStep(setForm, index, { id: event.target.value })} />
            <EGInput bare data-task-plan-step-title={index} required maxLength={500} aria-label={t('taskPlanStepTitle')}
              placeholder={t('taskPlanStepTitle')} value={step.title} disabled={!canEdit}
              onChange={(event) => updatePlanStep(setForm, index, { title: event.target.value })} />
            <EGButton variant="text" size="sm" icon={<EGActionIcon name="remove" />} className="task-plan-remove-step" type="button"
              disabled={!canEdit || form.steps.length === 1} title={t('taskPlanRemoveStep')}
              aria-label={t('taskPlanRemoveStep')}
              onClick={() => setForm((value) => ({
                ...value,
                steps: value.steps.filter((_, itemIndex) => itemIndex !== index)
              }))} />
          </div>
          <div style={fieldGrid}>
            <label className="task-plan-field">
              <span>{t('taskPlanDependencies')}</span>
              <EGInput bare aria-label={t('taskPlanDependencies')} value={step.dependsOn.replace(/\n/g, ', ')} disabled={!canEdit}
                data-dependencies-valid={dependencyList(step.dependsOn).every((id) => stepIds.has(id))}
                onChange={(event) => updatePlanStep(setForm, index, { dependsOn: event.target.value })} />
            </label>
            <PlanRisk t={t} label={t('taskPlanStepRisk')} value={step.riskLevel} disabled={!canEdit}
              onChange={riskLevel => updatePlanStep(setForm, index, { riskLevel })} />
            <label className="task-plan-field">
              <span>{t('taskPlanStepCost')}</span>
              <EGInput bare type="number" min="0" max="1000000" step="0.000001" value={step.estimatedCostUsd} disabled={!canEdit}
                onChange={(event) => updatePlanStep(setForm, index, { estimatedCostUsd: event.target.value })} />
            </label>
          </div>
          <label className="task-plan-field">
            <span>{t('taskPlanStepDataEgress')}</span>
            <EGTextarea aria-label={t('taskPlanStepDataEgress')} value={step.dataEgress} disabled={!canEdit}
              rows={step.dataEgress ? 2 : 1}
              onChange={(event) => updatePlanStep(setForm, index, { dataEgress: event.target.value })} />
          </label>
          <details style={{ fontSize: 'var(--eg-fs-sm)', color: 'var(--eg-text-dim)', overflowWrap: 'anywhere' }}>
            <DisclosureSummary style={{ cursor: 'pointer' }}>
              {english ? 'Description, artifacts and role' : '说明、预期产物与角色职责'}{step.role ? ` · ${step.role}` : ''}
            </DisclosureSummary>
            <div style={{ ...fieldGrid, marginBlock: 'var(--eg-s2)' }}>
              <PlanTextField label={t('taskPlanStepDescription')} value={step.description} disabled={!canEdit}
                onChange={description => updatePlanStep(setForm, index, { description })} />
              <PlanTextField label={t('taskPlanStepArtifacts')} value={step.expectedArtifacts} disabled={!canEdit}
                onChange={expectedArtifacts => updatePlanStep(setForm, index, { expectedArtifacts })} />
            </div>
            <label className="task-plan-field">
              <span>{english ? 'Original role ID (optional)' : '原职责角色 ID（可选）'}</span>
              <EGInput bare data-task-plan-step-role={index} value={step.role ?? ''} maxLength={200} disabled={!canEdit}
                placeholder={english ? 'Use automatic assignment' : '留空使用自动分工'}
                onChange={event => updatePlanStep(setForm, index, { role: event.target.value || undefined })}
                onBlur={event => updatePlanStep(setForm, index, { role: event.target.value.trim() || undefined })} />
            </label>
            <p>{english ? 'Uses the work assignment recorded for this goal. Changing this ID does not grant tools, command access or data permissions.'
              : '使用此目标记录的工作分配。填写角色 ID 不会授予工具、命令或数据权限。'}</p>
          </details>
        </div>
      ))}
    </div>
  )
}

function PlanRisk({ t, label, value, disabled, onChange }: {
  t: Translator
  label: string
  value: TaskPlanRiskLevel
  disabled: boolean
  onChange(value: TaskPlanRiskLevel): void
}): React.JSX.Element {
  return (
    <label className="task-plan-field">
      <span>{label}</span>
      <EGSelect native value={value} disabled={disabled} onChange={event => onChange(event.target.value as TaskPlanRiskLevel)}>
        <option value="low">{t('taskPlanRiskLow')}</option>
        <option value="medium">{t('taskPlanRiskMedium')}</option>
        <option value="high">{t('taskPlanRiskHigh')}</option>
        <option value="critical">{t('taskPlanRiskCritical')}</option>
      </EGSelect>
    </label>
  )
}

function TaskPlanMetadataEditor({ t, form, setForm, canEdit, current }: MetadataProps): React.JSX.Element {
  const update = (patch: Partial<PlanForm>): void => setForm((value) => ({ ...value, ...patch }))
  return (
    <div className="task-plan-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 248px), 1fr))' }}>
      <PlanTextField label={t('taskPlanArtifacts')} value={form.expectedArtifacts} disabled={!canEdit}
        onChange={(expectedArtifacts) => update({ expectedArtifacts })} />
      <PlanTextField label={t('taskPlanDataEgress')} value={form.dataEgress} disabled={!canEdit}
        onChange={(dataEgress) => update({ dataEgress })} />
      <PlanTextField label={t('taskPlanAcceptance')} value={form.acceptanceCriteria} disabled={!canEdit}
        marker="acceptance" onChange={(acceptanceCriteria) => update({ acceptanceCriteria })} />
      <div className="task-plan-inline-fields" style={fieldGrid}>
        <PlanRisk t={t} label={t('taskPlanRisk')} value={form.riskLevel} disabled={!canEdit}
          onChange={riskLevel => update({ riskLevel })} />
        <label className="task-plan-field">
          <span>{t('taskPlanCost')}</span>
          <EGInput bare type="number" min="0" max="1000000" step="0.000001" value={form.estimatedCostUsd} disabled={!canEdit}
            onChange={(event) => update({ estimatedCostUsd: event.target.value })} />
        </label>
      </div>
      {current && (
        <label className="task-plan-field task-plan-field-wide">
          <span>{t('taskPlanChangeReason')} *</span>
          <EGInput bare data-task-plan-change-reason="true" required maxLength={1000} pattern=".*\S.*" value={form.changeReason} disabled={!canEdit}
            onChange={(event) => update({ changeReason: event.target.value })} />
        </label>
      )}
    </div>
  )
}

function PlanTextField({ label, value, disabled, marker, onChange }: PlanTextFieldProps): React.JSX.Element {
  return (
    <label className="task-plan-field">
      <span>{label}</span>
      <EGTextarea aria-label={label} value={value} disabled={disabled} rows={2} required={marker === 'acceptance'}
        data-task-plan-acceptance={marker === 'acceptance' ? 'true' : undefined}
        onChange={(event) => onChange(event.target.value)} />
    </label>
  )
}

function TaskPlanHistory({ t, current, versions }: HistoryProps): React.JSX.Element {
  return (
    <details className="task-plan-history">
      <DisclosureSummary>{t('taskPlanHistory')} · v{current.version}</DisclosureSummary>
      <div>{current.digest}</div>
      <ol>
        {[...versions].reverse().map((version) => (
          <li key={version.id}>v{version.version} · {version.source} · {version.digest}</li>
        ))}
      </ol>
    </details>
  )
}

function TaskPlanActions(props: TaskPlanEditorProps): React.JSX.Element {
  const english = useStore(state => state.settings.language) === 'en'
  return <div className="task-plan-actions">
    <EGButton variant="ghost" size="sm" data-task-plan-cancel disabled={props.busy}
      onClick={props.onCancel}>{english ? 'Cancel' : '取消'}</EGButton>
    <EGButton variant="primary" size="sm" data-task-plan-save="true" type="submit"
      disabled={!props.canEdit}>{props.t('taskPlanSaveVersion')}</EGButton>
  </div>
}

interface EditorSectionProps {
  t: Translator
  form: PlanForm
  setForm: PlanFormSetter
  canEdit: boolean
}

interface MetadataProps extends EditorSectionProps {
  current?: TaskPlanVersion
}

interface PlanTextFieldProps {
  label: string
  value: string
  disabled: boolean
  marker?: 'acceptance'
  onChange(value: string): void
}

interface HistoryProps {
  t: Translator
  current: TaskPlanVersion
  versions: TaskPlanVersion[]
}
