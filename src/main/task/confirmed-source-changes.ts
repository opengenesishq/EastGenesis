import { isAbsolute, relative, resolve, sep } from 'node:path'
import type { EffectRecord, TaskRunRecord } from '../../shared/types'
import type { WorkflowRunRecord } from '../../shared/workflow-types'
import { checkStudioResultFiles, type ConfirmedSourceChange } from '../studio-result/studio-result-file-changes'
import { readArtifactLifecycles } from './artifact-lifecycle-store'
import type { ArtifactLifecycleRecord } from './artifact-lifecycle-types'
import { currentArtifactLineageLeafIds } from './artifact-lineage'
import { readTaskSnapshotDatabase } from './task-snapshot'
import { readArtifacts, readAcceptances, readEvidenceLinks } from './workflow-ledger-query'
import { verifyWorkflowArtifactGraph } from './workflow-ledger-artifact-graph-query'
import { verifyWorkflowEvidence } from './workflow-evidence-store'
import { WorkflowLedgerCorruptionError } from './workflow-ledger-errors'

export type ConfirmedFileEffect = EffectRecord & {
  target: Extract<EffectRecord['target'], { kind: 'file_content' }>
}

export function isConfirmedFileEffect(effect: EffectRecord): effect is ConfirmedFileEffect {
  return effect.status === 'confirmed' && effect.target.kind === 'file_content'
}

export function resolvedFileArtifactPath(effect: ConfirmedFileEffect): string {
  const root = resolve(effect.target.rootPath)
  const output = resolve(root, effect.target.relativePath)
  const child = relative(root, output)
  if (!child || child === '..' || child.startsWith(`..${sep}`) || isAbsolute(child) || isAbsolute(effect.target.relativePath)) {
    throw new WorkflowLedgerCorruptionError(`confirmed file Artifact leaves its frozen root: ${effect.id}`)
  }
  return output
}

/**
 * An Effect can replace a mutable source_ref. Before publishing its successor,
 * retire only the old checks whose exact pre- and post-images were observed.
 * Keep the original Effect and Evidence. Never execute the file operation here.
 */
export async function prepareConfirmedSourceChanges(
  run: TaskRunRecord,
  owner: WorkflowRunRecord & { projectId: string },
  effects: ConfirmedFileEffect[],
  rootDir?: string
): Promise<Map<string, ArtifactLifecycleRecord>> {
  const historical = new Map<string, ArtifactLifecycleRecord>()
  if (!effects.length) return historical
  const paths = new Map<string, ConfirmedFileEffect>()
  for (const effect of effects) paths.set(resolvedFileArtifactPath(effect), effect)
  const changes = await readTaskSnapshotDatabase(rootDir, db => {
    const artifacts = readArtifacts(db).filter(a => a.projectId === owner.projectId && a.workItemId === owner.workItemId)
    const heads = currentArtifactLineageLeafIds(artifacts)
    const records = new Map(readArtifactLifecycles(db).map(record => [record.artifactId, record]))
    const changes = new Map<string, ConfirmedSourceChange>()
    const byEffect = new Map(effects.map(effect => [effect.id, effect]))
    const projected = new Set(artifacts.filter(artifact => artifact.runId === run.id &&
      artifact.metadata?.producer === 'confirmed_file_effect').map(artifact => artifact.metadata?.effectId))
    const pending = new Set(readAcceptances(db).filter(a => a.status === 'pending').map(a => a.id))
    const needsReview = new Set(readEvidenceLinks(db).filter(link =>
      link.acceptanceId && pending.has(link.acceptanceId)).map(link => link.artifactId))
    for (const artifact of artifacts) {
      const record = records.get(artifact.id)
      if (!record?.sourceRef || record.storageKind !== 'source_ref') continue
      const source = record.sourceRef
      const latest = paths.get(source)
      if (!latest) continue
      const origin = artifact.runId === run.id && artifact.metadata?.producer === 'confirmed_file_effect'
        ? byEffect.get(String(artifact.metadata.effectId)) : undefined
      if (origin) {
        if (record.runId !== run.id || record.workItemId !== owner.workItemId || record.projectId !== owner.projectId ||
            record.goalId !== owner.goalId || record.digest !== artifact.digest || source !== resolvedFileArtifactPath(origin) ||
            record.digest !== `sha256:${origin.target.expectedSha256}` || record.sizeBytes !== origin.target.expectedBytes ||
            artifact.metadata?.producerInvocationId !== origin.id || artifact.metadata.toolUseId !== origin.toolUseId) {
          throw new WorkflowLedgerCorruptionError(`confirmed file Artifact differs from its original Effect: ${origin.id}`)
        }
        // A superseded file version no longer lives at the mutable path. Do not
        // re-register it, restore its old acceptance, or compare it to vNext.
        if (!heads.has(artifact.id) || origin !== latest || needsReview.has(artifact.id)) historical.set(origin.id, record)
      }
      // A later undo can return the file to the exact pre-image of a previous
      // edit. Replaying that edit must not invalidate the undo's acceptance.
      if (!heads.has(artifact.id) || projected.has(latest.id) || needsReview.has(artifact.id)) continue
      const target = latest.target
      const afterDigest = target.expectedState === 'absent' ? null : `sha256:${target.expectedSha256}`
      if (afterDigest === record.digest || target.preState !== 'file' ||
          record.digest !== `sha256:${target.preSha256}` || target.preBytes !== record.sizeBytes) continue
      changes.set(artifact.id, { path: source, beforeDigest: record.digest, afterDigest, afterBytes: target.expectedBytes })
    }
    if (!changes.size && historical.size) {
      verifyWorkflowEvidence(db)
      verifyWorkflowArtifactGraph(db)
    }
    return changes
  })
  if (changes.size) {
    await checkStudioResultFiles({
      id: run.operation?.sourceSessionId ?? run.sessionId,
      workspaceId: owner.projectId, goalId: owner.goalId, workItemId: owner.workItemId
    }, rootDir, Date.now(), changes)
  }
  return historical
}
