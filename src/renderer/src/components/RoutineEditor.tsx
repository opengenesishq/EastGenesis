import { DisclosureSummary } from './DisclosureSummary'
import { useEffect, useId, useLayoutEffect, useState } from 'react'
import { EGButton, EGCheck, EGInput, EGSelect, EGTextarea } from '../design-system'
import { EGDialogHeader } from '../design-system/components/DialogHeader'
import { useFocusTrap } from '../hooks/use-focus-trap'
import { PERMISSION_OPTIONS, useStore } from '../store'
import { useT } from '../i18n'
import { taskReasoningOptions } from '../../../shared/task-reasoning'
import { isRRuleSchedule, routineStartFromLocal, routineStartToLocal } from '../../../shared/routine-schedule'
import RoutineScheduleFields from './routines/RoutineScheduleFields'
import './routines/routine-editor.css'
import type {
  CreateRoutineInput,
  EngineInfo,
  EngineKind,
  Goal,
  Routine,
  RoutinePermissionMode,
  RoutineTemplate
} from '../../../shared/types'

interface Props {
  /** null / undefined = 新建;否则编辑该 Routine */
  routine?: Routine | null
  initialSessionId?: string
  onClose: () => void
}

/** Examples feed the same schedule calculation used by the main-process runtime. */
const CRON_EXAMPLES: Array<{ expr: string; label: string }> = [
  { expr: '0 9 * * *', label: 'routineExampleDaily' },
  { expr: '*/30 * * * *', label: 'routineExampleHalfHour' },
  { expr: '0 */2 * * *', label: 'routineExampleTwoHours' },
  { expr: '0 9 * * 1-5', label: 'routineExampleWeekdays' },
  { expr: '0 0 1 * *', label: 'routineExampleMonthly' },
  { expr: 'RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;BYHOUR=9;BYMINUTE=0;BYSECOND=0', label: 'routineExampleWeekdayRule' },
  { expr: 'RRULE:FREQ=DAILY;INTERVAL=2;COUNT=5', label: 'routineExampleFiveRuns' }
]

export default function RoutineEditor({ routine = null, initialSessionId, onClose }: Props): React.JSX.Element {
  const fieldId = useId()
  const [dialog, setDialog] = useState<HTMLDivElement | null>(null)
  useFocusTrap(dialog, true, onClose)
  useLayoutEffect(() => {
    if (dialog?.contains(document.activeElement)) {
      dialog.querySelector('select')?.focus({ preventScroll: true })
    }
  }, [dialog])
  const t = useT()
  const providers = useStore((s) => s.providers)
  const projectWorkspaces = useStore((s) => s.projectWorkspaces)
  const preferredProjectWorkspaceId = useStore((s) => s.preferredProjectWorkspaceId)
  const refreshProjectWorkspaces = useStore((s) => s.refreshProjectWorkspaces)
  const sessions = useStore((s) => s.sessions)
  const zh = useStore((s) => s.settings.language === 'zh')
  const [continueSession, setContinueSession] = useState(Boolean(routine?.executionTarget || initialSessionId))
  const [targetSessionId, setTargetSessionId] = useState(routine?.executionTarget?.sessionId ?? initialSessionId ?? '')
  const targetSession = sessions[targetSessionId]?.meta

  const isEdit = routine !== null

  const [name, setName] = useState(routine?.name ?? '')
  const [prompt, setPrompt] = useState(routine?.prompt ?? '')
  const [projectId, setProjectId] = useState(routine?.projectId ?? preferredProjectWorkspaceId ?? '')
  const [goalTemplateId, setGoalTemplateId] = useState(routine?.goalTemplateId ?? '')
  const [goalTemplates, setGoalTemplates] = useState<Goal[]>([])
  const [projectCwd, setProjectCwd] = useState(routine?.projectCwd ?? '')
  const [schedule, setSchedule] = useState(routine?.schedule ?? '')
  const [timeZone, setTimeZone] = useState(routine?.timeZone ?? (routine ? '' : Intl.DateTimeFormat().resolvedOptions().timeZone))
  const [startLocal, setStartLocal] = useState(() => routineStartToLocal(routine?.startAt ?? (routine?.createdAt ?? Math.ceil((Date.now() + 1000) / 60000) * 60000), routine?.timeZone))
  const [providerId, setProviderId] = useState(routine?.providerId ?? '')
  const [model, setModel] = useState(routine?.model ?? '')
  const [reasoningEffort, setReasoningEffort] = useState(routine?.reasoningEffort)
  const [executionLocation, setExecutionLocation] = useState<'local' | 'worktree'>(routine?.executionLocation ?? 'local')
  const reasoningOptions = taskReasoningOptions(providers.find(item => item.id === providerId), model.trim())
  const [engine, setEngine] = useState<EngineKind | ''>(routine?.engine ?? '')
  const [engines, setEngines] = useState<EngineInfo[]>([])
  const [budgetUsd, setBudgetUsd] = useState(routine?.budgetUsd ? String(routine.budgetUsd) : '')
  const [permissionMode, setPermissionMode] = useState<RoutinePermissionMode>(
    routine?.permissionMode ?? 'default'
  )
  const [notificationEnabled, setNotificationEnabled] = useState(routine?.notification?.enabled ?? true)
  const [enabled, setEnabled] = useState(routine?.enabled ?? true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  type Field = 'name' | 'prompt' | 'target' | 'cwd' | 'schedule' | 'budget'
  const [invalid, setInvalid] = useState<{ key: Field; message: string }>()
  const constraints = (key: Field, required = true) => ({
    required,
    'aria-invalid': invalid?.key === key || undefined,
    'aria-describedby': invalid?.key === key ? fieldId + '-error' : undefined
  })
  const reject = (key: Field, message: string): void => {
    setError('')
    setInvalid({ key, message })
  }
  useLayoutEffect(() => {
    if (!invalid) return
    const field = document.getElementById(fieldId + '-' + invalid.key)
    if (!field || !dialog?.contains(field)) return
    const details = field.closest('details')
    if (details) details.open = true
    field.focus({ preventScroll: true })
    field.scrollIntoView({ block: 'center' })
  }, [invalid, fieldId, dialog])
  const [templates, setTemplates] = useState<RoutineTemplate[]>([])

  useEffect(() => {
    void window.agentDesk.listEngines().then(setEngines)
    void window.agentDesk.listRoutineTemplates().then(setTemplates).catch(() => undefined)
    void refreshProjectWorkspaces().catch(() => undefined)
  }, [providers, refreshProjectWorkspaces])

  useEffect(() => {
    if (!projectId) {
      setGoalTemplates([])
      setGoalTemplateId('')
      return
    }
    void window.agentDesk.listProjectGoals(projectId, { includeArchived: true }).then((goals) => {
      setGoalTemplates(goals)
      setGoalTemplateId((current) => goals.some((goal) => goal.id === current) ? current : '')
    }).catch(() => {
      setGoalTemplates([])
      setGoalTemplateId('')
    })
  }, [projectId])

  const browse = async (): Promise<void> => {
    const dir = await window.agentDesk.pickDirectory()
    if (dir) setProjectCwd(dir)
  }

  const applyCron = (expr: string): void => {
    if (expr) setSchedule(expr)
  }

  const applyTemplate = (templateId: string): void => {
    const template = templates.find((item) => item.id === templateId)
    if (!template) return
    if (!name.trim()) setName(template.name)
    setPrompt(template.content)
    setSchedule(template.frequency)
    setPermissionMode(template.permissionMode)
  }

  const save = async (): Promise<void> => {
    if (!name.trim()) {
      reject('name', t('errNameRequired'))
      return
    }
    if (!prompt.trim()) {
      reject('prompt', t('routineErrPromptRequired'))
      return
    }
    if (continueSession && (!targetSession || targetSession.status === 'closed')) {
      reject('target', zh ? '原任务已关闭或不存在，请先恢复原任务。' : 'Restore the original task before scheduling a continuation.')
      return
    }
    if (!continueSession && !projectId && !projectCwd.trim()) {
      reject('cwd', t('routineErrCwdRequired'))
      return
    }
    if (!schedule.trim()) {
      reject('schedule', t('routineErrScheduleRequired'))
      return
    }

    const budget = Number(budgetUsd)
    const budgetField = dialog?.querySelector<HTMLInputElement>('input[type="number"][id$="-budget"]')
    if (!continueSession && (budgetField?.validity.badInput || !Number.isFinite(budget) || budget < 0)) {
      reject('budget', zh ? '请输入非负金额。0 表示不设置预算上限。' : 'Enter a nonnegative amount. Use 0 for no budget limit.')
      return
    }
    const normalizedBudget = continueSession ? 0 : budget
    setInvalid(undefined)
    setBusy(true)
    setError('')
    try {
      const startAt = isRRuleSchedule(schedule) ? routineStartFromLocal(startLocal, timeZone) : routine?.startAt
      if (isEdit && routine) {
        await window.agentDesk.updateRoutine(routine.id, {
          executionTarget: continueSession ? { kind: 'existing_session', sessionId: targetSessionId } : null,
          name: name.trim(),
          prompt: prompt.trim(),
          projectId: projectId || null,
          goalTemplateId: goalTemplateId || null,
          digitalWorkerId: null,
          projectCwd: projectCwd.trim(),
          schedule: schedule.trim(),
          timeZone,
          startAt,
          providerId: providerId.trim(),
          model: model.trim(),
          engine: engine || undefined,
          reasoningEffort: continueSession ? undefined : reasoningEffort,
          executionLocation: continueSession ? undefined : executionLocation,
          budgetUsd: normalizedBudget,
          permissionMode,
          content: prompt.trim(),
          frequency: schedule.trim(),
          notification: { enabled: notificationEnabled, onSuccess: true, onFailure: true },
          enabled
        })
      } else {
        const input: CreateRoutineInput = {
          executionTarget: continueSession ? { kind: 'existing_session', sessionId: targetSessionId } : undefined,
          name: name.trim(),
          prompt: prompt.trim(),
          content: prompt.trim(),
          projectId: projectId || undefined,
          goalTemplateId: goalTemplateId || undefined,
          projectCwd: projectCwd.trim(),
          schedule: schedule.trim(),
          timeZone,
          startAt,
          frequency: schedule.trim(),
          providerId: providerId.trim(),
          model: model.trim(),
          engine: engine || undefined,
          reasoningEffort: continueSession ? undefined : reasoningEffort,
          executionLocation: continueSession ? undefined : executionLocation,
          budgetUsd: normalizedBudget,
          permissionMode,
          notification: { enabled: notificationEnabled, onSuccess: true, onFailure: true },
          enabled
        }
        await window.agentDesk.createRoutine(input)
      }
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setBusy(false)
    }
  }

  return (
    <div className="modal-backdrop modal-backdrop-nested routine-editor-backdrop eg-dialog-backdrop" onClick={onClose}>
      <div ref={setDialog} className="modal routine-editor-modal eg-dialog-frame" role="dialog" aria-modal="true" aria-labelledby="routine-editor-title" onClick={(e) => e.stopPropagation()}>
        <EGDialogHeader titleId="routine-editor-title" title={isEdit ? t('routineEditTitle') : t('routineAddTitle')}
          closeLabel={t('close')} onClose={onClose} />

        <div className="routine-editor-body eg-dialog__body" onChangeCapture={(event) => {
          const id = (event.target as HTMLElement).id
          if (invalid && [invalid.key, 'mode', 'project', 'template'].some(key => id === fieldId + '-' + key)) setInvalid(undefined)
        }}>
        <label className="field-label" htmlFor={fieldId + '-mode'}>{zh ? '执行方式' : 'Execution'}</label>
        <EGSelect native id={fieldId + '-mode'} className="select-block" value={continueSession ? 'continue' : 'new'} onChange={(event) => setContinueSession(event.target.value === 'continue')}>
          <option value="continue">{zh ? '定时继续原任务' : 'Continue an existing task'}</option>
          <option value="new">{zh ? '每次创建新任务' : 'Create a new task for each run'}</option>
        </EGSelect>
        {continueSession && <>
          <label className="field-label" htmlFor={fieldId + '-target'}>{zh ? '原任务' : 'Original task'}</label>
          <EGSelect native id={fieldId + '-target'} {...constraints('target')} className="select-block" value={targetSessionId} onChange={(event) => setTargetSessionId(event.target.value)}>
            <option value="">{zh ? '选择任务' : 'Choose a task'}</option>
            {Object.values(sessions).filter((item) => item.meta.status !== 'closed').map(({ meta }) => <option key={meta.id} value={meta.id}>{meta.title || meta.id}</option>)}
          </EGSelect>
          <p className="field-hint">{zh ? '沿用原任务的模型路由、目录、预算和权限；正在执行时等待，不打断当前工作。' : 'Uses the task’s routing, directory, budget and permissions. Waits while the task is busy.'}</p>
          {targetSession && <p className="field-hint">{targetSession.cwd}</p>}
        </>}

        {!continueSession && !isEdit && templates.length > 0 && (
          <>
            <label className="field-label" htmlFor={fieldId + '-template'}>{t('routineTemplateLabel')}</label>
            <EGSelect native id={fieldId + '-template'} className="select-block" defaultValue="" onChange={(e) => applyTemplate(e.target.value)}>
              <option value="" disabled>
                {t('routineTemplatePick')}
              </option>
              {templates.map((template) => (
                <option key={template.id} value={template.id}>
                  {template.name} · {template.frequency}
                </option>
              ))}
            </EGSelect>
          </>
        )}

        <label className="field-label" htmlFor={fieldId + '-name'}>{t('nameLabel')}</label>
        <EGInput bare id={fieldId + '-name'} {...constraints('name')}
          className="input-block"
          value={name}
          placeholder={t('routineNamePlaceholder')}
          onChange={(e) => setName(e.target.value)}
        />

        <label className="field-label" htmlFor={fieldId + '-prompt'}>{t('routinePromptLabel')}</label>
        <EGTextarea id={fieldId + '-prompt'} {...constraints('prompt')}
          className="input-block"
          value={prompt}
          rows={4}
          placeholder={t('routinePromptPlaceholder')}
          onChange={(e) => setPrompt(e.target.value)}
        />

        {!continueSession && <><label className="field-label" htmlFor={fieldId + '-project'}>{t('routineProjectLabel')}</label>
        <EGSelect native id={fieldId + '-project'}
          className="select-block"
          value={projectId}
          onChange={(event) => setProjectId(event.target.value)}
        >
          <option value="">{t('routineDirectoryOnly')}</option>
          {projectWorkspaces.filter((project) => project.status === 'active').map((project) => (
            <option key={project.id} value={project.id}>{project.name}</option>
          ))}
        </EGSelect>

        {projectId && goalTemplates.length > 0 && (
          <>
            <label className="field-label" htmlFor={fieldId + '-goal'}>{t('routineGoalTemplate')}</label>
            <EGSelect native id={fieldId + '-goal'}
              className="select-block"
              value={goalTemplateId}
              onChange={(event) => setGoalTemplateId(event.target.value)}
            >
              <option value="">{t('routineNoRunGoal')}</option>
              {goalTemplates.map((goal) => (
                <option key={goal.id} value={goal.id}>{goal.title}</option>
              ))}
            </EGSelect>
          </>
        )}

        <label className="field-label" htmlFor={fieldId + '-cwd'}>{t(projectId ? 'routineDirectoryOptional' : 'routineDirectoryLabel')}</label>
        <div className="field-row">
          <EGInput bare id={fieldId + '-cwd'} {...constraints('cwd', !projectId)}
            className="input-block"
            value={projectCwd}
            placeholder="/path/to/project"
            onChange={(e) => setProjectCwd(e.target.value)}
          />
          <EGButton type="button" variant="ghost" onClick={() => void browse()}>
            {t('browse')}
          </EGButton>
        </div>

        <label className="field-label" htmlFor={fieldId + '-location'}>{zh ? '运行位置' : 'Run location'}</label>
        <EGSelect native id={fieldId + '-location'} className="select-block" value={executionLocation} onChange={event => setExecutionLocation(event.target.value as 'local' | 'worktree')}>
          <option value="local">{zh ? '本地目录' : 'Local directory'}</option>
          <option value="worktree">{zh ? '独立 Worktree（Git 项目）' : 'Isolated Worktree (Git project)'}</option>
        </EGSelect>
        <p className="field-hint">{zh ? 'Worktree 每次创建独立分支和目录；原目录须为已提交的 Git 项目，失败时会显示原因。' : 'Each Worktree run creates its own branch and directory. Requires a Git project with a commit; creation errors are shown.'}</p>
        </>}

        <div className="field-label-row routine-schedule-row">
          <label className="field-label" htmlFor={fieldId + '-schedule'}>{t('routineScheduleLabel')}</label>
          <EGSelect native
            aria-label={t('routineCronPick')}
            defaultValue=""
            onChange={(e) => applyCron(e.target.value)}
          >
            <option value="" disabled>
              {t('routineCronPick')}
            </option>
            {CRON_EXAMPLES.map((c) => (
              <option key={c.expr} value={c.expr}>
                {t(c.label)}
              </option>
            ))}
          </EGSelect>
        </div>
        <EGInput bare id={fieldId + '-schedule'} {...constraints('schedule')}
          className="input-block"
          value={schedule}
          placeholder="0 9 * * *"
          onChange={(e) => setSchedule(e.target.value)}
        />
        <p className="field-hint">{zh ? '支持 every 30m、五段 cron 或一条 RRULE:FREQ=…；规则中的起点与时区在下方设置。' : 'Use every 30m, five-field cron, or a single RRULE:FREQ=…. Configure its start and time zone below.'}</p>
        <RoutineScheduleFields schedule={schedule} timeZone={timeZone} startLocal={startLocal} onTimeZone={setTimeZone} onStartLocal={setStartLocal} zh={zh} />

        {!continueSession && <details className="routine-advanced-settings">
          <DisclosureSummary>{t('routineAdvanced')}</DisclosureSummary>
          <label className="field-label" htmlFor={fieldId + '-provider'}>{t('providerLabel')}</label>
          <EGSelect native id={fieldId + '-provider'}
            className="select-block"
            value={providerId}
            onChange={(e) => { setProviderId(e.target.value); setReasoningEffort(undefined) }}
          >
            <option value="">{t('noDefaultProvider')}</option>
            {providers.map((p) => (
              <option key={p.id} value={p.id} disabled={!p.ready}>
                {p.name}
                {p.ready ? '' : ` (${t('noKeyConfigured')})`}
              </option>
            ))}
          </EGSelect>

          <label className="field-label" htmlFor={fieldId + '-model'}>{t('model')}</label>
          <EGInput bare id={fieldId + '-model'}
            className="input-block"
            value={model}
            placeholder={t('selectModelPlaceholder')}
            onChange={(e) => { setModel(e.target.value); setReasoningEffort(undefined) }}
          />

          <label className="field-label" htmlFor={fieldId + '-reasoning'}>{zh ? '此计划的推理强度' : 'Reasoning for this schedule'}</label>
          <EGSelect native id={fieldId + '-reasoning'} className="select-block" value={reasoningEffort ?? ''} disabled={!reasoningOptions.length} onChange={event => setReasoningEffort(event.target.value as Routine['reasoningEffort'] || undefined)}>
            <option value="">{zh ? '跟随模型配置' : 'Use model configuration'}</option>
            {reasoningOptions.map(value => <option key={value} value={value}>{value}</option>)}
          </EGSelect>
          {!reasoningOptions.length && <p className="field-hint">{zh ? '选择已声明推理能力或已配置推理档位的模型后可独立选择。其他模型沿用设置中的思考配置。' : 'Independent levels require a model that declares reasoning support or has a configured reasoning level. Other models retain their thinking settings.'}</p>}

          {engines.length > 1 && (
            <>
              <label className="field-label" htmlFor={fieldId + '-engine'}>{t('engineLabel')}</label>
              <EGSelect native id={fieldId + '-engine'}
                className="select-block"
                value={engine}
                onChange={(e) => setEngine(e.target.value as EngineKind | '')}
              >
                <option value="">{t('routineEngineDefault')}</option>
                {engines.map((en) => (
                  <option key={en.kind} value={en.kind} disabled={!en.available || (en.optional && !en.configured)}>
                    {en.label}
                    {en.optional ? ` (${t(en.configured ? 'optionalEngine' : 'optionalEngineNotConfigured')})` : ''}
                  </option>
                ))}
              </EGSelect>
            </>
          )}

          <label className="field-label" htmlFor={fieldId + '-budget'}>{t('routineBudgetLabel')}</label>
          <EGInput bare id={fieldId + '-budget'} {...constraints('budget', false)}
            className="input-block"
            type="number"
            min="0"
            step="any"
            value={budgetUsd}
            placeholder="0"
            onChange={(e) => setBudgetUsd(e.target.value)}
          />
          <p className="field-hint">{t('routineBudgetHint')}</p>

          <label className="field-label" htmlFor={fieldId + '-permission'}>{t('permissionMode')}</label>
          <EGSelect native id={fieldId + '-permission'}
            className="select-block"
            value={permissionMode}
            onChange={(e) => setPermissionMode(e.target.value as RoutinePermissionMode)}
          >
            {PERMISSION_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {t(o.value === 'default' ? 'routinePermissionDefault' : o.value === 'acceptEdits' ? 'routinePermissionEdits' : o.value === 'plan' ? 'routinePermissionPlan' : 'routinePermissionBypass')}
              </option>
            ))}
          </EGSelect>
        </details>}

        <label className="settings-check">
          <EGCheck
            bare
            checked={enabled}
            onChange={(e) => setEnabled(e.target.checked)}
          />
          {t('routineEnabledLabel')}
        </label>

        <label className="settings-check">
          <EGCheck
            bare
            checked={notificationEnabled}
            onChange={(e) => setNotificationEnabled(e.target.checked)}
          />
          {t('routineNotify')}
        </label>

        </div>
        {error && <div className="notice notice-error" role="alert">{error}</div>}

        {invalid && <div className="notice notice-error" id={fieldId + '-error'} role="alert">{invalid.message}</div>}
        <div className="modal-actions eg-dialog__foot">
          <EGButton type="button" variant="ghost" onClick={onClose}>
            {t('cancel')}
          </EGButton>
          <EGButton type="button" variant="primary" data-routine-save loading={busy} disabled={busy} onClick={() => void save()}>
            {busy ? t('saving') : t('save')}
          </EGButton>
        </div>
      </div>
    </div>
  )
}
