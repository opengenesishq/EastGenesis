import type { ChatMessage } from '../openAiEngineTypes'
import type { TranscriptEntry } from '../../shared/types'
import { quoteLines, sourceSentences } from './context-source-quotes'
import { rejectedDraftSequences } from '../conversation-ledger-replay'
import { verifyConversationLedgerEntries } from '../transcript'

/** A final literal acknowledgment request only. Never promote arbitrary words
 * to the system role or replace the assistant's actual streamed answer. */
export function receiptFormatReminder(request: string): string | undefined {
  const word = /(?:^|[。！？\n])\s*(?:请|先|请先)?(?:只|仅)回复(收到|好的|明白)(?:[，,]\s*不(?:使用|调用|用)工具)?[。！!]?\s*$/u.exec(request)?.[1]
  if (!word || /^[ \t]*>/m.test(request) || /\x60\x60\x60|~~~/u.test(request)) return
  return '用户本轮仅要求确认收悉。只输出以下确认词，不加标点，不重述或分析资料，不生成清单。\n'+word
}

/** Only named fields explicitly requested as identifiers, never narrative,
 * nested schemas, fields asking for labels, tool arguments or arbitrary JSON. */
export function requestedIds(request: string): Set<string> {
  const names = new Set<string>()
  if (!/\bJSON\b/i.test(request) || /原样|原封不动|原文照录|保留.{0,8}(?:标签|前缀|名称)|\b(?:verbatim|unchanged|preserve|include (?:the )?label)\b/i.test(request)) return names
  for (const part of request.split(/[,，；;。.!?！\n]/)) {
    const name = /^\s*["'\x60]?([a-zA-Z][\w-]{0,48})["'\x60]?\s*(?:填(?:写)?|为|是|[:：]|\s+(?:is|for)\s+).{0,45}(?:编号|标识符|\b(?:ID|identifier))\s*$/i.exec(part)?.[1]
    if (name && !/名称|说明|或者|和|以及|\b(?:and|or|description|label|name)\b/i.test(part)) names.add(name)
  }
  return names
}

// Limit calendar enums to fixed English field names and calendar terms.
// Arbitrary text in parentheses must never enter the system role. Numbered
// alternatives and phrases such as "in days" have a different meaning.
const timeWord = /^(?:(?:next|last|this) )?(?:today|yesterday|tomorrow|tonight|(?:the )?day (?:before yesterday|after tomorrow)|(?:mon|tues|wednes|thurs|fri|satur|sun)day|morning|afternoon|evening|week|month|year)$/i
function calendarEnum(request: string): string | undefined {
  if (/\b(?:count|number|index|offset) of days\b|\bin days\b/i.test(request)) return
  const fields = [...request.matchAll(/(?:^|[,;.]\s*)(day|date|weekday|time|deadline|dueDate|due_date)\s+(?:for|is)\s+[^,;.()\n]{1,92}\(([^()\n]{3,100})\)/gi)]
  if (fields.length !== 1) return
  const [, name, words] = fields[0]
  const options = words.split(/ or /i)
  if (options.length < 2 || options.length > 4 || !options.every(word=>timeWord.test(word))) return
  return 'Required JSON property schema: '+JSON.stringify({[name]:{type:'string',enum:options}})
}

// The literal key may refer to a person, but an explicitly requested unit
// is only one part of a person's full description. Restrict system text to a
// closed vocabulary; never quote the user's records or a suggested answer.
function unitSchema(request: string): string | undefined {
  const fields = [...request.matchAll(/(?:^|[,;.]|\n)\s*(?:use |set )?(owner|assignee|contact|department|division|team|unit)\s+(?:for|is)\s+(?:the )?(?:current )?(?:(?:owner|assignee|contact|manager|lead)['’]s )?(department|division|team|unit)(?: name)?(?: only)?\s*(?=$|[,;.\n])/gi)]
  if (fields.length !== 1) return
  const [, key, unit] = fields[0]
  return 'Required JSON property schema: '+JSON.stringify({[key]:{
    type:'string', description:'The '+unit+' name alone. Exclude personal names, titles and prepositions. In the phrase "person in unit", extract only what follows "in".'
  }})
}

/** Keep format instructions separate from evidence. No free-form text or
 * value from an earlier turn is inserted into the system role. These reminders
 * constrain the response schema; they never change a generated answer. */
export function fieldFormatReminder(request: string): string {
  const lines = [
    '严格遵守本轮 JSON 字段类型。只填本轮要求的字段，不在单值字段中复述整表、整段记录或无关明细。编号字段只填原文中的完整编号，保留编号本身的前缀，不附加物品名称。ID fields contain the exact code alone. Verify each ID against the latest original quote for its status. Do not substitute a pending item for a completed one. Ignore older output formats.'
  ]
  // For opposite statuses, point the model back to the original text.
  if (/已办结|已完成|已核对|已验收/.test(request) && /重开|重新打开|待核对|待处理|未完成/.test(request)) {
    lines.push('对每个编号分别核对按时间排列的原文。以最近一次明确状态为准。重新打开的事项在再次核实前仍待处理。陈旧摘要及先前的办结记录不能覆盖更新。')
  }
  if (/(?:^|[,，。；;\n])\s*[\w-]{1,48}\s*填(?:写)?(?:本轮|当前|最新)?(?:的)?(?:交付物|成果|文档|文件)(?:的)?名称\s*(?:$|[,，。；;\n])/u.test(request)) {
    lines.push('只要求名称的字段照录本轮有效要求中的名称，保留原有限定词，不追加用途、动作或说明。')
  }
  if (/\b(?:for|is) (?:the |a )?[\w -]{1,40} (?:ID|identifier)\b/i.test(request)) {
    lines.push('Read the numbered original user quotes in sequence. A generated summary can be stale. For each record use its last explicit correction, even when the summary disagrees. A reopened record is outstanding. Follow the current field descriptions, not the literal key names.')
    if (/\b(?:department|division|team|unit)\b/i.test(request)) {
      lines.push('Distinct people may share a name. In a handoff "A takes over from B", A is current and B is former. Resolve the person and unit together, then return just the unit when asked for a department, division or team.')
      const format = unitSchema(request)
      if (format) lines.push(format)
    }
    if (/\([^()\n]{1,100} or [^()\n]{1,100}\)/i.test(request)) {
      lines.push('Parenthesized wording alternatives are literal strings. Copy the matching phrase exactly from the given alternatives, including articles. Keep relative dates in words. Never convert a phrase to a day count, choice index or calendar date.')
      const format = calendarEnum(request)
      if (format) lines.push(format)
    }
  }
  return lines.join('\n')
}

export function flatJsonObject(raw: string): Record<string, unknown> | undefined {
  if (raw.length > 16384 || !raw.trim().startsWith('{')) return
  let object: unknown
  try { object = JSON.parse(raw) } catch { return }
  if (!object || Array.isArray(object) || typeof object !== 'object' ||
      Object.values(object).some(value => value !== null && typeof value === 'object')) return
  const keys = Object.keys(object)
  // Do not let escaped aliases, e.g. "\u0061" and "a", collapse into
  // one JSON key. Escapes in prose values are allowed and never rewritten.
  const pairs = [...raw.matchAll(/"((?:[^"\\]|\\.)*)"\s*:/g)]
  if (pairs.length !== keys.length || pairs.some(pair => !keys.includes(pair[1])) ||
    new Set(pairs.map(pair => pair[1])).size !== pairs.length) return
  return object as Record<string, unknown>
}

/** Example: when the user asked for the ID alone, a reply that joins a
 * Chinese label to a code can be split only where the quoted original has
 * a real space. Never synthesize a missing identifier or change any digits.
 * Preserve all unrelated JSON bytes and refuse ambiguous or nested input. */
export function formatQuotedIds(raw: string, names: Set<string>, history: ChatMessage[], entries: TranscriptEntry[]): string {
  if (!names.size) return raw
  const object = flatJsonObject(raw)
  if (!object) return raw
  const visible = new Set(quoteLines(history))
  if (!visible.size) return raw
  const available = new Set([...visible].map(line => /^\{"seq":(\d+),/.exec(line)?.[1]).filter(Boolean))
  const seen = verifyConversationLedgerEntries(entries)
  if (!seen.valid || seen.mode !== 'sealed') return raw
  const rejected = rejectedDraftSequences(entries)
  const phrases: Array<{ label: string; code: string }> = []
  const boundary = entries.findLastIndex(item => item.event.kind === 'checkpoint-restore')
  for (const { seq, event, digest } of entries.slice(boundary + 1)) {
    if (!digest || event.kind !== 'user-message' || event.localOnly || rejected.has(seq)) continue
    const rows = sourceSentences(event.text)
    // A correction outside the quoted history can only disable formatting.
    // Do not restore a withdrawn identifier or infer its replacement.
    if (rows.some(row => row.topics.includes('revoked') || row.topics.includes('reinstated'))) {
      phrases.length = 0
      continue
    }
    if (!available.has(String(seq))) continue
    if (!visible.has(JSON.stringify({ seq, messageId: event.messageId, quotes: rows.map(row => row.text) }))) continue
    for (const { text, topics, citationOnly } of rows) {
      if (citationOnly || topics.some(name => ['dispute','revoked','reinstated'].includes(name))) continue
      for (const match of text.matchAll(/([\p{Script=Han}]{1,32})[ \t]+([A-Za-z]{1,12}[-_][A-Za-z0-9_-]{1,36})(?=$|[\s，。！？、；,;!?]|\.(?:\s|$))/gu)) {
        phrases.push({ label: match[1], code: match[2] })
      }
    }
  }
  return raw.replace(/("([A-Za-z][\w-]{0,48})"\s*:\s*)"([\p{Script=Han}]{1,16}) *([A-Za-z]{1,12}[-_][A-Za-z0-9_-]{1,36})"/gu,
    (match: string, prefix: string, key: string, label: string, code: string) => {
      if (!names.has(key) || !Object.hasOwn(object as object, key)) return match
      const original = (object as Record<string, unknown>)[key]
      if (typeof original !== 'string' || original.replace(/ /g,'') !== label + code) return match
      const withLabel = phrases.filter(phrase => phrase.label.endsWith(label))
      if (!withLabel.length || withLabel.some(phrase => phrase.code !== code) ||
          phrases.some(phrase => phrase.code === code && !phrase.label.endsWith(label))) return match
      return prefix + JSON.stringify(code)
    })
}
