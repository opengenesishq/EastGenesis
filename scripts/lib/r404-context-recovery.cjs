'use strict'
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const { Module } = require('node:module')
const { basename, dirname, join, relative, resolve, sep } = require('node:path')
const net = require('node:net')
const repo = resolve(__dirname, '../..')
const base = '081feb2'

module.exports = function offline(name, options = {}) {
  assert.equal(process.versions.electron, undefined)
  assert.match(name, /^[a-z-]+$/)
  const tmp = join(repo, 'tmp', 'r404')
  fs.mkdirSync(tmp, { recursive: true })
  const root = fs.realpathSync(options.root ?? fs.mkdtempSync(join(tmp, 'context-' + name + '-')))
  assert.equal(dirname(root), fs.realpathSync(tmp))
  assert.ok(basename(root).startsWith('context-' + name + '-'))
  for (const key of ['HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'TEMP', 'TMP', 'TMPDIR',
    'CAOGEN_USER_DATA_DIR', 'CAOGEN_USER_DATA', 'ELECTRON_OVERRIDE_DIST_PATH']) process.env[key] = root
  process.env.CAOGEN_TEMPORARY_PROFILE_ID = 'offline-' + name
  process.env.GIT_OPTIONAL_LOCKS = '0'
  delete process.env.CAOGEN_CONTEXT_WINDOW_TOKENS
  let network = 0
  const deny = () => { network++; throw Error('Network prohibited') }
  global.fetch = net.Socket.prototype.connect = net.Server.prototype.listen =
    require('node:dgram').Socket.prototype.send = require('node:dgram').Socket.prototype.bind = deny
  const electron = require.resolve('electron')
  require.cache[electron] = { id: electron, filename: electron, loaded: true,
    exports: { app: { getPath: () => root, isPackaged: false } } }
  // tsx probes its CLI parent on require. Reject that named pipe locally too,
  // without treating a denied IPC probe as a provider connection.
  const connect = net.createConnection
  net.createConnection = address => {
    if (typeof address === 'string' && basename(address) === process.ppid + '.pipe') throw Error('No parent IPC in fixture')
    return deny()
  }
  try { require('tsx/cjs') } finally { net.createConnection = connect }
  const modules = ['openaiEngine', 'agent/context-source-quotes', 'openai-text-history', 'conversation-ledger-replay']
    .map(file => 'src/main/' + file + '.ts')
  const loaded = new Set()
  if (options.before) {
    const { transformSync } = require('esbuild')
    const original = Module._extensions['.ts']
    Module._extensions['.ts'] = (mod, file) => {
      const key = relative(repo, file).split(sep).join('/')
      if (!modules.includes(key)) return original(mod, file)
      const source = execFileSync('git', ['show', base + ':' + key], { cwd: repo, windowsHide: true, encoding: 'utf8' })
      loaded.add(key)
      mod._compile(transformSync(source, { loader: 'ts', format: 'cjs', target: 'node24' }).code, file)
    }
  }
  return { root, network: () => network, revision: options.before ? base : 'worktree',
    verify() {
      assert.equal(network, 0)
      if (options.before) assert.deepEqual([...loaded].sort(), [...modules].sort())
    } }
}
