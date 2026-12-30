import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { historyStoreDocument } from '../src/main/history-store-format'
import { projectAggregateDigest } from '../src/main/project-aggregate/codec'
import { SessionInputService } from '../src/main/task/session-input-service'
import { assertPreparationPath, preparationPaths, preparationSessionKey } from '../src/main/data-lifecycle/preparation-data-files'
import {
  collectProjectSessionPortableSlice, importProjectSessionPortableSlice, verifyProjectSessionPortableSlice
} from '../src/main/data-lifecycle/project-session-portability'
import { purgeStandaloneSessionFiles, scanStandaloneSessionResiduals } from '../src/main/data-lifecycle/project-session-purge'
import { deleteStandaloneSession, resumeSessionDeletions } from '../src/main/data-lifecycle/session-deletion-coordinator'
import type { SessionMeta } from '../src/shared/types'

const temporary = realpathSync(tmpdir())
const fixture = mkdtempSync(join(temporary, 'eg-project-paths-'))
const newRoot = () => mkdtempSync(join(fixture, 'sample-'))
const id = 'session-a', project = 'project-a', sdk = 'sdk-a'
const checks: string[] = []

function write(file: string, value: string) {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, value)
}

function staged(file: string) {
  const path = join(dirname(file), '.' + basename(file) + '.' + process.pid + '.' + randomUUID() + '.tmp')
  write(path, '{"sessionId":')
  return path
}

function interruptedPrivateWrites(root: string) {
  const paths = preparationPaths(root, id)
  return [
    staged(paths.permission), staged(paths.audit),
    staged(join(root, 'private', 'task-execution-authorities', preparationSessionKey(id) + '.json'))
  ]
}

function reseal(slice: { sliceDigest: string }) {
  const { sliceDigest: _, ...body } = slice
  slice.sliceDigest = projectAggregateDigest(body)
}

async function main() {
  const root = newRoot(), stagedFiles = interruptedPrivateWrites(root)
  const other = staged(preparationPaths(root, 'other').permission)
  const counts = scanStandaloneSessionResiduals(root, id, sdk)
  assert.equal(counts.preparationPermissions, 1)
  assert.equal(counts.preparationImportAudits, 1)
  assert.equal(counts.taskExecutionAuthorities, 1)
  assert.deepEqual(purgeStandaloneSessionFiles(root, id, sdk), stagedFiles.sort())
  assert(stagedFiles.every(path => !existsSync(path)) && existsSync(other))
  const after = scanStandaloneSessionResiduals(root, id, sdk)
  assert.equal(after.preparationPermissions + after.preparationImportAudits + after.taskExecutionAuthorities, 0)
  assert.throws(() => assertPreparationPath(root, join(fixture, 'another-root'), true), /escapes/)
  checks.push('native private paths count and remove interrupted writes for only the selected session')

  const pending = newRoot()
  await assert.rejects(deleteStandaloneSession(id, sdk, pending, { afterPhase: phase => {
    if (phase === 'verified') throw new Error('Interruption fixture')
  } }), /Interruption fixture/)
  const missed = interruptedPrivateWrites(pending)
  const [result] = await resumeSessionDeletions(pending)
  assert.equal(result.removedPathCount, missed.length)
  assert(missed.every(path => !existsSync(path)))
  const separate = interruptedPrivateWrites(pending)
  assert.deepEqual(await resumeSessionDeletions(pending), [])
  assert(separate.every(path => existsSync(path)))
  checks.push('legacy pending deletions recover missed private writes and completed deletions remain closed')

  const source = newRoot(), target = newRoot()
  const meta = { id, workspaceId: project, cwd: source, createdAt: 1, status: 'idle' } as SessionMeta
  write(join(source, 'sessions.json'), JSON.stringify(historyStoreDocument([meta])))
  const draft = join(preparationPaths(source, id).files, '材料', '初稿.md')
  write(draft, 'Synthetic draft')
  const body = 'Synthetic source', hash = createHash('sha256').update(body).digest('hex')
  const attachment = ['attachments', id, 'documents', 'S2', hash + '.txt']
  const documentPath = join(source, ...attachment)
  write(documentPath, body)
  const input = (dir: string) => new SessionInputService(dir, {
    meta: () => meta, accepted: async () => false, send: async () => { throw new Error('No provider calls') }
  })
  await input(source).queue(id, 'request-1', { text: 'Source', documents: [{
    id: hash, hash, path: documentPath, name: '来源.txt', mime: 'text/plain; charset=utf-8',
    dataClass: 'S2', bytes: Buffer.byteLength(body), createdAt: '2026-01-01T00:00:00.000Z'
  }] })
  const slice = collectProjectSessionPortableSlice(source, project, [id])
  assert.equal(slice.preparation!.sessions[0].files[0].path, '材料/初稿.md')
  assert.equal(slice.submissionReceipts!.sessionInputs[0].record.payload.documents![0].path, attachment.join('/'))
  assert.deepEqual(slice.submissionReceipts!.sessionInputs[0].evidencePayloadPaths.documents, [documentPath])
  checks.push('portable nested drafts and attachments use forward slashes, leaving source evidence intact')

  for (let attempt = 0; attempt < 2; attempt++) {
    importProjectSessionPortableSlice(target, project, slice)
    verifyProjectSessionPortableSlice(target, project, slice)
    const restored = await input(target).list(id)
    assert.equal(restored.length, 1)
    assert.equal(restored[0].phase, 'queued')
    assert.equal(restored[0].payload.documents![0].path, join(target, ...attachment))
    assert.equal(readFileSync(join(target, ...attachment), 'utf8'), body)
    assert.equal(readFileSync(join(preparationPaths(target, id).files, '材料', '初稿.md'), 'utf8'), 'Synthetic draft')
  }
  checks.push('repeated local import verifies content and keeps the original request queued once')

  for (const path of ['材料\\初稿.md', '../outside.md']) {
    const changed = structuredClone(slice)
    changed.preparation!.sessions[0].files[0].path = path
    reseal(changed.preparation!)
    const clean = newRoot()
    assert.throws(() => importProjectSessionPortableSlice(clean, project, changed), /unsafe draft path/)
    assert(!existsSync(join(clean, 'sessions.json')))
  }
  for (const path of [attachment.join('\\'), '../outside.txt']) {
    const changed = structuredClone(slice)
    changed.submissionReceipts!.sessionInputs[0].record.payload.documents![0].path = path
    reseal(changed.submissionReceipts!)
    const clean = newRoot()
    assert.throws(() => importProjectSessionPortableSlice(clean, project, changed), /unsafe portable path/)
    assert(!existsSync(join(clean, 'sessions.json')))
  }
  checks.push('noncanonical external paths still fail before importing history')

  console.log(JSON.stringify({ status: 'passed', platform: process.platform, count: checks.length, checks }, null, 2))
}

void main().catch(error => { console.error(error); process.exitCode = 1 }).finally(() => {
  if (dirname(realpathSync(fixture)) === temporary && basename(fixture).startsWith('eg-project-paths-')) {
    rmSync(fixture, { recursive: true, force: true })
  }
})
