import { useLayoutEffect, useRef } from 'react'
import { create } from 'zustand'
import { EGButton } from '../design-system'
import { useStore } from '../store'
import { useT } from '../i18n'
import { DisclosureSummary } from './DisclosureSummary'
import { describeDesktopApproval } from './desktop-assist/approval'
import './permission-write.css'
import type { PermissionRequestInfo } from '../../../shared/types'

const GUI_TEMPORARY_GRANT_MESSAGE = 'gui-scoped-grant:5m'
const TOOL_TEMPORARY_GRANT_MESSAGE = 'tool-scoped-grant:5m'
const SENSITIVE_INPUT_KEY = /(authorization|cookie|password|secret|token|api[-_]?key|credential)/i

export function formatPermissionInput(input: unknown): string {
  if (input === undefined) return ''
  if (!input || typeof input !== 'object') return String(input)
  try {
    return JSON.stringify(redactSensitiveInput(input, new WeakSet<object>()), null, 2)
  } catch {
    return '[unserializable input]'
  }
}

function redactSensitiveInput(value: unknown, seen: WeakSet<object>, key = ''): unknown {
  if (SENSITIVE_INPUT_KEY.test(key)) return '[REDACTED]'
  if (!value || typeof value !== 'object') return value
  if (seen.has(value)) return '[circular]'
  seen.add(value)
  if (Array.isArray(value)) return value.map((item) => redactSensitiveInput(item, seen))
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>).map(([childKey, childValue]) => [
      childKey,
      redactSensitiveInput(childValue, seen, childKey)
    ])
  )
}

function fileWriteInput(req: PermissionRequestInfo) {
  if (req.toolName !== 'write_file' || !req.input || typeof req.input !== 'object' || Array.isArray(req.input)) return
  const { path, content, ...other } = req.input as Record<string, unknown>
  if (typeof path !== 'string' || !path.trim() || typeof content !== 'string') return
  // Apply the same recursive redaction to the key/value view and the JSON view.
  const extra = redactSensitiveInput(other, new WeakSet<object>()) as Record<string, unknown>
  return { path, content, extra: Object.entries(extra) }
}

function FileWriteInput({ file, zh }: {
  file: NonNullable<ReturnType<typeof fileWriteInput>>
  zh: boolean
}): React.JSX.Element {
  return (
    <div className="permission-write">
      <code className="permission-write-path" dir="ltr">{file.path}</code>
      <div className="permission-write-impact">
        {zh ? '若文件已存在，将覆盖全部内容。' : 'If the file exists, all its contents will be replaced.'}
      </div>
      {file.extra.length > 0 && (
        <dl className="permission-write-extra" aria-label={zh ? '其他参数' : 'Other parameters'}>
          {file.extra.map(([key, value]) => (
            <div key={key}><dt>{key}</dt><dd>{formatPermissionInput(value)}</dd></div>
          ))}
        </dl>
      )}
      {file.content.length > 0 ? (
        <pre className="permission-write-content" tabIndex={0} role="region"
          aria-label={zh ? '将写入的完整正文' : 'Full contents to write'}>{file.content}</pre>
      ) : <strong className="permission-write-empty">{zh ? '将写入空文件' : 'This writes an empty file'}</strong>}
    </div>
  )
}

// 只保存当前窗口的提交状态。决定和结算仍由主进程负责，IPC 返回不等于已结算。
type Submission = 'waiting' | 'unknown' | 'checking'
const useSubmissions = create<Record<string, Submission>>(() => ({}))
const submissionKey = (session: string, id: string, instanceId?: string) =>
  JSON.stringify([session, instanceId, id])
const pending = (session: string, id: string, instanceId?: string) => {
  const current = useStore.getState().sessions[session]
  return current?.permissionInstanceId === instanceId && current?.pendingPermissions.some(p => p.requestId === id)
}

const subscriptions = new Map<string, () => void>()
function releaseSubmission(key: string) {
  subscriptions.get(key)?.()
  subscriptions.delete(key)
  useSubmissions.setState(current => {
    const next = { ...current }
    delete next[key]
    return next
  }, true)
}

function begin(session: string, id: string, key: string, instanceId?: string): () => void {
  useSubmissions.setState({ [key]: 'waiting' })
  // 订阅持续到待办退出队列，切换会话或重挂卡片不会解锁。
  const unsubscribe = useStore.subscribe(() => {
    if (!pending(session, id, instanceId)) releaseSubmission(key)
  })
  let timeout: number | undefined
  const dispose = () => {
    unsubscribe()
    window.clearTimeout(timeout)
  }
  subscriptions.set(key, dispose)
  const unknown = () => {
    if (subscriptions.get(key) === dispose && useSubmissions.getState()[key] === 'waiting') {
      useSubmissions.setState({ [key]: 'unknown' })
    }
  }
  // Start before IPC. A lost request or receipt may never settle its Promise.
  timeout = window.setTimeout(unknown, 3000)
  return unknown
}

export default function PermissionBar({ sessionId, requests }: {
  sessionId: string
  requests: PermissionRequestInfo[]
}): React.JSX.Element | null {
  const last = useRef<{ x: number; y: number; time: number } | null>(null)
  const sync = useStore(s => s.sessions[sessionId]?.permissionSync)
  const instance = useStore(s => s.sessions[sessionId]?.permissionInstanceId)
  const zh = useStore(s => s.settings.language === 'zh')
  const blocked = sync === 'syncing' || sync === 'error'
  const singleRecheck = useSubmissions(s => requests.length === 1 &&
    s[submissionKey(sessionId, requests[0].requestId, instance)] === 'unknown')
  if (!requests.length && sync !== 'error') return null

  // 立即回执可能让下一张卡片移到原按钮位置。第二击不能替另一项作决定。
  const acceptClick = (e: React.MouseEvent) => {
    if (e.detail === 0) return true
    const previous = last.current
    last.current = { x: e.clientX, y: e.clientY, time: e.timeStamp }
    return e.detail === 1 && (!previous || e.timeStamp - previous.time > 500 ||
      Math.hypot(e.clientX - previous.x, e.clientY - previous.y) > 6)
  }
  return (
    <div className="permission-bar" data-permission-state={sync ?? 'pending'} aria-busy={sync === 'syncing'}>
      {blocked && <div className="permission-sync" role="status">
        <span>{sync === 'error'
          ? (zh ? '暂时无法确认审批状态' : 'Approval status is unavailable.')
          : (zh ? '正在核对审批状态…' : 'Checking approvals…')}</span>
        {sync === 'error' && !singleRecheck && <EGButton type="button" variant="secondary" size="sm"
          onClick={() => void useStore.getState().refreshPermissions(sessionId)}>
          {zh ? '重新同步' : 'Retry'}
        </EGButton>}
      </div>}
      {requests.map(req => {
        const id = submissionKey(sessionId, req.requestId, instance)
        return <PermissionCard key={id} id={id} session={sessionId} instance={instance} req={req} blocked={blocked} acceptClick={acceptClick} />
      })}
    </div>
  )
}

function PermissionCard({ id, session, instance, req, blocked, acceptClick }: {
  id: string
  session: string
  instance?: string
  req: PermissionRequestInfo
  blocked: boolean
  acceptClick: (event: React.MouseEvent) => boolean
}): React.JSX.Element {
  const t = useT()
  const zh = useStore(s => s.settings.language === 'zh')
  const state = useSubmissions(s => s[id])
  const title = useRef<HTMLDivElement>(null)
  const card = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const node = card.current
    return () => {
      if (!node?.contains(document.activeElement)) return
      const parent = node.parentElement
      const chat = node.closest('.chat')
      queueMicrotask(() => {
        if (document.activeElement !== document.body || useStore.getState().activeId !== session) return
        const target = (parent?.isConnected ? parent.querySelector<HTMLElement>('.permission-title') : null) ??
          chat?.querySelector<HTMLElement>('.composer-input:not(:disabled)')
        target?.focus()
      })
    }
  }, [session])

  function focusTitle({ currentTarget }: React.MouseEvent) {
    const heading = title.current
    if (!heading || currentTarget.ownerDocument.activeElement !== currentTarget) return
    heading.focus({ preventScroll: true })
    if (heading.ownerDocument.activeElement !== heading) return
    // Reading a long request can leave its heading far outside the viewport.
    // Adjust only this card and its queue, never the surrounding conversation.
    if (heading.parentElement) heading.parentElement.scrollTop = 0
    const queue = card.current?.parentElement
    if (!queue) return
    const box = queue.getBoundingClientRect()
    const line = heading.getBoundingClientRect()
    if (line.top < box.top) queue.scrollTop += line.top - box.top
    else if (line.bottom > box.bottom) queue.scrollTop += line.bottom - box.bottom
  }

  function decide(event: React.MouseEvent, allow: boolean, message?: string) {
    if (blocked || useSubmissions.getState()[id] || !pending(session, req.requestId, instance)) return
    if (!acceptClick(event)) {
      focusTitle(event)
      return
    }
    const unknown = begin(session, req.requestId, id, instance)
    focusTitle(event)
    void useStore.getState().respondPermission(session, req.requestId, allow, message).catch(unknown)
  }

  async function verify(event: React.MouseEvent) {
    if (useSubmissions.getState()[id] !== 'unknown' || !pending(session, req.requestId, instance) ||
      useStore.getState().sessions[session]?.permissionSync === 'syncing' || !acceptClick(event)) return
    const current = subscriptions.get(id)
    useSubmissions.setState({ [id]: 'checking' })
    focusTitle(event)
    try {
      const confirmed = await useStore.getState().refreshPermissions(session)
      if (subscriptions.get(id) !== current || useSubmissions.getState()[id] !== 'checking') return
      // Rechecking never resends a decision. A missing item is already
      // removed by the store, and its subscription has been released.
      if (confirmed) releaseSubmission(id)
      else useSubmissions.setState({ [id]: 'unknown' })
    } catch {
      if (subscriptions.get(id) === current && useSubmissions.getState()[id] === 'checking') useSubmissions.setState({ [id]: 'unknown' })
    }
  }
  const file = fileWriteInput(req)
  const desktop = req.desktopApproval
  const inputText = formatPermissionInput(req.input)
  const parameters = inputText && (
    <pre className="permission-detail" aria-label={zh ? `${req.toolName} 权限请求参数` : `${req.toolName} permission input`}>
      {inputText}
    </pre>
  )
  const risk = (file || desktop) && req.riskLevel && {
    low: zh ? '低风险' : 'Low risk', medium: zh ? '中风险' : 'Medium risk',
    high: zh ? '高风险' : 'High risk', critical: zh ? '极高风险' : 'Critical risk'
  }[req.riskLevel]
  return (
    <div ref={card} className="permission-card">
      <div className="permission-info">
        <div className="permission-title" tabIndex={-1} ref={title}>
          {desktop ? <>{describeDesktopApproval(desktop,zh)} {desktop.label && <bdi>“{desktop.label}”</bdi>} <code>{desktop.ref}</code></>
            : <>{file ? (zh ? '请求写入文件' : 'Request to write a file') : t('permissionRequest')} <code>{req.toolName}</code></>}
          {risk && <span className="permission-write-risk">{risk}</span>}
        </div>
        {state && <div role="status" className="permission-reason">
          {state === 'unknown' ? (zh ? '提交结果未知，请核对待办。' : 'Result unknown. Check the pending request.')
            : state === 'checking' ? (zh ? '正在核对…' : 'Checking…')
              : (zh ? '等待处理结果…' : 'Waiting for confirmation…')}
        </div>}
        {desktop ? (
          <div className="permission-write" data-desktop-approval={desktop.op}>
            <div className="permission-write-path"><bdi>{desktop.app}</bdi> · <bdi>{desktop.title}</bdi></div>
            {desktop.op==='set' && <pre className="permission-write-content" dir="auto">{desktop.text}</pre>}
            <div className="permission-write-impact">{desktop.op==='point'
              ? (zh?'仅显示位置，不点击或写入。':'Shows the location without clicking or writing.')
              : (zh?'仅本次生效。更新后的控件名称和状态将发给已选模型。':'One time only. Updated control labels and state go to the selected model.')}</div>
            {req.duplicateExecutionId && <strong role="alert">{zh?'检测到可能重复的操作，请先核对。':'Possible duplicate. Check before allowing.'}</strong>}
            <details className="permission-write-raw">
              <DisclosureSummary>{zh?'查看参数和权限范围':'Parameters and permission scope'}</DisclosureSummary>
              <code>{req.toolName}</code>
              {parameters}
              <div className="permission-reason">{req.decisionReason}</div>
              <div className="permission-reason">{zh?'权限规则按以下能力核对':'Permission checks cover'} · {req.capabilities.join(', ')}</div>
            </details>
          </div>
        ) : file ? (
          <>
            <FileWriteInput file={file} zh={zh} />
            <details className="permission-write-raw">
              <DisclosureSummary>{zh ? '原始参数' : 'Raw parameters'}</DisclosureSummary>
              {parameters}
            </details>
          </>
        ) : parameters}
        {!desktop && req.decisionReason && <div className="permission-reason">{req.decisionReason}</div>}
        {!desktop && (req.capabilities?.length ?? 0) > 0 && (
          <div className="permission-capabilities">
            <span>{t('permissionRequestCapabilities')}</span>
            {req.capabilities.map((capability) => <code key={capability}>{capability}</code>)}
          </div>
        )}
        {file && req.effectScope?.summary && !req.toolGrantScope &&
          <div className="permission-reason">{req.effectScope.summary}</div>}
        {req.guiGrantScope && <div className="permission-reason">{t('allowTemporary')} · {req.guiGrantScope}</div>}
        {req.toolGrantScope && <div className="permission-reason">{t('allowTemporary')} · {req.toolGrantScope}</div>}
      </div>
      <div className="permission-actions" onPointerDownCapture={e => {
        if ((e.target as Element).closest('button:disabled')) e.preventDefault()
      }}>
        {state === 'unknown' && <EGButton variant="secondary" className="btn" onClick={e => void verify(e)}>
          {zh ? '核对待办' : 'Check request'}
        </EGButton>}
        <EGButton variant="approve" className="btn btn-primary" disabled={blocked || !!state} onClick={e => decide(e, true)}>
          {desktop ? (zh?'允许这一次':'Allow once') : t('allow')}
        </EGButton>
        {req.guiGrantScope && (
          <EGButton variant="approve" className="btn btn-ghost" title={req.guiGrantScope} disabled={blocked || !!state}
            onClick={e => decide(e, true, GUI_TEMPORARY_GRANT_MESSAGE)}>
            {t('allowTemporary')}
          </EGButton>
        )}
        {req.toolGrantScope && (
          <EGButton variant="approve" className="btn btn-ghost" title={req.toolGrantScope} disabled={blocked || !!state}
            onClick={e => decide(e, true, TOOL_TEMPORARY_GRANT_MESSAGE)}>
            {t('allowTemporary')}
          </EGButton>
        )}
        <EGButton variant="secondary" className="btn btn-ghost" disabled={blocked || !!state} onClick={e => decide(e, false)}>
          {t('deny')}
        </EGButton>
      </div>
    </div>
  )
}
