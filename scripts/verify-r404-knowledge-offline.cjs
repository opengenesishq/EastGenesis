// Preload before any product dependency: Electron's Node shim can otherwise
// install an executable on require(), before a fixture supplies its own mock.
const { join } = require('node:path')
const { Socket } = require('node:net')
process.env.ELECTRON_OVERRIDE_DIST_PATH = join(__dirname, '../tmp/r404/offline-no-electron')
const id = require.resolve('electron')
require.cache[id] = { id, filename: id, loaded: true, exports: {} }
const connect = Socket.prototype.connect
Socket.prototype.connect = function (...args) {
  const target = Array.isArray(args[0]) ? args[0][0] : args[0]
  if (target?.host !== '127.0.0.1') throw new Error('Only the local evidence receipt collector is permitted')
  return connect.apply(this, args)
}
globalThis.fetch = async () => { throw new Error('Unexpected provider or connector request') }
