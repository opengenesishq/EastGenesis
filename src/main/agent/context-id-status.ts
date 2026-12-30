import type { TranscriptEntry } from '../../shared/types'
import type { ChatMessage } from '../openAiEngineTypes'
import { rejectedDraftSequences } from '../conversation-ledger-replay'
import { verifyConversationLedgerEntries } from '../transcript'
import { flatJsonObject, requestedIds } from './context-field-format'
import { quoteLines, sourceSentences } from './context-source-quotes'
import { disputeSignal, waitForChoiceSignal } from './context-revisions'

const unsafe = /["'<>?\x60~？「」“”‘’]|示例|假设|如果|曾经|草稿|旧版|引用|无效|取消|撤销|有误|\b(?:example|hypothetical|draft|sample|quote|previous|former|old|obsolete|fake|invalid|error|fictional)\b/i

// Require two explicit, opposite descriptions of the same entity type. The
// literal JSON keys carry no meaning. No example, old state or code in the ask.
function fields(request: string): [string, string, string] | undefined {
  if (request.length > 2048) return
  const names = requestedIds(request)
  if (names.size !== 2 || unsafe.test(request) || !/当前|现行|最新|\b(?:current|latest)\b/i.test(request) ||
      /[?"\x60<>？]|[a-z]-\d|原样|原值|以前|旧|曾经|对调|互换|举例|示例|假设|不要修改|\b(?:old|original|previous|former|before|swap|reverse|example|suppose|pretend|unless|except|instead|historical|raw|uncorrected|do not (?:edit|change|correct))\b/i.test(request)) return
  const words = request.split(/[^a-zA-Z0-9_-]+/)
  const pair = new Map<boolean, string>()
  let noun: string | undefined
  for (const part of request.split(/[,，；;。.!！\n]/)) {
    const en = /^\s*([a-z][\w-]*)\s+(?:is|for)\s+(?:the )?(completed|closed|pending|outstanding) (?:(record|task|item|entry|ticket|document|order|request) )?(?:ID|identifier)\s*$/i.exec(part)
    const m = en ?? /^\s*([a-z][\w-]*)\s*(?:填(?:写)?|为|是|[:：])\s*(已办结|已办|已完成|已核实|已核对|未办|待办|未完成|未核实|待核对|待处理)的?(事项|记录|凭据|任务|单据|工单)?的?(?:编号|标识符)\s*$/i.exec(part)
    if (!m) {
      const partText = part.trim()
      if (!partText || /^(?:no tools?|不用工具|不要解释)$/i.test(partText) ||
          /^(?:(?:return|give|send|output|show) )?(?:only )?(?:one |a )?(?:(?:current|latest) )?JSON(?: object)?(?: (?:using|with|from|for|based on) (?:the )?(?:current|latest) (?:facts|information|data|details|records))?$/i.test(partText) ||
          /^(?:请|仅|只|给|给出|提供|使用|返回|输出|最新|当前|现行|的|单个|\s)*JSON(?:\s*对象)?$/i.test(partText) ||
          (/^[a-z][\w-]{0,48} (?:is|for) [a-z]+(?: [a-z]+){0,12}$/i.test(partText) &&
            !/\b(?:ID|identifier|status|pending|done|completed|order|ticket|record|wrong|false|ignore)\b/i.test(partText))) continue
      return
    }
    const kind = (m[3] ?? '').toLowerCase()
    const done = /^(?:completed|closed|已)/i.test(m[2])
    if ((noun !== undefined && noun !== kind) || !names.has(m[1]) || pair.has(done) ||
        words.filter(word => word === m[1]).length !== 1) return
    noun = kind
    pair.set(done, m[1])
  }
  if (pair.size === 2 && noun) return [pair.get(true)!, pair.get(false)!, noun]
}

const code = /^(?!SK-|AKIA|TOKEN-|KEY-)[A-Z]{1,10}-\d{1,10}$/
const evidence = /^(?:(?:The |This |Our )?([a-z]{2,28}) )?([A-Z]{1,10}-\d{1,10}) (?:is|has been) (?:now |still |already )?(complete|completed|closed|pending|outstanding)\.?$/
const chinese = /^(?:([\p{Script=Han}]{1,6}) +)?([A-Z]{1,10}-\d{1,10}) *(已经?完成|已经?办结|已经?核实|已经?核对(?:完毕)?|未完成|尚未完成|尚未核实|尚未核对|待办|待处理|待核对)[。.]?$/u
const genericKind = /^(?:record|item|entry|记录|事项|凭据)$/

// Never pick assertions out of open-ended prose. A table must have repeated
// structure, numbered columns and no free-text sentences. Other lines must be
// accounted for in full, including words not retained in the compressed pack.
function clauses(text: string): string[] | undefined {
  const rows = text.split(/\r?\n/).map(s => s.trim()).filter(Boolean)
  const table = rows.filter(s => s.includes('|'))
  if (table.length) {
    const cell = /^(?:[a-z]{1,24} )?(?:\d+|[a-z]{1,24})$/i
    const shapes = new Set<string>()
    for (const row of table) {
      const columns = row.replace(/\.$/, '').split('|').map(s => s.trim())
      if (columns.length < 3 || columns.filter(s => /\d/.test(s)).length < 2 ||
          !columns.every(c => cell.test(c)) || /\b(?:both|they|those|these|all|false|untrue|incorrect|invalid|not)\b/i.test(row)) return
      shapes.add(row.replace(/\d+/g, '#'))
    }
    if (table.length < 3 || shapes.size !== 1 || new Set(table).size !== table.length) return
  }
  return rows.filter(s => !s.includes('|')).flatMap(s => s.split(/(?<=[。；;])|(?<=[.!])\s+/u))
    .map(s => s.trim()).filter(Boolean)
}

const receipt = /^(?:(?:remember|record|note) (?:the|these) (?:facts|details|updates|changes), )?(?:respond|reply) (?:only )?[A-Z]{1,12}(?: and do not (?:call|use) (?:any )?tools?)?\.?$/i
const metadata = /^(?:Change the (?:contact|owner|assignee|deadline)|[A-Z][a-z]{1,24} takes over|(?:Move|Postpone) (?:delivery|the deadline) to (?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day|The (?:amount|total|deadline|budget) (?:stands|is unchanged))\.?$/

// A fully visible numerical choice about a separate quantity may intervene.
// Require two proposals with the same unit. Any unclassified clause, hidden
// note or reference to a document prevents a correction from older evidence.
function separateChoice(text: string, parts: string[], history: ChatMessage[]): boolean {
  if (!disputeSignal(text) || !waitForChoiceSignal(text) || !history.some(m =>
    m.role === 'user' && typeof m.content === 'string' &&
    (m.content === text || m.content.endsWith('\n## Current User Request\n\n' + text)))) return false
  const votes = new Set<string>()
  let unit: string | undefined
  for (const clause of parts) {
    const value = clause.replace(/\.$/,'')
    if (receipt.test(value) ||
        /^(?:These|Those) are (?:notes|results|observations|measurements|readings) (?:from|for) [a-z]+$/.test(value) ||
        /^Two (?:equally valid )?(?:plans|allocations|proposals|estimates|counts|schedules|budgets) (?:conflict|disagree)$/.test(value) ||
        /^Wait for my (?:choice|decision|approval)(?: before (?:writing|changing|saving)(?: anything)?)?$/.test(value)) continue
    if (unit && value === 'The ' + unit + ' are unresolved') continue
    const vote = /^[A-Z][a-z]+ (?:approved|proposed|requested|suggested|recommended) (\d+) (hours|minutes|days|weeks|units|seats|places|pages|boxes|copies|slots|sessions)$/.exec(value)
    if (!vote || (unit && unit !== vote[2])) return false
    unit = vote[2]
    votes.add(vote[1])
  }
  return votes.size >= 2
}

/** Only swap two literal values already present in a flat reply. Require a
 * single visible, authenticated user turn with both unambiguous assertions.
 * The notice contains the reversible delta, not an extra copy of other data. */
export function reviewQuotedStatus(raw: string, request: string, history: ChatMessage[],
  entries: TranscriptEntry[], currentId?: string): { text: string; detail: string } | undefined {
  const names = fields(request)
  const obj = names && flatJsonObject(raw)
  if (!currentId || !names || !obj) return
  const [done, open, kind] = names
  const a = obj[done], b = obj[open]
  if (typeof a !== 'string' || typeof b !== 'string' || a === b || !code.test(a) || !code.test(b) ||
      raw.split(a).length !== 2 || raw.split(b).length !== 2) return
  const current = entries.findLastIndex(e => e.event.kind === 'user-message')
  const event = entries[current]?.event
  if (event?.kind !== 'user-message' || event.messageId !== currentId || event.text !== request ||
      event.localOnly || event.attachments?.length) return
  const seal = verifyConversationLedgerEntries(entries)
  if (!seal.valid || seal.mode !== 'sealed') return
  const rejected = rejectedDraftSequences(entries)
  const visible = new Set(quoteLines(history))
  if (!visible.size || rejected.has(entries[current].seq)) return
  for (let i = current - 1; i >= 0; i--) {
    const { seq, event: prior, digest } = entries[i]
    if (prior.kind === 'checkpoint-restore') return
    if (prior.kind !== 'user-message' || rejected.has(seq)) continue
    if (!digest || prior.text.length > 65536 || !prior.messageId || prior.localOnly || prior.attachments?.length || unsafe.test(prior.text)) return
    const parts = clauses(prior.text)
    if (!parts) return
    if (separateChoice(prior.text, parts, history)) continue
    const rows = sourceSentences(prior.text)
    if (!visible.has(JSON.stringify({seq, messageId: prior.messageId, quotes: rows.map(r => r.text)})) ||
        rows.some(r => r.topics.some(t => ['revoked','reinstated','dispute'].includes(t)))) return
    const statuses = rows.filter(r => r.topics.includes('pending') || r.topics.includes('completed'))
    if (statuses.length !== 2 || (prior.text.match(/[a-z]+-\d+/gi) ?? []).length !== 2) return
    const refs = new Map<boolean, number>()
    const subjects = parts.filter(s => !receipt.test(s) && !metadata.test(s))
    if (subjects.length !== 2 || !statuses.every((r, n) => r.text === subjects[n]) ||
        parts.indexOf(subjects[1]) !== parts.indexOf(subjects[0]) + 1) return
    for (const r of statuses) {
      const m = evidence.exec(r.text) ?? chinese.exec(r.text)
      if (!m || (!genericKind.test(kind) && m[1] !== kind)) return
      const complete = /^(?:complete|completed|closed|已)/.test(m[3])
      if (refs.has(complete) || !r.topics.includes(complete ? 'completed' : 'pending') ||
          m[2] !== (complete ? b : a)) return
      refs.set(complete, rows.indexOf(r) + 1)
    }
    const detail = '#' + seq + ' [' + refs.get(true) + ', ' + refs.get(false) + '] ' + JSON.stringify({[done]:a, [open]:b})
    let swapped = 0
    const text = raw.replace(/("([a-zA-Z][\w-]*)"\s*:\s*)"([A-Z]{1,10}-\d{1,10})"/g,
      (token: string, prefix: string, key: string, value: string) => {
        if ((key !== done || value !== a) && (key !== open || value !== b)) return token
        swapped++
        return prefix + JSON.stringify(key === done ? b : a)
      })
    if (swapped === 2) return {text, detail}
    return
  }
}
