'use strict'
// Only the QA Node process loads this file. The Electron executable, its ASAR
// and the frozen UI gate stay byte-identical. No code is injected in Electron.
const cp = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')
const { syncBuiltinESMExports } = require('node:module')
const { strict: assert } = require('node:assert')
const original = cp.spawn
const flags = [
  '--remote-debugging-address=127.0.0.1',
  '--disable-background-networking', '--disable-component-update', '--disable-sync',
  '--proxy-server=http://127.0.0.1:1', '--proxy-bypass-list=localhost;127.0.0.1',
  '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1'
]
cp.spawn = function (file, args, options) {
  assert.equal(path.resolve(file), path.resolve('app-unpacked/EastGenesis.exe'))
  assert.equal(args.length, 3)
  assert(/^--remote-debugging-port=\d+$/.test(args[0]))
  assert.equal(args[1], '--user-data-dir')
  assert(path.resolve(args[2]).startsWith(path.resolve('t') + path.sep))
  assert.equal(options.env.CAOGEN_USER_DATA_DIR, args[2])
  assert(!options.shell)
  const child = original(file, [...flags, ...args], { ...options, stdio: ['ignore', 'pipe', 'pipe'] })
  // All output goes to the outer auditor's in-memory scanners, never a console log.
  child.stdout.pipe(process.stdout, { end: false })
  child.stderr.pipe(process.stderr, { end: false })
  child.once('spawn', () => fs.writeFileSync('launch-guard.txt', 'loopback', { flag: 'wx' }))
  return child
}
syncBuiltinESMExports()
