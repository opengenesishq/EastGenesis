import { BrowserWindow, dialog, ipcMain, type IpcMainInvokeEvent } from 'electron'
import { isAbsolute, extname } from 'node:path'
import type { DraftCopyResult } from '../../shared/composer-review-types'
import { desktopWindowRole } from '../desktop-window-registry'
import { sessionManager } from '../sessionManager'
import { taskSessionForWindow } from '../task-window'
import { assertTrustedWorkflowLedgerSender } from './workflow-ledger-handlers'
import { sessionSourceReview } from '../agent/context-source-review'
import { writeDurableFile } from '../durable-file'

function owner(event: IpcMainInvokeEvent, id: string) {
  assertTrustedWorkflowLedgerSender(event)
  const win = BrowserWindow.fromWebContents(event.sender)
  const role = win && desktopWindowRole(win)
  if (!win || win.isDestroyed() || !(role === 'main' || (role === 'task' && taskSessionForWindow(win) === id))) return
  const session = typeof id === 'string' && sessionManager.get(id)
  if (session && session.meta.id === id) return { win, session }
}

export function registerComposerReviewIpc(): void {
  ipcMain.handle('sessions:reviewSources', (event, id: string) => {
    const current = owner(event, id)
    if (!current) throw new Error('Session unavailable')
    return sessionSourceReview(current.session.getTranscript())
  })
  // Chromium buffers DOM storage writes. Ask it to drain the existing queue
  // after a burst of edits. No draft text or destination path crosses this IPC.
  ipcMain.handle('sessions:flushDraftStorage', (event, id: string) => {
    if (!owner(event, id)) return false
    event.sender.session.flushStorageData()
    return true
  })
  ipcMain.handle('sessions:saveDraftCopy', async (event, id: string, text: unknown): Promise<DraftCopyResult> => {
    try {
      const current = owner(event, id)
      if (!current || typeof text !== 'string' || !text || Buffer.from(text, 'utf8').toString('utf8') !== text) return 'failed'
      // No path from the renderer. Never overwrite existing data, store a
      // partial prefix, include attachment contents, or retry without a click.
      const choice = await dialog.showSaveDialog(current.win, {
        defaultPath: 'EastGenesis-' + Date.now() + '.txt', filters: [{ name: 'UTF-8', extensions: ['txt'] }],
        properties: ['createDirectory', 'showOverwriteConfirmation']
      })
      if (choice.canceled || !choice.filePath) return 'cancelled'
      const path = choice.filePath
      const after = owner(event, id)
      if (!isAbsolute(path) || extname(path).toLowerCase() !== '.txt' ||
        after?.session !== current.session || after.win !== current.win) return 'failed'
      await writeDurableFile(path, text, { mode: 0o600, replace: false })
      return 'saved'
    } catch (error) {
      return (error as NodeJS.ErrnoException)?.code === 'EEXIST' ? 'exists' : 'failed'
    }
  })
}
