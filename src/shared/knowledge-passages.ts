import { selectorLocations, type KnowledgeSelector, type KnowledgeTextEdges } from './knowledge-selectors'

/** Shared, deterministic lexical matching for session and project citations. */
interface TermMatch {
  token: string
  start: number
  end: number
  selectorStart?: number
}

export interface KnowledgePassage {
  snippet: string
  /** Number of distinct query terms in this quotation. */
  coverage: number
  /** Boundaries of the matching words in the original text, before whitespace folding. */
  first: number
  last: number
}

// Emit CJK characters individually, including supplementary Han. Keep other
// words whole, so identifiers and accents don't shift subsequent source offsets.
const cjk = String.raw`[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}ー]`
const tokenRuns = new RegExp(String.raw`(${cjk}+)|(?:(?!${cjk})[\p{L}\p{M}\p{N}])+`, 'gu')

/** Visit without keeping a second copy of the corpus as token arrays. */
export function forEachKnowledgeTerm(text: string, visit: (token: string, start: number, end: number) => void): void {
  const pattern = new RegExp(tokenRuns)
  for (let match = pattern.exec(text); match; match = pattern.exec(text)) {
    if (match[1]) {
      let offset = match.index
      for (const char of match[1]) {
        visit('cjk-' + char, offset, offset + char.length)
        offset += char.length
      }
    } else {
      visit(match[0].toLowerCase().normalize('NFC'), match.index, pattern.lastIndex)
    }
  }
}

export function tokenize(text: string): string[] {
  const tokens: string[] = []
  forEachKnowledgeTerm(text, token => tokens.push(token))
  return tokens
}

const questionWords = new Set([
  'a', 'an', 'the', 'is', 'are', 'was', 'were', 'of', 'for', 'and', 'or', 'what', 'which',
  'can', 'you', 'please', 'tell', 'me', 'about', 'does', 'do', 'how', 'cjk-的', 'cjk-吗', 'cjk-呢'
])

export function knowledgeTerms(query: string): string[] {
  const all = [...new Set(tokenize(query))]
  const terms = all.filter(token => !questionWords.has(token))
  return terms.length ? terms : all
}

/** A topic alone is insufficient when half or more of the request is missing. */
export function minimumCoverage(terms: readonly string[]): number {
  return Math.floor(terms.length / 2) + 1
}

// Sliding counts give a linear pass over all occurrences, including later dense
// matches when every query term has already appeared separately in the preamble.
function bestWindow(matches: TermMatch[], length: number, minimum: number, missing: Set<string>, constrained: boolean) {
  const counts = new Map<string, number>()
  let left = 0
  let fresh = 0
  let best: { first: number; last: number; coverage: number; fresh: number } | undefined
  // Once a selector has ended, the latest such span is always at least as
  // compact as an earlier one. Keep its full extent even for repeated tokens.
  let anchor = -Infinity
  for (const { token, end, selectorStart } of matches) {
    if (selectorStart !== undefined) anchor = selectorStart
    if (!counts.has(token) && missing.has(token)) fresh++
    counts.set(token, (counts.get(token) ?? 0) + 1)
    while (end - matches[left].start > length || counts.get(matches[left].token)! > 1) {
      const previous = matches[left++].token
      const next = counts.get(previous)! - 1
      if (next) counts.set(previous, next)
      else {
        counts.delete(previous)
        if (missing.has(previous)) fresh--
      }
    }
    if (!fresh || counts.size < minimum || (constrained && end - anchor > length)) continue
    const first = constrained ? Math.min(matches[left].start, anchor) : matches[left].start
    if (!best || fresh > best.fresh ||
      (fresh === best.fresh && (counts.size > best.coverage ||
        (counts.size === best.coverage && end - first < best.last - best.first)))) {
      best = { first, last: end, coverage: counts.size, fresh }
    }
  }
  return best
}

/**
 * Each result quotes one contiguous window. Further windows must independently
 * match the query and cover a term absent from the preceding quotations.
 */
export function knowledgePassages(
  text: string,
  terms: readonly string[],
  length: number,
  limit: number,
  ellipsis: string,
  selector?: KnowledgeSelector,
  edges?: KnowledgeTextEdges
): KnowledgePassage[] {
  const anchors = selector && selectorLocations(text, selector, edges)
  if (anchors && !anchors.length) return []
  const missing = new Set(terms)
  const minimum = minimumCoverage(terms)
  let matches: TermMatch[] = []
  forEachKnowledgeTerm(text, (token, start, end) => {
    if (missing.has(token) && end - start <= length) matches.push({ token, start, end })
  })
  // Mark the last lexical match in each exact locator. It may not cover the
  // entire suffix (for instance the article "A" may be part of a badge ID).
  if (anchors) {
    let next = 0
    for (const { start, end } of anchors) {
      while (next < matches.length && matches[next].end <= end) next++
      const last = matches[next - 1]
      if (!last || last.start < start || end - start > length) continue
      last.selectorStart = start
      last.end = end
    }
  }
  const passages: KnowledgePassage[] = []
  while (missing.size && matches.length >= minimum && passages.length < limit) {
    const best = bestWindow(matches, length, minimum, missing, Boolean(selector))
    if (!best) break
    const { first, last, coverage } = best
    // Leave more room after the terms for the answer, keeping the entire match.
    const before = Math.floor((length - (last - first)) / 3)
    let start = Math.max(0, Math.min(text.length - length, first - before))
    let end = Math.min(text.length, start + length)
    if (/[\uDC00-\uDFFF]/.test(text[start])) start++
    if (/[\uD800-\uDBFF]/.test(text[end - 1])) end--
    const quote = text.slice(start, end).replace(/\s+/g, ' ').trim()
    passages.push({
      snippet: (start ? ellipsis : '') + quote + (end < text.length ? ellipsis : ''),
      first, last, coverage
    })
    if (coverage === terms.length || passages.length >= limit) break
    matches = matches.filter(match => {
      if (match.end <= start || match.start >= end) return true
      if (match.start >= start && match.end <= end) missing.delete(match.token)
      return false
    })
  }
  return passages
}
