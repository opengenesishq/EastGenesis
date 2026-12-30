import { createHash, randomUUID } from 'node:crypto'
import { closeSync, fstatSync, lstatSync, openSync, readFileSync, unlinkSync, type BigIntStats } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import type { SessionMeta } from '../../shared/types'
import { assertPreparationPath, permissionTemporaryFiles, preparationSessionKey } from '../data-lifecycle/preparation-data-files'
import { acquireFileLock, releaseFileLock } from '../digital-worker/persistence'
import { writeDurableFile, writeDurableFileSync } from '../durable-file'
import { KnowledgeFileConflict } from '../knowledge/session-documents'

type Owner = Pick<SessionMeta, 'id' | 'createdAt' | 'workspaceId'>
interface Marker {
  schemaVersion: 1
  sessionKey: string
  owner: string
  project: string | null
  sequence: number
  operation: string
  denied: number
}
export interface PendingPreferenceFile {
  path: string
  sessionId: string
  identity: string
  marker: Marker
}

const digest = (value: unknown): string => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const owner = (id: string, createdAt: number) => digest([id, createdAt])
const project = (id?: string) => id ? digest(id) : null
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const hash = /^[a-f0-9]{64}$/
// These files share the existing private-file deletion journal. Signal an
// ownership conflict to that journal without suppressing unrelated I/O errors.
function conflict(): never { throw new KnowledgeFileConflict('任务记忆设置的待处理记录已变化或无法核对，请保留记录并检查原任务。') }

function markerPath(root: string, id: string): string {
  return join(resolve(root), 'private', 'memory-preference-pending', preparationSessionKey(id) + '.json')
}

function identity(info: BigIntStats): string {
  if (!info.isFile() || info.nlink !== 1n || info.size < 1n || info.size > 1024n) conflict()
  return [info.dev, info.ino, info.birthtimeNs, info.mtimeNs, info.size].join('/')
}

function checked(root: string, file: string): { text: string; identity: string } | undefined {
  if (!assertPreparationPath(root, file, false)) return undefined
  const key = identity(lstatSync(file, { bigint: true }))
  const descriptor = openSync(file, 'r')
  try {
    if (identity(fstatSync(descriptor, { bigint: true })) !== key) conflict()
    const text = readFileSync(descriptor, 'utf8')
    if (identity(lstatSync(file, { bigint: true })) !== key) conflict()
    return { text, identity: digest([key, text]) }
  } finally { closeSync(descriptor) }
}

function read(root: string, sessionId: string, path: string): PendingPreferenceFile | undefined {
  const file = checked(root, path)
  if (!file) return
  let parsed: Marker & { checksum: string }
  try { parsed = JSON.parse(file.text) } catch { conflict() }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) conflict()
  const { checksum, ...marker } = parsed
  if (checksum !== digest(marker) || marker.schemaVersion !== 1 || marker.sessionKey !== preparationSessionKey(sessionId) ||
      typeof marker.owner !== 'string' || !hash.test(marker.owner) ||
      (marker.project !== null && (typeof marker.project !== 'string' || !hash.test(marker.project))) ||
      !Number.isSafeInteger(marker.sequence) || marker.sequence <= 0 ||
      typeof marker.operation !== 'string' || !uuid.test(marker.operation) ||
      ![0, 1, 2, 3].includes(marker.denied) || Object.keys(marker).length !== 7) conflict()
  return { sessionId, path, identity: file.identity, marker }
}

export function checkPendingPreferenceOwner(file: PendingPreferenceFile, createdAt?: number, projectId?: string): void {
  if ((createdAt !== undefined && file.marker.owner !== owner(file.sessionId, createdAt)) ||
      (projectId && file.marker.project !== project(projectId))) conflict()
}

export function readPendingPreference(root: string, meta: Owner): PendingPreferenceFile | undefined {
  const file = read(root, meta.id, markerPath(root, meta.id))
  if (file) {
    if (!Number.isSafeInteger(meta.createdAt) || file.marker.project !== project(meta.workspaceId)) conflict()
    checkPendingPreferenceOwner(file, meta.createdAt, meta.workspaceId)
  }
  return file
}

// Keep the lifecycle lock only for admission and publication. Snapshot I/O
// holds this session's lease, leaving other tasks free to use their stores.
export function acquirePreferenceLease(root: string, meta: Owner) {
  if (!Number.isSafeInteger(meta.createdAt) || meta.createdAt < 0) conflict()
  const path = markerPath(root, meta.id)
  const lock = path + '.lock'
  const stale = checked(root, lock)
  if (stale && (!/^[1-9]\d*\n[\da-f-]{36}\n$/.test(stale.text) || !uuid.test(stale.text.split('\n')[1]))) conflict()
  const handle = acquireFileLock(lock)
  let closed = false
  function verify(): void {
    if (closed) conflict()
    const lease = identity(fstatSync(handle, { bigint: true }))
    if (!assertPreparationPath(root, lock, false) || lease !== identity(lstatSync(lock, { bigint: true }))) conflict()
  }
  function close(): void {
    if (closed) return
    try { verify() } catch (error) { closeSync(handle); throw error } finally { closed = true }
    releaseFileLock(lock, handle)
    if (assertPreparationPath(root, lock, false)) conflict()
  }
  return { close, verify }
}

export function beginPendingPreference(
  root: string, meta: Owner, denied: number, previous: PendingPreferenceFile | undefined, current: () => void,
  admitted: () => void
) {
  const path = markerPath(root, meta.id)
  const lease = acquirePreferenceLease(root, meta)
  try {
    const marker: Marker = {
      schemaVersion: 1, sessionKey: preparationSessionKey(meta.id), owner: owner(meta.id, meta.createdAt),
      project: project(meta.workspaceId), sequence: (previous?.marker.sequence ?? 0) + 1, operation: randomUUID(), denied
    }
    if (!Number.isSafeInteger(marker.sequence)) conflict()
    const check = (expected?: PendingPreferenceFile, released = false): PendingPreferenceFile | undefined => {
      current()
      if (!released) lease.verify()
      const file = readPendingPreference(root, meta)
      if (file?.identity !== expected?.identity) conflict()
      return file
    }
    check(previous)
    admitted()
    const body = JSON.stringify({ ...marker, checksum: digest(marker) }) + '\n'
    const beforePublish = (): undefined => { check(previous) }
    let staged: PendingPreferenceFile | undefined
    function capture() {
      staged = readPendingPreference(root, meta)
      if (!staged || digest(staged.marker) !== digest(marker)) { staged = undefined; conflict() }
    }
    if (!previous) {
      let cleanupFailure: unknown
      writeDurableFileSync(path, body, { replace: false, beforePublish,
        onRecoveredLinkCleanup: error => { cleanupFailure = error }
      })
      capture()
      if (cleanupFailure) throw cleanupFailure
    }
    return {
      close: lease.close,
      async publish() {
        if (previous) {
          // Only this task's lease spans the bounded Windows rename retries.
          await writeDurableFile(path, body, { requireUnchangedTarget: true, beforePublish })
          capture()
        }
        check(staged)
      },
      verify() { return check(staged ?? previous) },
      // The caller holds the lifecycle lock through release and final unlink.
      finish() { if (!staged) conflict(); check(staged); lease.close(); check(staged, true); unlinkSync(path) }
    }
  } catch (error) {
    lease.close()
    throw error
  }
}

export function pendingPreferenceFiles(root: string, ids: Iterable<string>, projectId?: string): PendingPreferenceFile[] {
  const files: PendingPreferenceFile[] = []
  for (const id of new Set(ids)) {
    const path = markerPath(root, id)
    if (assertPreparationPath(root, path + '.lock', false)) throw new KnowledgeFileConflict('任务记忆设置正在写入或上次写入中断，请先重试保存设置。')
    const temporary = permissionTemporaryFiles(root, path).filter(file => {
      const suffix = basename(file).slice(basename(path).length + 2, -4).split('.')
      return suffix.length === 2 && /^[1-9]\d*$/.test(suffix[0]) && uuid.test(suffix[1])
    })
    for (const name of [path, ...temporary]) {
      const file = read(root, id, name)
      if (!file) continue
      checkPendingPreferenceOwner(file, undefined, projectId)
      files.push(file)
    }
  }
  return files
}

export function purgeCheckedPreferences(root: string, files: PendingPreferenceFile[]): string[] {
  for (const file of files) {
    if (read(root, file.sessionId, file.path)?.identity !== file.identity) conflict()
    unlinkSync(file.path)
  }
  return files.map(file => file.path)
}
