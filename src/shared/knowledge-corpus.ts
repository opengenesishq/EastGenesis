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
 *   - CJK aware: Chinese has no spaces, so tokenization falls back to character
 *     bigrams where a dictionary segmenter is not available.
 *   - Okapi BM25 ranking — the standard, well-understood retrieval score — so
 *     results are explainable and easy to tune.
 *
 * This module never touches sessionManager or model-router; it is an additive
 * utility. Wire it into a Q&A handler once `npm ci` + gate tests are runnable.
 */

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

export interface KnowledgeChunk {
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
  const overlap = clampInt(Math.min(options?.overlap ?? DEFAULT_OVERLAP, chunkSize - 1), 0, 4_096)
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
  const raw = (doc.content ?? '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim()
  if (!raw) return []

  const blocks = splitIntoBlocks(raw)
  const chunks: KnowledgeChunk[] = []
  let buffer = ''
  let startOffset = 0
  let bufferStart = 0
  let index = 0

  const flush = (endExclusive: number) => {
    if (!buffer.trim()) return
    const id = `${doc.id}:chunk:${index}`
    chunks.push({
      id,
      docId: doc.id,
      docTitle: doc.title,
      source: doc.source,
      text: buffer.trim(),
      index,
      startOffset: bufferStart
    })
    index += 1
    if (maxChunks > 0 && index >= maxChunks) return false
    return true
  }

  for (const block of blocks) {
    const blockWithNewline = block + '\n'
    // If adding this block overflows the window, emit a chunk and roll back with overlap.
    if (buffer && buffer.length + blockWithNewline.length > chunkSize) {
      const keep = overlap > 0 ? buffer.slice(Math.max(0, buffer.length - overlap)) : ''
      const stopped = flush(0)
      if (stopped === false) return chunks
      buffer = keep
      bufferStart = startOffset + Math.max(0, bufferStart + (buffer.length - keep.length))
    }
    if (!buffer) bufferStart = startOffset
    buffer += blockWithNewline
    // Track the offset of the next block start for citation anchoring.
    startOffset = raw.indexOf(block, startOffset + Math.max(1, block.length))
  }

  const stopped = flush(0)
  if (stopped === false) return chunks
  return chunks
}

function splitIntoBlocks(text: string): string[] {
  // Headings and blank-line-separated paragraphs are natural chunk boundaries.
  const rawBlocks = text.split(/\n{2,}|(?<=\n)# +.+\n|(?<=\n)## +.+\n|(?<=\n)### +.+\n/)
  return rawBlocks.map((block) => block.trim()).filter((block) => block.length > 0)
}

/**
 * Tokenize for BM25. ASCII words are split on word boundaries; CJK runs are
 * broken into overlapping bigrams since no dictionary segmenter is bundled.
 */
export function tokenize(text: string): string[] {
  const out: string[] = []
  let i = 0
  while (i < text.length) {
    const code = text.codePointAt(i)!
    const isCjk = (
      (code >= 0x4e00 && code <= 0x9fff) ||
      (code >= 0x3400 && code <= 0x4dbf) ||
      (code >= 0xf900 && code <= 0xfaff) ||
      (code >= 0x3040 && code <= 0x30ff) ||
      (code >= 0xac00 && code <= 0xd7af)
    )
    if (isCjk) {
      // Emit a bigram for this character and advance one code point.
      out.push('cjk-' + String.fromCodePoint(code).toLowerCase())
      i += 1
      continue
    }
    const wordStart = i
    while (i < text.length) {
      const c = text.codePointAt(i)!
      const cjk = (c >= 0x4e00 && c <= 0x9fff)
      if (!isWordChar(c) && !cjk) break
      if (cjk) break
      i += String.fromCodePoint(c).length
    }
    if (i > wordStart) {
      out.push(text.slice(wordStart, i).toLowerCase())
    } else {
      i += 1
    }
  }
  return out
}

function isWordChar(code: number): boolean {
  return (code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a) || (code >= 0x30 && code <= 0x39)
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
    const seenInChunk = new Set<string>()
    for (const token of tokenize(chunk.text)) {
      perChunk.set(token, (perChunk.get(token) ?? 0) + 1)
      if (seenInChunk.has(token)) continue
      seenInChunk.add(token)
      documentFrequency.set(token, (documentFrequency.get(token) ?? 0) + 1)
    }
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
  const limit = options?.limit ?? 5
  const snippetLength = clampInt(options?.snippetLength ?? 160, 20, 2_000)
  const queryTokens = dedupe(tokenize(query))
  if (queryTokens.length === 0 || chunks.length === 0) return []

  const scored: RetrievalHit[] = []
  for (const chunk of chunks) {
    const perChunk = stats.tokenCountsPerChunk.get(chunk.id)
    if (!perChunk || perChunk.size === 0) continue
    const score = bm25Score(queryTokens, chunk.id, stats)
    if (score <= 0) continue
    // Term-coverage filter: a chunk must contain a meaningful share of the
    // distinct query terms. This stops single common CJK characters (e.g. the
    // 量 in 量子力学 matching 质量) from surfacing as false hits.
    const matchedDistinct = queryTokens.filter((token) => perChunk.has(token)).length
    const minMatches = queryTokens.length <= 2 ? 1 : Math.max(1, Math.ceil(queryTokens.length * 0.4))
    if (matchedDistinct < minMatches) continue
    scored.push({
      chunkId: chunk.id,
      docId: chunk.docId,
      docTitle: chunk.docTitle,
      source: chunk.source,
      score: Number(score.toFixed(4)),
      snippet: makeSnippet(chunk.text, queryTokens, snippetLength)
    })
  }

  return scored.sort((a, b) => b.score - a.score).slice(0, limit)
}

function makeSnippet(text: string, queryTokens: string[], length: number): string {
  const clean = text.replace(/\s+/g, ' ').trim()
  if (clean.length <= length) return clean
  // Anchor the snippet on the first query token that appears in the chunk.
  let anchor = clean.length
  for (const token of queryTokens) {
    if (token.startsWith('cjk-')) {
      const char = token.slice(4)
      const pos = clean.indexOf(char)
      if (pos >= 0 && pos < anchor) anchor = pos
    } else if (clean.includes(token)) {
      const pos = clean.indexOf(token)
      if (pos >= 0 && pos < anchor) anchor = pos
    }
  }
  const start = Math.max(0, anchor - Math.floor(length / 2))
  const snippet = clean.slice(start, start + length)
  return (start > 0 ? '…' : '') + snippet + (start + length < clean.length ? '…' : '')
}

/**
 * Build a human-readable citation for a hit. Prefers title+source, else source
 * only, else the document id. Never includes document content or credentials.
 */
export function buildCitation(hit: RetrievalHit): string {
  const parts: string[] = []
  if (hit.docTitle) parts.push(hit.docTitle)
  if (hit.source) parts.push(hit.source)
  if (parts.length === 0) parts.push(hit.docId)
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
