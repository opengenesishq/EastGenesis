import { useEffect, useRef, useState } from 'react'
import type { ProjectGoalTaskPrepareInput } from '../../../../shared/types'
import { EGButton, EGField, EGSelect, EGTextarea } from '../../design-system'
import { createProjectGoalSubmissionClient } from '../../lib/project-goal-task-submission'
import { useStore } from '../../store'
import { readComposerDraft, writeComposerDraft } from '../../store/composer-draft-persistence'
import { DisclosureSummary } from '../DisclosureSummary'
import { requestTaskPlanNavigation } from '../experience/task-plan-navigation'

type Props = {
  projectId: string
  zh: boolean
  initialObjective: string
  disabled: boolean
  onSubmitting: (active: boolean) => void
  onClose(): void
}

type Draft = Pick<ProjectGoalTaskPrepareInput, 'objective' | 'template'>

function loadDraft(key: string, initialObjective: string): Draft {
  const saved = readComposerDraft(localStorage, key)
  if (saved) {
    try {
      const { objective, template } = JSON.parse(saved)
      if (typeof objective === 'string' && (template === 'auto' || template === 'product-launch')) return { objective, template }
    } catch { /* A previous text-only draft can still be edited. */ }
    return { objective: saved, template: 'auto' }
  }
  return { objective: initialObjective, template: 'auto' }
}

export default function GoalTaskStarter({ projectId, zh, initialObjective, disabled, onSubmitting, onClose }: Props) {
  const draftKey = `project-goal:${projectId}`
  const [{ objective, template }, setDraft] = useState(() => loadDraft(draftKey, initialObjective))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const lock = useRef(false)
  const mounted = useRef(false)
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  function update(draft: Draft) {
    setDraft(draft)
    setError('')
    writeComposerDraft(localStorage, draftKey, JSON.stringify(draft))
  }

  async function submit() {
    if (disabled || lock.current || !objective.trim()) return
    lock.current = true
    onSubmitting(true)
    setBusy(true)
    setError('')
    try {
      const client = createProjectGoalSubmissionClient(localStorage, {
        prepare: input => window.agentDesk.prepareProjectGoalTask(input)
      })
      const receipt = await client.submit({ projectId, objective: objective.trim(), template, mode: 'plan' })
      if (!mounted.current) return
      const { sessionId } = receipt
      const loaded = await useStore.getState().syncSession(sessionId)
      if (!mounted.current) return
      const state = useStore.getState()
      const meta = state.sessions[sessionId]?.meta
      if (!loaded || receipt.kind !== 'plan' || meta?.id !== sessionId || meta.workspaceId !== projectId ||
        meta.goalId !== receipt.goalId || meta.workItemId !== receipt.workItemId || meta.status === 'closed') {
        throw new Error(zh ? '计划已生成，暂时无法打开。请保留原目标重试。' : 'Plan created. Retry with the same goal to open it.')
      }
      state.selectSession(sessionId)
      requestTaskPlanNavigation(sessionId)
      client.acknowledge(receipt.requestId)
      // A late response must never erase Home's input or a different project's edits.
      if (readComposerDraft(localStorage, draftKey) === JSON.stringify({ objective, template })) {
        writeComposerDraft(localStorage, draftKey, '')
      }
      onClose()
    } catch (reason) {
      if (mounted.current) setError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      lock.current = false
      if (mounted.current) {
        setBusy(false)
        onSubmitting(false)
      }
    }
  }

  return (
    <details data-goal-task-starter>
      <DisclosureSummary>{zh ? '按目标生成计划' : 'Plan from a goal'}</DisclosureSummary>
      <form className="project-goal-form" aria-busy={busy}
        onSubmit={event => { event.preventDefault(); void submit() }}>
        <EGField label={zh ? '要完成什么？' : 'What should this task achieve?'} required>
          <EGTextarea data-goal-task-objective rows={3} required disabled={disabled || busy} value={objective}
            onChange={event => update({ objective: event.currentTarget.value, template })} />
        </EGField>
        <details className="project-goal-options" data-goal-task-options>
          <DisclosureSummary>{zh ? '计划模板' : 'Plan template'}</DisclosureSummary>
          <EGSelect native data-goal-task-template aria-label={zh ? '计划模板' : 'Plan template'}
            value={template} disabled={disabled || busy}
            onChange={event => update({ objective, template: event.currentTarget.value === 'product-launch' ? 'product-launch' : 'auto' })}>
            <option value="auto">{zh ? '自动选择' : 'Automatic'}</option>
            <option value="product-launch">{zh ? '产品发布' : 'Product launch'}</option>
          </EGSelect>
        </details>
        {error && <div role="alert" data-goal-task-error>{error}</div>}
        <div className="project-goal-actions">
          <small id="goal-local-note" data-goal-local-note>{zh ? '只在本机生成待审核计划，不发送给模型，也不执行任务。' : 'Creates a plan locally for review. Nothing is sent to a model or executed.'}</small>
          <EGButton data-goal-task-submit aria-describedby="goal-local-note" variant="primary" type="submit" loading={busy} disabled={!objective.trim() || busy || disabled}>
            {zh ? '生成计划' : 'Create plan'}
          </EGButton>
        </div>
      </form>
    </details>
  )
}
