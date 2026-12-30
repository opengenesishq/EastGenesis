'use strict'
// Use the production IPC handler with a synthetic task-window identity.
// The fake chooser can only return a path inside this run's empty directory.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { resolve, dirname, join } = require('node:path')
const { Module } = require('node:module')
const { transformSync } = require('esbuild')
module.exports = function copyHandler(root, sessions) {
  const file = resolve(__dirname, '../../src/main/ipc/composer-review-handlers.ts')
  const durable = require('../../src/main/durable-file')
  const mod = new Module(file), handlers = new Map()
  const win = { isDestroyed: () => false }, event = { sender: {} }
  let taskId, mode, ownerChanged = false, dialogs = 0
  const folder = join(root, 'copies')
  fs.mkdirSync(folder)
  const existing = join(folder, 'existing.txt')
  fs.writeFileSync(existing, 'DO NOT OVERWRITE', { flag: 'wx' })
  const path = id => {
    assert.match(id, /^[a-z-]+$/)
    return join(folder, id + '.txt')
  }
  mod.require = id => {
    if (id === 'electron') return {
      BrowserWindow: { fromWebContents: sender => { assert.equal(sender, event.sender); return win } },
      ipcMain: { handle: (key, fn) => handlers.set(key, fn) },
      dialog: { showSaveDialog: async current => {
        assert.equal(current, win)
        dialogs++
        if (mode === 'cancelled') return { canceled: true }
        if (mode === 'changed-owner') ownerChanged = true
        return { filePath: mode === 'exists' ? existing : path(taskId) }
      } }
    }
    if (id === '../desktop-window-registry') return { desktopWindowRole: () => 'task' }
    if (id === '../sessionManager') return { sessionManager: { get: id => ownerChanged ? { ...sessions[id] } : sessions[id] } }
    if (id === '../task-window') return { taskSessionForWindow: () => taskId }
    if (id === './workflow-ledger-handlers') return { assertTrustedWorkflowLedgerSender: caller => assert.equal(caller, event) }
    if (id === '../agent/context-source-review') return {}
    if (id === '../durable-file') return {
      async writeDurableFile(target, value, opts) {
        assert.equal(dirname(target), folder)
        assert.equal(opts.replace, false)
        if (mode === 'failed') throw Object.assign(Error('synthetic write denial'), { code: 'EACCES' })
        return durable.writeDurableFile(target, value, opts)
      }
    }
    if (id.startsWith('node:')) return require(id)
    throw Error('Unexpected IPC dependency ' + id)
  }
  mod._compile(transformSync(fs.readFileSync(file, 'utf8'), { format: 'cjs', loader: 'ts', target: 'node24' }).code, file)
  mod.exports.registerComposerReviewIpc()
  return {
    select(id, choice) { taskId = id; mode = choice; ownerChanged = false },
    save: (id, text) => handlers.get('sessions:saveDraftCopy')(event, id, text),
    dialogs: () => dialogs,
    written: id => fs.existsSync(path(id)),
    content: id => fs.existsSync(path(id)) ? fs.readFileSync(path(id), 'utf8') : undefined,
    existing: () => fs.readFileSync(existing, 'utf8')
  }
}
