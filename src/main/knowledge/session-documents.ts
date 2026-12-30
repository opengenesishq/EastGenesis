import { createHash } from 'node:crypto'
import { isUtf8 } from 'node:buffer'
import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync, readdirSync, realpathSync, type BigIntStats } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import type { KnowledgeDoc } from '../../shared/knowledge-corpus'
import type { SessionMeta } from '../../shared/types'
import { historyEntriesFromDocument } from '../history-store-format'

export const MAX_SESSION_DOCUMENTS = 200
export const KNOWLEDGE_DIRECTORY = 'knowledge-index'
const format = 'eastgenesis.session-knowledge'
const damaged = '知识库索引已损坏、版本未知或归属不符，未读取或修改。'
const changed = '知识库文件或目录已变化，请重新打开当前任务。'
const unsafe = '知识库路径不是受支持的私有文件或目录，操作已停止。'
const hash = (text: string): string => createHash('sha256').update(text).digest('hex')
const staged = /^\.(.+\.json)\.[1-9]\d*\.(\d{13}|[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12})\.tmp$/

/** A known ownership conflict blocks this operation only. I/O failures and
 * invalid deletion journals must still escape recovery. */
export class KnowledgeFileConflict extends Error {}
export function logPendingKnowledgeConflict(error: unknown, operationId: string): boolean {
  if (!(error instanceof KnowledgeFileConflict)) return false
  console.warn('[EastGenesis] 知识库清除已暂停，未完成删除。请核对文件归属后重试。', operationId, error.message)
  return true
}

export function knowledgeBinding(meta: SessionMeta) {
  return { sessionId: meta.id, createdAt: meta.createdAt ?? null, projectId: meta.workspaceId ?? meta.projectId ?? null,
    personalWorkspaceId: meta.personalWorkspaceId ?? null }
}
type Binding = ReturnType<typeof knowledgeBinding>

interface KnowledgeFile {
  path: string
  parent: string
  revision: string
  digest: string
}
interface StoredIdentity { createdAt?: number | null; projectId?: string | null }
interface OwnedFile extends KnowledgeFile, StoredIdentity { sessionId: string }

/** Old journals have no approval list. Never synthesize one from live files on resume. */
export function checkedKnowledgeDigests(value: unknown): string[] | undefined {
  if (value === undefined) return undefined
  if (!validDigests(value)) throw new Error('会话知识库清除记录无效。')
  return [...value].sort()
}
function validDigests(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(item => typeof item === 'string' && /^[a-f0-9]{64}$/.test(item)) &&
    new Set(value).size === value.length
}

// Never turn a Windows session ID into an alternate stream or a device path.
// A leading dot separates metadata and fallback names from every legacy ID.
function names(sessionId: string): string[] {
  if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/.test(sessionId)) return []
  const result = ['.v1.' + hash(sessionId) + '.docs.json']
  if (sessionId.length <= 250 && (process.platform !== 'win32' ||
    (!sessionId.includes(':') && !/^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(sessionId)))) {
    result.push(sessionId + '.json')
  }
  return result
}
const metadataName = (id: string): string => '.v1.' + hash(id) + '.binding.json'
const snapshot = (file: KnowledgeFile): string => hash(JSON.stringify([file.parent, file.revision, file.digest]))

function parentIdentity(directory: string): string | undefined {
  const stat = lstatSync(directory, { bigint: true, throwIfNoEntry: false })
  if (!stat) return undefined
  if (!stat.isDirectory() || stat.isSymbolicLink() || !stat.ino ||
      realpathSync.native(directory) !== join(realpathSync.native(dirname(directory)), basename(directory))) throw new KnowledgeFileConflict(unsafe)
  return [stat.dev, stat.ino, stat.birthtimeNs].join('/')
}

function identity(stat: BigIntStats): string {
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1n || !stat.ino) throw new KnowledgeFileConflict(unsafe)
  return [stat.dev, stat.ino, stat.birthtimeNs, stat.ctimeNs, stat.mtimeNs, stat.size].join('/')
}

function readPrivateFile(path: string, parent: string): { file: KnowledgeFile; raw: string } {
  const directory = dirname(path)
  if (parentIdentity(directory) !== parent) throw new KnowledgeFileConflict(changed)
  const revision = identity(lstatSync(path, { bigint: true }))
  if (realpathSync.native(path) !== join(realpathSync.native(directory), basename(path))) throw new KnowledgeFileConflict(unsafe)
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
  try {
    if (identity(fstatSync(fd, { bigint: true })) !== revision) throw new KnowledgeFileConflict(changed)
    const bytes = readFileSync(fd)
    if (!isUtf8(bytes)) throw new KnowledgeFileConflict(damaged)
    const raw = bytes.toString('utf8')
    if (identity(fstatSync(fd, { bigint: true })) !== revision || identity(lstatSync(path, { bigint: true })) !== revision ||
        parentIdentity(directory) !== parent) throw new KnowledgeFileConflict(changed)
    return { file: { path, parent, revision, digest: hash(raw) }, raw }
  } finally { closeSync(fd) }
}

export function assertKnowledgeFileCurrent(file: KnowledgeFile): void {
  const { file: current } = readPrivateFile(file.path, file.parent)
  if (current.revision !== file.revision || current.digest !== file.digest) throw new KnowledgeFileConflict(changed)
}

function validDocs(value: unknown): value is KnowledgeDoc[] {
  if (!Array.isArray(value) || !value.length || value.length > MAX_SESSION_DOCUMENTS) return false
  const ids = new Set<string>()
  for (const doc of value) {
    if (!doc || typeof doc !== 'object' || typeof doc.id !== 'string' || !doc.id ||
        typeof doc.content !== 'string' || !doc.content || ids.has(doc.id) ||
        (doc.title !== undefined && typeof doc.title !== 'string') ||
        (doc.source !== undefined && typeof doc.source !== 'string') ||
        Object.keys(doc).some(key => !['id', 'content', 'source', 'title'].includes(key))) return false
    ids.add(doc.id)
  }
  return true
}

function parse(raw: string): unknown {
  try { return JSON.parse(raw) } catch { throw new KnowledgeFileConflict(damaged) }
}
function decodeDocs(raw: string): KnowledgeDoc[] {
  const value = parse(raw)
  if (!validDocs(value)) throw new KnowledgeFileConflict(damaged)
  return value
}

// Before a first binding, the exact legacy name is the only ownership clue
// in the index. A contradictory retained history entry must take precedence.
function assertLegacyOwner(directory: string, binding: Binding): void {
  const root = dirname(directory), history = join(root, 'sessions.json')
  if (!lstatSync(history, { throwIfNoEntry: false })) return
  const parent = parentIdentity(root)
  if (!parent) throw new KnowledgeFileConflict(changed)
  const rows = historyEntriesFromDocument<Partial<SessionMeta>>(parse(readPrivateFile(history, parent).raw))
  for (const row of rows) {
    if (!row || typeof row !== 'object') throw new KnowledgeFileConflict(damaged)
    if (row.id !== binding.sessionId) continue
    const project = row.workspaceId ?? row.projectId
    if ((row.createdAt !== undefined && row.createdAt !== binding.createdAt) ||
        (project !== undefined && project !== binding.projectId) ||
        (row.personalWorkspaceId !== undefined && row.personalWorkspaceId !== binding.personalWorkspaceId)) {
      throw new KnowledgeFileConflict(damaged)
    }
  }
}

interface Manifest extends Binding {
  filename: string
  contentDigest: string
  previous: string | null
  interrupted: string[]
}
const stageVersion = (file: KnowledgeFile): string => hash(JSON.stringify([basename(file.path), snapshot(file)]))
function checkStage(file: KnowledgeFile, target: string, manifest?: Manifest): void {
  if (!manifest || manifest.filename !== target ||
      (manifest.contentDigest !== file.digest && !manifest.interrupted.includes(stageVersion(file)))) {
    throw new KnowledgeFileConflict(damaged)
  }
}
function decodeManifest(raw: string, id: string, binding?: Binding, projectId?: string): Manifest {
  const value = parse(raw)
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new KnowledgeFileConflict(damaged)
  const { digest, ...body } = value as Record<string, unknown>
  const isHash = (v: unknown) => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v)
  if (body.kind !== format || body.schemaVersion !== 1 || body.sessionId !== id ||
      Object.keys(body).length !== 10 || !isHash(body.contentDigest) || !validDigests(body.interrupted) ||
      (body.previous !== null && !isHash(body.previous)) || digest !== hash(JSON.stringify(body)) ||
      typeof body.filename !== 'string' || !names(id).includes(body.filename) ||
      (body.createdAt !== null && !Number.isSafeInteger(body.createdAt)) ||
      (body.projectId !== null && typeof body.projectId !== 'string') ||
      (body.personalWorkspaceId !== null && typeof body.personalWorkspaceId !== 'string') ||
      (binding && (body.createdAt !== binding.createdAt || body.projectId !== binding.projectId ||
        body.personalWorkspaceId !== binding.personalWorkspaceId)) ||
      (projectId && body.projectId !== projectId)) throw new KnowledgeFileConflict(damaged)
  return body as unknown as Manifest
}

function inspect(directory: string, parent: string | undefined, entries: Set<string>, id: string,
  binding?: Binding, projectId?: string) {
  const candidates = names(id)
  if (!candidates.length) throw new KnowledgeFileConflict(damaged)
  const metadata = metadataName(id)
  const infoPath = join(directory, metadata)
  const info = parent && entries.has(metadata) ? readPrivateFile(infoPath, parent) : undefined
  const manifest = info && decodeManifest(info.raw, id, binding, projectId)
  const found = candidates.filter(name => entries.has(name))
  if (found.length > 1 || (found.length && (manifest ? manifest.filename !== found[0] : found[0] !== candidates[1]))) {
    throw new KnowledgeFileConflict(damaged)
  }
  if (found.length && !manifest && binding) assertLegacyOwner(directory, binding)
  // Keep the public array path whenever safe. Reserve space for a durable
  // temporary name and avoid case-folded collisions even on a moved profile.
  const [fallback, legacy] = candidates
  const name = found[0] ?? manifest?.filename ?? (legacy && legacy.length <= 190 &&
    !id.includes(':') && !/^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(id) &&
    ![...entries].some(item => item.toLowerCase() === legacy.toLowerCase()) ? legacy : fallback)
  const path = join(directory, name)
  const data = parent && found.length ? readPrivateFile(path, parent) : undefined
  if (manifest && data && data.file.digest !== manifest.contentDigest && snapshot(data.file) !== manifest.previous) {
    throw new KnowledgeFileConflict(damaged)
  }
  const docs = data ? decodeDocs(data.raw) : []
  return { path, infoPath, docs, data: data?.file, info: info?.file, manifest }
}

/** The canonical array is the commit point. Publish metadata first, accepting
 * an interrupted edit's prior bytes only at their exact original identity.
 * Never promote a staged file or migrate anything on read. */
export function readSessionDocuments(root: string, binding: Binding) {
  const directory = join(resolve(root), KNOWLEDGE_DIRECTORY)
  const parent = parentIdentity(directory)
  const entries = new Set(parent ? readdirSync(directory) : [])
  const { sessionId } = binding
  const { path, infoPath, data, info, docs, manifest } = inspect(directory, parent, entries, sessionId, binding)
  function assertCurrent(compareBytes = true, expectedInfo = info): void {
    if (parentIdentity(directory) !== parent) throw new KnowledgeFileConflict(changed)
    if (!parent) return
    if (data && !info) assertLegacyOwner(directory, binding)
    const now = new Set(readdirSync(directory))
    const found = names(sessionId).filter(name => now.has(name))
    if (found.length !== Number(Boolean(data)) || (data && found[0] !== basename(path)) ||
        now.has(basename(infoPath)) !== Boolean(expectedInfo)) throw new KnowledgeFileConflict(changed)
    for (const file of [data, expectedInfo]) {
      if (!file) continue
      if (compareBytes) assertKnowledgeFileCurrent(file)
      else if (identity(lstatSync(file.path, { bigint: true })) !== file.revision) throw new KnowledgeFileConflict(changed)
    }
  }
  function encode(next: KnowledgeDoc[]) {
    if (!parent) throw new KnowledgeFileConflict(changed)
    // A crash can leave a complete but unpublished candidate. Remember its
    // precise identity across later edits so an explicit purge can recognize
    // it without promoting it, copying its text, or sweeping the directory.
    const interrupted: string[] = []
    for (const name of entries) {
      const candidate = staged.exec(name)
      if (!candidate || candidate[1] !== basename(path) || candidate[2].length === 13) continue
      const { file, raw } = readPrivateFile(join(directory, name), parent)
      checkStage(file, candidate[1], manifest)
      decodeDocs(raw)
      interrupted.push(stageVersion(file))
    }
    const raw = JSON.stringify(next)
    const body = { kind: format, schemaVersion: 1, ...binding, filename: basename(path),
      contentDigest: hash(raw), previous: data ? snapshot(data) : null, interrupted: interrupted.sort() }
    return { raw, metadata: JSON.stringify({ ...body, digest: hash(JSON.stringify(body)) }) }
  }
  function prepared(metadata: string): () => void {
    if (!parent) throw new KnowledgeFileConflict(changed)
    const fresh = readPrivateFile(infoPath, parent)
    if (fresh.raw !== metadata) throw new KnowledgeFileConflict(changed)
    return () => assertCurrent(true, fresh.file)
  }
  return { path, infoPath, docs, exists: Boolean(data), bound: Boolean(info), assertCurrent, encode, prepared }
}

/** Explicit clear/purge only. A recognizable temporary name alone is never
 * sufficient authority to delete content. Match the complete record too. */
export function sessionKnowledgeFiles(root: string, ids: Iterable<string>, projectId?: string, binding?: Binding): OwnedFile[] {
  const targets = new Map<string, string>()
  for (const id of ids) {
    const candidates = names(id)
    if (candidates.length) for (const name of [...candidates, metadataName(id)]) targets.set(name, id)
  }
  if (!targets.size) return []
  const directory = join(resolve(root), KNOWLEDGE_DIRECTORY)
  const parent = parentIdentity(directory)
  if (!parent) return []
  const entries = new Set(readdirSync(directory))
  const groups = new Map<string, string[]>()
  for (const name of entries) {
    const target = staged.exec(name)?.[1] ?? name
    const sessionId = targets.get(target)
    if (!sessionId) continue
    const group = groups.get(sessionId)
    if (group) group.push(name)
    else groups.set(sessionId, [name])
  }
  const files: OwnedFile[] = []
  for (const [sessionId, group] of groups) {
    const { data, info, manifest } = inspect(directory, parent, entries, sessionId, binding, projectId)
    const add = (file: KnowledgeFile, owner = manifest) => files.push({ ...file, sessionId,
      createdAt: owner?.createdAt, projectId: owner?.projectId })
    for (const name of group) {
      const temp = staged.exec(name)
      if (!temp) continue
      const [, target, suffix] = temp
      const legacy = suffix.length === 13
      if (legacy && target !== sessionId + '.json') continue
      const { file, raw } = readPrivateFile(join(directory, name), parent)
      if (target === metadataName(sessionId)) add(file, decodeManifest(raw, sessionId, binding, projectId))
      else {
        decodeDocs(raw)
        if (!legacy) checkStage(file, target, manifest)
        add(file)
      }
    }
    // Drop the binding last. A partially completed clear must never expose
    // an unbound former payload to another session.
    if (data) add(data)
    if (info) add(info)
  }
  return files
}
