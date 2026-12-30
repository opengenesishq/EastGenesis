import { EGButton } from '../../design-system'
import { useTemporaryToolGrants } from '../../hooks/use-temporary-tool-grants'
import { useStore } from '../../store'

export default function TaskTemporaryPermissions({ sessionId }: { sessionId: string }): React.JSX.Element {
  const zh = useStore(state => state.settings.language === 'zh')
  const { grants, loaded, busy, error, notice, refresh, revoke } = useTemporaryToolGrants({ sessionId })

  return <section className="task-temporary-permissions" data-task-temporary-permissions={sessionId} aria-label={zh ? '当前任务临时授权' : 'Temporary access for this task'}>
    <div className="task-temporary-permissions-heading">
      <strong>{zh ? '当前任务临时授权' : 'Temporary access for this task'}{loaded ? ` · ${grants.length}` : ''}</strong>
      <EGButton variant="secondary" size="sm" type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => void refresh()}>{zh ? '刷新' : 'Refresh'}</EGButton>
    </div>
    <p>{zh ? '审批中授予的 5 分钟权限会列在这里。撤销影响后续操作。需要中断任务时可暂停；已发出的外部操作仍需核对结果。' : 'Five-minute grants from approvals appear here. Revocation affects future actions. Pause the task when interruption is needed; external actions already sent still require result verification.'}</p>
    {!loaded && !error && <p>{zh ? '正在读取临时授权…' : 'Loading temporary access…'}</p>}
    {loaded && !grants.length && <p>{zh ? '当前没有有效临时授权。' : 'No active temporary grants.'}</p>}
    {grants.length > 0 && <>
      <ul className="task-temporary-permissions-list">{grants.map(grant => <li key={grant.id}>
        <div><strong>{grant.toolName}</strong><span>{grant.scopeLabel}</span>
          <small>{zh ? '到期时间：' : 'Expires: '}<time dateTime={new Date(grant.expiresAt).toISOString()}>{new Date(grant.expiresAt).toLocaleTimeString()}</time></small></div>
        <EGButton variant="secondary" size="sm" type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => void revoke(grant)} aria-label={zh ? `撤销 ${grant.toolName} 临时授权` : `Revoke temporary ${grant.toolName} access`}>{zh ? '撤销' : 'Revoke'}</EGButton>
      </li>)}</ul>
      <EGButton variant="secondary" size="sm" type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => void revoke()}>{zh ? '撤销本任务全部临时授权' : 'Revoke all temporary access for this task'}</EGButton>
    </>}
    {notice && <p role="status">{notice}</p>}
    {error && <p role="alert">{error}</p>}
  </section>
}
