import { createHash, randomUUID } from 'node:crypto'
import { lstat, readFile, realpath, stat } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { TextDecoder } from 'node:util'
import { reviewedFileVersion, writeTextFile } from './fileOps'
import { getTypeScriptRenameWorkspaceEdit } from './typescriptRename'
import {
  configureProjectRefactorJournal,
  createProjectRefactorJournalRecord,
  currentProjectRefactorJournal,
  readProjectRefactorProgress,
  recordProjectRefactorProgress,
  removeProjectRefactorJournal,
  scanProjectRefactorJournals,
  withProjectRefactorLock,
  writeProjectRefactorJournal,
  type ProjectRefactorJournalRecord,
  type ProjectRefactorJournalSnapshot
} from './projectRefactorJournal'
import type {
  ProjectRefactorApplyResult,
  ProjectRefactorFileChange,
  ProjectRefactorInput,
  ProjectRefactorLine,
  ProjectRefactorPreview,
  ProjectRefactorRecovery,
  ProjectRefactorRollbackResult
} from '../shared/types'

const MAX_FILES = 200
const MAX_EDITS = 5_000
const MAX_FILE_BYTES = 1_000_000
const MAX_TOTAL_BYTES = 20_000_000
const PREVIEW_TTL_MS = 10 * 60_000
const MAX_PREVIEWS = 100
const SUPPORTED_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs'])

interface Position {
  line: number
  character: number
}

interface TextEdit {
  start: Position
  end: Position
  newText: string
}

interface FileSnapshot extends ProjectRefactorJournalSnapshot {
  edits: TextEdit[]
}

interface PreviewRecord {
  preview: ProjectRefactorPreview
  sessionId: string
  root: string
  snapshots: FileSnapshot[]
  expiresAt: number
}

type JournalFileState = 'before' | 'after' | 'drift' | 'unavailable'

const previews = new Map<string, PreviewRecord>()
const activeMutationRoots = new Set<string>()

export async function previewTypeScriptRename(
  rootPath: string,
  sessionId: string,
  input: ProjectRefactorInput
): Promise<ProjectRefactorPreview> {
  const root = await normalizeRoot(rootPath)
  validateRenameInput(input)
  const sourcePath = resolveProjectFile(root, input.path)
  const source = await readProjectFile(root, input.path)
  if (source.text !== input.content) throw new Error('Save the active file before previewing a refactor')
  const rawEdit = getTypeScriptRenameWorkspaceEdit(root, {
    path: input.path,
    content: source.text,
    line: input.line,
    column: input.column
  }, input.newName)
  const editsByPath = parseWorkspaceEdit(rawEdit, root)
  if (editsByPath.size === 0) throw new Error('TypeScript returned no rename edits for this symbol')
  if (editsByPath.size > MAX_FILES) throw new Error('Refactor touches too many files')
  const totalEdits = [...editsByPath.values()].reduce((sum, edits) => sum + edits.length, 0)
  if (totalEdits > MAX_EDITS) throw new Error('Refactor contains too many edits')

  const snapshots: FileSnapshot[] = []
  let totalBytes = 0
  for (const [relativePath, edits] of editsByPath) {
    const current = await readProjectFile(root, relativePath)
    totalBytes += current.bytes
    if (totalBytes > MAX_TOTAL_BYTES) throw new Error('Refactor input exceeds the size limit')
    if (rawEdit.targetSources.get(relativePath) !== current.text ||
        (samePath(sourcePath, resolveProjectFile(root, relativePath)) && source.version !== current.version)) {
      throw new Error('A rename target changed while TypeScript was preparing the preview. Refresh and retry.')
    }
    const after = current.bom + applyTextEdits(current.text, edits)
    if (after === current.content) continue
    snapshots.push({
      path: relativePath,
      before: current.content,
      after,
      beforeDigest: digest(current.content),
      beforeVersion: current.version,
      afterDigest: digest(after),
      edits
    })
  }
  if (snapshots.length === 0) throw new Error('Refactor produced no file changes')
  const previewId = randomUUID()
  const expiresAt = Date.now() + PREVIEW_TTL_MS
  const preview: ProjectRefactorPreview = {
    previewId,
    kind: 'typescript-rename',
    sourcePath: toProjectRelative(root, sourcePath),
    newName: input.newName,
    files: snapshots.map(publicChange),
    totalEdits: snapshots.reduce((sum, snapshot) => sum + snapshot.edits.length, 0),
    expiresAt: new Date(expiresAt).toISOString()
  }
  previews.set(previewId, { preview, sessionId, root, snapshots, expiresAt })
  trimMap(previews, MAX_PREVIEWS)
  return preview
}

async function withMutation<T>(root: string, run: () => Promise<T>): Promise<T> {
  const key = process.platform === 'win32' ? root.toLowerCase() : root
  if (activeMutationRoots.has(key)) throw new Error('Another refactor mutation is already active for this workspace')
  activeMutationRoots.add(key)
  try {
    return await withProjectRefactorLock(root, run)
  } finally {
    activeMutationRoots.delete(key)
  }
}

class UnconfirmedPublication extends Error {}

export async function applyProjectRefactor(
  rootPath: string,
  sessionId: string,
  previewId: string
): Promise<ProjectRefactorApplyResult> {
  const root = await normalizeRoot(rootPath)
  return withMutation(root, async () => {
    const record = requiredPreview(sessionId, previewId)
    if (!samePath(root, record.root)) throw new Error('Refactor preview workspace changed')
    await reconcilePendingJournalsForRoot(root)
    previews.delete(previewId)
    await assertSnapshotsCurrent(root, record.snapshots, 'before', 'Refactor preview is stale. Create a new preview.')
    const operationId = randomUUID()
    const createdAt = new Date().toISOString()
    let journal = await writeProjectRefactorJournal(createProjectRefactorJournalRecord({
      operationId, sessionId, root, kind: 'typescript-rename', stage: 'applying',
      snapshots: journalSnapshots(record.snapshots),
      createdAt, updatedAt: createdAt
    }))
    const written: FileSnapshot[] = []
    const versions: string[] = []
    try {
      for (const snapshot of record.snapshots) {
        const version = await transitionSnapshot(root, snapshot, 'before', 'after')
        written.push(snapshot)
        versions.push(version)
        await recordProjectRefactorProgress(journal, versions)
      }
      await assertJournalSnapshotsCurrent(root, written, 'after')
      const appliedAt = new Date().toISOString()
      journal = await writeProjectRefactorJournal({
        ...journal, snapshots: journalSnapshots(written), stage: 'applied', appliedAt, updatedAt: appliedAt
      })
      await assertJournalSnapshotsCurrent(root, written, 'after')
      return { ok: true, operationId, kind: 'typescript-rename', files: written.map(snapshot => snapshot.path), appliedAt }
    } catch (error) {
      let restored = await compensate(root, written, 'after', 'before', error)
      if (restored) {
        try { await removeProjectRefactorJournal(operationId) } catch { restored = false }
      } else {
        await blockJournal(journal, 'Refactor publication or compensation requires review')
      }
      throw new Error((restored
        ? 'Refactor apply failed and was rolled back. '
        : 'Refactor apply failed. Check the files and the recovery journal. ') + errorMessage(error))
    }
  })
}

export async function rollbackProjectRefactor(
  rootPath: string,
  sessionId: string,
  operationId: string
): Promise<ProjectRefactorRollbackResult> {
  const root = await normalizeRoot(rootPath)
  return withMutation(root, async () => {
    // Always use the on-disk operation under the same lock as apply and recovery.
    const original = await requiredJournal(root, sessionId, operationId)
    if (original.stage !== 'applied') throw new Error('Refactor operation is not available for rollback')
    const snapshots = original.snapshots.map(snapshot => ({ ...snapshot }))
    await assertSnapshotsCurrent(root, snapshots, 'after', 'Files changed after refactor. Rollback was refused.')
    const journal = await writeProjectRefactorJournal({
      ...original, stage: 'rolling_back', updatedAt: new Date().toISOString()
    })
    const written: ProjectRefactorJournalSnapshot[] = []
    try {
      for (const snapshot of snapshots) {
        await transitionSnapshot(root, snapshot, 'after', 'before')
        written.push(snapshot)
      }
      await assertJournalSnapshotsCurrent(root, written, 'before')
    } catch (error) {
      const restored = await compensate(root, written, 'before', 'after', error)
      if (restored) {
        await writeProjectRefactorJournal({ ...journal, snapshots, stage: 'applied', updatedAt: new Date().toISOString() })
      } else {
        await blockJournal(journal, 'Rollback or compensation requires review')
      }
      throw new Error((restored
        ? 'Refactor rollback failed and its writes were restored. '
        : 'Refactor rollback failed. Check the files and the recovery journal. ') + errorMessage(error))
    }
    await removeProjectRefactorJournal(operationId)
    return { ok: true, operationId, files: snapshots.map(snapshot => snapshot.path), rolledBackAt: new Date().toISOString() }
  })
}

async function compensate(
  root: string,
  written: ProjectRefactorJournalSnapshot[],
  expected: 'before' | 'after',
  replacement: 'before' | 'after',
  cause: unknown
): Promise<boolean> {
  let restored = !(cause instanceof UnconfirmedPublication)
  for (const snapshot of [...written].reverse()) {
    try { await transitionSnapshot(root, snapshot, expected, replacement) } catch { restored = false }
  }
  if (restored) {
    try { await assertJournalSnapshotsCurrent(root, written, replacement) } catch { restored = false }
  }
  return restored
}

export function configureProjectRefactorRecovery(userDataRoot: string): void {
  configureProjectRefactorJournal(userDataRoot)
}

export async function reconcileProjectRefactorsAtStartup(): Promise<{
  recovered: number
  blocked: number
  rollbackAvailable: number
  superseded: number
  corrupt: number
}> {
  const scan = await scanProjectRefactorJournals()
  const summary = { recovered: 0, blocked: 0, rollbackAvailable: 0, superseded: 0, corrupt: scan.corruptCount }
  for (const record of scan.records) {
    const reconciled = await withProjectRefactorLock(record.root, async () => {
      // The first scan may have seen a different process's in-flight journal.
      const current = await currentProjectRefactorJournal(record.operationId)
      if (!current || !samePath(current.root, record.root)) return undefined
      return reconcileJournal(current)
    })
    if (!reconciled) continue
    if (reconciled.stage === 'recovered') summary.recovered += 1
    else if (reconciled.stage === 'blocked') summary.blocked += 1
    else if (reconciled.stage === 'superseded') summary.superseded += 1
    else if (reconciled.stage === 'applied') summary.rollbackAvailable += 1
  }
  return summary
}

export async function getProjectRefactorRecovery(rootPath: string, sessionId: string): Promise<ProjectRefactorRecovery> {
  let root: string
  try {
    root = await normalizeRoot(rootPath)
  } catch {
    return { status: 'blocked', files: [], message: 'Project workspace is unavailable for refactor recovery' }
  }
  // This query is used by every workbench window. It must never compensate an active writer.
  const scan = await scanProjectRefactorJournals(true)
  if (scan.corruptCount > 0) {
    return { status: 'blocked', files: [], message: 'Project refactor recovery contains an invalid private record' }
  }
  const records = scan.records.filter((record) => samePath(record.root, root))
  const blocked = records
    .filter((record) => ['applying', 'rolling_back', 'blocked'].includes(record.stage))
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))[0]
  if (blocked) {
    return {
      status: 'blocked',
      operationId: blocked.sessionId === sessionId ? blocked.operationId : undefined,
      files: blocked.sessionId === sessionId ? blocked.snapshots.map((snapshot) => snapshot.path) : [],
      occurredAt: blocked.updatedAt,
      message: blocked.stage === 'blocked'
        ? 'A refactor requires review. Check the workspace before continuing.'
        : 'A refactor is in progress or awaiting recovery. Refresh after it finishes.'
    }
  }
  const latest = records
    .filter((record) => record.sessionId === sessionId && record.stage !== 'superseded')
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))[0]
  if (!latest) return { status: 'none', files: [] }
  const files = latest.snapshots.map((snapshot) => snapshot.path)
  if (latest.stage === 'applied') {
    const states = await inspectJournalSnapshots(root, latest.snapshots)
    if (states.some(state => state !== 'after')) return { status: 'none', files: [] }
    return {
      status: 'rollback_available',
      operationId: latest.operationId,
      files,
      occurredAt: latest.appliedAt ?? latest.updatedAt
    }
  }
  if (latest.stage === 'recovered') {
    return {
      status: 'auto_rolled_back',
      operationId: latest.operationId,
      files,
      occurredAt: latest.recoveredAt ?? latest.updatedAt
    }
  }
  return { status: 'none', files: [] }
}

export async function dismissProjectRefactorRecovery(rootPath: string, sessionId: string, operationId: string): Promise<void> {
  const root = await normalizeRoot(rootPath)
  await withMutation(root, async () => {
    const journal = await requiredJournal(root, sessionId, operationId)
    if (journal.stage !== 'recovered') throw new Error('Only a completed refactor recovery notice can be dismissed')
    await removeProjectRefactorJournal(operationId)
  })
}

async function reconcileJournal(record: ProjectRefactorJournalRecord): Promise<ProjectRefactorJournalRecord> {
  if (record.stage === 'recovered' || record.stage === 'superseded') return record
  const root = await normalizeJournalRoot(record)
  if (!root) return record.stage === 'applied' ? record : blockJournal(record, 'Workspace is unavailable')
  if (!samePath(root, record.root)) return blockJournal(record, 'Workspace identity changed')
  const states = await inspectJournalSnapshots(root, record.snapshots)
  return record.stage === 'applied'
    ? reconcileAppliedJournal(record, states)
    : reconcileInterruptedJournal(record, root, states)
}

async function normalizeJournalRoot(record: ProjectRefactorJournalRecord): Promise<string | null> {
  try {
    return await normalizeRoot(record.root)
  } catch {
    return null
  }
}

async function inspectJournalSnapshots(root: string, snapshots: ProjectRefactorJournalSnapshot[]): Promise<JournalFileState[]> {
  const states: JournalFileState[] = []
  const versions: string[] = []
  for (const snapshot of snapshots) {
    try {
      const current = await readProjectFile(root, snapshot.path)
      const currentDigest = digest(current.content)
      const isAfter = currentDigest === snapshot.afterDigest && (!snapshot.afterVersion || snapshot.afterVersion === current.version)
      states.push(currentDigest === snapshot.beforeDigest ? 'before' : isAfter ? 'after' : 'drift')
      versions.push(current.version)
    } catch {
      states.push('unavailable')
    }
  }
  if (versions.length === snapshots.length) {
    const matches = await recheckVersions(root, snapshots, versions)
    return states.map((state, index) => matches[index] ? state : 'drift')
  }
  return states
}

async function reconcileAppliedJournal(record: ProjectRefactorJournalRecord, states: JournalFileState[]): Promise<ProjectRefactorJournalRecord> {
  if (states.includes('unavailable')) return record
  return states.every((state) => state === 'after') ? record : supersedeJournal(record)
}

async function reconcileInterruptedJournal(
  record: ProjectRefactorJournalRecord,
  root: string,
  states: JournalFileState[]
): Promise<ProjectRefactorJournalRecord> {
  if (states.includes('drift') || states.includes('unavailable')) {
    return blockJournal(record, 'Workspace files no longer match the recovery boundary')
  }

  try {
    if (states.includes('after') && record.stage === 'blocked') return record
    const versions = record.stage === 'applying' && states.includes('after') ? await readProjectRefactorProgress(record) : []
    const snapshots = record.snapshots.map((snapshot, index) => ({
      ...snapshot,
      beforeVersion: undefined,
      afterVersion: snapshot.afterVersion ?? versions[index]
    }))
    const pending = snapshots.filter((_, index) => states[index] === 'after')
    if (pending.some(snapshot => !snapshot.afterVersion)) {
      return blockJournal(record, 'Missing publication evidence. Automatic compensation was refused.')
    }
    await assertJournalSnapshotsCurrent(root, pending, 'after')
    await restoreInterruptedSnapshots(root, snapshots, states)
    await assertJournalSnapshotsCurrent(root, snapshots, 'before')
    const recoveredAt = new Date().toISOString()
    return writeProjectRefactorJournal({
      ...record,
      stage: 'recovered',
      recoveredAt,
      updatedAt: recoveredAt,
      blockedReason: undefined
    })
  } catch {
    return blockJournal(record, 'Automatic compensation could not restore every file')
  }
}

async function restoreInterruptedSnapshots(
  root: string,
  snapshots: ProjectRefactorJournalSnapshot[],
  states: JournalFileState[]
): Promise<void> {
  for (let index = 0; index < snapshots.length; index += 1) {
    if (states[index] === 'before') continue
    await transitionSnapshot(root, snapshots[index], 'after', 'before')
  }
}

async function reconcilePendingJournalsForRoot(root: string): Promise<void> {
  const scan = await scanProjectRefactorJournals()
  if (scan.corruptCount > 0) throw new Error('Project refactor recovery contains invalid private records')
  for (const record of scan.records) {
    if (!samePath(record.root, root)) continue
    const reconciled = await reconcileJournal(record)
    if (reconciled.stage === 'blocked') {
      throw new Error('A previous refactor recovery is blocked for this workspace')
    }
  }
}

async function blockJournal(record: ProjectRefactorJournalRecord, blockedReason: string): Promise<ProjectRefactorJournalRecord> {
  return writeProjectRefactorJournal({
    ...record,
    stage: 'blocked',
    blockedReason,
    updatedAt: new Date().toISOString()
  })
}

async function supersedeJournal(record: ProjectRefactorJournalRecord): Promise<ProjectRefactorJournalRecord> {
  return writeProjectRefactorJournal({
    ...record,
    stage: 'superseded',
    blockedReason: undefined,
    updatedAt: new Date().toISOString()
  })
}

async function requiredJournal(root: string, sessionId: string, operationId: string): Promise<ProjectRefactorJournalRecord> {
  const journal = await currentProjectRefactorJournal(operationId)
  if (!journal || journal.sessionId !== sessionId || !samePath(journal.root, root)) throw new Error('Refactor operation was not found')
  return journal
}

function journalSnapshots(snapshots: FileSnapshot[]): ProjectRefactorJournalSnapshot[] {
  return snapshots.map(({ edits: _edits, ...snapshot }) => snapshot)
}

function matchesSnapshot(
  current: { content: string; version: string },
  snapshot: ProjectRefactorJournalSnapshot,
  expected: 'before' | 'after'
): boolean {
  const version = expected === 'before' ? snapshot.beforeVersion : snapshot.afterVersion
  const hash = expected === 'before' ? snapshot.beforeDigest : snapshot.afterDigest
  return (!version || current.version === version) && digest(current.content) === hash
}

async function assertJournalSnapshotsCurrent(
  root: string, snapshots: ProjectRefactorJournalSnapshot[], expected: 'before' | 'after'
): Promise<void> {
  await assertSnapshotsCurrent(root, snapshots, expected, 'Project refactor recovery verification failed')
}

async function transitionSnapshot(
  root: string,
  snapshot: ProjectRefactorJournalSnapshot,
  expected: 'before' | 'after',
  replacement: 'before' | 'after'
): Promise<string> {
  const current = await readProjectFile(root, snapshot.path)
  if (!matchesSnapshot(current, snapshot, expected)) throw new Error('Project refactor file changed during mutation')
  const result = await writeTextFile(root, snapshot.path, snapshot[replacement], {
    createParents: false,
    maxBytes: MAX_FILE_BYTES,
    expected: { version: current.version, digest: digest(current.content) }
  })
  if (!result.ok) {
    if (result.publicationUncertain) throw new UnconfirmedPublication(result.error)
    throw new Error(result.error)
  }
  if (!result.version) throw new UnconfirmedPublication('Cannot confirm the published file version')
  if (replacement === 'before') snapshot.beforeVersion = result.version
  else snapshot.afterVersion = result.version
  return result.version
}

function samePath(left: string, right: string): boolean {
  const normalizedLeft = path.resolve(left)
  const normalizedRight = path.resolve(right)
  return process.platform === 'win32'
    ? normalizedLeft.toLocaleLowerCase() === normalizedRight.toLocaleLowerCase()
    : normalizedLeft === normalizedRight
}

function validateRenameInput(input: ProjectRefactorInput): void {
  if (!input || typeof input.path !== 'string' || input.path.length > 4_096 ||
    typeof input.content !== 'string' || Buffer.byteLength(input.content, 'utf8') > MAX_FILE_BYTES ||
    !Number.isSafeInteger(input.line) || !Number.isSafeInteger(input.column) || input.line < 1 || input.column < 1 ||
    typeof input.newName !== 'string' || !/^[A-Za-z_$][A-Za-z0-9_$]{0,127}$/.test(input.newName)) {
    throw new Error('TypeScript rename input is invalid')
  }
}

function requiredPreview(sessionId: string, previewId: string): PreviewRecord {
  const record = previews.get(previewId)
  if (!record || record.sessionId !== sessionId) throw new Error('Refactor preview was not found')
  if (record.expiresAt < Date.now()) {
    previews.delete(previewId)
    throw new Error('Refactor preview expired; create a new preview')
  }
  return record
}

async function assertSnapshotsCurrent(
  root: string, snapshots: ProjectRefactorJournalSnapshot[], expected: 'before' | 'after', message: string
): Promise<void> {
  const versions: string[] = []
  for (const snapshot of snapshots) {
    const current = await readProjectFile(root, snapshot.path)
    if (!matchesSnapshot(current, snapshot, expected)) throw new Error(message)
    versions.push(current.version)
  }
  if ((await recheckVersions(root, snapshots, versions)).includes(false)) throw new Error(message)
}

// Earlier files can change while a later file is being read. Recheck metadata together
// after the byte checks. This narrows the race, but cannot lock out external editors.
function recheckVersions(root: string, snapshots: ProjectRefactorJournalSnapshot[], versions: string[]): Promise<boolean[]> {
  return Promise.all(snapshots.map(async (snapshot, index) => {
    try {
      const info = await lstat(resolveProjectFile(root, snapshot.path), { bigint: true })
      return reviewedFileVersion(info) === versions[index]
    } catch {
      return false
    }
  }))
}

async function readProjectFile(root: string, relativePath: string) {
  const target = resolveProjectFile(root, relativePath)
  const entry = await lstat(target, { bigint: true })
  if (entry.isSymbolicLink()) throw new Error('Refactor target cannot be a symbolic link')
  const version = reviewedFileVersion(entry)
  const realTarget = await realpath(target)
  if (!isInside(root, realTarget)) throw new Error('Refactor target resolves outside the workspace')
  if (entry.size > MAX_FILE_BYTES) throw new Error('Refactor target is not a supported text file')
  const buffer = await readFile(realTarget)
  if (reviewedFileVersion(await lstat(target, { bigint: true })) !== version) {
    throw new Error('Project refactor file changed while reading')
  }
  if (buffer.includes(0)) throw new Error('Refactor target is binary')
  let content: string
  try { content = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(buffer) } catch { throw new Error('Refactor target is not valid UTF-8') }
  if (!SUPPORTED_EXTENSIONS.has(path.extname(realTarget).toLowerCase())) throw new Error('Refactor target language is unsupported')
  // The language service and editor strip the first BOM. Journals and digests retain those bytes.
  const bom = content.startsWith('\uFEFF') ? '\uFEFF' : ''
  return { content, text: content.slice(bom.length), bom, bytes: buffer.byteLength, version }
}

function parseWorkspaceEdit(raw: unknown, root: string): Map<string, TextEdit[]> {
  const result = new Map<string, TextEdit[]>()
  const value = asRecord(raw)
  if (!value) return result
  const changes = asRecord(value.changes)
  if (changes) {
    for (const [uri, edits] of Object.entries(changes)) addEdits(result, uri, edits, root)
  }
  if (Array.isArray(value.documentChanges)) {
    for (const change of value.documentChanges) {
      const record = asRecord(change)
      if (!record || !asRecord(record.textDocument) || !Array.isArray(record.edits)) throw new Error('TypeScript returned unsupported workspace changes')
      const uri = asRecord(record.textDocument)?.uri
      if (typeof uri !== 'string') throw new Error('TypeScript returned an invalid workspace URI')
      addEdits(result, uri, record.edits, root)
    }
  }
  return result
}

function addEdits(target: Map<string, TextEdit[]>, uri: string, raw: unknown, root: string): void {
  if (!uri.startsWith('file:') || !Array.isArray(raw)) throw new Error('TypeScript returned an unsupported edit target')
  const fullPath = fileURLToPath(uri)
  const relativePath = toProjectRelative(root, fullPath)
  if (!SUPPORTED_EXTENSIONS.has(path.extname(fullPath).toLowerCase())) throw new Error('TypeScript returned an unsupported edit file')
  const edits = raw.map(parseTextEdit)
  target.set(relativePath, [...(target.get(relativePath) ?? []), ...edits])
}

function parseTextEdit(value: unknown): TextEdit {
  const record = asRecord(value)
  const range = asRecord(record?.range)
  const start = parsePosition(range?.start)
  const end = parsePosition(range?.end)
  if (typeof record?.newText !== 'string' || record.newText.length > MAX_FILE_BYTES) throw new Error('TypeScript returned an invalid text edit')
  return { start, end, newText: record.newText }
}

function parsePosition(value: unknown): Position {
  const record = asRecord(value)
  const line = record?.line
  const character = record?.character
  if (!Number.isSafeInteger(line) || !Number.isSafeInteger(character) || (line as number) < 0 || (character as number) < 0) {
    throw new Error('TypeScript returned an invalid edit range')
  }
  return { line: line as number, character: character as number }
}

function applyTextEdits(content: string, edits: TextEdit[]): string {
  const positioned = edits.map((edit) => ({
    ...edit,
    startOffset: offsetAt(content, edit.start),
    endOffset: offsetAt(content, edit.end)
  }))
  positioned.sort((left, right) => right.startOffset - left.startOffset || right.endOffset - left.endOffset)
  for (let index = 0; index < positioned.length; index += 1) {
    const edit = positioned[index]
    if (edit.endOffset < edit.startOffset || positioned[index - 1] && edit.endOffset > positioned[index - 1].startOffset) {
      throw new Error('TypeScript returned overlapping text edits')
    }
    content = `${content.slice(0, edit.startOffset)}${edit.newText}${content.slice(edit.endOffset)}`
  }
  return content
}

function offsetAt(content: string, position: Position): number {
  const lines = content.split('\n')
  if (position.line >= lines.length) throw new Error('TypeScript returned an out-of-range edit')
  const line = lines[position.line]
  if (position.character > line.length) throw new Error('TypeScript returned an out-of-range edit')
  let offset = 0
  for (let index = 0; index < position.line; index += 1) offset += lines[index].length + 1
  return offset + position.character
}

function publicChange(snapshot: FileSnapshot): ProjectRefactorFileChange {
  return {
    path: snapshot.path,
    editCount: snapshot.edits.length,
    beforeDigest: snapshot.beforeDigest,
    afterDigest: snapshot.afterDigest,
    lines: previewLines(snapshot.before, snapshot.after)
  }
}

function previewLines(before: string, after: string): ProjectRefactorLine[] {
  const beforeLines = before.split(/\r?\n/)
  const afterLines = after.split(/\r?\n/)
  const changed = new Set<number>()
  const max = Math.max(beforeLines.length, afterLines.length)
  for (let index = 0; index < max; index += 1) if (beforeLines[index] !== afterLines[index]) changed.add(index)
  if (changed.size === 0) return []
  const visible = new Set<number>()
  for (const line of changed) for (let index = Math.max(0, line - 1); index <= Math.min(max - 1, line + 1); index += 1) visible.add(index)
  const lines: ProjectRefactorLine[] = []
  for (const index of [...visible].sort((left, right) => left - right).slice(0, 120)) {
    if (beforeLines[index] !== undefined && afterLines[index] !== undefined && beforeLines[index] !== afterLines[index]) {
      lines.push({ line: index + 1, kind: 'removed', text: beforeLines[index] })
      lines.push({ line: index + 1, kind: 'added', text: afterLines[index] })
    } else if (beforeLines[index] !== undefined) {
      lines.push({ line: index + 1, kind: 'context', text: beforeLines[index] })
    } else if (afterLines[index] !== undefined) {
      lines.push({ line: index + 1, kind: 'added', text: afterLines[index] })
    }
  }
  return lines
}

async function normalizeRoot(rootPath: string): Promise<string> {
  const root = await realpath(rootPath)
  const info = await stat(root)
  if (!info.isDirectory()) throw new Error('Project root is invalid')
  return root
}

function resolveProjectFile(root: string, relativePath: string): string {
  if (!relativePath || path.isAbsolute(relativePath) || relativePath.includes('\0')) throw new Error('Refactor path must be project-relative')
  const full = path.resolve(root, relativePath)
  if (!isInside(root, full)) throw new Error('Refactor path escapes the workspace')
  return full
}

function toProjectRelative(root: string, fullPath: string): string {
  const resolved = path.resolve(fullPath)
  if (!isInside(root, resolved)) throw new Error('TypeScript returned a path outside the workspace')
  return path.relative(root, resolved).replace(/\\/g, '/')
}

function isInside(root: string, target: string): boolean {
  const relativePath = path.relative(root, target)
  return relativePath === '' || (!relativePath.startsWith('..') && !path.isAbsolute(relativePath))
}

function digest(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex')
}

function trimMap<T>(map: Map<string, T>, limit: number): void {
  while (map.size > limit) map.delete(map.keys().next().value as string)
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
