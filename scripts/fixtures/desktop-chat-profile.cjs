// Shared guard for the two Electron chat runners. Scope all data to the fresh
// test profile before any application service or Chromium storage is opened.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const net = require('node:net')
const path = require('node:path')
const { app, session } = require('electron')

module.exports = function prepareChatProfile(root) {
  const profile = path.join(root, 'userData')
  assert(path.basename(root).startsWith('eg-chat-actions-') && process.env.CAOGEN_USER_DATA_DIR === profile,
    'Use node scripts/desktop-chat-actions-required.mjs to create an isolated profile')
  assert.equal(fs.readdirSync(profile).filter(name => name === 'sessions' || name === 'transcripts').length, 0)
  assert.equal(process.env.USERPROFILE, path.join(root, 'USERPROFILE'))
  app.setPath('home', process.env.USERPROFILE)
  app.setPath('userData', profile)
  app.setPath('sessionData', profile)
  app.setPath('logs', path.join(root, 'logs'))
  app.setPath('crashDumps', path.join(root, 'crash-dumps'))
  app.on('browser-window-created', (_event, window) => {
    window.webContents.setBackgroundThrottling(false)
    window.setOpacity(0)
    window.setIgnoreMouseEvents(true)
    window.setFocusable(false)
    window.setSkipTaskbar(true)
    window.showInactive()
  })
  let allowedPort
  const connect = net.Socket.prototype.connect
  net.Socket.prototype.connect = function (...args) {
    const options = Array.isArray(args[0]) ? args[0][0] : args[0]
    const port = typeof options === 'number' ? options : options?.port
    const host = typeof options === 'number' ? args[1] : options?.host
    if (port != null && (host !== '127.0.0.1' || Number(port) !== allowedPort)) {
      throw Error('Only the synthetic provider is enabled for this test')
    }
    return connect.apply(this, args)
  }
  app.on('ready', () => {
    session.defaultSession.webRequest.onBeforeRequest((request, done) => {
      const url = new URL(request.url)
      done({ cancel: !['file:', 'data:', 'blob:', 'devtools:'].includes(url.protocol) && url.origin !== 'http://127.0.0.1:' + allowedPort })
    })
  })
  return server => {
    const target = server.address()
    assert.equal(target.address, '127.0.0.1')
    allowedPort = target.port
  }
}
