import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import {
  existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync
} from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { transformSync } from 'esbuild'
import {
  contextPackPath, persistContextPack, restoreContextPack
} from '../src/main/agent/context-pack-persistence'
import { historyStoreDocument } from '../src/main/history-store-format'
import { preparationPaths } from '../src/main/data-lifecycle/preparation-data-files'
import {
  purgeProjectSessionData, purgeStandaloneSessionFiles, scanProjectSessionResiduals, scanStandaloneSessionResiduals
} from '../src/main/data-lifecycle/project-session-purge'
import {
  deleteStandaloneSession, resumeSessionDeletions
} from '../src/main/data-lifecycle/session-deletion-coordinator'
import {
  purgeProjectPermanently, resumeProjectDeletions, verifyProjectDeletionProof
} from '../src/main/data-lifecycle/project-deletion-coordinator'
import { DataRetentionAuthorityStore } from '../src/main/data-lifecycle/retention-authority-store'
import { openProjectWorkspaceStore } from '../src/main/project-workspace/store'

const temporary = realpathSync(tmpdir())
const fixtureRoot = mkdtempSync(join(temporary, 'eg-context-lifecycle-'))
const id = 'session-a', sdk = 'sdk-a', sibling = 'session-b', project = 'project-a'
const checks: string[] = []

function save(root: string, sessionId = id) {
  return persistContextPack(root, sessionId, {
    boundarySeq: 7, sourceMessageCount: 5, summary: 'Synthetic compression summary',
    recent: [{ role: 'user', content: 'Synthetic question' }]
  })
}

function interruptedWrite(root: string, sessionId: string): string {
  return interruptedFile(contextPackPath(root, sessionId))
}

function interruptedFile(path: string): string {
  mkdirSync(dirname(path), { recursive: true })
  const staged = join(dirname(path), `.${basename(path)}.${process.pid}.${randomUUID()}.tmp`)
  writeFileSync(staged, '{"sessionId":')
  return staged
}

function history(root: string, rows: Array<Record<string, unknown>>): void {
  writeFileSync(join(root, 'sessions.json'), JSON.stringify(historyStoreDocument(rows.map(row => ({
    cwd: root, status: 'closed', updatedAt: 1, createdAt: 1, ...row
  })))))
}

async function check(label: string, run: (root: string) => void | Promise<void>) {
  const root = mkdtempSync(join(fixtureRoot, 'sample-'))
  await run(root)
  checks.push(label)
}

async function main() {
  await check('archive and unarchive keep the current pack readable', root => {
    history(root, [{ id, sdkSessionId: sdk }])
    const saved = save(root)
    // Load the actual history module with only the Electron profile path stubbed.
    const file = resolve('src/main/history.ts')
    const source = transformSync(readFileSync(file, 'utf8'), { loader: 'ts', format: 'cjs', target: 'node22' })
    const local = createRequire(file), mod = { exports: {} }
    new Function('require', 'module', 'exports', source.code)((key: string) => key === 'electron'
      ? { app: { getPath: (name: string) => { assert.equal(name, 'userData'); return root } } }
      : local(key), mod, mod.exports)
    const store = mod.exports as typeof import('../src/main/history')
    for (const archived of [true, false]) {
      store.setHistoryArchived(id, archived)
      assert.equal(store.listHistory()[0].archived, archived)
      assert.equal(restoreContextPack(root, id)?.digest, saved.digest)
      assert.equal(scanStandaloneSessionResiduals(root, id, sdk).ownedPaths, 1)
    }
  })

  await check('standalone scan and purge cover exact durable names, unparseable bytes and idempotent retries', root => {
    const empty = scanStandaloneSessionResiduals(root, id, sdk)
    assert.equal(empty.ownedPaths, 0)
    save(root)
    const other = save(root, sibling), sdkOwner = save(root, sdk)
    const staged = interruptedWrite(root, id), unrelated = interruptedWrite(root, sibling)
    const file = contextPackPath(root, id)
    const unknown = join(dirname(file), `.${basename(file)}.not-a-durable-write.tmp`)
    writeFileSync(unknown, 'unrelated')
    writeFileSync(file, '{invalid')
    assert.equal(scanStandaloneSessionResiduals(root, id, sdk).ownedPaths, 2)
    assert.deepEqual(purgeStandaloneSessionFiles(root, id, sdk), [file, staged].sort())
    assert.deepEqual(scanStandaloneSessionResiduals(root, id, sdk), empty)
    assert.deepEqual(purgeStandaloneSessionFiles(root, id, sdk), [])
    assert.equal(restoreContextPack(root, id), undefined)
    assert.equal(restoreContextPack(root, sibling)?.digest, other.digest)
    assert.equal(restoreContextPack(root, sdk)?.digest, sdkOwner.digest)
    assert(existsSync(unknown) && existsSync(unrelated))
  })

  await check('project scan discovers descendant sessions and never removes the neighbouring project', root => {
    history(root, [{ id, sdkSessionId: sdk, workspaceId: project },
      { id: 'child-a', parentSessionId: id }, { id: sibling, workspaceId: 'project-b' }])
    save(root)
    save(root, 'child-a')
    const other = save(root, sibling), staged = interruptedWrite(root, 'child-a')
    assert.equal(scanProjectSessionResiduals(root, project, [], []).ownedPaths, 3)
    const result = purgeProjectSessionData(root, project, [], [])
    assert.deepEqual(result.sessionIds, ['child-a', id])
    assert.deepEqual(result.removedPaths, [contextPackPath(root,id), contextPackPath(root,'child-a'), staged].sort())
    assert.equal(scanProjectSessionResiduals(root, project, result.sessionIds, result.sdkSessionIds).ownedPaths, 0)
    assert.equal(restoreContextPack(root, sibling)?.digest, other.digest)
  })

  await check('conflicting ownership blocks cleanup before removing history or other selected files', root => {
    history(root, [{ id, sdkSessionId: sdk, workspaceId: project }])
    save(root)
    save(root, sibling)
    const staged = interruptedWrite(root, id)
    writeFileSync(staged, readFileSync(contextPackPath(root, sibling)))
    const entries = readFileSync(join(root,'sessions.json'))
    assert.throws(() => purgeProjectSessionData(root, project, [], []), /identity mismatch/)
    assert.throws(() => purgeStandaloneSessionFiles(root, id, sdk), /identity mismatch/)
    assert.deepEqual(readFileSync(join(root,'sessions.json')), entries)
    assert(existsSync(staged) && existsSync(contextPackPath(root,id)))
  })

  await check('directory junctions and non-file pack paths are rejected without following them', root => {
    const other = mkdtempSync(join(fixtureRoot, 'outside-'))
    const saved = save(other)
    const folder = dirname(contextPackPath(root, id))
    symlinkSync(dirname(contextPackPath(other,id)), folder, process.platform === 'win32' ? 'junction' : 'dir')
    assert.throws(() => scanStandaloneSessionResiduals(root, id, sdk), /not regular/)
    assert.throws(() => purgeStandaloneSessionFiles(root, id, sdk), /not regular/)
    assert.equal(restoreContextPack(other,id)?.digest, saved.digest)
    const another = mkdtempSync(join(fixtureRoot, 'nonfile-'))
    mkdirSync(contextPackPath(another, id), {recursive: true})
    assert.throws(() => purgeProjectSessionData(another, project, [id], []), /not regular/)
    assert(existsSync(contextPackPath(another, id)))
  })

  await check('pending session after history purge resumes using the frozen identity', async root => {
    history(root, [{ id, sdkSessionId: sdk }])
    save(root)
    await assert.rejects(deleteStandaloneSession(id, sdk, root, {afterPhase: phase => {
      if (phase === 'stores_purged') throw new Error('fixture interrupted')
    }}), /fixture interrupted/)
    assert.equal(scanStandaloneSessionResiduals(root,id,sdk).ownedPaths, 1)
    const [completed] = await resumeSessionDeletions(root)
    assert.equal(completed.removedPathCount, 1)
    assert.equal(completed.residuals.ownedPaths, 0)
    assert(!existsSync(contextPackPath(root, id)))
    assert.deepEqual(await resumeSessionDeletions(root), [])
  })

  for (const pauseAt of ['files_purged', 'verified'] as const) {
    await check(`legacy pending session at ${pauseAt} rechecks retention before cleanup`, async root => {
      await assert.rejects(deleteStandaloneSession(id, sdk, root, {afterPhase: phase => {
        if (phase === pauseAt) throw new Error('fixture interrupted')
      }}), /fixture interrupted/)
      const previous = save(root), authority = new DataRetentionAuthorityStore(root)
      const hold = await authority.createLegalHold({
        requestId: randomUUID(), expectedRevision: authority.read().revision,
        subject: { kind: 'session', id }, reason: 'Synthetic hold'
      }, 'fixture')
      await assert.rejects(deleteStandaloneSession(id, sdk, root), /retention authority/)
      assert.equal(restoreContextPack(root,id)?.digest,previous.digest)
      await authority.releaseLegalHold({ requestId: randomUUID(), expectedRevision: hold.revision,
        holdId: hold.legalHolds[0].id, reason: 'Synthetic release' }, 'fixture')
      const [completed] = await resumeSessionDeletions(root)
      assert.equal(completed.removedPathCount, 1)
      assert.equal(completed.residuals.ownedPaths, 0)
      assert(!existsSync(contextPackPath(root,id)))
    })
  }

  await check('late project resume preserves existing proof keys and verifies current residuals', async root => {
    const workspace = await openProjectWorkspaceStore(root)
    await workspace.createWorkspace({ id: project, name: 'Pack lifecycle', kind: 'software' })
    history(root, [{ id, workspaceId: project }])
    save(root)
    const other = save(root, sibling)
    await workspace.deleteWorkspace(project)
    await assert.rejects(purgeProjectPermanently(project, root, {}, {afterPhase: phase => {
      if (phase === 'proof_written') throw new Error('fixture interrupted')
    }}), /fixture interrupted/)
    assert(!existsSync(contextPackPath(root,id)))
    save(root)
    const staged = interruptedFile(preparationPaths(root, id).audit)
    const unrelated = interruptedFile(preparationPaths(root, sibling).audit)
    const [result] = await resumeProjectDeletions(root)
    assert(!existsSync(contextPackPath(root,id)))
    assert(!existsSync(staged) && existsSync(unrelated))
    const verified = await verifyProjectDeletionProof(root,result.operationId)
    assert.equal(verified.proof.residuals['sessions.ownedPaths'], 0)
    assert.equal(restoreContextPack(root,sibling)?.digest, other.digest)
    save(root)
    await assert.rejects(verifyProjectDeletionProof(root,result.operationId), /residual/)
    assert(existsSync(contextPackPath(root,id)))
    assert.deepEqual(await resumeProjectDeletions(root), [])
    assert(existsSync(contextPackPath(root,id)))
  })
  console.log(JSON.stringify({ status: 'passed', checks, count: checks.length, scope: 'Only synthetic temporary directories' }, null, 2))
}
void main().catch(error => { console.error(error); process.exitCode = 1 }).finally(() => {
  if (dirname(realpathSync(fixtureRoot)) === temporary && basename(fixtureRoot).startsWith('eg-context-lifecycle-')) {
    rmSync(fixtureRoot, { recursive: true, force: true })
  }
})
