import { randomUUID } from 'node:crypto'
import { type BigIntStats, constants } from 'node:fs'
import { type FileHandle, lstat, mkdir, open, readFile, stat, unlink } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { ProjectWorkspaceError } from './errors'

const LOCK_WAIT_MS = 20
const LOCK_TIMEOUT_MS = 60_000
const MALFORMED_LOCK_STALE_MS = 120_000
const EXCLUSIVE = constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY
const TURNOVER_DELAYS = [20, 20, 40, 80, 160]

interface LockOwner {
  schemaVersion: 1
  pid: number
  token: string
  createdAt: number
}

type Claim = { bytes: string; file?: BigIntStats }
type Wake = (releasedPath?: string) => void
const queues = new Map<string, Set<Wake>>()
// Only interrupted publications or completed callbacks in this process.
// Eviction loses a recovery opportunity, never the on-disk exclusion.
const retired = new Map<string, Claim>()

function localKey(path: string): string {
  const absolute = resolve(path)
  return process.platform === 'win32' ? absolute.toLowerCase() : absolute
}

function timeout(): ProjectWorkspaceError {
  return new ProjectWorkspaceError('ledger_shadow_lock_timeout', 'timed out waiting for Ledger shadow command lock')
}

// Serialize callers sharing this module without polling our own active file.
// Every caller still needs a fresh exclusive file, including the next waiter.
async function enter(key: string): Promise<string | undefined> {
  const waiters = queues.get(key)
  if (!waiters) {
    queues.set(key, new Set())
    return
  }
  return new Promise((ready, reject) => {
    const next: Wake = releasedPath => { clearTimeout(timer); ready(releasedPath) }
    const timer = setTimeout(() => { waiters.delete(next); reject(timeout()) }, LOCK_TIMEOUT_MS)
    waiters.add(next)
  })
}

function leave(key: string, releasedPath?: string): void {
  const waiters = queues.get(key)
  if (!waiters) return
  const next = waiters.values().next().value
  if (!next) queues.delete(key)
  else {
    waiters.delete(next)
    next(releasedPath)
  }
}

export async function withProjectWorkspaceLedgerShadowLock<T>(
  lockPath: string,
  now: () => number,
  callback: () => Promise<T>
): Promise<T> {
  const path = resolve(lockPath)
  const key = localKey(path)
  const deadline = Date.now() + LOCK_TIMEOUT_MS
  const predecessor = await enter(key)
  let released: string | undefined
  try {
    const claim = await acquireLock(lockPath, now, deadline, predecessor === path)
    try {
      return await callback()
    } finally {
      if (await finish(lockPath, claim)) released = path
    }
  } finally {
    leave(key, released)
  }
}

async function acquireLock(path: string, now: () => number, deadline: number, turnover: boolean): Promise<Claim> {
  if (Date.now() >= deadline) throw timeout()
  await mkdir(dirname(path), { recursive: true, mode: 0o700 })
  await retryRetired(path)
  let transientOpens = 0
  while (Date.now() < deadline) {
    let handle: FileHandle
    try {
      handle = await open(path, EXCLUSIVE, 0o600)
    } catch (error) {
      const { code, syscall } = error as NodeJS.ErrnoException
      let delay = LOCK_WAIT_MS
      if (code === 'EEXIST') {
        turnover = false
        transientOpens = 0
        if (await reapAbandonedLock(path)) continue
      } else if (process.platform === 'win32' && code === 'EPERM' && syscall === 'open') {
        // Extra delays require a queued transfer immediately after a
        // verified unlink on this exact path. Never extend a bare denial.
        if (transientOpens >= (turnover ? TURNOVER_DELAYS.length : 2)) {
          if (!await hasLiveHolder(path)) throw error
          turnover = false
          transientOpens = 0
        } else delay = TURNOVER_DELAYS[transientOpens++]
        if (Date.now() + delay >= deadline) throw error
      } else throw error
      await sleep(delay)
      continue
    }
    const claim = await publish(path, handle, now)
    if (Date.now() < deadline) return claim
    await finish(path, claim)
    throw timeout()
  }
  throw timeout()
}

function regular(file: BigIntStats): boolean {
  return file.isFile() && !file.isSymbolicLink() && file.nlink === 1n && file.ino !== 0n && file.size <= 4096n
}

function sameFile(a: BigIntStats, b: BigIntStats): boolean {
  return regular(a) && regular(b) && a.dev === b.dev && a.ino === b.ino && a.birthtimeNs === b.birthtimeNs
}

function sameVersion(a: BigIntStats, b: BigIntStats): boolean {
  return sameFile(a, b) && a.size === b.size && a.mtimeNs === b.mtimeNs && a.ctimeNs === b.ctimeNs
}

async function matches(path: string, claim: Claim): Promise<boolean> {
  const before = claim.file && await lstat(path, { bigint: true })
  if (before && claim.file && !sameFile(claim.file, before)) return false
  if (await readFile(path, 'utf8') !== claim.bytes) return false
  if (!before) return true
  const after = await lstat(path, { bigint: true })
  return sameVersion(before, after)
}

async function hasLiveHolder(path: string): Promise<boolean> {
  try {
    const target = await stat(path, { bigint: true })
    if (!sameFile(target, await lstat(path, { bigint: true }))) return false
    const bytes = await readFile(path, 'utf8')
    const owner = parseOwner(bytes)
    return !!owner && processIsAlive(owner.pid) && await matches(path, { file: target, bytes })
  } catch { return false }
}

function remember(path: string, claim: Claim): void {
  if (!claim.file || !regular(claim.file)) return
  if (retired.size >= 128) retired.delete(retired.keys().next().value!)
  retired.set(localKey(path), claim)
}

// A write can report an error after all bytes reached the file. A failed
// first fstat leaves the same uncertainty. Only the original, still-open
// handle can establish identity here. A later request must check it again.
async function witnessInterruptedWrite(path: string, handle: FileHandle, claim: Claim): Promise<void> {
  if (!claim.bytes || claim.file) return
  try {
    const file = await handle.stat({ bigint: true })
    if (regular(file) && file.size === BigInt(Buffer.byteLength(claim.bytes)) &&
        await matches(path, { file, bytes: claim.bytes })) claim.file = file
  } catch { /* Unverifiable writes stay protected. Preserve the original failure. */ }
}

async function publish(path: string, handle: FileHandle, now: () => number): Promise<Claim> {
  const claim: Claim = { bytes: '' }
  try {
    try {
      const owner: LockOwner = { schemaVersion: 1, pid: process.pid, token: randomUUID(), createdAt: now() }
      claim.bytes = JSON.stringify(owner) + '\n'
      await handle.writeFile(claim.bytes, 'utf8')
      claim.file = await handle.stat?.({ bigint: true })
      await handle.sync()
    } catch (error) {
      await witnessInterruptedWrite(path, handle, claim)
      try { await handle.close() } catch { /* The publication failure takes precedence. */ }
      throw error
    }
    await handle.close()
    await syncDirectory(dirname(path))
    if (!await verifyClaim(path, claim, 'publish')) {
      throw new ProjectWorkspaceError('ledger_shadow_lock_changed', 'Ledger shadow command lock changed during publication')
    }
    return claim
  } catch (error) {
    remember(path, claim)
    throw error
  }
}

async function retryRetired(path: string): Promise<void> {
  const key = localKey(path)
  const previous = retired.get(key)
  if (!previous) return
  retired.delete(key)
  await finish(path, previous)
}

// Once the handle is closed, a Windows sharing violation may temporarily
// block even read-only verification. Never reopen for writing, and check
// the exact generation again before each attempted removal.
async function verifyClaim(path: string, claim: Claim, phase: 'publish' | 'release'): Promise<boolean> {
  for (let attempt = 0; ; attempt++) {
    try {
      if (!await matches(path, claim)) return false
      if (phase === 'release') await unlink(path)
      return true
    } catch (error) {
      const { code, syscall } = error as NodeJS.ErrnoException
      const readOnly = syscall === 'open' || syscall === 'read' || syscall === 'lstat'
      if (process.platform !== 'win32' || !claim.file || attempt >= TURNOVER_DELAYS.length ||
          (code !== 'EPERM' && code !== 'EBUSY') ||
          !(readOnly || (phase === 'release' && syscall === 'unlink'))) throw error
      await sleep(TURNOVER_DELAYS[attempt])
    }
  }
}

// A cleanup failure must not turn a completed command into a retryable
// command failure. Keep ownership evidence for the next independent request.
async function finish(path: string, claim: Claim): Promise<boolean> {
  try {
    if (!await verifyClaim(path, claim, 'release')) return false
    await syncDirectory(dirname(path))
    return !!claim.file
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') remember(path, claim)
    return false
  }
}

async function reapAbandonedLock(path: string, depth = 0): Promise<boolean> {
  let file: BigIntStats, bytes: string
  try {
    file = await lstat(path, { bigint: true })
    if (!file.isFile() || file.isSymbolicLink() || file.size > 4096n) {
      throw new ProjectWorkspaceError('ledger_shadow_lock_invalid', 'Ledger shadow command lock is not a regular owner record')
    }
    bytes = await readFile(path, 'utf8')
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException
    if (code === 'ENOENT') return true
    if (process.platform === 'win32' && (code === 'EPERM' || code === 'EBUSY')) return false
    throw error
  }
  const owner = parseOwner(bytes)
  if (owner ? processIsAlive(owner.pid) : Date.now() - Number(file.mtimeMs) <= MALFORMED_LOCK_STALE_MS) return false
  // A failed read or an unknown record format does not prove abandonment.
  // A stable empty file can remain after a crash before the first write.
  if ((!owner && bytes !== '') || !regular(file)) {
    throw new ProjectWorkspaceError('ledger_shadow_lock_invalid', 'Unrecognized Ledger shadow command lock owner')
  }
  if (depth >= 3) return false
  // Two processes may observe the same dead owner. Elect one reaper before
  // checking again. An interrupted reaper can itself be recovered, bounded
  // so a directory of unverifiable records cannot cause unbounded recursion.
  const guardPath = path + '.reap'
  await retryRetired(guardPath)
  let handle: FileHandle
  try {
    handle = await open(guardPath, EXCLUSIVE, 0o600)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') return reapAbandonedLock(guardPath, depth + 1)
    throw error
  }
  const guard = await publish(guardPath, handle, Date.now)
  try {
    if (!await matches(path, { file, bytes })) return false
    if (!await matches(guardPath, guard)) return false
    if (owner && processIsAlive(owner.pid)) return false
    if (!sameVersion(file, await lstat(path, { bigint: true }))) return false
    await unlink(path)
    await syncDirectory(dirname(path))
    return true
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return true
    throw error
  } finally {
    await finish(guardPath, guard)
  }
}

function parseOwner(bytes: string): LockOwner | undefined {
  try {
    const item = JSON.parse(bytes) as Partial<LockOwner>
    if (item?.schemaVersion === 1 && Number.isSafeInteger(item.pid) && (item.pid ?? 0) > 0 &&
        typeof item.token === 'string' && item.token.length > 0 &&
        typeof item.createdAt === 'number' && Number.isFinite(item.createdAt) && item.createdAt >= 0) return item as LockOwner
  } catch { /* An incomplete publication is not a dead process. */ }
}

function processIsAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== 'ESRCH'
  }
}

async function syncDirectory(path: string): Promise<void> {
  if (process.platform === 'win32') return
  const handle = await open(path, constants.O_RDONLY)
  try {
    await handle.sync()
  } finally {
    await handle.close()
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, ms))
}
