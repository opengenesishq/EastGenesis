import { createHash } from 'node:crypto'
import { lstatSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { writeDurableFileSync } from '../durable-file'

// While committing a login, the pool itself holds the new records plus just
// the displaced record, if any. No sidecar, new plaintext or path from disk.
// The exact provider document that was published decides which version wins.
const FORMAT = 'caogen.device-login.v1'
const MAX_BYTES = 2 * 1024 * 1024
const DIGEST = /^[0-9a-f]{64}$/

interface Publication {
  format: typeof FORMAT
  before: string
  after: string
  index: number
  accounts: unknown[]
  previous?: unknown
}

export interface DeviceAuthorizationCommit {
  authorizationPoolDigest: string
  prepare(before: string, after: string): () => undefined
}

export class DevicePublicationUncertainError extends Error {
  constructor(cause: unknown) {
    super('授权保存状态待核对。请重新打开连接设置，确认账号后再使用。', { cause })
    this.name = 'DevicePublicationUncertainError'
  }
}

function invalid(): never {
  throw new Error('无法核对设备登录记录，已保留当前文件。')
}

function poolFile(root: string): string { return join(root, 'provider-authorizations.json') }
function checksum(value: unknown): string { return createHash('sha256').update(JSON.stringify(value)).digest('hex') }

export function readPoolFile(root: string): unknown {
  const file = poolFile(root)
  try {
    const stat = lstatSync(file)
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_BYTES) throw new Error('Provider authorization store is invalid')
    return JSON.parse(readFileSync(file, 'utf8')) as unknown
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') return []
    throw error
  }
}

function guard(root: string, expected: unknown, providerDigest: string, readDigest: () => string): () => undefined {
  return () => {
    if (JSON.stringify(readPoolFile(root)) !== JSON.stringify(expected) || readDigest() !== providerDigest) invalid()
    return undefined
  }
}

function replace(root: string, value: unknown, beforePublish: () => undefined): void {
  const content = JSON.stringify(value, null, 2) + '\n'
  if (Buffer.byteLength(content) > MAX_BYTES) throw new Error('Provider authorization store is too large')
  writeDurableFileSync(poolFile(root), content, { mode: 0o600, beforePublish })
}

// Called with the provider mutation lock. A prepared login may replace one
// account or append one. Refuse to stage any other simultaneous pool edits.
export function prepareDevicePublication(
  root: string, before: string, after: string, prior: unknown[], accounts: unknown[], index: number,
  readDigest: () => string
): () => undefined {
  const payload: Publication = { format: FORMAT, before, after, index, accounts, previous: prior[index] }
  if (JSON.stringify(previousPool(payload)) !== JSON.stringify(prior)) invalid()
  const staged = { ...payload, checksum: checksum(payload) }
  replace(root, staged, guard(root, prior, before, readDigest))
  // Check both stores again after flushing the connection temp file. Another
  // writer may not honor the application lock (e.g. an external restore).
  return guard(root, staged, before, readDigest)
}

function previousPool(payload: Publication): unknown[] {
  const { format, before, after, accounts, previous, index } = payload
  if (format !== FORMAT || typeof before !== 'string' || !DIGEST.test(before) ||
      typeof after !== 'string' || !DIGEST.test(after) || before === after || !Array.isArray(accounts) ||
      !Number.isSafeInteger(index) || index < 0 || index >= accounts.length) invalid()
  const prior = accounts.slice()
  if (previous === undefined) {
    if (index !== accounts.length - 1) invalid()
    prior.pop()
  } else {
    const next = accounts[index] as Record<string, unknown> | null
    if (!next || !previous || typeof previous !== 'object' ||
        ['id','providerId','service'].some(key => !next[key] || next[key] !== (previous as Record<string, unknown>)[key])) invalid()
    prior[index] = previous
  }
  return prior
}

/** Resolve a prepared pool before another connection mutation or a pool
 * read. Never guess on missing receipts, damage or a third provider state.
 * A failed cleanup leaves the same durable decision for the next process. */
export function settleDevicePublication(root: string, providerDigest: string, readDigest: () => string): unknown[] {
  const raw = readPoolFile(root)
  if (Array.isArray(raw)) return raw
  if (!raw || typeof raw !== 'object') invalid()
  const { checksum: recorded, ...payload } = raw as Publication & { checksum: string }
  if (recorded !== checksum(payload)) invalid()
  const prior = previousPool(payload)
  const selected = providerDigest === payload.before ? prior :
    providerDigest === payload.after ? payload.accounts : invalid()
  replace(root, selected, guard(root, raw, providerDigest, readDigest))
  return selected
}
