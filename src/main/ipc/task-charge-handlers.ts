import { app, BrowserWindow, dialog, ipcMain, type IpcMainInvokeEvent } from 'electron'
import type { ChargeReviewResult } from '../../shared/task-charge-types'
import { monthlyObservations, monthlyRequestUsage } from '../budget/monthly-request-usage'
import { readBudgetDocument, listOwnCharges, recordOperatorCharge, validChargeInput, type ChargeOwner } from '../budget/request-budget-store'
import { readTaskBudget } from '../budget/task-budget-projection'
import { desktopWindowRole } from '../desktop-window-registry'
import { taskSessionForWindow } from '../task-window'
import { sessionManager } from '../sessionManager'
import { getSettings } from '../settings'
import { listHistory } from '../history'
import { sessionReadyHandler } from './session-ready-handler'
import { assertTrustedWorkflowLedgerSender } from './workflow-ledger-handlers'

function owner(event: IpcMainInvokeEvent, id: unknown) {
  assertTrustedWorkflowLedgerSender(event)
  const win = BrowserWindow.fromWebContents(event.sender)
  const role = win && desktopWindowRole(win)
  if (!win || win.isDestroyed() || typeof id !== 'string' || !id || id.length > 256 ||
      !(role === 'main' || (role === 'task' && taskSessionForWindow(win) === id))) return
  const session = sessionManager.get(id)
  if (!session || session.meta.id !== id) return
  const meta = session.meta
  const root = app.getPath('userData')
  const { workspaceId, goalId, workItemId } = meta
  if (!workspaceId || !goalId || !workItemId || meta.desktopAssistMode) return
  const budget = readTaskBudget(meta, [...listHistory(), ...sessionManager.list()], root)
  if (budget.state !== 'ready' || budget.goal?.id !== goalId || budget.goal.projectId !== workspaceId ||
      budget.workItemId !== workItemId) return
  const scope: ChargeOwner = { sessionId: id, sdkSessionId: meta.sdkSessionId, createdAt: meta.createdAt,
    projectId: workspaceId, goalId, workItemId }
  return { root, scope, win, session, frame: event.senderFrame }
}

let reviewing = false
export function registerTaskChargeIpc(): void {
  ipcMain.handle('taskCharges:month', sessionReadyHandler((event: IpcMainInvokeEvent) => {
    try {
      assertTrustedWorkflowLedgerSender(event)
      const win = BrowserWindow.fromWebContents(event.sender)
      if (!win || win.isDestroyed() || desktopWindowRole(win) !== 'main') throw new Error()
      const history = listHistory(), sessions = sessionManager.list()
      const usage = monthlyRequestUsage(readBudgetDocument(app.getPath('userData')), monthlyObservations(history, sessions))
      // Removed connections have no visible identity. Keep their costs without
      // revealing hidden provider ids, request ids, paths or statement details.
      const visible = new Set([...history, ...sessions].map(item => item.providerId))
      const totals = new Map<string, number>()
      for (const row of usage.providers) {
        const id = visible.has(row.providerId) ? row.providerId : ''
        totals.set(id, (totals.get(id) ?? 0) + row.usd)
      }
      return { ...usage, providers: [...totals].map(([providerId, usd]) => ({ providerId, usd })) }
    } catch { return { state: 'unavailable' } }
  }))
  ipcMain.handle('taskCharges:list', sessionReadyHandler((event: IpcMainInvokeEvent, id: unknown, includeSources?: unknown) => {
    try {
      const own = owner(event, id)
      if (own) {
        if (includeSources !== true) return listOwnCharges(own.root, own.scope)
        const active = sessionManager.list()
        const ids = new Set(active.map(s => s.id))
        const candidates: ChargeOwner[] = []
        for (const item of [...active, ...listHistory().filter(s => !ids.has(s.id))]) {
          if (item.desktopAssistMode || !item.workItemId || item.workspaceId !== own.scope.projectId || item.goalId !== own.scope.goalId ||
              (!ids.has(item.id) && !item.sdkSessionId?.trim())) continue
          candidates.push({ sessionId: item.id, sdkSessionId: item.sdkSessionId, createdAt: item.createdAt,
            projectId: item.workspaceId, goalId: item.goalId, workItemId: item.workItemId })
        }
        return listOwnCharges(own.root, own.scope, candidates)
      }
    } catch { /* Mask private store and host errors. */ }
    throw new Error('Task charge details unavailable')
  }))
  ipcMain.handle('taskCharges:confirm', sessionReadyHandler(async (event: IpcMainInvokeEvent, id: unknown,
    input: unknown): Promise<ChargeReviewResult> => {
    if (!validChargeInput(input)) return 'invalid'
    if (reviewing) return 'busy'
    reviewing = true
    try {
      const own = owner(event, id)
      if (!own) return 'unavailable'
      const stopped = () => ['idle', 'error'].includes(own.session.meta.status) && !own.session.pendingPermissions().length
      if (!stopped()) return 'busy'
      const row = listOwnCharges(own.root, own.scope).rows.find(r => !r.receipt && r.token === input.token)
      if (!row) return 'stale'
      const start = performance.now()
      const openedAt = Date.now()
      const zh = getSettings().language === 'zh'
      const amount = 'USD ' + input.amount
      const reference = input.referenceHash.slice(0, 12)
      const stamp = new Date(row.at).toISOString()
      const request = row.requestCode
      const prompt = await dialog.showMessageBox(own.win, {
        type: 'warning', defaultId: 0, cancelId: 0, noLink: true,
        title: zh ? '核对单笔费用' : 'Review one charge',
        message: zh ? '确认已凭账单逐笔核实 ' + amount + '？' : 'Did you verify ' + amount + ' against the statement?',
        detail: (zh
          ? ['本机请求编号 ' + request, '请求时间 ' + stamp, '服务标识 ' + row.providerCode, '账单行摘要 ' + reference,
            '这会确认本机账目，可能恢复可用额度。入账后不可改写。不会付款或重发请求，未核实请取消。']
          : ['Local request ' + request, 'Request time ' + stamp, 'Provider code ' + row.providerCode, 'Reference hash ' + reference,
            'This finalizes the local entry and may restore available budget. It makes no payment and resends nothing. Cancel if unsure.']).join('\n'),
        buttons: zh ? ['取消', '已核实，记入本机账本'] : ['Cancel', 'Verified, record locally']
      })
      if (prompt.response !== 1) return 'dismissed'
      const current = owner(event, id)
      if (!current || current.session !== own.session || current.win !== own.win || current.frame !== own.frame ||
          current.root !== own.root || JSON.stringify(current.scope) !== JSON.stringify(own.scope) ||
          !stopped() || performance.now() - start > 120_000 ||
          Date.now() < openedAt || Date.now() - openedAt > 120_000) return 'stale'
      return recordOperatorCharge(current.root, current.scope, input)
    } catch { return 'unavailable' }
    finally { reviewing = false }
  }))
}
