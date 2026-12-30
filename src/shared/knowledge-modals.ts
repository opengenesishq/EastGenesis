/** The polarity only decides whether to retain both adjacent source clauses.
 * No permission decision or paraphrase is made from this lexical analysis. */
const chineseModal = /不?(?:允许|可以|准许)|禁止|不得|不(?:能|可|准|许)|获准|必须|须/u
const englishModal = /\b(?:(?:is|are)\s+(?:not\s+)?(?:permitted|allowed|forbidden)\s+to|(?:must|may|can|could)(?:\s+not)?|cannot|not)\b/iu
const chineseJoint = /(并且|但是|而且|和|或|并|但|而)/u
const englishJoint = /(\b(?:and|or|but|while)\b)/iu
const chineseLead = /^(?:也|还|亦|但是|但|另外|同时|并|且|仍)+/u
const englishLead = /^(?:(?:and|but|yet|also|they|then|still)\s+)+/iu

function modal(chinese: boolean, text: string) {
  return (chinese ? chineseModal : englishModal).exec(text)
}

function lead(chinese: boolean, text: string) {
  return (chinese ? chineseLead : englishLead).exec(text)?.[0] ?? ''
}

export function resumesPolicy(chinese: boolean, text: string, joined: boolean): boolean {
  const prefix = lead(chinese, text)
  if (!prefix && !joined) return false
  const rest = text.slice(prefix.length)
  return modal(chinese, rest)?.index === 0 || (chinese && !!prefix && /^(?:可|能)/u.test(rest))
}

/** Split a joined clause only after a declaration and before a new explicit
 * subject with its own modal. A list of subjects or actions stays together. */
export function* policyRows(rows: string[], chinese: boolean): Generator<string> {
  const joint = chinese ? chineseJoint : englishJoint
  for (const row of rows) {
    if (!joint.test(row)) {
      yield row
      continue
    }
    const parts = row.split(joint)
    let first = 0
    let declared = false
    for (let i = 0; i < parts.length; i += 2) {
      const part = parts[i].trim()
      const statement = modal(chinese, part)
      if (!statement) continue
      if (declared && statement.index > lead(chinese, part).length) {
        yield parts.slice(first, i - 1).join('')
        first = i
      }
      declared = true
    }
    yield parts.slice(first).join('')
  }
}

function normalizeAction(text: string, alternatives: RegExp[]): string {
  let action = text.replace(/[。；;，,.!?！？]+$/u, '').trim().toLowerCase().replace(/\s+/gu, ' ')
  for (const [index, pattern] of alternatives.entries()) action = action.replace(pattern, '\0' + index)
  return action
}

// To answer an unrestricted question, keep a time-limited exception alongside
// the general statement. Never strip these words from the displayed quotation
// or the question. A more specific object or destination stays distinct.
function withoutTimeBound(chinese: boolean, key: string): string {
  if (!chinese) return key.split(/ (?:before|after|during|until|for more than) /u, 1)[0]
  return key.replace(/^在[\p{Script=Han}\d]{1,16}?(?:期间|前|后|时)/u, '')
    .split(/(?:超过|多于|长达)(?=[一二三四五六七八九十半\d])/u, 1)[0]
}

function policyActions(chinese: boolean, text: string, alternatives: RegExp[]) {
  const initial = modal(chinese, text)
  if (!initial) return []
  const parts = text.slice(initial.index).split(chinese ? chineseJoint : englishJoint)
  let negative = false
  const actions = []
  for (let i = 0; i < parts.length; i += 2) {
    const part = parts[i].trim()
    const declaration = modal(chinese, part)
    let action = part
    if (declaration && declaration.index === lead(chinese, part).length) {
      const token = declaration[0]
      negative = chinese
        ? /^(?:不|禁止)/u.test(token)
        : /\b(?:cannot|not)\b/iu.test(token) !== /\bforbidden\b/iu.test(token)
      action = part.slice(declaration.index + token.length)
    }
    const key = normalizeAction(action, alternatives)
    if (key) actions.push({ key, negative, unbounded: withoutTimeBound(chinese, key) })
  }
  return actions
}

export function reversesAction(
  chinese: boolean,
  request: string,
  alternatives: RegExp[],
  previous: string,
  line: string
): boolean {
  const first = policyActions(chinese, previous, alternatives)
  const second = policyActions(chinese, line, alternatives)
  if (!first.length || !second.length) return false
  if (first.length === 1 && second.length === 1 && first[0].key === second[0].key) {
    return first[0].negative !== second[0].negative
  }
  const target = normalizeAction(request, alternatives)
  const relevant = (key: string) => {
    // A policy on another coordinated action cannot reverse this one. English
    // direct questions still contain the subject before the requested action.
    return chinese ? target === key : target.endsWith(' ' + key)
  }
  return first.some(a => relevant(a.unbounded) &&
    second.some(b => a.unbounded === b.unbounded && a.negative !== b.negative))
}
