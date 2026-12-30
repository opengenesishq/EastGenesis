import { ipcMain } from 'electron'
import type { SessionMeta } from '../../shared/types'
import { validateMemoryOverrides, type MemoryOverrides } from '../../shared/memory-preferences-types'
import { currentTaskMemoryPreferences } from '../memory/memory-preferences'
import { assertTrustedWorkflowLedgerSender } from './workflow-ledger-handlers'

export function registerMemoryPreferencesIpc(options: {
  metaForSession(sessionId: string): SessionMeta | undefined
  updateSession(sessionId: string, overrides: MemoryOverrides): Promise<void>
}): void {
  const metaFor = (id: string): SessionMeta => {
    if (typeof id !== 'string' || !id.trim()) throw new Error('必须指定当前任务')
    const meta = options.metaForSession(id)
    if (!meta || meta.status === 'closed') throw new Error('当前任务不存在或已关闭')
    return meta
  }
  ipcMain.handle('memory:preferencesRead', (event, id: string) => {
    assertTrustedWorkflowLedgerSender(event)
    return currentTaskMemoryPreferences(metaFor(id), true)
  })
  ipcMain.handle('memory:preferencesUpdate', async (event, id: string, input: unknown, revision?: string, changedKey?: string) => {
    assertTrustedWorkflowLedgerSender(event)
    const meta = metaFor(id)
    const { createdAt } = meta
    const current = currentTaskMemoryPreferences(meta, true)
    if (current.temporary) throw new Error('临时资料环境不能保存共享记忆权限。')
    let overrides = validateMemoryOverrides(input)
    if (revision !== undefined && revision !== current.revision) {
      if (typeof revision !== 'string' || !/^[0-9a-f]{64}\.[0-9a-f]{64}$/.test(revision) ||
          revision.split('.')[0] !== current.revision?.split('.')[0]) {
        throw new Error('当前任务的记忆归属已变化，请重新打开原任务。')
      }
      // A stale second panel may narrow one permission, never restore the
      // other from its cached copy or turn a newer denial into inheritance.
      if ((changedKey !== 'useSharedMemory' && changedKey !== 'contributeSharedMemory') || overrides[changedKey] !== false) {
        throw new Error('记忆设置已变化，请重新读取并核对后再保存。')
      }
      overrides = { ...current.overrides, [changedKey]: false }
    }
    await options.updateSession(id, overrides)
    if (metaFor(id) !== meta || meta.createdAt !== createdAt) throw new Error('处理记忆设置时会话已更换。')
    return currentTaskMemoryPreferences(meta, true)
  })
}
