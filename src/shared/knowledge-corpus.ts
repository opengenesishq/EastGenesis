/**
 * Local-first knowledge corpus retrieval core (a minimal, dependency-free RAG
 * building block). EastGenesis already has project-scoped knowledge search
 * (project-knowledge-search) tied to the worktree; this is the *free-form*
 * counterpart: drop in a library of documents and retrieve the chunks that
 * answer a query, with citations — the Cherry-Studio-style "chat with your
 * documents" experience.
 *
 * Design goals:
 *   - Pure and side-effect free so it can be unit tested in isolation.
 *   - Zero new runtime dependencies (no vector store, no embedding model).
 *   - CJK character tokens and whole words with source offsets.
 *   - Okapi BM25 ranking with bounded, evidence-bearing quotations.
 */
import { forEachKnowledgeTerm, knowledgePassages, knowledgeTerms, minimumCoverage, tokenize } from './knowledge-passages'
import { cutsKnowledgeToken, knowledgeSelector, type KnowledgeTextEdges } from './knowledge-selectors'
import { knowledgeFocus, preferKnowledgeMatches } from './knowledge-focus'
export { tokenize } from './knowledge-passages'

export interface KnowledgeDoc {
  id: string
  title?: string
  content: string
  /** Display origin used for citations (file path, url, or connector name). */
  source?: string
}

export interface ChunkOptions {
  /** Target chunk length in characters (CJK counts as 1 char each). */
  chunkSize?: number
  /** Overlap in characters shared between adjacent chunks. */
  overlap?: number
  /** Maximum number of chunks a single document may split into. */
  maxChunks?: number
}

export interface KnowledgeChunk extends KnowledgeTextEdges {
  id: string
  docId: string
  docTitle?: string
  source?: string
  text: string
  /** Zero-based chunk index within the source document. */
  index: number
  /** Character offset of this chunk's text inside the original document. */
  startOffset: number
}

export interface RetrievalHit {
  chunkId: string
  docId: string
  docTitle?: string
  source?: string
  score: number
  /** A trimmed snippet highlighting where the query terms appear. */
  snippet: string
}

export interface CorpuStats {
  /** Number of chunks in the corpus. */
  chunkCount: number
  /** Document frequency per token: how many chunks contain the token. */
  documentFrequency: Map<string, number>
  /** Total number of token occurrences per chunk, keyed by chunk id. */
  tokenCountsPerChunk: Map<string, Map<string, number>>
}

const DEFAULT_CHUNK_SIZE = 600
const DEFAULT_OVERLAP = 120
const BM25_K1 = 1.5
const BM25_B = 0.75

function normalizeChunkOptions(options?: ChunkOptions): Required<ChunkOptions> {
  const chunkSize = clampInt(options?.chunkSize ?? DEFAULT_CHUNK_SIZE, 64, 8_192)
  const defaultOverlap = Math.min(DEFAULT_OVERLAP, Math.floor(chunkSize / 5))
  const overlap = clampInt(options?.overlap ?? defaultOverlap, 0, Math.min(chunkSize - 1, 4_096))
  // 0 means "no limit"; only clamp when a positive cap is actually supplied.
  const maxChunks = options?.maxChunks && options.maxChunks > 0 ? clampInt(options.maxChunks, 1, 10_000) : 0
  return { chunkSize, overlap, maxChunks }
}

function clampInt(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min
  return Math.max(min, Math.min(max, Math.floor(value)))
}

/**
 * Split a document into overlapping chunks. Prefers breaking at blank lines and
 * headings so a chunk usually stays on a single logical block. Chinese text (no
 * word spaces) is split purely on length using a head/tail overlap window.
 */
export function chunkDocument(doc: KnowledgeDoc, options?: ChunkOptions): KnowledgeChunk[] {
  const { chunkSize, overlap, maxChunks } = normalizeChunkOptions(options)
  const raw = doc.content ?? ''
  const stop = raw.trimEnd().length
  const chunks: KnowledgeChunk[] = []
  let start = 0
  while (start < stop) {
    while (start < stop && /\s/.test(raw[start])) start++
    if (start >= stop) break
    let end = Math.min(start + chunkSize, stop)
    if (end < stop) {
      // Keep the heading itself and use true source indices even for repeated
      // paragraphs, CRLF and leading whitespace. Never make a tiny prefix chunk.
      const floor = start + Math.ceil((chunkSize + overlap) / 2)
      const tail = raw.slice(floor, end)
      const block = /(?:\r?\n){2,}|\n(?=#{1,6} )/g
      let boundary = 0
      for (const match of tail.matchAll(block)) boundary = match.index + match[0].length
      if (!boundary) boundary = Math.max(tail.lastIndexOf('\n'), tail.lastIndexOf(' ')) + 1
      if (boundary) end = floor + boundary
      if (/[\uDC00-\uDFFF]/.test(raw[end])) end--
    }
    const index = chunks.length
    chunks.push({
      id: doc.id + ':chunk:' + index,
      docId: doc.id,
      docTitle: doc.title,
      source: doc.source,
      text: raw.slice(start, end).trimEnd(),
      index,
      ...(cutsKnowledgeToken(raw, start) && { cutsTokenBefore: true }),
      ...(cutsKnowledgeToken(raw, end) && { cutsTokenAfter: true }),
      startOffset: start
    })
    if (end >= stop || (maxChunks > 0 && chunks.length >= maxChunks)) break
    start = Math.max(start + 1, end - overlap)
    if (/[\uDC00-\uDFFF]/.test(raw[start])) start++
  }
  return chunks
}

/** Build corpus statistics once; pass the result into every subsequent retrieve(). */
export function buildCorpusStats(chunks: KnowledgeChunk[]): CorpuStats {
  const documentFrequency = new Map<string, number>()
  const tokenCountsPerChunk = new Map<string, Map<string, number>>()
  for (const chunk of chunks) {
    const perChunk = new Map<string, number>()
    // Document frequency counts how many *chunks* contain the token, not how
    // many times it occurs. Counting occurrences inflates df past the chunk
    // count (a repeated CJK term), which flips the BM25 idf negative and lets a
    // keyword vanish from results the more often it appears in a chunk.
    forEachKnowledgeTerm(chunk.text, token => {
      const previous = perChunk.get(token) ?? 0
      perChunk.set(token, previous + 1)
      if (!previous) documentFrequency.set(token, (documentFrequency.get(token) ?? 0) + 1)
    })
    tokenCountsPerChunk.set(chunk.id, perChunk)
  }
  return { chunkCount: chunks.length, documentFrequency, tokenCountsPerChunk }
}

/**
 * Okapi BM25 score of a query against one chunk. Returns 0 when the chunk has
 * no query terms (avoids ranking noise from unrelated documents).
 */
export function bm25Score(
  queryTokens: string[],
  chunkId: string,
  stats: CorpuStats
): number {
  const perChunk = stats.tokenCountsPerChunk.get(chunkId)
  if (!perChunk || perChunk.size === 0) return 0
  const df = stats.documentFrequency
  const idf = Math.max(1, stats.chunkCount)
  let score = 0
  for (const token of queryTokens) {
    const tf = perChunk.get(token) ?? 0
    if (tf === 0) continue
    const docFreq = df.get(token) ?? 0
    const idfValue = Math.log(1 + (idf - docFreq + 0.5) / (docFreq + 0.5))
    const termFreqFactor = (tf * (BM25_K1 + 1)) / (tf + BM25_K1 * (1 - BM25_B + BM25_B * (perChunk.size / 600)))
    score += idfValue * termFreqFactor
  }
  return score
}

export interface RetrieveOptions {
  limit?: number
  snippetLength?: number
}

/** Retrieve the top-k chunks for a query, ranked by BM25, with snippets. */
export function retrieve(
  query: string,
  chunks: KnowledgeChunk[],
  stats: CorpuStats,
  options?: RetrieveOptions
): RetrievalHit[] {
  const limit = clampInt(options?.limit ?? 5, 0, Number.MAX_SAFE_INTEGER)
  const snippetLength = clampInt(options?.snippetLength ?? 160, 20, 2_000)
  const focus = knowledgeFocus(query)
  const queryTokens = focus?.parallel ? focus.terms : knowledgeTerms(query)
  if (!limit || !queryTokens.length || !chunks.length) return []

  const minimum = minimumCoverage(queryTokens)
  const selector = knowledgeSelector(query)
  const candidates: { chunk: KnowledgeChunk; score: number; upperBound: number }[] = []
  for (const chunk of chunks) {
    const perChunk = stats.tokenCountsPerChunk.get(chunk.id)
    if (!perChunk) continue
    const upperBound = queryTokens.filter(token => perChunk.has(token)).length
    if (upperBound < minimum) continue
    const score = Number(bm25Score(queryTokens, chunk.id, stats).toFixed(4))
    candidates.push({ chunk, score, upperBound })
  }
  // A window cannot cover more terms than its parent chunk. Stop only when the
  // remaining candidates cannot displace a complete, higher-scoring result.
  candidates.sort((a, b) => b.upperBound - a.upperBound || b.score - a.score)
  const scored = new Map<string, { hit: RetrievalHit; coverage: number }>()
  let complete = 0
  for (const { chunk, score, upperBound } of candidates) {
    if ((!focus?.parallel && complete >= limit) || (!focus && complete && upperBound < queryTokens.length)) break
    for (const passage of knowledgePassages(chunk.text, queryTokens, snippetLength, limit, '…', selector, chunk)) {
      const { coverage, first, last, snippet } = passage
      // Adjacent chunks overlap. Cite a given word span once, while retaining
      // independent passages in the same source (even in the same chunk).
      const key = JSON.stringify([chunk.docId, chunk.startOffset + first, chunk.startOffset + last])
      if (scored.has(key)) continue
      if (coverage === queryTokens.length) complete++
      const hit = { chunkId: chunk.id, docId: chunk.docId, docTitle: chunk.docTitle, source: chunk.source, score, snippet }
      scored.set(key, { hit, coverage })
    }
  }

  // A quotation covering the whole question supersedes partial topic matches.
  // Keep equally complete sources and complementary matches for multipart asks.
  return preferKnowledgeMatches([...scored.values()], focus,
    row => row.coverage === queryTokens.length, row => row.hit.snippet)
    .sort((a, b) => b.coverage - a.coverage || b.hit.score - a.hit.score)
    .slice(0, limit)
    .map(row => row.hit)
}

/**
 * Keep the public label independent of the internal document identifier.
 */
export function buildCitation(hit: RetrievalHit): string {
  const parts = [hit.docTitle, hit.source]
    .map(value => value?.replace(/\p{Bidi_Control}/gu, '').trim())
    .filter(Boolean)
  if (parts.length === 0) parts.push('未命名文档')
  return `「${parts.join(' · ')}」`
}

/**
 * Assemble a citation-tagged answer skeleton from retrieval hits. Returns the
 * leading chunk text prefixed by numbered citations. Empty when nothing matched.
 */
export function buildAnswerSkeleton(query: string, corpus: { chunks: KnowledgeChunk[]; stats: CorpuStats }, options?: RetrieveOptions): {
  answer: string
  citations: string[]
  hitCount: number
} {
  // BM25 retrieves the recall set; rerankQuery refines precision by pulling
  // phrase-matched / high-coverage chunks above scattered-term matches, so the
  // leading citation is the most relevant one (Claude-level relevance quality).
  const hits = rerankQuery(query, corpus.chunks, retrieve(query, corpus.chunks, corpus.stats, options))
  return buildAnswerFromHits(hits)
}

/** Keep the numbering of the supplied ranked chunks, including repeated documents. */
export function buildAnswerFromHits(hits: readonly RetrievalHit[]): {
  answer: string
  citations: string[]
  hitCount: number
} {
  if (hits.length === 0) return { answer: '', citations: [], hitCount: 0 }

  const citations: string[] = []
  const body = hits.map((hit, i) => {
    const tag = `[${i + 1}]`
    citations.push(`${tag} ${buildCitation(hit)}`)
    return `${tag} ${hit.snippet}`
  }).join('\n')

  return { answer: body, citations, hitCount: hits.length }
}

export interface RerankOptions {
  /**
   * How much the lexical relevance signal may boost a BM25 score, in [0,1].
   * 1 = a strong phrase/coverage match can double a chunk's score and overtake
   * a scattered-term BM25 leader. Defaults to 1.
   */
  leverage?: number
}

/**
 * Lexical relevance of one chunk against a query, fused into a BM25-boosted
 * score. Pure and dependency-free. Fuses three orthogonal signals:
 *   - coverage:    fraction of distinct query tokens present in the chunk
 *   - phraseRun:   longest run of contiguous query tokens (a real phrase)
 *   - exactPhrase: the normalized query appears verbatim in the chunk text
 * Returns `base` unchanged when the query is empty or the chunk is unknown.
 */
export function rerankSignal(
  query: string,
  chunk: KnowledgeChunk | undefined,
  base = 0,
  leverage = 1
): number {
  const qTokens = dedupe(tokenize(query))
  if (qTokens.length === 0 || !chunk) return base
  const qSet = new Set(qTokens)
  const cTokens = tokenize(chunk.text)
  let covered = 0
  for (const t of qSet) if (cTokens.includes(t)) covered += 1
  const coverage = covered / qSet.size
  // Longest consecutive run of query tokens appearing adjacently in the chunk.
  let run = 0
  let best = 0
  for (const t of cTokens) {
    if (qSet.has(t)) {
      run += 1
      if (run > best) best = run
    } else {
      run = 0
    }
  }
  const phraseRun = Math.min(1, best / qSet.size)
  const norm = (s: string): string => s.replace(/\s+/g, '').toLowerCase()
  const exactPhrase = norm(chunk.text).includes(norm(query))
  const lexical = 0.5 * coverage + 0.3 * phraseRun + 0.2 * (exactPhrase ? 1 : 0)
  return Number((base * (1 + lexical * leverage)).toFixed(4))
}

/**
 * Re-score and re-rank BM25 hits by lexical relevance. The input set is
 * preserved (no chunk is dropped) and the sort is stable (equal lexical score
 * keeps BM25 order). Returns a new array with updated `score` fields. Pure.
 */
export function rerankQuery(
  query: string,
  chunks: KnowledgeChunk[],
  hits: RetrievalHit[],
  options?: RerankOptions
): RetrievalHit[] {
  if (hits.length <= 1) return hits
  const leverage = options?.leverage ?? 1
  const byId = new Map(chunks.map((c) => [c.id, c]))
  return hits
    .map((hit, idx) => ({
      hit,
      idx,
      score: rerankSignal(query, byId.get(hit.chunkId), hit.score, leverage)
    }))
    .sort((a, b) => (b.score - a.score) || (a.idx - b.idx))
    .map((r) => ({ ...r.hit, score: r.score }))
}

function dedupe(values: string[]): string[] {
  return [...new Set(values)]
}
