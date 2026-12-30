import type { KnowledgeDoc } from './knowledge-corpus'

/** Retrieval tuning a caller may override from the renderer. */
export interface KnowledgeAskOptions {
  /** Max number of quoted passages in the augmented prompt. Defaults to 3. */
  limit?: number
}

/** A distinct source document behind a knowledge answer. */
export interface KnowledgeSource {
  docId: string
  title?: string
  source?: string
}

/** Outcome of a knowledge base question. */
export interface KnowledgeAskResult {
  /** Whether the augmented turn was accepted by the session. */
  accepted: boolean
  /** Citation labels, e.g. ["[1] «title · source»"]. */
  citations: string[]
  /** Distinct sources referenced by the answer. */
  sources: KnowledgeSource[]
  /** One source per numbered prompt passage. A document may occur more than once. */
  citationSources?: KnowledgeSource[]
  /** Number of passages that matched the query. */
  hitCount: number
}

/** Typed IPC surface for the free knowledge base, shared by preload and renderer. */
export interface KnowledgeApi {
  /** Store a session's knowledge-document library (persisted, up to 200 docs). */
  knowledgeStore: (sessionId: string, docs: KnowledgeDoc[]) => Promise<{ stored: number }>
  /** Retrieve over the stored docs and feed the augmented prompt to the session's model. */
  knowledgeAsk: (sessionId: string, query: string, options?: KnowledgeAskOptions) => Promise<KnowledgeAskResult>
  /** Drop the stored knowledge-document library for a session. */
  knowledgeClear: (sessionId: string) => Promise<{ cleared: boolean }>
}
