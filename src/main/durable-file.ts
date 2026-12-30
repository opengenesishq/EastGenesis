import { randomUUID } from 'node:crypto'
import { chmodSync, closeSync, constants, fstatSync, fsyncSync, linkSync, lstatSync, mkdirSync, openSync, renameSync, rmSync, unlinkSync, writeFileSync, type BigIntStats } from 'node:fs'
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
  // first rename. Refuse to publish an unverified or changed Windows file.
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
// Only the existing receipt updater opts into this guarded path. Real Windows
// sharing failures persisted past 1 s. Keep timers referenced while the
// lifecycle lock is held and stop after 1.9 s of requested waits.
const GUARDED_UPDATE_DELAYS_MS = [10, 40, 150, 500, 1200]

/** Publish one complete file only after its bytes and parent directory are durable. */
export async function writeDurableFile(
  targetPath: string,
  content: string | Uint8Array,
  options: DurableFileWriteOptions & { requireUnchangedTarget?: boolean } = {}
): Promise<void> {
  const target = resolve(targetPath)
  const parent = dirname(target)
  const mode = options.mode ?? 0o600
  const replace = options.replace ?? true
  // Callers updating an existing version under a lifecycle lock can also
  // guard the asynchronous preparation interval before the first rename.
  const guard = replace && options.requireUnchangedTarget
  const expected = guard ? pathIdentity(target) : undefined
  if (guard && !expected) throw new Error('无法确认待更新文件的版本，未覆盖。')
  await mkdir(parent, { recursive: true, mode: 0o700 })
  const temporary = join(parent, `.${basename(target)}.${process.pid}.${randomUUID()}.tmp`)
  let created = false
  let source: Identity = null
  try {
    const handle = await open(temporary, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY, mode)
    created = true
    try {
      await handle.writeFile(content)
      await handle.sync()
      if (replace && process.platform === 'win32') source = fileIdentity(await handle.stat({ bigint: true }))
    } finally {
      await handle.close()
    }
    if (process.platform !== 'win32') await chmod(temporary, mode)
    await publishFile(temporary, target, replace, source, expected)
    await syncDirectory(parent)
  } catch (error) {
    if (created && (source === null || (source && pathIdentity(temporary) === source))) {
      await rm(temporary, { force: true }).catch(() => undefined)
    }
    throw error
  }
}

export function writeDurableFileSync(
  targetPath: string,
  content: string | Uint8Array,
  options: DurableFileWriteOptions = {}
): void {
  const target = resolve(targetPath)
  const parent = dirname(target)
  const mode = options.mode ?? 0o600
  const replace = options.replace ?? true
  mkdirSync(parent, { recursive: true, mode: 0o700 })
  const temporary = join(parent, `.${basename(target)}.${process.pid}.${randomUUID()}.tmp`)
  let descriptor: number | undefined
  let created = false
  let source: Identity = null
  try {
    descriptor = openSync(temporary, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY, mode)
    created = true
    writeFileSync(descriptor, content)
    fsyncSync(descriptor)
    if (replace && process.platform === 'win32') source = fileIdentity(fstatSync(descriptor, { bigint: true }))
    closeSync(descriptor)
    descriptor = undefined
    if (process.platform !== 'win32') chmodSync(temporary, mode)
    if (!replace) {
      linkSync(temporary, target)
      unlinkSync(temporary)
      syncDirectorySync(parent)
      return
    }
    const previous = source ? pathIdentity(target) : undefined
    assertSourceCurrent(temporary, source)
    try { renameSync(temporary, target) }
    catch (first) {
      // Do not sleep on the main thread. At most one immediate retry.
      if (!retryableRename(first) || !unchanged(temporary, target, source, previous)) throw first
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

async function publishFile(temporary: string, target: string, replace: boolean, source: Identity, expected: Identity): Promise<void> {
  if (replace) {
    const previous = expected ?? (source ? pathIdentity(target) : undefined)
    assertSourceCurrent(temporary, source)
    if (expected && pathIdentity(target) !== expected) throw new Error('待更新文件已变化，未覆盖。')
    try { await rename(temporary, target) }
    catch (first) {
      if (!retryableRename(first) || !unchanged(temporary, target, source, previous)) throw first
      for (const delay of expected ? GUARDED_UPDATE_DELAYS_MS : RENAME_DELAYS_MS) {
        await new Promise<void>(resolve => setTimeout(resolve, delay))
        if (!unchanged(temporary, target, source, previous)) break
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
