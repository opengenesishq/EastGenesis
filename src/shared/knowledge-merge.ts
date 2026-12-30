/**
 * Dependency-free merge policy for session knowledge documents. Extracted from
 * the knowledge IPC handler so the additive-merge behavior can be unit tested
 * without pulling in electron/sessionManager transitively.
 *
 * Merge is keyed by the stable document `id`: an incoming document whose id
 * already exists replaces the stored one (so re-saving an edited document
 * updates it rather than duplicating it), while new ids are appended. This is
 * what keeps a session knowledge base from being overwritten by each single
 * document submission.
 */
export interface MergeableKnowledgeDoc {
  id: string
  title?: string
  content: string
  source?: string
}

/**
 * Merge stored and incoming documents keyed by stable id. New ids are appended,
 * matching ids are replaced, and the result is capped at `maxDocs`. When the
 * merged length is smaller than the incoming batch the caller knows the cap was
 * hit and can reject the write.
 */
export function mergeKnowledgeDocs(
  existing: MergeableKnowledgeDoc[],
  incoming: MergeableKnowledgeDoc[],
  maxDocs: number
): MergeableKnowledgeDoc[] {
  const byId = new Map<string, MergeableKnowledgeDoc>()
  for (const doc of existing) byId.set(doc.id, doc)
  for (const doc of incoming) byId.set(doc.id, doc)
  return [...byId.values()].slice(0, Math.max(0, maxDocs))
}

/**
 * Count how many genuinely new documents an incoming batch introduces when
 * merged with `existing`. Duplicate ids inside the batch collapse to one, so a
 * batch that re-submits the same new id twice must add only one — otherwise the
 * capacity check over-counts and rejects a batch that would actually fit.
 * `uniqueNew` is the size of the new-id set; `projectedTotal` is the true post-merge
 * size (already capped by mergeKnowledgeDocs). `allowed` reports whether the
 * merge would exceed `maxDocs`.
 */
export function countUniqueNewDocs(
  existing: MergeableKnowledgeDoc[],
  incoming: MergeableKnowledgeDoc[],
  maxDocs: number
): { uniqueNew: number; projectedTotal: number; allowed: boolean } {
  const existingIds = new Set(existing.map((doc) => doc.id))
  const batchNewIds = new Set<string>()
  for (const doc of incoming) {
    if (!existingIds.has(doc.id)) batchNewIds.add(doc.id)
  }
  const uniqueNew = batchNewIds.size
  const projectedTotal = Math.min(existing.length + uniqueNew, Math.max(0, maxDocs))
  return { uniqueNew, projectedTotal, allowed: existing.length + uniqueNew <= maxDocs }
}
