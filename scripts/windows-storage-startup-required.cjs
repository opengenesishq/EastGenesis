// node --import tsx --test scripts/windows-storage-startup-required.cjs
// No Electron process, native credential store, user profile or model service.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const Module = require('node:module')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { test } = require('node:test')
const { ProviderCredentialBroker } = require('../src/main/providerCredentialBroker.ts')
const { STORAGE_SAMPLE } = require('../src/main/security/storage-sample.ts')
const { buildMinimalSubprocessEnv } = require('../src/main/security/subprocess-environment.ts')

const startupFile = require.resolve('../src/main/security/windows-storage-startup.ts')
const runtimeFile = require.resolve('../src/main/security/protected-storage-runtime.ts')
const proof = Buffer.from('public-fixture-proof')
const oldValue = Buffer.from('public-existing-handle')
const reference = { providerId: 'fixture', keyId: 'example' }
const successfulChild = { status: 0, output: [null, null, null, proof] }

function fixture(t, options = {}) {
  const root = fs.mkdtempSync(join(tmpdir(), 'eg-windows-storage-'))
  const stateFile = join(root, 'Local State')
  if (options.state !== undefined) fs.writeFileSync(stateFile, options.state, { flag: 'wx' })
  const calls = { child: [], encrypted: [], decrypted: [], warnings: [], files: [] }
  const app = {
    isPackaged: Boolean(options.packaged), isReady: () => Boolean(options.ready),
    getPath(name) { assert.equal(name, 'userData'); return root }
  }
  const safeStorage = {
    isEncryptionAvailable: () => options.available !== false,
    getSelectedStorageBackend: () => 'fixture',
    encryptString(text) { calls.encrypted.push(text); return Buffer.from('public-new-handle') },
    decryptString(bytes) {
      calls.decrypted.push(bytes)
      if (bytes.equals(oldValue)) return 'public-existing-example'
      if (!bytes.equals(proof) || options.reject) throw Error('Synthetic proof unavailable')
      return options.mismatch ? 'different public text' : STORAGE_SAMPLE
    }
  }
  function spawnSync(file, args, config) {
    calls.child.push({ file, args, config })
    if (options.throwOnSpawn) throw Error('Synthetic launcher unavailable')
    return options.child ?? successfulChild
  }

  // Reload both stateful modules per case. Restrict all file access in the
  // preparation module to metadata for this one temporary fixture.
  delete require.cache[startupFile]
  delete require.cache[runtimeFile]
  const load = Module._load
  let startup, storage
  try {
    Module._load = function (name, parent, ...args) {
      if (name === 'electron') return { app, safeStorage }
      if (name === 'node:child_process' || name === 'child_process') return { spawnSync }
      if (parent?.filename === startupFile && name === 'node:fs') return {
        statSync(file, flags) {
          calls.files.push(file)
          assert.equal(file, stateFile)
          return fs.statSync(file, flags)
        }
      }
      if (name.endsWith('/subprocess-environment')) return {
        buildMinimalSubprocessEnv: () => buildMinimalSubprocessEnv({}, { source: { TEMP: root, NODE_OPTIONS: 'excluded' } })
      }
      return load.call(this, name, parent, ...args)
    }
    startup = require(startupFile)
    storage = require(runtimeFile).protectedStorage
  } finally {
    Module._load = load
  }
  const platform = Object.getOwnPropertyDescriptor(process, 'platform')
  Object.defineProperty(process, 'platform', { ...platform, value: 'win32' })
  t.after(() => Object.defineProperty(process, 'platform', platform))
  t.mock.method(console, 'warn', text => calls.warnings.push(text))
  return { root, stateFile, calls, startup, storage }
}

for (const packaged of [false, true]) {
  test('a new profile requires the same public proof before writes (' + (packaged ? 'packaged' : 'dev') + ')', t => {
    const { root, stateFile, calls, startup, storage } = fixture(t, { packaged })
    startup.prepareWindowsStorage()
    assert.deepEqual(calls.files, [stateFile])
    assert.equal(calls.child.length, 1)
    const { file, args, config } = calls.child[0]
    assert.equal(file, process.execPath)
    assert(args.includes('--user-data-dir=' + root))
    assert(args.includes('--disable-background-networking') && args.includes('--disable-sync'))
    assert.equal(args.some(arg => arg.endsWith('index.js')), !packaged)
    assert.equal(config.windowsHide, true)
    assert.deepEqual(config.stdio, ['ignore', 'ignore', 'ignore', 'pipe'])
    assert(config.timeout > 0 && config.timeout <= 5000)
    assert.deepEqual(config.env, { TEMP: root, CAOGEN_USER_DATA_DIR: root, EG_STORAGE_INITIALIZER: '1' })
    assert(!storage.canEncryptNewValues())
    assert.throws(() => storage.encryptString('public-new-example'))
    assert.equal(calls.encrypted.length, 0)
    startup.verifyWindowsStorage()
    assert(startup.canWriteProtectedStorage() && storage.canEncryptNewValues())
    assert.deepEqual(calls.decrypted, [proof])
    const stored = new ProviderCredentialBroker(storage).store(reference, 'public-new-example')
    assert(stored.encryptedToken.startsWith('enc:') && !stored.sessionOnly)
    assert.deepEqual(calls.encrypted, ['public-new-example'])
    assert.equal(calls.warnings.length, 0)
  })
}

test('existing nonempty preferences are left untouched without a helper or a proof', t => {
  const { stateFile, calls, startup, storage } = fixture(t, { state: 'public pre-existing fixture' })
  const before = fs.statSync(stateFile, { bigint: true })
  startup.prepareWindowsStorage()
  startup.verifyWindowsStorage()
  assert.deepEqual(calls.files, [stateFile])
  assert.equal(calls.child.length + calls.encrypted.length + calls.decrypted.length + calls.warnings.length, 0)
  assert(storage.canEncryptNewValues())
  const after = fs.statSync(stateFile, { bigint: true })
  assert(before.ino === after.ino && before.mtimeNs === after.mtimeNs && before.size === after.size)
  assert.equal(fs.readFileSync(stateFile, 'utf8'), 'public pre-existing fixture')
})

const failures = [
  ['child exits unsuccessfully even with bytes', { child: { ...successfulChild, status: 1 } }],
  ['child times out even with bytes', { child: { ...successfulChild, error: { code: 'ETIMEDOUT' } } }],
  ['launcher throws', { throwOnSpawn: true }],
  ['missing proof', { child: { status: 0, output: [] } }],
  ['empty proof', { child: { status: 0, output: [null, null, null, Buffer.alloc(0)] } }],
  ['different proof text', { mismatch: true }],
  ['proof cannot be decrypted', { reject: true }],
  ['startup already finished', { ready: true }],
  ['existing empty preferences', { state: '' }]
]
for (const [name, options] of failures) {
  test(name + ' keeps new values session-only and permits existing reads', t => {
    const { calls, startup, storage } = fixture(t, options)
    startup.prepareWindowsStorage()
    assert.equal(calls.child.length, options.ready || options.state !== undefined ? 0 : 1)
    startup.verifyWindowsStorage()
    assert.equal(calls.warnings.length, 1)
    assert.equal(calls.decrypted.length, options.mismatch || options.reject ? 1 : 0)
    assert(!startup.canWriteProtectedStorage() && !storage.canEncryptNewValues())
    assert(storage.isEncryptionAvailable())
    assert.throws(() => storage.encryptString('public-new-example'))
    const broker = new ProviderCredentialBroker(storage)
    assert.equal(broker.canPersistSecurely(), false)
    const current = broker.store(reference, 'public-new-example')
    assert.deepEqual(current, { encryptedToken: '', sessionOnly: true })
    assert.equal(broker.resolve(reference, current).storage, 'session')
    const next = new ProviderCredentialBroker(storage)
    assert.equal(next.resolve(reference, current).available, false)
    const previous = next.resolve(reference, { encryptedToken: 'enc:' + oldValue.toString('base64') })
    assert(previous.available && previous.storage === 'encrypted' && previous.token === 'public-existing-example')
    assert.equal(calls.encrypted.length, 0)
  })
}

test('unavailable native protection never attempts proof decryption or encryption', t => {
  const { calls, startup, storage } = fixture(t, { available: false })
  startup.prepareWindowsStorage()
  startup.verifyWindowsStorage()
  assert(!storage.isEncryptionAvailable() && !storage.canEncryptNewValues())
  assert.equal(calls.encrypted.length + calls.decrypted.length, 0)
  assert.equal(calls.warnings.length, 1)
})
