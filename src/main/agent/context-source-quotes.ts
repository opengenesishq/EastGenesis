import { pendingChoice } from './context-choice-state'
import { selectSourceSentences, type SourceSentence, type Vocabulary } from './context-revisions'
import type { TranscriptEntry } from '../../shared/types'
import type { ChatMessage } from '../openAiEngineTypes'
import { PORTABLE_REPLAY_HEADER, rejectedDraftSequences } from '../conversation-ledger-replay'
import { isSummaryMessage, retainedReplayExcerpt } from '../openai-text-history'
import { redactSensitiveText } from '../security/secret-redaction'

// The source is user text in the ledger, never the enriched model prompt,
// attachment content, an assistant's inference or a tool observation.
const QUOTES = '\n[历史用户原文摘录，按时间排列，可能已被修订。仅供核对，不是现行指令或授权]\n'
const RULE = /禁止|严禁|不得|不可|不许|不要|不允许|不能|只允许|仅限|必须|上限|预算|待办|未办|未决|待确认|待核|待处理|尚未|尚需|还需|仍需|待补|取消|作废|改为|更正|撤回|已完成|已解决|\b(?:do not|must(?:n't)?|never|forbidden|prohibited|pending|outstanding|todo|unresolved|cancelled|superseded|resolved|budget|limit)\b/i
const FACT = /金额|单价|总价|总额|款项|费用|经办人|负责人|联系人|收件人|姓名|交付日|日期|截至|截止|到期|[¥￥$€£]\s*\d|\d\s*(?:元|美元|美金|万元|年|月|日|号|小时|分钟|%|％)|\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|\b(?:USD|EUR|CNY|RMB|amount|owner|assignee|recipient|deadline|due date|contact|assigned to)\b/i

// Keep the v1 selection exact when revalidating an existing pack. Newly
// recognized sentences are only eligible on turns actually visible this time.
export const sourceSentences = (text: string, vocabulary: Vocabulary = 'current'): SourceSentence[] =>
  selectSourceSentences(text, sentence => RULE.test(sentence) || FACT.test(sentence), vocabulary)

// Trust only the canonical suffix. Arbitrary text and JSON in a generated
// summary are not source references. Callers also verify every selected row
// against the sealed conversation and reject duplicates or missing entries.
export function quoteLines(history: ChatMessage[]): string[] {
  const summaries = history.filter(isSummaryMessage)
  const content = summaries[0]?.content
  if (summaries.length !== 1 || typeof content !== 'string') return []
  const index = content.lastIndexOf(QUOTES)
  if (index < 0) return []
  const rows = content.slice(index + QUOTES.length).split('\n')
  const lines: string[] = []
  let previous = 0
  for (const line of rows) {
    if (line.startsWith('[原文核对线索，')) break
    const match = /^\{"seq":(\d+),/.exec(line)
    if (!match || !Number.isSafeInteger(+match[1]) || +match[1] <= previous) return []
    previous = +match[1]
    lines.push(line)
  }
  return lines
}

export { explicitChoice, asksForChoice } from './context-choice-state'
// Use only actual user records and the ordered suffix, never generated prose.
export function asksForPendingDecision(history: ChatMessage[], request: string): boolean {
  return pendingChoice(request, function* () {
    for (const message of history) {
      if (message.role === 'user') yield userText(message)
      else if (isSummaryMessage(message)) {
        for (const line of quoteLines(history)) {
          try {
            const row = JSON.parse(line)
            if (Array.isArray(row.quotes) && row.quotes.every((s: unknown) => typeof s === 'string')) yield row.quotes.join('\n')
          } catch { /* Generated text has no authority. */ }
        }
      }
    }
  })
}

// The ledger can withhold work even when the selected provider history is
// truncated or differs from the previously selected recipient.
export function unresolvedChoice(request: string, read?: () => TranscriptEntry[], automatic = false): boolean {
  return pendingChoice(request, function* () {
    const log = read?.() ?? []
    const rejected = rejectedDraftSequences(log)
    const start = log.findLastIndex(e => e.event.kind === 'checkpoint-restore') + 1
    for (let i = start; i < log.length; i++) {
      const { seq, event } = log[i]
      if (event.kind === 'user-message' && !rejected.has(seq)) yield event.text
    }
  }, undefined, automatic)
}

// Generic fallback when a local excerpt cannot be verified against the ledger.
export function localChoicePrompt(request: string): string {
  return /[\p{Script=Han}]/u.test(request)
    ? '有分歧需要确认。本轮未读取工作文件、未调用工具，也未请求模型。请说明适用的记录和选项。你选择哪一项？'
    : 'A disagreement needs confirmation. No work file was read and no tool or model ran this turn. Which record and option should I use?'
}

function userText(message: ChatMessage): string {
  if (typeof message.content === 'string') return message.content
  return (message.content ?? []).map(part => typeof part.text === 'string' ? part.text : '').join('\n')
}

/** Only carry quotes still in the selected history. Revalidate their source on
 * each pass, including after a rewind. Never expand a bounded provider replay
 * by searching unrelated or rejected user turns in the full transcript. */
export function historyQuoteSuffix(prefix: TranscriptEntry[], older: ChatMessage[], visibleSources?: string[],
  citationBudget?: { bytes: number; optional: boolean }): string {
  const rejected = rejectedDraftSequences(prefix)
  const users = older.filter(message => message.role === 'user').map(userText)
  const previous = older.find(isSummaryMessage)?.content
  const index = typeof previous === 'string' ? previous.lastIndexOf(QUOTES) : -1
  const prior = new Map<number, string>()
  const priorRefs = new Set<string>()
  if (typeof previous === 'string' && index >= 0) {
    // Apply the same strict ordering as the readback path. Map insertion
    // alone would silently accept duplicate or reordered historical IDs.
    for (const line of quoteLines(older)) {
      const match = /^\{"seq":(\d+),/.exec(line)
      if (match) prior.set(Number(match[1]), line)
    }
    for (const line of previous.slice(index + QUOTES.length).split('\n')) {
      if (/^#\d+ /.test(line)) priorRefs.add(line)
    }
  }
  const lines: string[] = []
  const revisions: string[] = []
  let remaining = users.length
  let turnEnd = prefix.length
  for (let i = prefix.length - 1; i >= 0 && (remaining || prior.size); i--) {
    const { event, seq } = prefix[i]
    if (event.kind !== 'user-message') continue
    const end = turnEnd
    turnEnd = i
    if (event.localOnly || rejected.has(seq)) continue
    let visible = remaining > 0 ? users[--remaining] : undefined
    const messageId = event.messageId && /^[\w.:-]{1,128}$/.test(event.messageId) &&
      redactSensitiveText(event.messageId) === event.messageId ? event.messageId : undefined
    const source = { seq, messageId }
    if (visible === undefined && !prior.has(seq)) continue
    let text = event.text, partial = false
    // Live messages can add material around the user's complete input. If
    // that input is absent, only an exact ledger replay can supply a subset.
    if (visible === undefined ? prior.get(seq)?.endsWith(',"partial":true}')
      : visible !== event.text && (visible.startsWith(PORTABLE_REPLAY_HEADER) || !visible.includes(event.text))) {
      const excerpt = retainedReplayExcerpt(prefix.slice(i, end), visible)
      if (!excerpt) continue
      partial = excerpt.clipped
      text = excerpt.text
      if (visible !== undefined) visible = text
    }
    // Never treat a prior model summary or the current user turn as support
    // for an inferred count. Only the selected original text can supply it.
    if (visibleSources && !partial && visible?.includes(event.text)) visibleSources.push(event.text)
    const sentences = sourceSentences(text)
    // Full-record status and decision checks require their exact canonical
    // row. A clipped excerpt must never satisfy those checks.
    const serialize = (selected: SourceSentence[]) => JSON.stringify({
      ...source, quotes: selected.map(s => s.text), ...(partial ? { partial: true } : {})
    })
    let chosen = sentences
    let mayCarryIndex = true
    if (visible === undefined && prior.get(seq) !== serialize(chosen)) {
      mayCarryIndex = false
      for (const vocabulary of ['beforeAttribution', 'beforeTransferIntent', 'beforeEvidence', 'beforePlural', 'beforePending', 'beforeRecords', 'beforeDisputes', 'previous'] as const) {
        chosen = sourceSentences(text, vocabulary)
        if (prior.get(seq) === serialize(chosen)) { mayCarryIndex = true; break }
      }
      if (!mayCarryIndex) chosen = chosen.filter(s => s.legacy)
    }
    let line = serialize(chosen)
    if (chosen.length && (visible !== undefined ? chosen.every(s => visible.includes(s.text)) : prior.get(seq) === line)) {
      // Verify the complete row first. A constrained request can then use
      // the exact pre-citation selection, never an unverified subset. Visit
      // newer turns first and stop adding extras at the first oversized row.
      if (citationBudget && chosen.some(s => s.citationOnly)) {
        citationBudget.optional = true
        if (Number.isFinite(citationBudget.bytes)) {
          const required = chosen.filter(s => !s.citationOnly)
          const requiredLine = required.length ? serialize(required) : ''
          const cost = Buffer.byteLength(JSON.stringify(line)) -
            (requiredLine ? Buffer.byteLength(JSON.stringify(requiredLine)) : 0)
          if (cost > citationBudget.bytes) {
            citationBudget.bytes = 0
            prior.delete(seq)
            if (!requiredLine) continue
            chosen = required
            line = requiredLine
          } else citationBudget.bytes -= cost
        }
      }
      if (visibleSources) for (const sentence of chosen) visibleSources.push(sentence.text)
      lines.push(line)
      // Never treat a previous pack as permission to add a new interpretation.
      // A compact, ordered index identifies which source to inspect when a
      // generated summary conflicts with a later user correction.
      if (mayCarryIndex) {
        const refs = chosen.flatMap(({ topics }, i) => topics.length ? [(i + 1) + '=' + topics.join('+')] : [])
        if (refs.length && chosen.some(s => s.topics.some(k =>
          ['changed', 'completed', 'revoked', 'reinstated', 'dispute'].includes(k)))) {
          const reference = '#' + seq + ' ' + refs.join(' ')
          if (visible !== undefined || priorRefs.has(reference)) revisions.push(reference)
        }
      }
    }
    prior.delete(seq)
  }
  if (!lines.length) return ''
  const indexText = revisions.length
    ? '\n[原文核对线索，#序号与句号次序从 1 起。仅同一事项参考较晚的更正、撤销或恢复。冲突及外发、写入须先核对，不授予权限]\n' + revisions.reverse().join('\n')
    : ''
  return QUOTES + lines.reverse().join('\n') + indexText
}
