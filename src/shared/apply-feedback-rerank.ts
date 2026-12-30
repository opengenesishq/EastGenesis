/**
 * Feedback-aware lexical reranking for the EastGenesis knowledge corpus.
 *
 * Pure, self-contained (zero imports) so it runs in an isolated `types: []` tsc
 * and never touches the core retrieval, the session manager, or the network.
 * Reimplements the exact lexical-rank algorithm used by
 * `knowledge-corpus.ts`'s `rerankSignal`, then layers a per-chunk **feedback
 * boost**: user signals (click / accept / skip) become multiplicative
 * adjustments to the base BM25 score, so feedback-relevant documents float to
 * the top and ignored / skipped ones sink. Relevant documents are promoted
 * without being dropped — the input hit set is always preserved, matching the
 * contract of `rerankQuery`.
 *
 * Stateless — every exported function is pure. No fs, no network, no core
 * access. This is an additive, dependency-free upgrade path over T1's static
 * reranker: it turns rule-based ranking into an online, feedback-driven one.
 *
 * DoD1 (feedback ranking): a clicked doc is promoted, a skipped doc demoted.
 * DoD2 (pure / zero-collision): pure functions; identical lexical math to
 * `rerankSignal` when the feedback boost is zero; no import of knowledge-corpus.
 */

/** Minimal chunk shape used by the reranker. Structural, not imported. */
export interface KnowledgeChunk { id: string; text: string }

/** Minimal retrieval-hit shape. Structural, not imported. */
export interface RetrievalHit { chunkId: string; score: number }

/** Per-chunk feedback boost keyed by chunkId. Additive factor applied to base. */
export type FeedbackMap = ReadonlyMap<string, number>

/** Options for feedback-aware reranking. */
export interface FeedbackRerankOptions {
  /** Lexical leverage applied on top of the base score. Default 1. */
  leverage?: number
  /** Per-chunk feedback boost keyed by chunkId (positive promote / negative demote). */
  feedback?: FeedbackMap
  /** Upper bound on the (1 + boost) factor. Default +Infinity. */
  feedbackCap?: number
}

function isWordChar(code: number): boolean {
  return (
    (code >= 0x41 && code <= 0x5a) ||
    (code >= 0x61 && code <= 0x7a) ||
    (code >= 0x30 && code <= 0x39)
  )
}

/** Tokenizer identical to knowledge-corpus.ts: CJK char bigram + word run. */
export function tokenize(text: string): string[] {
  const out: string[] = []
  let i = 0
  while (i < text.length) {
    const code = text.codePointAt(i)!
    const isCjk =
      (code >= 0x4e00 && code <= 0x9fff) ||
      (code >= 0x3400 && code <= 0x4dbf) ||
      (code >= 0xf900 && code <= 0xfaff) ||
      (code >= 0x3040 && code <= 0x30ff) ||
      (code >= 0xac00 && code <= 0xd7af)
    if (isCjk) {
      out.push('cjk-' + String.fromCodePoint(code).toLowerCase())
      i += 1
      continue
    }
    const wordStart = i
    while (i < text.length) {
      const c = text.codePointAt(i)!
      const cjk = c >= 0x4e00 && c <= 0x9fff
      if (!isWordChar(c) && !cjk) break
      if (cjk) break
      i += String.fromCodePoint(c).length
    }
    if (i > wordStart) out.push(text.slice(wordStart, i).toLowerCase())
    else i += 1
  }
  return out
}

function dedupe(values: string[]): string[] {
  return [...new Set(values)]
}

/**
 * Lexical relevance of a chunk against a query. Identical math to
 * `rerankSignal`'s `lexical` term: 0.5*coverage + 0.3*phraseRun + 0.2*exact.
 */
export function lexicalRelevance(query: string, text: string): number {
  const qTokens = dedupe(tokenize(query))
  if (qTokens.length === 0) return 0
  const qSet = new Set(qTokens)
  const cTokens = tokenize(text)
  let covered = 0
  for (const t of qSet) if (cTokens.includes(t)) covered += 1
  const coverage = covered / qSet.size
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
  const exactPhrase = norm(text).includes(norm(query))
  return 0.5 * coverage + 0.3 * phraseRun + 0.2 * (exactPhrase ? 1 : 0)
}

/**
 * Base lexical score, then apply a feedback boost to the base value.
 *
 * `multiplier = clamp(1 + feedback, 0, feedbackCap)` — a skip (feedback = -1)
 * zeroes the base without dropping the doc; a cap bounds how far a hot doc can
 * float. With feedback = 0 and feedbackCap = Infinity this reduces exactly to
 * `rerankSignal`'s formula, so the module is a drop-in feedback layer.
 */
export function rerankSignalWithFeedback(
  query: string,
  chunk: KnowledgeChunk | undefined,
  base = 0,
  leverage = 1,
  feedback = 0,
  feedbackCap = Infinity
): number {
  if (!chunk) return base
  const factor = 1 + lexicalRelevance(query, chunk.text) * leverage
  const boosted = Math.min(feedbackCap, Math.max(0, 1 + feedback))
  return Number((base * factor * boosted).toFixed(4))
}

/**
 * Re-score and re-rank hits with lexical relevance + per-chunk feedback.
 *
 * Preserves the input set and is stable (equal score keeps input order),
 * matching `rerankQuery`. Without any feedback entry the result equals a plain
 * lexical rerank.
 */
export function rerankQueryWithFeedback(
  query: string,
  chunks: KnowledgeChunk[],
  hits: RetrievalHit[],
  options?: FeedbackRerankOptions
): RetrievalHit[] {
  if (hits.length === 0) return []
  const leverage = options?.leverage ?? 1
  const feedback = options?.feedback ?? new Map<string, number>()
  const cap = options?.feedbackCap ?? Infinity
  const byId = new Map(chunks.map((c) => [c.id, c]))
  return hits
    .map((hit, idx) => ({
      hit,
      idx,
      score: rerankSignalWithFeedback(
        query,
        byId.get(hit.chunkId),
        hit.score,
        leverage,
        feedback.get(hit.chunkId) ?? 0,
        cap
      )
    }))
    .sort((a, b) => (b.score - a.score) || (a.idx - b.idx))
    .map((r) => ({ ...r.hit, score: r.score }))
}

/**
 * Accumulate feedback across rounds with exponential decay of the prior
 * signal. Every existing weight is scaled by `decay` (< 1 → forgets the past),
 * then the new signal is fully added. Round-tripping an empty update preserves
 * the (decayed) existing map; this keeps a repeatedly-accepted doc weighted
 * above a once-accepted one while allowing newer signals to overtake.
 */
export function accumulateFeedback(
  existing: FeedbackMap,
  next: ReadonlyMap<string, number>,
  decay = 0.5
): FeedbackMap {
  const out = new Map<string, number>()
  for (const [id, w] of existing) out.set(id, w * decay)
  for (const [id, w] of next) out.set(id, (out.get(id) ?? 0) + w)
  return out
}
