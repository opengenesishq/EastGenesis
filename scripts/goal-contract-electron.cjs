'use strict'
// This wrapper runs only inside a disposable Electron profile. The production
// main process, preload and renderer remain the same files as the build.
const { app, session } = require('electron')
const path = require('node:path')
const net = require('node:net')
const root = process.env.CAOGEN_USER_DATA_DIR
if (!root || path.basename(path.dirname(root)).slice(0, 21) !== 'caogen-goal-contract-') throw new Error('Expected an isolated goal-contract profile')
const connect = net.Socket.prototype.connect
net.Socket.prototype.connect = function (...args) {
  const target = Array.isArray(args[0]) ? args[0][0] : args[0]
  if (typeof target === 'number' || target?.port != null) throw new Error('No provider network in goal-contract tests')
  return connect.apply(this, args)
}
app.on('ready', () => {
  session.defaultSession.webRequest.onBeforeRequest((details, done) => {
    done({ cancel: !['file:', 'data:', 'blob:', 'devtools:'].includes(new URL(details.url).protocol) })
  })
})
app.on('browser-window-created', (_event, win) => {
  win.webContents.setBackgroundThrottling(false)
  win.setContentSize(1440, 1000)
  win.setOpacity(0)
  win.setIgnoreMouseEvents(true)
  win.setFocusable(false)
  win.setSkipTaskbar(true)
  win.showInactive()
})
process.on('message', message => { if (message === 'quit') app.quit() })
require(path.join(__dirname, 'out/main/index.js'))
