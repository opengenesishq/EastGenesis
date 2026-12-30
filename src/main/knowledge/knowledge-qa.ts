/**
 * Knowledge base Q&A handler — the bridge between the retrieval core
 * (shared/knowledge-corpus) and the selected chat model.
 *
 * Design:
 *   - Pure, side-effect free. The chat completion is *injected* via
 *     KnowledgeAnswerClient so this handler can be unit tested without pulling
 *     in the heavy openai/anthropic engines.
 *   - Never stores, caches, or logs document content or query text; it only
 *     assembles a generation request and returns the model's answer + citations.
 *   - Additive and isolated — it does not import sessionManager or model-router.
 */
import {
  buildCorpusStats,
  chunkDocument,
  rerankQuery,
  retrieve,
  type KnowledgeDoc,
  type KnowledgeChunk,
  type CorpuStats
} from '../../shared/knowledge-corpus'

/** Minimal chat client contract. Inject the real engine (OpenAI/Anthropic/…) at call time. */
export interface KnowledgeAnswerClient {
  send(messages: KnowledgeMessage[]): Promise<string>
}

export interface KnowledgeMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
}

export interface KnowledgeAnswerResult {
  answer: string
  /** e.g. ["「模型路由指南 · docs/routing.md」", ...] */
  citations: string[]
  /** Distinct source documents referenced by the answer. */
  sources: Array<{ docId: string; title?: string; source?: string }>
  /** Number of chunks considered for the answer. */
  hitCount: number
  /** True when the model returned no usable text. */
  empty: boolean
}

export interface KnowledgeIndex {
  chunks: KnowledgeChunk[]
  stats: CorpuStats
}

export function buildKnowledgeIndex(docs: KnowledgeDoc[]): KnowledgeIndex {
  const chunks = docs.flatMap((doc) => chunkDocument(doc))
  return { chunks, stats: buildCorpusStats(chunks) }
}

export interface KnowledgeAnswerOptions {
  /** How many chunks to pull into context. */
  limit?: number
  /** Optional explicit system instruction override. */
  systemPrompt?: string
}

const DEFAULT_SYSTEM_PROMPT =
  '你是一个本地知识库问答助手。仅依据下方【参考资料】中带有 [n] 引用标记的内容作答。' +
  '如果参考资料未覆盖问题,如实说明,不要编造。在每句关键信息后标注来源 [n]。'

export function buildContextFromHits(chunks: KnowledgeChunk[], hits: ReturnType<typeof retrieve>): string {
  return hits
    .map((hit, i) => `[${i + 1}] ${hit.snippet}`)
    .join('\n')
    .trim()
}

/**
 * Retrieve the top chunks for `query`, hand them to the injected chat client as a
 * citation-backed generation request, and normalize the response.
 */
export function synthesizeKnowledgeAnswer(
  query: string,
  index: KnowledgeIndex,
  client: KnowledgeAnswerClient,
  options?: KnowledgeAnswerOptions
): Promise<KnowledgeAnswerResult> {
  const limit = options?.limit ?? 3
  const hits = rerankQuery(query, index.chunks, retrieve(query, index.chunks, index.stats, { limit }))
  const context = buildContextFromHits(index.chunks, hits)
  const system = (options?.systemPrompt ?? DEFAULT_SYSTEM_PROMPT) +
    (context ? `\n\n【参考资料】\n${context}` : '')

  const messages: KnowledgeMessage[] = [
    { role: 'system', content: system },
    { role: 'user', content: query }
  ]

  return client.send(messages).then((answerText) => {
    const answer = answerText.trim()
    const citations = hits.map((_h, i) => `「${i + 1}」`)
    const seenDocs = new Set<string>()
    const sources: KnowledgeAnswerResult['sources'] = []
    for (const hit of hits) {
      if (seenDocs.has(hit.docId)) continue
      seenDocs.add(hit.docId)
      sources.push({ docId: hit.docId, title: hit.docTitle, source: hit.source })
    }
    return {
      answer,
      citations,
      sources,
      hitCount: hits.length,
      empty: answer.length === 0
    }
  })
}
