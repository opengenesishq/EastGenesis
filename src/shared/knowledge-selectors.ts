/** Precise, single-source locators that unordered lexical terms cannot express.
 * Ordinary counts, ranges, alternatives and questions checking a suggested
 * value still need the original evidence, even when the suggestion is wrong. */
type Kind = 'id' | 'date' | 'price' | 'page' | 'paragraph' | 'pageParagraph'
interface Span { start: number; end: number }

export interface KnowledgeSelector {
  kind: Kind
  key: string
}

export interface KnowledgeTextEdges {
  cutsTokenBefore?: boolean
  cutsTokenAfter?: boolean
}

const page = String.raw`(?:第\s*\d+\s*页|\bpage\s+\d+\b)`
const paragraph = String.raw`(?:第\s*\d+\s*段|\bparagraph\s+\d+\b)`
const locators: Record<Kind, RegExp> = {
  // Include suffixes as part of the identifier. A letter alone may be a
  // stopword in the lexical scorer, yet it distinguishes two inventory codes.
  id: /(?<![a-z0-9_-])[a-z][a-z0-9]*(?:[-_][a-z0-9]+|\.\d+)*/gi,
  date: /(?<![\d-])\d{4}-\d{2}-\d{2}(?![\d-])/g,
  price: /(?<![\d.,+-])\d+\.\d+\s*(?:美|欧|日|港|加|澳|新台)?元/g,
  page: new RegExp(page, 'gi'),
  paragraph: new RegExp(paragraph, 'gi'),
  pageParagraph: new RegExp(page + String.raw`\s*(?:[,，、]\s*)?` + paragraph, 'gi')
}

function keyFor(kind: Kind, text: string): string {
  if (kind === 'id') return text.toLowerCase()
  if (kind === 'date') return text
  if (kind === 'price') {
    const [, amount, unit] = /^(\d+\.\d+)\s*(\S+)$/u.exec(text)!
    let end = amount.length
    while (amount[end - 1] === '0') end--
    return amount.slice(0, end) + unit
  }
  return text.match(/\d+/g)!.join('/')
}

function* occurrences(text: string, kind: Kind) {
  for (const match of text.matchAll(locators[kind])) {
    if (kind === 'id' && !/\d/.test(match[0])) continue
    yield { start: match.index!, end: match.index! + match[0].length, key: keyFor(kind, match[0]) }
  }
}

export function knowledgeSelector(query: string): KnowledgeSelector | undefined {
  if (!/\d/.test(query)) return
  // A range, a comparison, or a request to correct a proposed fact may
  // legitimately need evidence from other values or from multiple sources.
  if (/(?:\b(?:between|compare|versus|vs|except|before|after|from|until|not)\b|[<>≤≥]|比较|对比|之前|之后|不含|以外|至\s*\d|是否|吗[？?。]?$)/iu.test(query) ||
      /^\s*(?:is|are|was|were|do|does|did|can|could|should|has|have)\b/i.test(query)) return
  const pair = query.search(locators.pageParagraph) >= 0
  const kinds: Kind[] = ['id', 'date', 'price']
  if (pair) kinds.push('pageParagraph')
  else kinds.push('page', 'paragraph')
  let selected: KnowledgeSelector | undefined
  for (const kind of kinds) {
    for (const { key } of occurrences(query, kind)) {
      if (selected) return
      selected = { kind, key }
    }
  }
  return selected
}

export function selectorLocations(
  text: string,
  selector: KnowledgeSelector,
  edges?: KnowledgeTextEdges
): Span[] {
  const found: Span[] = []
  for (const { start, end, key } of occurrences(text, selector.kind)) {
    if (key !== selector.key) continue
    if ((start === 0 && edges?.cutsTokenBefore) || (end === text.length && edges?.cutsTokenAfter)) continue
    found.push({ start, end })
  }
  return found
}

/** A chunk boundary inside a code must never manufacture a shorter code. */
export function cutsKnowledgeToken(text: string, offset: number): boolean {
  if (!offset || offset >= text.length) return false
  return /[a-z0-9_-]/i.test(text[offset - 1]) &&
    (/[a-z0-9_-]/i.test(text[offset]) || (text[offset] === '.' && /\d/.test(text[offset + 1] ?? '')))
}
