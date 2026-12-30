import { randomUUID } from 'node:crypto'
import { chmodSync, closeSync, constants, fchmodSync, fstatSync, fsyncSync, linkSync, lstatSync, mkdirSync, openSync, renameSync, rmSync, unlinkSync, writeFileSync, type BigIntStats } from 'node:fs'
import { chmod, link, mkdir, open, rename, rm, unlink } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'

export interface DurableFileWriteOptions {
  mode?: number
  replace?: boolean
}

/** A missing target and an unverifiable target must never be interchangeable. */
type Identity = string | null | undefined

function fileIdentity(stat: BigIntStats): string | undefined {
  if (!stat.isFile() || stat.ino === 0n) return undefined
  return [stat.dev, stat.ino, stat.birthtimeNs, stat.ctimeNs, stat.mtimeNs, stat.size, stat.mode, stat.nlink].join('/')
}

function pathIdentity(path: string): Identity {
  try { return fileIdentity(lstatSync(path, { bigint: true })) }
  catch (error) { return (error as NodeJS.ErrnoException | undefined)?.code === 'ENOENT' ? null : undefined }
}

function assertSourceCurrent(temporary: string, source: Identity): void {
  // A path can be replaced after closing our handle, even before the very
  // first publication. Refuse to publish an unverified or changed file.
  if (source !== null && (!source || pathIdentity(temporary) !== source)) {
    throw new Error('无法确认临时文件仍为刚写入的版本，未发布。')
  }
}

function unchanged(temporary: string, target: string, source: Identity, previous: Identity): boolean {
  return typeof source === 'string' && previous !== undefined &&
    pathIdentity(temporary) === source && pathIdentity(target) === previous
}

function retryableRename(error: unknown): boolean {
  const failure = error as NodeJS.ErrnoException | undefined
  return process.platform === 'win32' && failure?.syscall === 'rename' &&
    (failure.code === 'EPERM' || failure.code === 'EBUSY')
}

// Replacing a file in Windows can fail briefly while another reader holds it.
// Only re-publish the already flushed file. Never restart the caller's work,
// remove the target, retry an unknown error or switch to a non-atomic copy.
const RENAME_DELAYS_MS = [4, 16, 40, 100, 180]
// Only an existing record under a lifecycle lock opts into this guarded path.
// Real Windows sharing failures persisted past 1 s. Keep timers referenced while the
// lifecycle lock is held and stop after 1.9 s of requested waits.
const GUARDED_UPDATE_DELAYS_MS = [10, 40, 150, 500, 1200]

/** Scalar copy of the flushed file identity. ctime can change on rename. */
export type PreparedFileIdentity = Readonly<Pick<BigIntStats,
  'dev' | 'ino' | 'birthtimeNs' | 'mtimeNs' | 'size' | 'mode' | 'uid' | 'gid' | 'nlink'>>

/** Publish one complete file only after its bytes and parent directory are durable. */
export async function writeDurableFile(
  targetPath: string,
  content: string | Uint8Array,
  options: DurableFileWriteOptions & { requireUnchangedTarget?: boolean; beforePublish?: (source: PreparedFileIdentity) => undefined } = {}
): Promise<void> {
  const target = resolve(targetPath)
  const parent = dirname(target)
  const mode = options.mode ?? 0o600
  const replace = options.replace ?? true
  // Callers updating an existing version under a lifecycle lock can also
  // guard the asynchronous preparation interval before the first rename.
  const guard = replace && options.requireUnchangedTarget
  const beforePublish = options.beforePublish
  if (beforePublish !== undefined && (!guard || typeof beforePublish !== 'function')) {
    throw new Error('异步发布前检查仅适用于已有文件的受保护更新。')
  }
  const expected = guard ? pathIdentity(target) : undefined
  if (guard && !expected) throw new Error('无法确认待更新文件的版本，未覆盖。')
  await mkdir(parent, { recursive: true, mode: 0o700 })
  const temporary = join(parent, `.${basename(target)}.${process.pid}.${randomUUID()}.tmp`)
  let created = false
  let source: Identity = null
  let checkPrepared: (() => undefined) | undefined
  try {
    const handle = await open(temporary, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY, mode)
    created = true
    try {
      await handle.writeFile(content)
      if (beforePublish && process.platform !== 'win32') await handle.chmod(mode)
      await handle.sync()
      if (beforePublish || (replace && process.platform === 'win32')) {
        const stat = await handle.stat({ bigint: true })
        source = fileIdentity(stat)
        if (beforePublish) {
          const { dev, ino, birthtimeNs, mtimeNs, size, mode, uid, gid, nlink } = stat
          const copy = Object.freeze({ dev, ino, birthtimeNs, mtimeNs, size, mode, uid, gid, nlink })
          checkPrepared = () => beforePublish(copy)
        }
      }
    } finally {
      await handle.close()
    }
    if (!beforePublish && process.platform !== 'win32') await chmod(temporary, mode)
    await publishFile(temporary, target, replace, source, expected, checkPrepared)
    await syncDirectory(parent)
  } catch (error) {
    if (created && (source === null || (source && pathIdentity(temporary) === source))) {
      await rm(temporary, { force: true }).catch(() => undefined)
    }
    throw error
  }
}

/** An unlink error is ambiguous after a successful no-replace link. Recover
 * only the exact pair we created and verify the surviving name independently. */
function confirmLinkCleanup(temporary: string, target: string, linked: Identity, written: BigIntStats): boolean {
  try {
    if (pathIdentity(temporary) !== null) {
      if (!unchanged(temporary, target, linked, linked)) return false
      rmSync(temporary, { force: true })
    }
    const current = lstatSync(target, { bigint: true })
    return pathIdentity(temporary) === null && current.isFile() && current.nlink === 1n &&
      current.dev === written.dev && current.ino === written.ino && current.birthtimeNs === written.birthtimeNs &&
      current.mtimeNs === written.mtimeNs && current.size === written.size && current.mode === written.mode
  } catch { return false }
}

export function writeDurableFileSync(
  targetPath: string,
  content: string | Uint8Array,
  options: DurableFileWriteOptions & {
    beforePublish?: () => undefined
    /** Opt in only when the caller can re-read the published bytes and report the original failure. */
    onRecoveredLinkCleanup?: (error: unknown) => undefined
  } = {}
): void {
  const target = resolve(targetPath)
  const parent = dirname(target)
  const mode = options.mode ?? 0o600
  const replace = options.replace ?? true
  const onRecovered = options.onRecoveredLinkCleanup
  if (onRecovered !== undefined && (typeof onRecovered !== 'function' || replace || !options.beforePublish)) {
    throw new Error('链接清理回执仅适用于受保护的首次发布。')
  }
  mkdirSync(parent, { recursive: true, mode: 0o700 })
  const temporary = join(parent, `.${basename(target)}.${process.pid}.${randomUUID()}.tmp`)
  let descriptor: number | undefined
  let created = false
  let source: Identity = null
  const guard = options.beforePublish
  function recheck(): void {
    if (!guard) return
    // No path is passed to the callback. Recheck the closed file even if a
    // caller changed the temporary directory while revalidating ownership.
    if (guard() !== undefined) throw new Error('发布前检查必须同步完成。')
    assertSourceCurrent(temporary, source)
  }
  try {
    descriptor = openSync(temporary, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY, mode)
    created = true
    writeFileSync(descriptor, content)
    if (guard && process.platform !== 'win32') fchmodSync(descriptor, mode)
    fsyncSync(descriptor)
    const written = guard || (replace && process.platform === 'win32') ? fstatSync(descriptor, { bigint: true }) : undefined
    if (written) source = fileIdentity(written)
    closeSync(descriptor)
    descriptor = undefined
    if (!guard && process.platform !== 'win32') chmodSync(temporary, mode)
    if (!replace) {
      recheck()
      linkSync(temporary, target)
      if (written) {
        // Linking changes nlink/ctime. Refresh cleanup identity only for the
        // same inode and its new final name, never for a replacement path.
        const linked = lstatSync(temporary, { bigint: true })
        const current = fileIdentity(linked)
        if (linked.dev !== written.dev || linked.ino !== written.ino || linked.nlink !== 2n ||
            !current || pathIdentity(target) !== current) throw new Error('无法确认刚发布文件的链接归属。')
        source = current
      }
      try { unlinkSync(temporary) }
      catch (error) {
        if (!onRecovered || !written) throw error
        // This owns the one guarded cleanup attempt. In particular, the outer
        // catch must not remove a path reused after this check.
        created = false
        if (!confirmLinkCleanup(temporary, target, source, written)) throw error
        syncDirectorySync(parent)
        if (onRecovered(error) !== undefined) throw error
        return
      }
      syncDirectorySync(parent)
      return
    }
    const previous = source ? pathIdentity(target) : undefined
    assertSourceCurrent(temporary, source)
    recheck()
    if (guard && !unchanged(temporary, target, source, previous)) throw new Error('待更新文件已变化，未覆盖。')
    try { renameSync(temporary, target) }
    catch (first) {
      // Do not sleep on the main thread. At most one immediate retry.
      if (!retryableRename(first) || !unchanged(temporary, target, source, previous)) throw first
      recheck()
      if (guard && !unchanged(temporary, target, source, previous)) throw first
      try { renameSync(temporary, target) } catch { throw first }
    }
    syncDirectorySync(parent)
  } catch (error) {
    try { if (descriptor !== undefined) closeSync(descriptor) } catch { /* Preserve the first error. */ }
    if (created && (source === null || (source && pathIdentity(temporary) === source))) {
      try { rmSync(temporary, { force: true }) } catch { /* Preserve the first error. */ }
    }
    throw error
  }
}

async function publishFile(
  temporary: string, target: string, replace: boolean, source: Identity, expected: Identity,
  beforePublish?: () => undefined
): Promise<void> {
  if (replace) {
    const previous = expected ?? (source ? pathIdentity(target) : undefined)
    const recheck = (): void => {
      // Invoke outside the rename catch. A denial by the owner, even one
      // carrying a rename-shaped error, must never schedule another attempt.
      if (!beforePublish) return
      if (beforePublish() !== undefined) throw new Error('发布前检查必须同步完成。')
      assertSourceCurrent(temporary, source)
      if (!unchanged(temporary, target, source, previous)) throw new Error('待更新文件已变化，未覆盖。')
    }
    assertSourceCurrent(temporary, source)
    if (expected && pathIdentity(target) !== expected) throw new Error('待更新文件已变化，未覆盖。')
    recheck()
    try { await rename(temporary, target) }
    catch (first) {
      if (!retryableRename(first) || !unchanged(temporary, target, source, previous)) throw first
      for (const delay of expected ? GUARDED_UPDATE_DELAYS_MS : RENAME_DELAYS_MS) {
        await new Promise<void>(resolve => setTimeout(resolve, delay))
        if (!unchanged(temporary, target, source, previous)) break
        recheck()
        try { await rename(temporary, target); return }
        catch (error) { if (!retryableRename(error)) break }
      }
      throw first
    }
    return
  }
  await link(temporary, target)
  await unlink(temporary)
}

async function syncDirectory(directory: string): Promise<void> {
  if (process.platform === 'win32') return
  const handle = await open(directory, constants.O_RDONLY)
  try {
    await handle.sync()
  } finally {
    await handle.close()
  }
}

function syncDirectorySync(directory: string): void {
  if (process.platform === 'win32') return
  const descriptor = openSync(directory, constants.O_RDONLY)
  try {
    fsyncSync(descriptor)
  } finally {
    closeSync(descriptor)
  }
}
