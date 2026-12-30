import { knowledgePassages, knowledgeTerms, type KnowledgePassage } from './knowledge-passages'
import type { KnowledgeSelector, KnowledgeTextEdges } from './knowledge-selectors'

/** These alternatives supply search terms only. Neither a permission nor a
 * prohibition can be inferred from the vocabulary: always quote the source. */
const child = /儿童|小朋友|小孩|孩童|孩子/u
const alone = /单独|独自|(?:必须|须|只能)[\p{Script=Han}]{1,8}?(?:陪同|一起|同行)/u
const actions = [
  alone, /进餐|用餐|就餐|吃饭/u, /寄存|暂存|暂放/u, /推迟|延后/u, /启程|出发/u,
  /预订|预约/u, /取消|撤回|撤销/u
]
const englishActions = [/\b(?:carry|carrying|bring|bringing)\b/iu, /\b(?:inside|into)\b/iu]
const question = /是否(?:不允许|允许|禁止|不可以|可以|获准|能)?|能否|可否|能不能|可不可以/u
const modal = /不允许|允许|禁止|不可以|可以/u
const han = /\p{Script=Han}/gu

interface Relation {
  terms: string[]
  alternatives: RegExp[]
  inheritedSubject?: string
  actor?: string
  requiredWord?: string
}

function compact(text: string): string {
  return text.replace(/[的\s。:：#]/gu, '').toLowerCase()
}

function extractTerms(text: string, patterns: RegExp[], alternatives: RegExp[]): string {
  for (const pattern of patterns) {
    if (!pattern.test(text)) continue
    text = text.replace(pattern, ' ')
    alternatives.push(pattern)
  }
  return text
}

function chinesePermission(text: string): Relation | undefined {
  if (/[与和、或及]|(?:哪些|谁|哪位|什么|几时|如何|怎么)/u.test(text)) return
  const yesNo = text.endsWith('吗')
  const statement = yesNo ? text.slice(0, -1) : text
  const delimiter = question.exec(statement) ?? (yesNo ? modal.exec(statement) : null)
  if (!delimiter) return
  let subject = statement.slice(0, delimiter.index).trim()
  const action = statement.slice(delimiter.index + delimiter[0].length).trim()
  if (/^(?:我|你|他们|她们|是否|请问|如果)/u.test(subject) ||
      (subject.match(han)?.length ?? 0) < 3 || (action.match(han)?.length ?? 0) < 2) return
  const alternatives: RegExp[] = []
  // Only treat a role at the end of a subject as interchangeable. A matching
  // word inside a proper name (e.g. a hospital) is part of that name.
  let inheritedSubject: string | undefined
  const role = child.exec(subject)
  if (role && role.index + role[0].length === subject.length) {
    subject = subject.slice(0, role.index).replace(/的$/u, '')
    inheritedSubject = subject
    alternatives.push(child)
  }
  const remaining = extractTerms(action, actions, alternatives)
  const terms = knowledgeTerms(subject + ' ' + remaining)
  if (terms.length < 3) return
  return { terms, alternatives, inheritedSubject, actor: compact(subject) }
}

function englishPermission(text: string): Relation | undefined {
  if (/\b(?:and|or|if|unless|i|you|we|they|my|please)\b/iu.test(text)) return
  const request = /^(?:may|can|could)\s+(.+)$/iu.exec(text)
  const passive = /^(?:is|are)\s+(.+?)\s+(?:allowed|permitted|forbidden|prohibited)\s+(?:to|from)\s+(.+)$/iu.exec(text)
  if (!request && !passive) return
  const clause = request ? request[1] : passive![1] + ' ' + passive![2]
  const alternatives: RegExp[] = []
  const terms = knowledgeTerms(extractTerms(clause, englishActions, alternatives))
  if (terms.length < 4) return
  return { terms, alternatives, requiredWord: terms.find(term => /^[a-z]{3,}$/u.test(term)) }
}

export function knowledgeRelation(query: string): Relation | undefined {
  const text = query.trim().replace(/[?？。]+$/u, '')
  if (!text || /[《》「」“”"'‘’；;，,]/u.test(text)) return
  return /\p{Script=Han}/u.test(text) ? chinesePermission(text) : englishPermission(text)
}

const separator = /(?<=[。！？；;?!，])|(?<=,)(?!\d)|[\r\n]+|(?<=\.)\s+/u
const chineseResume = /^(?:也|还|亦|但|另外|同时|并且|但是|且|仍)(?:允许|禁止|不可|不能|不得|获准|可|能|须)/u
const englishResume = /^(?:and|but|yet|also|they)\s+(?:may|can|cannot|must|could|not|are\s+(?:not\s+)?(?:permitted|allowed|forbidden))\b/iu
const condition = /^(?:(?:但|且)?(?:最迟|最早|仅限|前提是|条件是|不得超过|不超过|至多|至少|除非|每(?:人|次|天|日)限)|(?:but\s+)?(?:only\s+(?:if|until|after|before|when|with)|provided\s+that|unless|no\s+(?:later|earlier|more)\s+than)\b)/iu

function statedAction(relation: Relation, line: string) {
  const declaration = relation.actor
    ? /(?:允许|禁止|获准|不得|不可|不能|可以|必须|须)(.+)$/u.exec(line)
    : /\b(?:(?:must|may|can|could)(?:\s+not)?|cannot|not)\s+(.+)$/iu.exec(line)
  if (!declaration) return
  const negative = /(?:禁止|不得|不可|不能|\b(?:cannot|not)\b)/iu.test(declaration[0])
  let action = declaration[1].replace(/[。；;，,.!?！？]+$/u, '').trim().toLowerCase()
  // Use the same action vocabulary as the question but keep objects and
  // directions intact. The quote itself always uses the untouched source.
  for (const [index, pattern] of relation.alternatives.entries()) action = action.replace(pattern, '\0' + index)
  return { action, negative }
}

function reversesAction(relation: Relation, previous: string, line: string): boolean {
  const first = statedAction(relation, previous)
  const second = statedAction(relation, line)
  return Boolean(first?.action && first.action === second?.action && first.negative !== second.negative)
}

/** Join at most one adjacent clause. A permission attached to a second
 * explicit subject must not complete the requested subject's earlier clause. */
function continuesRecord(relation: Relation, previous: string, line: string, gap: string): boolean {
  if (!previous || /[；;]$/u.test(previous) || /\n[ \t]*\n/u.test(gap.replace(/\r\n?/gu, '\n'))) return false
  const wrapped = /[\r\n]/u.test(gap) && !/[。！？?!.]$/u.test(previous)
  if (relation.actor) {
    const actor = relation.actor
    const heading = previous.length <= actor.length * 2 && compact(previous)
    if (heading && heading.length >= 2 && heading.length < actor.length &&
        actor.startsWith(heading) && compact(line).startsWith(actor.slice(heading.length))) return true
    if (relation.inheritedSubject && previous.includes(relation.inheritedSubject) && child.exec(line)?.index === 0) return true
    if (chineseResume.test(line)) return true
    if ((wrapped || /[，,]$/u.test(previous)) &&
        /^(?:允许|禁止|获准|不得|不可|不能|可以|必须|须)/u.test(line)) return true
    return wrapped && /(?:允许|禁止|获准|不得|不可|不能|可以|必须|须)$/u.test(previous)
  }
  if (/\b(?:Dr|Mr|Mrs|Ms|Prof|(?:[A-Z]\.)+[A-Z])\.$/u.test(previous)) return true
  if (englishResume.test(line)) {
    if (/^they\b/iu.test(line) && /\b(?:from|with|and|or|among)\b/iu.test(previous)) return false
    return true
  }
  if (wrapped && (/^(?:may|must|can|cannot|could)\b/iu.test(line) ||
      /\b(?:may|must|can|cannot|could|not)$/iu.test(previous))) return true
  // A comma-separated list of objects may share a single governing verb.
  return previous.endsWith(',') && /^(?:(?:and|or)\s+)?[a-z-]+[,\.]$/iu.test(line)
}

/** Keep the actor and requested action in one contiguous record. */
export function relationPassages(
  text: string,
  relation: Relation,
  length: number,
  limit: number,
  ellipsis: string,
  selector?: KnowledgeSelector,
  edges?: KnowledgeTextEdges
): KnowledgePassage[] {
  const results: KnowledgePassage[] = []
  let cursor = 0
  let previous = ''
  let previousStart = 0
  for (const row of text.split(separator)) {
    const line = row.trim()
    if (!line) continue
    const from = text.indexOf(line, cursor)
    const end = from + line.length
    const actor = relation.actor
    const gap = text.slice(cursor, from)
    const qualifies = /[，,]$/u.test(previous) && !/[\r\n]/u.test(gap) && condition.test(line)
    const carry = qualifies || continuesRecord(relation, previous, line, gap)
    const start = carry ? previousStart : from
    cursor = end
    previous = line
    previousStart = from
    // An explicit condition or the opposite policy on the very same action
    // changes the answer. Preserve the contiguous text within the quote cap,
    // even when only one result was requested.
    const prior = results.at(-1)
    if (carry && prior && prior.first >= start && prior.last <= from && end - start <= length &&
        (qualifies || reversesAction(relation, text.slice(start, from).trim(), line))) {
      prior.last = end
      prior.snippet = (start ? ellipsis : '') + text.slice(start, end).replace(/\s+/g, ' ').trim() +
        (end < text.length ? ellipsis : '')
      continue
    }
    if (results.length >= limit) break
    // Cheap necessary conditions avoid tokenizing every line of a repetitive
    // manual. The exact actor and all action terms are still checked below.
    const record = carry ? text.slice(start, end) : line
    if (actor && !compact(record).includes(actor)) continue
    if (relation.requiredWord && !record.toLowerCase().includes(relation.requiredWord)) continue
    const surface: string[] = []
    for (const pattern of relation.alternatives) {
      const word = pattern.exec(record)?.[0]
      if (word) surface.push(word)
    }
    if (surface.length !== relation.alternatives.length) continue
    const required = surface.length ? [...new Set([...relation.terms, ...knowledgeTerms(surface.join(' '))])] : relation.terms
    const [hit] = knowledgePassages(record, required, length, 1, ellipsis, selector, {
      cutsTokenBefore: start === 0 && edges?.cutsTokenBefore,
      cutsTokenAfter: end === text.length && edges?.cutsTokenAfter
    })
    if (!hit || hit.coverage !== required.length || (relation.actor && !compact(hit.snippet).includes(relation.actor)) ||
        !relation.alternatives.every(pattern => pattern.test(hit.snippet))) continue
    // A continuation that adds no matching words would just duplicate the
    // previous quotation and could include details about a different action.
    if (carry && start + hit.last <= from) continue
    results.push({
      first: start + hit.first,
      last: start + hit.last,
      coverage: relation.terms.length,
      snippet: (start && !hit.snippet.startsWith(ellipsis) ? ellipsis : '') + hit.snippet +
        (end < text.length && !hit.snippet.endsWith(ellipsis) ? ellipsis : '')
    })
  }
  return results
}
