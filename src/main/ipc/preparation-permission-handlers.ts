import { app, ipcMain } from 'electron'
import type { PreparationPermissionMutation } from '../../shared/preparation-permission-types'
import { sessionManager } from '../sessionManager'
import { PreparationPermissionStore, preparationMutationRevision } from '../permission/preparation-permission-store'
import { writeSessionAuditLog } from '../permission/audit-log'
import { assertTrustedWorkflowLedgerSender } from './workflow-ledger-handlers'
import { sessionReadyHandler } from './session-ready-handler'
import { guardPreparationWorkspace, preparationSessionBinding, withActivePreparationSession } from '../permission/preparation-permission-lifecycle'
import { assertPersistedSessionDomainOwnership } from '../session-create-lifecycle'

export function registerPreparationPermissionIpc(): void {
  const root = app.getPath('userData')
  const store = new PreparationPermissionStore(root)
  const pendingGrants = new Set<{ binding: string; revision: number; cancelled: boolean }>()
  const currentMeta = (id: string) => {
    if (typeof id !== 'string' || !id.trim()) throw new Error('会话身份无效。')
    const meta = sessionManager.get(id)?.meta
    if (!meta) throw new Error('会话不存在，请先打开原始任务。')
    return meta
  }
  ipcMain.handle('preparationPermission:get', sessionReadyHandler((event, id: string) => {
    assertTrustedWorkflowLedgerSender(event)
    return store.get(currentMeta(id))
  }))
  for (const operation of ['grant', 'revoke'] as const) {
    ipcMain.handle(`preparationPermission:${operation}`, sessionReadyHandler(async (event, id: string, input: PreparationPermissionMutation) => {
      assertTrustedWorkflowLedgerSender(event)
      const binding = preparationSessionBinding(currentMeta(id))
      const revision = preparationMutationRevision(input, operation === 'grant')
      const request = { binding, revision, cancelled: false }
      // A withdrawal can arrive from another trusted window while publication
      // waits. Cancel only earlier grants for the same task incarnation and
      // revision. The withdrawal still needs every normal check under lock.
      if (operation === 'grant') pendingGrants.add(request)
      else for (const grant of pendingGrants) {
        if (grant.binding === binding && grant.revision === revision) grant.cancelled = true
      }
      let checkWorkspace: (() => void) | undefined
      const checkRequest = (): void => {
        if (request.cancelled) throw new Error('用户已请求撤销，准备区授权变更已停止。')
        if (operation === 'grant') assertTrustedWorkflowLedgerSender(event)
        checkWorkspace?.()
      }
      try {
        return await withActivePreparationSession(root, id, currentMeta,
          (meta) => {
            if (operation === 'grant' && meta.workspaceId) checkWorkspace = guardPreparationWorkspace(root)
            return assertPersistedSessionDomainOwnership(meta, root)
          }, async (meta, revalidate) => {
            if (binding !== preparationSessionBinding(meta)) throw new Error('任务归属已变化，请重新打开当前任务。')
            checkRequest()
            const snapshot = { ...meta }
            const result = await store.mutateUnderLifecycleLock(snapshot, operation, input,
              `local-user:webcontents-${event.sender.id}`, () => {
                checkRequest()
                return revalidate()
              })
            const audit = writeSessionAuditLog({ ...snapshot, taskStrategy: 'plan' }, {
              action: operation === 'grant' ? 'allow' : 'deny', source: 'user', toolName: 'preparation_permission',
              input: { operation, revision: result.revision, directory: result.directory, allowedWriteTools: result.allowedWriteTools },
              message: operation === 'grant'
                ? `用户授权独立准备区 ${result.allowedWriteTools.join('、')}。` +
                  (result.recoveredCleanup ? `临时链接清理首次失败（${result.recoveredCleanup}），已核对正式授权和清理结果。` : '')
                : '用户撤销独立准备区写入授权。'
            })
            return audit.ok ? result : { ...result, auditWriteFailed: true as const }
          })
      } finally { pendingGrants.delete(request) }
    }))
  }
}
