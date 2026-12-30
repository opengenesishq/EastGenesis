import { DisclosureSummary } from '../DisclosureSummary'
import { EGButton } from '../../design-system'
import { useEffect, useRef, useState } from 'react'
import { PREPARATION_WRITE_TOOLS, type PreparationPermissionView } from '../../../../shared/preparation-permission-types'
import { useStore } from '../../store'
import './preparation-permission.css'

const CHANGED = 'caogen:preparation-permission-changed'
const sender = globalThis.crypto?.randomUUID?.() ?? Math.random().toString(36)

interface Props { sessionId: string; running: boolean }

function updates(sessionId: string): BroadcastChannel | undefined {
  try { return new BroadcastChannel('eg.preparation-permission.' + sessionId) }
  catch { return undefined }
}

function invalidate(sessionId: string): void {
  window.dispatchEvent(new CustomEvent(CHANGED, { detail: sessionId }))
  // Other windows only receive an invalidation. Never send grants, paths or
  // error details, and never trust another renderer as an authority.
  const channel = updates(sessionId)
  try { channel?.postMessage({ sender, change: 'changed' }) }
  catch { /* Refocus and refresh still re-read the host. */ }
  finally { channel?.close() }
}

export default function PreparationPermission(props: Props): React.JSX.Element {
  return <SessionPreparationPermission key={props.sessionId} {...props} />
}

function SessionPreparationPermission({ sessionId, running }: Props): React.JSX.Element {
  const zh = useStore((state) => state.settings.language === 'zh')
  const strategy = useStore((state) => state.sessions[sessionId]?.meta.taskStrategy)
  const [permission, setPermission] = useState<PreparationPermissionView>()
  const [busy, setBusy] = useState(false)
  const [readError, setReadError] = useState('')
  const [writeError, setWriteError] = useState('')
  const [notice, setNotice] = useState<PreparationPermissionView>()
  const [checking, setChecking] = useState(true)
  const pending = useRef(false)
  const generation = useRef(0)
  const view = permission?.sessionId === sessionId ? permission : undefined
  const outcome = notice?.revision === view?.revision ? notice : undefined
  const refreshNow = useRef<() => void>(() => {})
  useEffect(() => {
    let active = true
    const refresh = (): void => {
      if (pending.current) return
      const request = ++generation.current
      setChecking(true)
      void window.agentDesk.getPreparationPermission(sessionId).then((result) => {
        if (!active || generation.current !== request) return
        if (result.sessionId !== sessionId) throw new Error('Session mismatch')
        setPermission(result)
        setReadError('')
        setChecking(false)
      }).catch((cause) => {
        if (!active || generation.current !== request) return
        setPermission(undefined)
        setReadError(errorText(cause))
        setChecking(false)
      })
    }
    const changed = (event: Event): void => {
      if ((event as CustomEvent<string>).detail === sessionId) refresh()
    }
    const channel = updates(sessionId)
    if (channel) channel.onmessage = ({ data }) => {
      if (data?.sender !== sender && data?.change === 'changed') refresh()
    }
    refreshNow.current = refresh
    refresh()
    window.addEventListener(CHANGED, changed)
    window.addEventListener('focus', refresh)
    return () => {
      active = false
      generation.current++
      channel?.close()
      window.removeEventListener(CHANGED, changed)
      window.removeEventListener('focus', refresh)
    }
  }, [sessionId, running])
  const mutate = async (expand = false): Promise<void> => {
    if (!view || checking || busy || pending.current) return
    pending.current = true
    generation.current++
    setBusy(true)
    setWriteError('')
    setNotice(undefined)
    try {
      const options = { expectedRevision: view.revision }
      const result = view.status === 'granted' && !expand
        ? await window.agentDesk.revokePreparationPermission(sessionId, options)
        : await window.agentDesk.grantPreparationPermission(sessionId, { ...options, allowedWriteTools: PREPARATION_WRITE_TOOLS })
      if (result.sessionId !== sessionId) throw new Error('Session mismatch')
      setPermission(result)
      if (result.recoveredCleanup || result.auditWriteFailed) setNotice(result)
    } catch (cause) {
      setWriteError(errorText(cause))
    } finally {
      pending.current = false
      setBusy(false)
      // A failed IPC response does not tell us whether publication happened.
      invalidate(sessionId)
    }
  }
  const status = checking ? 'loading' : view?.status ?? 'unknown'
  const summary = status === 'loading' ? (zh ? '正在核对' : 'Checking')
    : status === 'unknown' ? (zh ? '授权状态未知' : 'Access unknown')
    : status === 'granted' && !view?.available ? (zh ? '已授权，当前不可用' : 'Granted, currently unavailable')
    : status === 'granted' ? (zh ? '已开启' : 'Enabled')
    : status === 'revoked' ? (zh ? '已撤权' : 'Revoked') : (zh ? '未开启' : 'Not enabled')
  return <details className="preparation-permission" data-preparation-session={sessionId} data-preparation-status={status} aria-busy={busy || checking}>
    <DisclosureSummary>{zh ? '文件准备区' : 'File preparation area'} · {summary}</DisclosureSummary>
    <p>{zh ? '开启后可在当前任务的独立目录起草文本、Word、Excel、PowerPoint 和 PDF，Office 草稿每次生成新文件以保留版本。修改项目文件、运行命令和对外操作仍遵循任务授权。'
      : 'Draft text, Word, Excel, PowerPoint and PDF files in this task’s directory. Office drafts use new filenames to preserve versions. Project edits, commands and external actions follow the task’s authorization.'}</p>
    {view?.directory && <code className="preparation-directory">{view.directory}</code>}
    {view?.unavailableReason && <p>{view.unavailableReason}</p>}
    {view?.status === 'granted' && view.available && !PREPARATION_WRITE_TOOLS.every(tool => view.allowedWriteTools.includes(tool)) && <>
      <p>{zh ? '当前授权仅包含部分起草工具，尚未开启完整 Office 起草。' : 'The current grant covers only some draft tools. Full Office drafting is not enabled.'}</p>
      <EGButton variant="approve" size="sm" type="button" className="btn btn-ghost btn-sm" disabled={busy || checking || running || strategy === 'view'}
        onClick={() => void mutate(true)}>{zh ? '允许 Office 起草' : 'Allow Office drafting'}</EGButton>
    </>}
    {view && <EGButton variant="secondary" size="sm" type="button" className="btn btn-ghost btn-sm" disabled={busy || checking || (view.status !== 'granted' && (strategy === 'view' || running))}
      onClick={() => void mutate()}>{view?.status === 'granted' ? (zh ? '撤销准备权限' : 'Revoke preparation access')
        : (zh ? '允许起草文件' : 'Allow file preparation')}</EGButton>}
    {!view && readError && <EGButton variant="secondary" size="sm" type="button" disabled={checking}
      onClick={() => refreshNow.current()}>{zh ? '重新核对授权' : 'Check access again'}</EGButton>}
    {outcome?.recoveredCleanup && <p role="status">{zh
      ? `已核对授权。临时文件首次清理失败（${outcome.recoveredCleanup}），现已清理。`
      : `Access verified. Temporary file cleanup failed once (${outcome.recoveredCleanup}) and has since completed.`}</p>}
    {outcome?.auditWriteFailed && <p role="alert">{zh
      ? '当前授权状态已核对，但审计记录未能写入。'
      : 'Access verified. The audit record could not be saved.'}</p>}
    {writeError && <p role="alert">{writeError}</p>}
    {readError && <p role="alert">{readError}</p>}
  </details>
}

function errorText(cause: unknown): string { return cause instanceof Error ? cause.message : String(cause) }
