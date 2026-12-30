// node --import tsx --test scripts/workflow-delivery-trust-storage-required.cjs
// Only throwaway delivery identities. The fixture's private material stays in
// memory. The temporary profile stores opaque handles and public metadata.
'use strict'
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { existsSync, mkdtempSync } = require('node:fs')
const { mkdir, readFile, writeFile } = require('node:fs/promises')
const Module = require('node:module')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { beforeEach, test } = require('node:test')

const temp = mkdtempSync(join(tmpdir(), 'eg-trust-view-'))
const file = root => join(root, 'private', 'workflow-delivery-identity.json')
const values = new Map()
let reads, writes, writable, readable, decryptable
const protectedStorage = {
  isEncryptionAvailable: () => readable,
  getSelectedStorageBackend: () => 'fixture',
  encryptString(value) {
    writes++
    if (!writable) throw Error('Unexpected protected write')
    const handle = randomUUID()
    values.set(handle, value)
    return Buffer.from(handle)
  },
  decryptString(bytes) {
    reads++
    const value = values.get(bytes.toString())
    if (!decryptable || !value) throw Error('Synthetic identity unavailable')
    return value
  }
}

const load = Module._load
let identity, list
try {
  Module._load = function (name, ...args) {
    if (name.endsWith('/protected-storage-runtime')) return { protectedStorage }
    if (name === 'electron') return { app: { getPath: () => temp, isPackaged: false } }
    return load.call(this, name, ...args)
  }
  identity = require('../src/main/task/workflow-delivery-identity.ts')
  list = require('../src/main/task/workflow-delivery-trust-store.ts').listWorkflowDeliveryTrustedIdentities
} finally {
  Module._load = load
}

beforeEach(() => {
  values.clear()
  reads = writes = 0
  readable = writable = decryptable = true
  protectedStorage.canEncryptNewValues = () => writable
})

function unavailable(view) {
  assert.equal(view.localIdentityStatus, 'protected_storage_unavailable')
  assert.equal('localIdentity' in view, false)
  assert.deepEqual(view.identities, [])
  assert.equal(view.policy.mode, 'audit_only')
}

test('unavailable protection still blocks reads and writes', async () => {
  const root = join(temp, 'unavailable')
  readable = false
  unavailable(await list(root))
  assert.equal(reads + writes, 0)
  assert(!existsSync(file(root)))
})

test('read-only protection and no identity returns a trust view without creating a key', async () => {
  const root = join(temp, 'absent')
  writable = false
  unavailable(await list(root))
  assert.equal(reads + writes, 0)
  assert(!existsSync(file(root)))
  writable = true
  assert.equal((await list(root)).localIdentityStatus, 'available')
  assert.equal(writes, 1)
})

test('a backend without the optional write probe keeps normal initialization', async () => {
  const root = join(temp, 'legacy')
  delete protectedStorage.canEncryptNewValues
  const first = await list(root)
  assert.equal(first.localIdentityStatus, 'available')
  assert(first.localIdentity.fingerprint === (await list(root)).localIdentity.fingerprint)
  assert.equal(writes, 1)
})

test('read-only protection preserves a readable identity and its retirement history', async () => {
  const root = join(temp, 'existing')
  const first = await list(root)
  const rotated = await identity.rotateWorkflowDeliveryIdentity(root, first.localIdentity.fingerprint)
  const original = await readFile(file(root))
  writable = false
  const view = await list(root)
  assert.equal(view.localIdentityStatus, 'available')
  assert(view.localIdentity.fingerprint === rotated.profile.fingerprint)
  assert(view.localIdentity.retiredIdentities[0].fingerprint === first.localIdentity.fingerprint)
  assert.equal(view.localIdentity.createdAt, rotated.profile.createdAt)
  assert.equal(writes, 2)
  assert((await readFile(file(root))).equals(original))
})

test('read-only trust view checks decryption again and never replaces an unreadable identity', async () => {
  const root = join(temp, 'locked')
  const first = await list(root)
  const original = await readFile(file(root))
  writable = decryptable = false
  unavailable(await list(root))
  assert.equal(reads, 1)
  decryptable = true
  const restored = await list(root)
  assert(restored.localIdentity.fingerprint === first.localIdentity.fingerprint)
  assert.equal(reads, 2)
  assert.equal(writes, 1)
  assert((await readFile(file(root))).equals(original))
})

test('read-only mode rejects direct creation, rotation and backup restore before protected writes', async () => {
  const root = join(temp, 'protected')
  const empty = join(temp, 'other')
  const first = await list(root)
  const passphrase = randomUUID()
  const backup = await identity.exportWorkflowDeliveryIdentityBackupBytes(root, passphrase)
  const original = await readFile(file(root))
  writable = false
  const denied = /encryption is unavailable/
  await assert.rejects(identity.getWorkflowDeliveryIdentityProfile(empty), denied)
  await assert.rejects(identity.rotateWorkflowDeliveryIdentity(root, first.localIdentity.fingerprint), denied)
  await assert.rejects(identity.restoreWorkflowDeliveryIdentityBackupBytes(root, backup.bytes, passphrase), denied)
  assert.equal(writes, 1)
  assert(!existsSync(file(empty)))
  assert((await readFile(file(root))).equals(original))
})

test('read-only mode still reports a malformed identity instead of treating it as missing', async () => {
  const root = join(temp, 'malformed')
  writable = false
  await mkdir(join(root, 'private'), { recursive: true })
  await writeFile(file(root), '{}', { flag: 'wx' })
  await assert.rejects(list(root), /invalid schema/)
  assert.equal(reads + writes, 0)
})
