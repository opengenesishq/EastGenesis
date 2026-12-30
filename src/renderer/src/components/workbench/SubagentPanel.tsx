import { PanelClose, PanelHeader } from './PanelHeader'
import { useMemo, useState } from 'react'
import { formatCost, formatTime } from '../../format'
import TaskDagGraph from '../TaskDagGraph'
import type {
  SessionMeta,
  SessionStatus,
  SubagentDispatchResult,
  SubagentResult,
  TaskDagDispatchResult,
  TaskDagExecutionView
} from '../../../../shared/types'
import { MAX_DIRECT_SUBAGENT_TASKS } from '../../../../shared/agent-capacity-policy'
import { EGButton, EGCheck, EGInput, EGSelect, EGTextarea } from '../../design-system'
import './subagent-panel.css'

interface SubagentPanelProps {
  zh?: boolean
  childSessions?: SessionMeta[]
  busy?: boolean
  error?: string
  message?: string
  lastResult?: SubagentDispatchResult
  dagExecution?: TaskDagExecutionView
  childResults?: Record<string, SubagentResult>
  onClose?: () => void
  onSelectChild?: (sessionId: string) => void
  onDispatch: (tasksText: string) => Promise<SubagentDispatchResult | undefined>
  onDecomposeAndDispatch: (
    request: string,
    options?: { autoMerge?: boolean; verificationCommand?: string }
  ) => Promise<TaskDagDispatchResult | undefined>
}

const EXAMPLE_TASKS = [
  'builder: 实现功能与交互',
  'reviewer: 补测试并复核实现'
].join('\n')

const DAG_EXAMPLE_REQUEST = '例如，开发登录页面并补充测试'

function parseCount(text: string): number {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, MAX_DIRECT_SUBAGENT_TASKS + 1).length
}

function statusLabel(status: SessionStatus): string {
  switch (status) {
    case 'starting':
      return '启动中'
    case 'running':
      return '运行中'
    case 'idle':
      return '空闲'
    case 'error':
      return '错误'
    case 'closed':
      return '已关闭'
    default:
      return status
  }
}

export default function SubagentPanel({
  zh = true,
  childSessions = [],
  busy = false,
  error,
  childResults = {},
  dagExecution,
  lastResult,
  message,
  onClose,
  onSelectChild,
  onDispatch,
  onDecomposeAndDispatch
}: SubagentPanelProps): React.JSX.Element {
  const [manual, setManual] = useState(false)
  const [tasksText, setTasksText] = useState('')
  const [requestText, setRequestText] = useState('')
  const [autoMerge, setAutoMerge] = useState(false)
  const [verificationCommand, setVerificationCommand] = useState('npm.cmd run test:dag')
  const taskCount = useMemo(() => parseCount(tasksText), [tasksText])
  const invalid = taskCount === 0 || taskCount > MAX_DIRECT_SUBAGENT_TASKS
  const requestInvalid = requestText.trim().length === 0

  const template = zh ? EXAMPLE_TASKS : 'builder: Implement the feature\nreviewer: Add tests and review the change'
  const requestLabel = zh ? '要完成什么？' : 'What should the agents do?'
  return (
    <section className="subagent-panel">
      <PanelHeader title={zh ? '子任务' : 'Subtasks'}
        subtitle={zh ? '每个子任务在独立工作树中运行。' : 'Each subtask runs in its own worktree.'}>
        {onClose && <PanelClose label={zh ? '关闭' : 'Close'} onClick={onClose} />}
      </PanelHeader>
      {error && <div className="notice notice-error subagent-panel-notice" role="alert">{error}</div>}
      {message && <div className="notice notice-info subagent-panel-notice" role="status">{message}</div>}
      <div className="subagent-panel-body">
        <EGSelect native aria-label={zh ? '派发方式' : 'Dispatch mode'} value={manual ? 'manual' : 'auto'}
          disabled={busy} onChange={event => setManual(event.target.value === 'manual')}>
          <option value="auto">{zh ? '自动拆解任务' : 'Break down a request'}</option>
          <option value="manual">{zh ? '手动分配任务' : 'Assign tasks manually'}</option>
        </EGSelect>
        {manual ? (
          <>
            <label className="subagent-panel-label" htmlFor="subagent-tasks">
              {zh ? '每行一个任务，可指定角色' : 'One task per line, optionally with a role'} · {taskCount}/{MAX_DIRECT_SUBAGENT_TASKS}
            </label>
            <EGTextarea id="subagent-tasks" className="subagent-panel-textarea" rows={4}
              value={tasksText} placeholder={template} disabled={busy} spellCheck={false}
              onChange={event => setTasksText(event.target.value)} />
            {!tasksText && (
              <EGButton variant="text" size="sm" disabled={busy} onClick={() => setTasksText(template)}>
                {zh ? '填入开发与复核示例' : 'Use example tasks'}
              </EGButton>
            )}
            {taskCount > MAX_DIRECT_SUBAGENT_TASKS && (
              <div className="subagent-panel-warning" role="alert">
                {zh ? `最多直接派发 ${MAX_DIRECT_SUBAGENT_TASKS} 个任务，更多任务请用自动拆解。`
                  : `For more than ${MAX_DIRECT_SUBAGENT_TASKS} tasks, use automatic breakdown.`}
              </div>
            )}
            <EGButton variant="primary" loading={busy} disabled={invalid} onClick={() => void onDispatch(tasksText)}>
              {zh ? '派发子任务' : 'Assign tasks'}
            </EGButton>
          </>
        ) : (
          <>
            <label className="subagent-panel-label" htmlFor="subagent-request">{requestLabel}</label>
            <EGTextarea id="subagent-request" className="subagent-panel-textarea" rows={4}
              value={requestText} placeholder={zh ? DAG_EXAMPLE_REQUEST : 'For example, build and test sign-in'}
              disabled={busy} spellCheck={false} onChange={event => setRequestText(event.target.value)} />
            <EGCheck label={zh ? '完成后自动合并' : 'Merge automatically on completion'}
              checked={autoMerge} disabled={busy} onChange={event => setAutoMerge(event.currentTarget.checked)} />
            {autoMerge && (
              <label className="subagent-verify">
                {zh ? '验收命令' : 'Verification command'}
                <EGInput bare value={verificationCommand} disabled={busy} spellCheck={false}
                  placeholder="npm.cmd run test:dag" onChange={event => setVerificationCommand(event.target.value)} />
              </label>
            )}
            <EGButton variant="primary" loading={busy} disabled={requestInvalid}
              onClick={() => void onDecomposeAndDispatch(requestText, { autoMerge, verificationCommand })}>
              {zh ? '拆解并派发' : 'Break down and assign'}
            </EGButton>
          </>
        )}
        {dagExecution && <TaskDagGraph zh={zh} execution={dagExecution} onSelectSession={onSelectChild} />}

        {lastResult && <section className="subagent-panel-result">
          <div className="subagent-panel-result-head">
            <span>{zh ? '最近派发' : 'Last dispatch'}</span>
            <b>{lastResult.children.length} · {lastResult.orchestrationId.slice(0, 8)}</b>
          </div>
          <div className="subagent-panel-child-list">
            {lastResult.children.map((child) => (
              <div key={child.meta.id} className="subagent-panel-child">
                <span className="subagent-panel-child-role">{child.meta.childRole || child.taskId}</span>
                <span className="subagent-panel-child-title">{child.meta.title}</span>
                <code className="subagent-panel-child-path">{child.meta.worktreePath || child.meta.cwd}</code>
              </div>
            ))}
          </div>
        </section>}

        {Object.keys(childResults).length > 0 && <section className="subagent-panel-result">
          <div className="subagent-panel-result-head">
            <span>{zh ? '执行结果' : 'Results'}</span>
            <b>{Object.keys(childResults).length}</b>
          </div>
          <div className="subagent-panel-child-list">
            {Object.entries(childResults).map(([key, result]) => (
              <EGButton bare disabled={!onSelectChild}
                key={key}
                className="subagent-panel-child subagent-panel-child-button"
                onClick={() => onSelectChild?.(result.childSessionId)}
              >
                <span className={`subagent-panel-live-status status-${result.status === 'error' ? 'error' : 'idle'}`}>
                  {result.status === 'error' ? (zh ? '错误' : 'Error') : (zh ? '完成' : 'Done')}
                </span>
                <span className="subagent-panel-child-title">
                  {result.childRole || result.childTaskId || result.childSessionId.slice(0, 8)}
                </span>
                <span className="subagent-panel-child-path" title={result.resultText || ''}>
                  {result.resultText || (zh ? '无摘要' : 'No summary')}
                </span>
                <span className="subagent-panel-child-meta">
                  {formatCost(result.costUsd ?? 0)}
                  {result.durationMs !== undefined ? ` · ${Math.round(result.durationMs / 1000)}s` : ''}
                </span>
              </EGButton>
            ))}
          </div>
        </section>}

        {childSessions.length > 0 && <section className="subagent-panel-result">
          <div className="subagent-panel-result-head">
            <span>{zh ? '子任务会话' : 'Subtask sessions'}</span>
            <b>{childSessions.length}</b>
          </div>
          <div className="subagent-panel-child-list">
            {childSessions.map((child) => (
              <EGButton bare disabled={!onSelectChild}
                key={child.id}
                className="subagent-panel-child subagent-panel-child-button"
                onClick={() => onSelectChild?.(child.id)}
              >
                <span className={`subagent-panel-live-status status-${child.status}`}>
                  {zh ? statusLabel(child.status) : child.status}
                </span>
                <span className="subagent-panel-child-title">
                  {child.childRole || child.childTaskId || 'child'} · {child.title}
                </span>
                <code className="subagent-panel-child-path" title={child.worktreePath || child.cwd}>
                  {child.worktreePath || child.cwd}
                </code>
                <span className="subagent-panel-child-meta">
                  {formatCost(child.costUsd)} · {formatTime(child.createdAt)}
                  {child.orchestrationId ? ` · ${child.orchestrationId.slice(0, 8)}` : ''}
                </span>
              </EGButton>
            ))}
          </div>
        </section>}
      </div>
    </section>
  )
}
