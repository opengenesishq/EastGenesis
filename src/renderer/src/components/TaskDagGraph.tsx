import { useEffect, useState } from 'react'
import { EGButton } from '../design-system'
import { isTaskDagRecoveryHint, taskDagRecoveryNotice } from '../../../shared/task-dag-recovery'
import type {
  TaskDagExecutionTask,
  TaskDagExecutionView,
  TaskDagRole,
  TaskDagTaskStatus
} from '../../../shared/types'
import './task-dag-graph.css'

interface TaskDagGraphProps {
  zh?: boolean
  execution?: TaskDagExecutionView
  onSelectSession?: (sessionId: string) => void
}

const statuses: TaskDagTaskStatus[] = ['success', 'running', 'waiting', 'failed']
const statusText = {
  success: ['成功', 'Succeeded'], running: ['运行中', 'Running'],
  waiting: ['等待中', 'Waiting'], failed: ['失败', 'Failed']
}
const roles: Record<TaskDagRole, string[]> = {
  frontend: ['前端', 'Frontend'], backend: ['后端', 'Backend'], qa: ['测试', 'QA'],
  docs: ['文档', 'Docs'], devops: ['运维', 'DevOps'], review: ['复核', 'Review'], general: ['通用', 'General']
}

function publicTitle(title: string | undefined, zh: boolean): string {
  // Do not echo private blocks accidentally embedded in a generated title.
  if (!title?.trim() || /<\/?(?:think(?:ing)?|analysis|reasoning)\b/i.test(title)) {
    return zh ? '未命名任务' : 'Untitled task'
  }
  return title
}

// startedAt belongs to the latest attempt. A queued retry retains the previous
// start without an end, so it must not accumulate elapsed time in the queue.
function AttemptTime({ item, zh }: { item: TaskDagExecutionTask; zh: boolean }): React.JSX.Element | null {
  const { startedAt, completedAt, status } = item
  const live = status === 'running' && startedAt != null && completedAt == null
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (!live) return
    setNow(Date.now())
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [live, startedAt])
  const end = live ? now : completedAt
  if (status === 'waiting' || startedAt == null || end == null || end < startedAt) return null
  const seconds = (end - startedAt) / 1000
  if (!Number.isFinite(seconds)) return null
  const value = seconds > 0 && seconds < 1 ? '<1' : Math.floor(seconds)
  return <> · {value}{zh ? ' 秒' : 's'}</>
}

function attemptLabel(item: TaskDagExecutionTask, limit: number, zh: boolean): string {
  if (!item.attempts) return ''
  if (item.status === 'waiting') {
    return zh ? `已尝试 ${item.attempts} 次` : `${item.attempts} ${item.attempts === 1 ? 'attempt' : 'attempts'} made`
  }
  const retries = item.attempts - 1
  if (!retries) return zh ? '首次尝试' : 'First attempt'
  return zh ? `重试 ${retries}/${limit}` : `Retry ${retries}/${limit}`
}

// Mirror DagScheduler.dependenciesComplete. A general task can summarize a
// failed upstream, whereas a project work item requires every upstream to pass.
function dependencyNote(
  item: TaskDagExecutionTask, tasks: Map<string, TaskDagExecutionTask>,
  execution: TaskDagExecutionView, zh: boolean
): string {
  if ((item.status === 'running' || item.status === 'failed') && isTaskDagRecoveryHint(item.recoveryHint)) {
    return taskDagRecoveryNotice(item.recoveryHint, zh)
  }
  const names = (ids: string[]) => ids.map(id => publicTitle(tasks.get(id)?.task.title ||
    execution.dag.tasks.find(task => task.id === id)?.title, zh)).join(zh ? '、' : ', ')
  const deps = item.task.dependencies
  const failed = deps.filter(id => tasks.get(id)?.status === 'failed')
  if (item.task.workItemId && failed.length && !item.attempts && (item.status === 'failed' || item.status === 'waiting')) {
    return zh ? `必需上游失败，未执行 · ${names(failed)}` : `Not run. Required upstream failed · ${names(failed)}`
  }
  if (item.status !== 'waiting') {
    return deps.length ? (zh ? `依赖 · ${names(deps)}` : `Dependencies · ${names(deps)}`) : ''
  }
  if (execution.status === 'failed' || execution.completedAt != null) {
    return zh ? '调度已停止' : 'Scheduling stopped'
  }
  const pending = deps.filter(id => {
    const status = tasks.get(id)?.status
    return status !== 'success' && status !== 'failed'
  })
  if (pending.length) return zh ? `等待上游 · ${names(pending)}` : `Waiting for ${names(pending)}`
  if (item.attempts > 0 && item.attempts <= execution.maxRetries) {
    return zh ? `待重试 ${item.attempts}/${execution.maxRetries}` : `Awaiting retry ${item.attempts}/${execution.maxRetries}`
  }
  if (failed.length) return zh ? `待调度 · 上游失败可继续汇总 · ${names(failed)}`
    : `Awaiting dispatch. Can proceed after failure of ${names(failed)}`
  if (deps.length) return zh ? '依赖已就绪，待调度' : 'Dependencies met. Awaiting dispatch'
  return zh ? '待调度' : 'Awaiting dispatch'
}

export default function TaskDagGraph({
  zh = true,
  execution,
  onSelectSession
}: TaskDagGraphProps): React.JSX.Element {
  if (!execution) {
    return (
      <section className="task-dag-graph task-dag-graph-empty">
        <div className="task-dag-empty-title">{zh ? '暂无任务图' : 'No task graph yet'}</div>
        <div className="task-dag-empty-copy">{zh ? '输入需求后可自动拆解任务。' : 'Enter a request to break it down.'}</div>
      </section>
    )
  }

  const tasks = new Map(execution.tasks.map(item => [item.task.id, item]))
  const counts = { success: 0, running: 0, waiting: 0, failed: 0 }
  for (const item of execution.tasks) counts[item.status]++
  const lang = zh ? 0 : 1
  const merge = execution.autoMerge

  return (
    <section className="task-dag-graph" aria-label={zh ? '任务依赖图' : 'Task dependencies'}>
      <header className="task-dag-header">
        <div>
          <div className="task-dag-title">{publicTitle(execution.dag.title, zh)}</div>
          <div className="task-dag-subtitle">
            {zh ? `${tasks.size} 个任务 · 每项最多重试 ${execution.maxRetries} 次`
              : `${tasks.size} ${tasks.size === 1 ? 'task' : 'tasks'} · Retry limit per task ${execution.maxRetries}`}
          </div>
        </div>
        <span className={`task-dag-status status-${execution.status}`}>{statusText[execution.status][lang]}</span>
      </header>

      <div className="task-dag-counts" role="status" aria-live="polite" aria-atomic="true">
        {statuses.map(status => (
          <span key={status} data-status={status}>
            {statusText[status][lang]} <strong>{counts[status]}</strong>
          </span>
        ))}
      </div>
      <div className="task-dag-layers">
        {execution.layers.map((layer, index) => (
          <div key={`${index}:${layer.join('|')}`} className="task-dag-layer">
            <div className="task-dag-layer-label">{zh ? `第 ${index + 1} 层` : `Layer ${index + 1}`}</div>
            <div className="task-dag-layer-nodes">
              {layer.map(taskId => {
                const item = tasks.get(taskId)
                if (!item) return null
                const sessionId = item.sessionIds.at(-1)
                const className = `task-dag-node task-dag-node-${item.status}`
                const attempt = attemptLabel(item, execution.maxRetries, zh)
                const note = dependencyNote(item, tasks, execution, zh)
                // Only public task metadata belongs in this overview. The selected
                // session owns its transcript, tool output and error details.
                const content = (
                  <>
                    <span className="task-dag-node-title">{publicTitle(item.task.title, zh)}</span>
                    <span className="task-dag-node-status">{statusText[item.status][lang]}</span>
                    <span className="task-dag-node-meta">
                      {roles[item.task.role]?.[lang] ?? (zh ? '未知角色' : 'Unknown role')}{attempt && ` · ${attempt}`}
                      <AttemptTime item={item} zh={zh} />
                    </span>
                    {note && <span className="task-dag-node-deps">{note}</span>}
                  </>
                )
                return sessionId && onSelectSession ? (
                  <EGButton bare key={taskId} className={className}
                    title={zh ? '查看最近一次会话' : 'Open latest session'}
                    onClick={() => onSelectSession(sessionId)}>
                    {content}
                  </EGButton>
                ) : <div key={taskId} className={className}>{content}</div>
              })}
            </div>
          </div>
        ))}
      </div>
      {merge && (
        <section className={`task-dag-node task-dag-auto-merge task-dag-node-${merge.status}`}>
          <span className="task-dag-node-title">{zh ? '自动合并' : 'Auto-merge'}</span>
          <span className="task-dag-node-status">
            {merge.status === 'partial' ? (zh ? '部分完成' : 'Partial')
              : merge.status === 'rolled-back' ? (zh ? '已回滚' : 'Rolled back') : statusText[merge.status][lang]}
          </span>
          <span className="task-dag-node-meta">
            {zh ? '已合并' : 'Merged'} {merge.mergedCount} · {zh ? '阻塞' : 'Blocked'} {merge.blockedCount} · {zh ? '跳过' : 'Skipped'} {merge.skippedCount}
          </span>
          {merge.verification && (
            <span className="task-dag-node-note">
              {zh ? '验收' : 'Verification'} · {({
                passed: ['通过', 'Passed'], failed: ['失败', 'Failed'],
                skipped: ['已跳过', 'Skipped'], 'not-run': ['未执行', 'Not run']
              })[merge.verification.status][lang]}
            </span>
          )}
        </section>
      )}
    </section>
  )
}
