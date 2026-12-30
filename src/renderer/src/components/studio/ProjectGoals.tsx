import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { MANAGED_PERSONAL_WORKSPACE_ID, type Goal, type GoalStatus, type ProjectWorkspace, type ProjectWorkspaceKind } from '../../../../shared/project-workspace-types'
import { EGButton, EGField, EGInput, EGModal, EGSelect } from '../../design-system'
import { isTopFocusLayer } from '../../hooks/use-focus-trap'
import ProjectGoalForm from './ProjectGoalForm'
import GoalTaskStarter from './GoalTaskStarter'
import { DisclosureSummary } from '../DisclosureSummary'
import './project-goals.css'

const states: Record<GoalStatus, [string, string]> = {
  draft: ['草稿', 'Draft'], planned: ['已规划', 'Planned'], running: ['执行中', 'Running'],
  waiting_approval: ['待审批', 'Awaiting approval'], blocked: ['受阻', 'Blocked'], verifying: ['待验证', 'Verifying'],
  completed: ['已完成', 'Completed'], failed: ['失败', 'Failed'], cancelled: ['已取消', 'Cancelled'], archived: ['已归档', 'Archived']
}
type Page = 'list' | 'project' | 'new' | Goal
type Props = { zh: boolean; initialObjective: string; onClose: () => void }

export default function ProjectGoals({ zh, initialObjective, onClose }: Props) {
  const [projects, setProjects] = useState<ProjectWorkspace[]>([])
  const [projectId, setProjectId] = useState('')
  const [goals, setGoals] = useState<Goal[]>([])
  const [bound, setBound] = useState(new Set<string>())
  const [page, setPage] = useState<Page>('list')
  const [confirm, setConfirm] = useState('')
  const [busy, setBusy] = useState(false)
  const [preparing, setPreparing] = useState(false)
  const pending = busy || preparing
  const [error, setError] = useState('')
  const lock = useRef(false)
  const generation = useRef(0)
  const panel = useRef<HTMLElement>(null)
  const returnTo = useRef<'new' | 'project' | { id: string; edit: boolean } | null>(null)
  const api = window.agentDesk
  const back = () => {
    if (lock.current) return
    if (page === 'project' || page === 'new') returnTo.current = page
    else if (typeof page === 'object') returnTo.current = { id: page.id, edit: true }
    else if (confirm) returnTo.current = { id: confirm, edit: false }
    setConfirm('')
    setError('')
    setPage('list')
  }
  // The same modal hosts child forms. Returning recreates the list, so the
  // originating element may no longer exist. Never target a different goal.
  useLayoutEffect(() => {
    const root = panel.current
    const origin = returnTo.current
    if (page !== 'list' || confirm || !root || !origin) return
    returnTo.current = null
    if (!isTopFocusLayer(root.closest('[role="dialog"]'))) return
    const refresh = root.querySelector<HTMLButtonElement>('[data-studio-action="refresh"]')
    let trigger: HTMLElement | null = null
    if (typeof origin === 'string') {
      trigger = root.querySelector(origin === 'new' ? '[data-goal-action="create"]' : '[data-studio-action="create-project"]')
    } else {
      const row = Array.from(root.querySelectorAll<HTMLDetailsElement>('details[data-goal-id]'))
        .find(item => item.dataset.goalId === origin.id)
      // Editing unmounts the row. Dismissing an inline confirmation must
      // respect a deliberate collapse while the choice was still open.
      if (row && origin.edit) row.open = true
      if (row?.open) trigger = row.querySelector(origin.edit ? '[data-goal-action="edit"]' : '[data-goal-transition]')
      trigger ??= row?.querySelector('summary') ?? null
    }
    const target = trigger?.getClientRects().length && !trigger.matches(':disabled') ? trigger : refresh
    target?.focus()
  }, [page, confirm])
  const close = () => {
    if (lock.current) return
    if (page === 'list' && !confirm) onClose()
    else back()
  }
  const load = async (preferred = '') => {
    const version = ++generation.current
    setBusy(true)
    setError('')
    setConfirm('')
    try {
      const choices = (await api.listProjectWorkspaces()).filter(item => item.status === 'active' && item.id !== MANAGED_PERSONAL_WORKSPACE_ID)
      const id = choices.find(item => item.id === preferred)?.id ?? choices[0]?.id ?? ''
      const [next, items] = id ? await Promise.all([
        api.listProjectGoals(id, { includeArchived: true }), api.listProjectWorkItems(id, { includeArchived: true })
      ]) : [[], []]
      if (version !== generation.current) return
      setProjects(choices)
      setProjectId(id)
      setGoals(next.slice().sort((a, b) => b.updatedAt - a.updatedAt))
      setBound(new Set(items.map(item => item.goalId).filter((id): id is string => Boolean(id))))
    } catch (reason) {
      if (version === generation.current) setError(String(reason))
    } finally {
      if (version === generation.current) setBusy(false)
    }
  }
  useEffect(() => {
    void load()
    return () => { generation.current++ }
  }, [])
  const mutate = async (operation: () => Promise<Goal | ProjectWorkspace>) => {
    if (lock.current || pending) return
    lock.current = true
    setBusy(true)
    setError('')
    try {
      const result = await operation()
      setPage('list')
      await load('projectId' in result ? result.projectId : result.id)
    } catch (reason) {
      const detail = String(reason)
      setError(detail.includes('stale_revision')
        ? (zh ? '目标已在别处更新。请先复制需要保留的改动，再取消并刷新。' : 'Updated elsewhere. Copy your edits, cancel and refresh.') + ' (stale_revision)'
        : detail)
    } finally {
      lock.current = false
      setBusy(false)
    }
  }
  const title = page === 'list' ? (zh ? '项目目标' : 'Project goals')
    : page === 'project' ? (zh ? '新建项目' : 'New project')
      : page === 'new' ? (zh ? '新建目标' : 'New goal') : (zh ? '编辑目标' : 'Edit goal')
  const note = error && <div role="alert" data-goal-control-error>{error}</div>
  const renderGoal = (goal: Goal) => {
    const terminal = ['cancelled', 'failed', 'completed'].includes(goal.status)
    const revision = { expectedRevision: goal.revision }
    const isBound = bound.has(goal.id)
    return (
      <details key={goal.id} data-goal-id={goal.id} data-goal-revision={goal.revision} data-status={goal.status}>
        <DisclosureSummary><span className="project-goal-title">{goal.title}</span> <small>{states[goal.status][zh ? 0 : 1]} · v{goal.revision}</small></DisclosureSummary>
        <p>{goal.objective}</p>
        {goal.acceptance.length > 0 && <ul>{goal.acceptance.map(item => <li key={item.id}>{item.criterion}</li>)}</ul>}
        <div className="project-goal-actions">
          {goal.status === 'archived' ? (
            <EGButton data-goal-action="restore" disabled={pending} onClick={() => void mutate(() => api.restoreProjectGoal(goal.id, revision))}>
              {zh ? '恢复' : 'Restore'}
            </EGButton>
          ) : terminal ? (
            <EGButton data-goal-action="archive" disabled={pending} onClick={() => void mutate(() => api.archiveProjectGoal(goal.id, revision))}>
              {zh ? '归档' : 'Archive'}
            </EGButton>
          ) : isBound || goal.status !== 'draft' ? (
            <small>{zh ? '请在对应任务内修订目标并重新核对计划。' : 'Revise this goal and review its plan in the linked task.'}</small>
          ) : confirm === goal.id ? (
            <>
              <EGButton onClick={back} disabled={pending}>{zh ? '保留草稿' : 'Keep draft'}</EGButton>
              <EGButton variant="danger" data-goal-confirm="cancelled" disabled={pending}
                onClick={() => void mutate(() => api.transitionProjectGoal(goal.id, 'cancelled', revision))}>
                {zh ? '确认取消目标' : 'Confirm cancellation'}
              </EGButton>
            </>
          ) : (
            <>
              <EGButton variant="ghost" data-goal-transition="cancelled" disabled={pending} onClick={() => setConfirm(goal.id)}>
                {zh ? '取消目标' : 'Cancel goal'}
              </EGButton>
              <EGButton data-goal-action="edit" disabled={pending} onClick={() => { setError(''); setPage(goal) }}>
                {zh ? '编辑' : 'Edit'}
              </EGButton>
            </>
          )}
        </div>
      </details>
    )
  }
  return createPortal(
    <EGModal open title={title} lang={zh ? 'zh' : 'en'} onClose={close} onCloseOnOverlayClick={page === 'list'}>
      <section ref={panel} data-project-goals={projectId} className="project-goals" aria-busy={pending}>
        {page === 'list' ? <>
          <div className="project-goal-actions">
            {projects.length > 0 && <EGSelect native data-goal-project aria-label={zh ? '项目' : 'Project'} value={projectId}
              disabled={pending} onChange={event => void load(event.currentTarget.value)}>
              {projects.map(project => <option value={project.id} key={project.id}>{project.name}</option>)}
            </EGSelect>}
            <EGButton variant="ghost" data-studio-action="refresh" disabled={pending} onClick={() => void load(projectId)}>
              {zh ? '刷新' : 'Refresh'}
            </EGButton>
            <EGButton data-studio-action="create-project" disabled={pending} onClick={() => { setError(''); setPage('project') }}>
              {zh ? '新建项目' : 'New project'}
            </EGButton>
          </div>
          {note}
          {!projectId && !busy && !error && <p>{zh ? '先建一个项目，就可以在这里管理目标。日常对话可直接在首页开始。' : 'Create a project to manage goals here. You can start a conversation directly on Home.'}</p>}
          {projectId && <>
            <GoalTaskStarter key={projectId} projectId={projectId} zh={zh} initialObjective={initialObjective}
              disabled={busy || Boolean(confirm)} onSubmitting={active => {
                lock.current = active
                setPreparing(active)
              }} onClose={onClose} />
            <div className="project-goal-actions">
              <strong>{zh ? '全部目标' : 'All goals'} · {goals.length}</strong>
              <EGButton disabled={pending} data-goal-action="create" onClick={() => { setError(''); setPage('new') }}>
                {zh ? '新建目标' : 'New goal'}
              </EGButton>
            </div>
            {goals.map(renderGoal)}
          </>}
        </> : page === 'project' ? (
          <form data-studio-form="project" className="project-goal-form" onSubmit={event => {
            event.preventDefault()
            const data = new FormData(event.currentTarget)
            const name = String(data.get('projectName')).trim()
            const kind = String(data.get('projectKind')) as ProjectWorkspaceKind
            void mutate(() => api.createProjectWorkspaceWithTemplate({ name, kind }))
          }}>
            <EGField label={zh ? '项目名称' : 'Project name'} required>
              <EGInput name="projectName" autoFocus required pattern=".*\S.*" />
            </EGField>
            <EGField label={zh ? '项目模板' : 'Project template'}>
              <EGSelect native name="projectKind" defaultValue="software">
                <option value="software">{zh ? '软件开发' : 'Software'}</option>
                <option value="research">{zh ? '研究' : 'Research'}</option>
                <option value="office">{zh ? '办公' : 'Office'}</option>
                <option value="education">{zh ? '教育' : 'Education'}</option>
              </EGSelect>
            </EGField>
            {note}
            <div className="project-goal-actions">
              <EGButton onClick={back} disabled={pending}>{zh ? '取消' : 'Cancel'}</EGButton>
              <EGButton variant="primary" type="submit" loading={busy}>{zh ? '创建项目' : 'Create project'}</EGButton>
            </div>
          </form>
        ) : (
          <ProjectGoalForm zh={zh} goal={page === 'new' ? undefined : page} close={back} busy={busy} error={error}
            save={input => void mutate(() => page === 'new'
              ? api.createProjectGoal({ projectId, ...input })
              : api.updateProjectGoal(page.id, input, { expectedRevision: page.revision }))} />
        )}
      </section>
    </EGModal>, document.body
  )
}
