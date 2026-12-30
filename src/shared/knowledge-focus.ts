import { knowledgeTerms, minimumCoverage, tokenize } from './knowledge-passages'

const modalQuestion = /是否(?:不允许|允许|禁止|不可以|可以|能)?|能否|可否|能不能|可不可以/u
const modalStatement = /不允许|允许|禁止|不可以|可以/u
const han = /\p{Script=Han}/gu

export interface KnowledgeFocus {
  terms: string[]
  parallel?: {
    clauses: string[][]
    nested: boolean
    original: string[]
  }
}

function parallelClauses(query: string, focus: string): KnowledgeFocus['parallel'] {
  const parts = /^([\p{Script=Han}、]+?)的([\p{Script=Han}\s]+)$/u.exec(focus)
  if (!parts || (parts[2].match(han)?.length ?? 0) < 2) return
  const subjects = parts[1].split(/[和与、]/u)
  if (subjects.length < 2 || subjects.length > 3 || subjects.some(subject => [...subject].length < 2)) return
  return {
    clauses: subjects.map(subject => knowledgeTerms(subject + ' ' + parts[2])),
    nested: subjects.some((name, i) => subjects.some((other, j) => i !== j && other.includes(name))),
    original: knowledgeTerms(query)
  }
}

/** A yes/no question asks for the policy on an action. A denial is just as
 * relevant as a confirmation for that same subject. In contrast, asking who
 * is prohibited still requires the prohibition itself in the evidence. */
export function knowledgeFocus(query: string): KnowledgeFocus | undefined {
  const text = query.trim().replace(/[?？。]+$/u, '')
  if (!text || /[《》「」“”"'‘’]/u.test(text)) return
  // Preserve the role in both clauses of a two-location question with a
  // repeated head noun. Do not treat the second location as a second role.
  const sites = /^(?:may|can)\s+(\w+)\s+at\s+(\w+\s+(\w+))\s+and\s+(\w+\s+\3)\s+(.+)$/iu.exec(text)
  if (sites && !/\b(?:and|or)\b/iu.test(sites[5])) {
    const [, role, first, , second, action] = sites
    return {
      terms: knowledgeTerms([role, first, second, action].join(' ')),
      parallel: {
        clauses: [first, second].map(site => knowledgeTerms([role, site, action].join(' '))),
        nested: false, original: knowledgeTerms(query)
      }
    }
  }
  if (/^who\s+/iu.test(text) && /\b(?:must not|may not|forbidden|prohibited)\b/iu.test(text)) {
    return { terms: knowledgeTerms(text.replace(/^who\s+/iu, '').replace(/\bat\b/giu, ' ')) }
  }
  const yesNo = text.endsWith('吗')
  const statement = yesNo ? text.slice(0, -1) : text
  const question = modalQuestion.exec(statement) ?? (yesNo ? modalStatement.exec(statement) : null)
  let focus: string
  if (question) {
    const subject = statement.slice(0, question.index)
    const action = statement.slice(question.index + question[0].length)
    if ((subject.match(han)?.length ?? 0) < 2 || (action.match(han)?.length ?? 0) < 2) return
    focus = subject + ' ' + action
  } else if (yesNo) {
    // A proposed number is not evidence. Keep the unit and the field being
    // verified, so a different value for the correct subject can answer.
    focus = statement.replace(/(?:是|为)\s*[+-]?\d+(?:\.\d+)?\s*(?=\p{Script=Han}{1,3}$)/u, ' ')
  } else {
    focus = statement.replace(/各?[是为]?(?:多少|什么|谁)$/u, '')
      .replace(/(允许|禁止)谁(?=\p{Script=Han})/u, '$1')
      .replace(/哪个(?=\p{Script=Han})/u, '')
  }
  if (focus === statement) return
  const terms = knowledgeTerms(focus)
  if (terms.length < 3) return
  return { terms, parallel: parallelClauses(query, focus) }
}

/**
 * Use complete quotations when available. Parallel subjects are tested
 * independently, otherwise a single document would have to address both.
 */
export function preferKnowledgeMatches<T>(
  rows: T[],
  focus: KnowledgeFocus | undefined,
  complete: (row: T) => boolean,
  quote: (row: T) => string
): T[] {
  if (focus?.parallel) {
    const { clauses, nested, original } = focus.parallel
    const indexed = rows.map(row => {
      const present = new Set(tokenize(quote(row)))
      return { row, present, covered: focus.terms.filter(token => present.has(token)) }
    })
    const keep = new Set<T>()
    for (const clause of clauses) {
      const full = indexed.filter(item => clause.every(token => item.present.has(token)))
      if (!full.length) continue
      // Only discard a strict subset of another complete witness. A short
      // place name can itself be one of the explicitly requested subjects.
      const best = full.reduce((a, b) => a.covered.length >= b.covered.length ? a : b)
      for (const item of full) {
        if (!nested && item.covered.length < best.covered.length &&
            item.covered.every(token => best.present.has(token))) continue
        keep.add(item.row)
      }
    }
    if (keep.size) return rows.filter(row => keep.has(row))
    // Without a complete clause do not admit a weaker partial quotation just
    // because the repeated question words were omitted for parallel subjects.
    const minimum = minimumCoverage(original)
    rows = indexed.filter(item => original.filter(token => item.present.has(token)).length >= minimum)
      .map(item => item.row)
  } else if (focus && rows.length > 1) {
    const focused = rows.filter(row => {
      const present = new Set(tokenize(quote(row)))
      return focus.terms.every(token => present.has(token))
    })
    if (focused.length) return focused
  }
  return rows.some(complete) ? rows.filter(complete) : rows
}
