import type { TranscriptEntry } from '../../shared/types'
import type { RevisionTopic, SessionSourceReview, SourceNote } from '../../shared/composer-review-types'
import { buildPortableConversationReplay, rejectedDraftSequences } from '../conversation-ledger-replay'
import { redactSensitiveText } from '../security/secret-redaction'
import { sourceSentences } from './context-source-quotes'

// A local review of the user's own words. This is never used as a replacement
// for the plan, for the selected history or to authorize a tool.
const single = ['owner', 'deadline', 'amount'] as const
const explicitCorrection = /改为|改成|换成|改了|换了|更正|改由|现在由|提前到|推迟到|改到|\b(?:instead|correction|changed to|taken over)\b/i
// A subject before a field, or an English "owner of ..." qualifier, may
// refer to another work item. A matching name alone is not identity.
const scoped = {
  owner: /(?:^|[，,、：:])\s*[^，,、：:。\s]+(?:经办人|负责人)|联系人|收件人|\b(?:contact|recipient|(?:owner|assignee) (?:of|for|on)|[\w'-]+['’]s owner)\b/i,
  deadline: /(?:^|[，,、：:])\s*[^，,、：:。\s]+(?:交期|截止|交付日)|\b(?:deadline (?:of|for|on)|[\w'-]+['’]s deadline)\b/i,
  amount: /(?:^|[，,、：:])\s*[^，,、：:。\s]+(?:金额|总价)|单价|上限|预算|费用|\b(?:budget|limit|amount (?:of|for|on))\b/i
}
const ambiguous = /[?？]|如果|可能|也许|是否|暂不确定|还是说|不确定|(?:并|尚)?(?:未|没|没有|不是|不曾|不想|不要|不用|不必|并非)(?:再|要|被)?(?:改|换|调整|变更|更正|交给|转交)|\b(?:perhaps|if|maybe|might|either|not sure|not (?:changed?|replaced|assigned)|didn['’]t change)\b/i
const completionSubject = /^(.{2,36}?)(?:已经|已|核对完|核完|检查完|处理完|查完|办完|验完|审完)/
function matchesPending(text: string, subject: string): boolean {
  const title = text.trim().replace(/[。！.!；;]+$/, '').replace(/^(?:待办事项|未办事项|待办|未办|尚需|还需|待处理)(?:为|是|[：:])?\s*/, '')
  const item = title.replace(/^(?:核对|核查|检查|确认|处理|查验)\s*/, '')
  return item === subject || item.endsWith('的' + subject)
}
const action = /(?:外传|外泄|向外传|往外传|向外发|往外发|只许看|只许读|外发|发给|发送|抄送|转发|上传|导出|同步|发到|发往|寄给|写入|覆盖|删除|发布)|\b(?:send|email|share|upload|write|delete|overwrite|publish|untouched|unaltered|unmodified|unchanged|as is)\b/i

export function annotateSourceNotes(notes: SourceNote[]): void {
  const byTopic = new Map<RevisionTopic, SourceNote[]>()
  const pending = new Set<SourceNote>()
  let prior: SourceNote | undefined
  for (const note of notes) {
    const { topics, text } = note
    if (note.needsReview || topics.includes('dispute') || ambiguous.test(text) || topics.includes('revoked') || topics.includes('reinstated')) {
      note.needsReview = true
      byTopic.clear()
      pending.clear()
      prior = undefined
      continue
    }
    if (topics.includes('pending')) pending.add(note)
    if (topics.includes('completed')) {
      const subject = completionSubject.exec(text)?.[1]
      if (subject) {
        const exact = [...pending].filter(row => matchesPending(row.text, subject))
        if (exact.length === 1 && !/[,，、]|以及|还有/.test(exact[0].text)) {
          ;(exact[0].earlier ??= []).push('pending')
          pending.delete(exact[0])
        } else if (exact.length > 1) note.needsReview = true
      }
    }
    if (action.test(text) && topics.includes('restriction')) note.needsReview = true
    for (const topic of single) {
      if (!topics.includes(topic)) continue
      const previous = byTopic.get(topic) ?? []
      const continuation = prior?.seq === note.seq && prior.topics.includes(topic) && explicitCorrection.test(prior.text)
      if (scoped[topic].test(text)) {
        if (explicitCorrection.test(text)) note.needsReview = true
        byTopic.delete(topic)
        continue
      }
      if (explicitCorrection.test(text) || continuation) {
        if (previous.length === 1 && (!continuation || previous[0] !== prior)) {
          ;(previous[0].earlier ??= []).push(topic)
        } else if (previous.length > 1) note.needsReview = true
        byTopic.set(topic, [note])
      } else if (previous.length < 2) byTopic.set(topic, [...previous, note])
    }
    prior = note
  }
}

export function sessionSourceReview(entries: TranscriptEntry[]): SessionSourceReview {
  const rejected = rejectedDraftSequences(entries)
  const notes: SourceNote[] = []
  const citations: SourceNote[] = []
  const limit = 80
  const receipts: SessionSourceReview['receipts'] = []
  let omittedReceipts = 0
  let omitted = 0, truncated = false
  // Retain the existing review first, then fill free slots with recent
  // citations. Neither list needs to buffer the whole transcript.
  for (let i = entries.length - 1; i >= 0; i--) {
    const { seq, event } = entries[i]
    if (event.kind === 'hook-event' && event.event === 'outbound-response' && event.outboundResponse) {
      if (receipts.length < 20) receipts.push({ ...event.outboundResponse, seq })
      else omittedReceipts++
    }
    if (event.kind !== 'user-message' || rejected.has(seq)) continue
    const messageId = event.messageId && /^[\w.:-]{1,128}$/.test(event.messageId) &&
      redactSensitiveText(event.messageId) === event.messageId ? event.messageId : undefined
    const selected = sourceSentences(event.text)
    for (let j = selected.length - 1; j >= 0; j--) {
      const { topics, text, citationOnly } = selected[j]
      const target = citationOnly ? citations : notes
      if (notes.length >= limit || target.length >= limit) { omitted++; continue }
      const clipped = text.length > 640
      if (clipped) truncated = true
      target.push({ seq, messageId, sentence: j + 1, topics, text: clipped ? text.slice(0, 640) + '…' : text,
        ...(clipped || citationOnly ? { needsReview: true } : {}) })
    }
  }
  notes.reverse()
  annotateSourceNotes(notes)
  // A citation has no authority to reset or alter existing status labels.
  if (citations.length) {
    const extra = citations.slice(0, limit - notes.length)
    omitted += citations.length - extra.length
    notes.push(...extra)
    notes.sort((a, b) => a.seq - b.seq || a.sentence - b.sentence)
  }
  // A local what-if check. Do not label these limits as the actual request,
  // which can use a different route, summary, cursor or context window.
  const replayLimits = buildPortableConversationReplay(entries)?.omissions
  return { notes: notes.reverse(), omitted, truncated, receipts, omittedReceipts, replayLimits }
}
