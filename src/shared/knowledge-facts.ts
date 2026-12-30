import { knowledgePassages, knowledgeTerms, type KnowledgePassage } from './knowledge-passages'
import type { KnowledgeSelector, KnowledgeTextEdges } from './knowledge-selectors'

type Kind = 'phone' | 'money' | 'date'
export interface KnowledgeFact {
  kind: Kind
  subject: string
  terms: string[]
}

// Only explicit requests for a single named attribute. Do not constrain
// proposed values, generic topic searches, alternatives or comparisons.
const requested: Record<Kind, RegExp> = {
  phone: /(?:联系电话|电话号码|手机号码?|电话|热线|\b(?:phone(?: number)?|telephone|hotline))$/iu,
  money: /(?:多少钱|金额|价格|费用|\b(?:cost|price|fee))$/iu,
  date: /(?:日期|\bdate)$/iu
}

export function knowledgeFact(query: string): KnowledgeFact | undefined {
  const text = query.trim().replace(/[？?。]+$/u, '').replace(/(?:是|为)?(?:多少|什么)$/u, '')
  if (/(?:多久|何时|什么时候|几天|怎样|如何|哪里|为何|为什么)|\b(?:how long|when|where|why|who)\b/iu.test(text)) return
  if (/[《》「」“”"'‘’与和、或及]|(?:比较|对比|是否|能否|可否)|\b(?:and|or|compare|versus|vs)\b/iu.test(text)) return
  for (const kind of Object.keys(requested) as Kind[]) {
    const match = requested[kind].exec(text)
    if (!match) continue
    const subject = text.slice(0, match.index).trim().replace(/的$/u, '').replace(/^(?:请问|请查一下|请查询|查询)/u, '')
    const terms = knowledgeTerms(subject)
    if (terms.length < 2 || !terms.some(t => !/^\d+$/.test(t))) return
    return { kind, subject, terms }
  }
}

const field: Record<Kind, RegExp> = {
  // Never treat an unrelated ID, date or postal code as a telephone number.
  phone: /(?:电话|热线|手机|座机|分机|专线|请拨打?|致电|\b(?:call|ext\.?|extension|phone|telephone|hotline))\s*(?:(?:号码|请拨打?|是|为|[:：])\s*){0,3}\+?\(?\d[\d ()-]{1,22}\d(?!\d)/iu,
  money: /(?<![\d.,])(?:(?:\d{1,3}(?:,\d{3}){1,5}|\d{1,18})(?:\.\d{1,8})?|[零〇一二三四五六七八九十百千万亿两]{1,24})\s*(?:万|亿)?(?:美|欧|日|港|加|澳|新台)?元|(?:人民币|[$€£¥￥]|\b(?:USD|CNY|GBP|EUR))\s*\d+(?:\.\d+)?|每(?:人|户|位|件|次)[零〇一二三四五六七八九十百千万亿两]+|免费|免收|无偿|\bfree\b/iu,
  date: /\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|(?:\d{4}\s*年\s*)?\d{1,2}\s*月\s*\d{1,2}\s*[日号]|[一二三四五六七八九十]{1,3}月[一二三四五六七八九十]{1,3}[日号]|\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+\d{1,2}\b/iu
}
const label: Record<Kind, RegExp> = {
  phone: /(?:电话|热线|手机|座机|分机|号码|专线|\b(?:phone|hotline|extension))/iu,
  money: /(?:费|金额|价格|收费标准|\b(?:fee|cost|price))/iu,
  date: /(?:日期|时间|日程|\bdate)/iu
}
const unavailable = /(?:暂不公开|尚未(?:公布|确定)|未公开|待定|未公布|不对外公开|\b(?:undisclosed|unavailable|not published))/iu
const continuation = /^(?:咨询热线|联系电话|电话|服务专线|请拨|咨询请拨|价格|金额|费用|标准为|日期|时间|phone|extension|cost|price|date)/iu
const numberLine = /^\+?\(?\d[\d ()-]{1,22}\d(?!\d)/u
const numberLabel = /(?:电话|热线|手机|分机|专线|号码|phone|extension)\s*[:：]?$/iu

/** A new person, branch or unit in the next clause cannot supply this one's
 * missing field. A field-only suffix may continue a preceding subject. */
function carriesSubject(clause: string, fact: KnowledgeFact, preceding: string): boolean {
  if (continuation.test(clause)) return true
  const start = label[fact.kind].exec(clause)?.index
  if (start !== undefined && start >= 2) {
    const prefix = clause.slice(0, start).trim().toLowerCase()
    if (prefix.length < fact.subject.length && fact.subject.toLowerCase().endsWith(prefix)) return true
  }
  // An abbreviated second subject can share an explicit prefix with the
  // previous clause. Do not infer a subject from an unrelated sibling name.
  const suffix = fact.subject.indexOf(clause.slice(0, 2))
  return suffix >= 2 && preceding.includes(fact.subject.slice(0, suffix))
}

function* fieldBlocks(text: string, fact: KnowledgeFact) {
  let cursor = 0
  let previous = ''
  let previousStart = 0
  for (const row of text.split(/(?<=[。！？；;?!])|\r?\n+|(?<=\.)\s+(?=[A-Z])/u)) {
    const line = row.trim()
    if (!line) continue
    const from = text.indexOf(line, cursor)
    const gap = text.slice(cursor, from)
    const canContinue = previous && !/[;；]$/u.test(previous) && !/\n\s*\n/u.test(gap)
    let preceding = canContinue ? previous : ''
    let precedingStart = previousStart
    previous = line
    previousStart = from
    cursor = from
    for (const piece of line.split(/(?<=，)|(?<=,)(?!\d)/u)) {
      const clause = piece.trim()
      if (!clause) continue
      const at = text.indexOf(clause, cursor)
      cursor = at + clause.length
      const linkedNumber = fact.kind === 'phone' && numberLabel.test(preceding) && numberLine.exec(clause)
      const value = linkedNumber || field[fact.kind].exec(clause) ||
        (label[fact.kind].test(clause) ? unavailable.exec(clause) : null)
      if (value && !(fact.kind === 'phone' && /\d{4}-\d{2}-\d{2}/u.test(value[0]))) {
        const start = linkedNumber || (preceding && carriesSubject(clause, fact, preceding)) ? precedingStart : at
        yield { start, end: cursor, offset: at + value.index, value: value[0] }
      }
      preceding = clause
      precedingStart = at
    }
  }
}

export function factPassages(
  text: string,
  fact: KnowledgeFact,
  length: number,
  limit: number,
  ellipsis: string,
  selector?: KnowledgeSelector,
  edges?: KnowledgeTextEdges
): KnowledgePassage[] {
  const { terms } = fact
  const results: KnowledgePassage[] = []
  for (const { start, end, offset, value } of fieldBlocks(text, fact)) {
    if (edges?.cutsTokenAfter && offset + value.length === text.length) continue
    // Require the exact complete value and its subject in the same contiguous
    // quote. Matching the remainder of a document or a clipped number is unsafe.
    const block = text.slice(start, end)
    const [hit] = knowledgePassages(block, terms, length, 1, ellipsis, selector, {
      cutsTokenBefore: start === 0 && edges?.cutsTokenBefore,
      cutsTokenAfter: end === text.length && edges?.cutsTokenAfter
    })
    if (!hit || hit.coverage !== terms.length || !hit.snippet.includes(value.replace(/\s+/g, ' '))) continue
    const first = Math.min(start + hit.first, offset)
    const last = Math.max(start + hit.last, offset + value.length)
    if (last - first > length) continue
    results.push({ ...hit, first, last,
      snippet: (start && !hit.snippet.startsWith(ellipsis) ? ellipsis : '') + hit.snippet +
        (end < text.length && !hit.snippet.endsWith(ellipsis) ? ellipsis : '') })
    if (results.length >= limit) break
  }
  return results
}
