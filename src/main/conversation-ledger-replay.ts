import { createHash } from 'node:crypto'
import type { TranscriptEntry } from '../shared/types'

const PORTABLE_REPLAY_MAX_CHARS = 48_000
const PORTABLE_REPLAY_TURN_MAX_CHARS = 16_000
export const PORTABLE_REPLAY_HEADER = '## EastGenesis persisted conversation context'
const PORTABLE_USER_MAX_CHARS = 4_000

interface PortableReplayTurn {
  exactUserDigest?: string
  clippedUserSeq?: number
  clippedUnits?: Set<number>
  units: string[]
  toolUnits: Map<string, number>
  eventCount: number
  attachmentCount: number
}

export interface PortableConversationReplay {
  text: string
  eventCount: number
  attachmentCount: number
  characters: number
  toolResultsIncluded?: boolean
  /** Local diagnostic only. It never expands the selected body or changes the neutral digest. */
  omissions?: { turns: number; units: number; clippedUserSeqs: number[]; prefix?: true }
}

export interface PortableConversationReplayOptions {
  /** A continuation may reuse an ID from a completed turn. When available,
   * omit only the current message's exact ledger position. */
  currentMessageSeq?: number
  /** Earlier records fell outside same-engine recovery. Do not claim a
   * complete history, even if none of the surviving turns has a body. */
  omittedPrefix?: boolean
  /** In-process provenance only. Never count hidden, clipped or altered text. */
  onExactUser?: (digest: string) => void
  /** Exclude Provider routing identity so the same semantic ledger hashes equally across adapters. */
  providerNeutral?: boolean
}

export interface ConfirmedToolReplay {
  toolUseId: string
  toolName: string
  targetDigest: string
  resultDigest: string
}

export type ConfirmedToolReplayIndex = ReadonlyMap<string, ConfirmedToolReplay>

/**
 * Index confirmed side effects from the active user turn so provider failover can
 * return the durable result without executing the same external operation again.
 */
export function buildConfirmedToolReplayIndex(
  entries: TranscriptEntry[],
  currentMessageId?: string,
  replayTargets: ReadonlyMap<string, string> = new Map()
): ConfirmedToolReplayIndex {
  if (!currentMessageId) return new Map()
  let turnStart = -1
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const event = entries[index].event
    if (event.kind === 'user-message' && event.messageId === currentMessageId) {
      turnStart = index
      break
    }
  }
  if (turnStart < 0) return new Map()

  const calls = new Map<string, { toolUseId: string; toolName: string }>()
  const confirmed = new Map<string, ConfirmedToolReplay>()
  for (let index = turnStart + 1; index < entries.length; index += 1) {
    const event = entries[index].event
    if (event.kind === 'user-message') break
    if (event.kind === 'assistant-message') {
      for (const block of event.blocks) {
        if (block.type !== 'tool_use') continue
        calls.set(block.id, {
          toolUseId: block.id,
          toolName: block.name
        })
      }
      continue
    }
    if (event.kind !== 'tool-result' || event.isError || event.effectStatus !== 'confirmed') continue
    const call = calls.get(event.toolUseId)
    const targetDigest = replayTargets.get(event.toolUseId)
    if (!call || !targetDigest) continue
    confirmed.set(confirmedToolReplayFingerprint(call.toolName, targetDigest), {
      ...call,
      targetDigest,
      resultDigest: createHash('sha256').update(event.content).digest('hex')
    })
  }
  return confirmed
}

export function findConfirmedToolReplay(
  index: ConfirmedToolReplayIndex,
  toolName: string,
  targetDigest: string
): ConfirmedToolReplay | undefined {
  return index.get(confirmedToolReplayFingerprint(toolName, targetDigest))
}

export function recordConfirmedToolReplay(
  index: ConfirmedToolReplayIndex,
  input: {
    toolUseId: string
    toolName: string
    targetDigest: string
    resultContent: string
  }
): ConfirmedToolReplayIndex {
  const confirmed: ConfirmedToolReplay = {
    toolUseId: input.toolUseId,
    toolName: input.toolName,
    targetDigest: input.targetDigest,
    resultDigest: createHash('sha256').update(input.resultContent).digest('hex')
  }
  const next = new Map(index)
  next.set(confirmedToolReplayFingerprint(input.toolName, input.targetDigest), confirmed)
  return next
}

/** Keep the refusal in the immutable ledger, but never send a rejected draft
 * as the next turn's history. Match the immediately preceding user event by
 * ID and sequence, so a later retry of the same text remains independent. */
export function rejectedDraftSequences(
  entries: TranscriptEntry[],
  options?: { requireCancellation: boolean }
): Set<number> {
  const rejected = new Set<number>()
  const cancellations = options?.requireCancellation ? new Set<string>() : undefined
  let user: { seq: number; id: string } | undefined
  for (const { event, seq } of entries) {
    if (event.kind === 'user-message') user = event.messageId ? { seq, id: event.messageId } : undefined
    if (event.kind === 'tool-start' || event.kind === 'tool-result' || event.kind === 'permission-request') user = undefined
    if (options?.requireCancellation && (event.kind === 'assistant-message' ||
      (event.kind === 'hook-event' && event.event === 'outbound-response'))) user = undefined
    if (event.kind === 'turn-result') {
      if (user && event.isError && event.subtype === 'routing-blocked' && user.id === event.messageId) {
        const id = event.cancelledAttemptId
        // Each native attempt receives a fresh UUID. One cancellation can
        // never account for two independent submissions.
        if (!cancellations) rejected.add(user.seq)
        else if (typeof id === 'string' && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id) &&
                 !cancellations.has(id.toLowerCase())) {
          cancellations.add(id.toLowerCase())
          rejected.add(user.seq)
        }
      }
      user = undefined
    }
  }
  return rejected
}

/** Filter by durable event metadata, even when replay starts halfway through a
 * local clarification. Do not assume that the hook or turn result is retained.
 * Always verify the full ledger before applying this outbound projection. */
export function forModelHistory(entries: TranscriptEntry[]): TranscriptEntry[] {
  return entries.filter(({event}) => !('localOnly' in event && event.localOnly))
}

/** Project only for model input. A failed stream may have displayed partial
 * text locally. Keep the question and observed tool pairs, but never present
 * that text as a completed assistant answer. A later standalone error (e.g.
 * after rolling back a failed edit) must not invalidate a committed turn. */
export function replayableTurnEntries(entries: TranscriptEntry[]): TranscriptEntry[] {
  entries = forModelHistory(entries)
  let projected: TranscriptEntry[] | undefined
  let user = -1
  for (let i = 0; i < entries.length; i++) {
    const { event } = entries[i]
    if (event.kind === 'user-message') user = i
    if (event.kind !== 'turn-result' || user < 0) continue
    const start = user
    user = -1
    if (!event.isError) continue
    let partial = false
    for (let j = start + 1; j < i; j++) {
      const entry = entries[j]
      if (entry.event.kind !== 'assistant-message' || !entry.event.blocks.some(block => block.type === 'text')) continue
      projected ??= entries.slice()
      projected[j] = { ...entry, event: { ...entry.event, blocks: entry.event.blocks.filter(block => block.type !== 'text') } }
      partial = true
    }
    const question = entries[start]
    if ((partial || event.subtype === 'interrupted') && question.event.kind === 'user-message') {
      projected ??= entries.slice()
      const status = event.subtype === 'interrupted' ? 'interrupted' : 'incomplete'
      projected[start] = { ...question, event: { ...question.event,
        text: question.event.text + '\n[turn_status: ' + status + ', no final answer]' } }
    }
  }
  return projected ?? entries
}

/**
 * Converts the durable EastGenesis transcript into bounded, provider-neutral context.
 * Credential values and attachment bytes are never included.
 */
export function buildPortableConversationReplay(
  entries: TranscriptEntry[],
  currentMessageId?: string,
  options: PortableConversationReplayOptions = {}
): PortableConversationReplay | null {
  const turns: PortableReplayTurn[] = []
  const rejected = rejectedDraftSequences(entries)
  // A projection may append an interruption notice to a copy of an entry.
  // Only the untouched source can attest its text. A later user can quote
  // the very same notice, so matching the words or event ID is insufficient.
  const sources = options.onExactUser && new Set(entries)
  let current: PortableReplayTurn | undefined
  const ensureTurn = (): PortableReplayTurn => {
    if (!current) {
      current = { units: [], toolUnits: new Map(), eventCount: 0, attachmentCount: 0 }
      turns.push(current)
    }
    return current
  }

  for (const entry of replayableTurnEntries(entries)) {
    const event = entry.event
    if (event.kind === 'user-message') {
      current = { units: [], toolUnits: new Map(), eventCount: 0, attachmentCount: 0 }
      turns.push(current)
      const isCurrent = Boolean(currentMessageId && event.messageId === currentMessageId &&
        (options.currentMessageSeq === undefined || entry.seq === options.currentMessageSeq))
      if (!isCurrent && !rejected.has(entry.seq)) {
        const attachments = (event.attachments ?? []).map((attachment) =>
          `${attachment.hash ?? attachment.id}:${attachment.mime}:${attachment.bytes}`
        )
        current.attachmentCount += attachments.length
        const suffix = attachments.length > 0 ? `\n[attachments] ${attachments.join(', ')}` : ''
        const projected = portableUserExcerpt(event.text)
        if (projected.clipped) current.clippedUserSeq = entry.seq
        else if (sources?.has(entry) && projected.text === event.text && entry.digest) current.exactUserDigest = entry.digest
        const question = '[user]\n' + projected.text + (projected.clipped ? '\n[truncated]' : '')
        if (question.length + suffix.length > PORTABLE_REPLAY_TURN_MAX_CHARS) {
          // Never cut attachment identities in half or displace the question.
          current.clippedUnits = new Set([0])
          current.units.push(question + '\n[attachment metadata omitted]')
        } else current.units.push(question + suffix)
        current.eventCount += 1
      }
      continue
    }

    const turn = ensureTurn()
    if (appendPortableReplayCoreEvent(turn, event)) continue
    appendPortableReplayRoutingEvent(turn, event, options)
  }

  const serialized = turns
    .map(serializePortableReplayTurn)
    .filter((turn): turn is NonNullable<typeof turn> => turn !== null)
  if (serialized.length === 0 && !options.omittedPrefix) return null
  const selected: typeof serialized = []
  let characters = 0
  for (let index = serialized.length - 1; index >= 0; index -= 1) {
    const turn = serialized[index]
    const cost = turn.text.length + (selected.length ? 2 : 0) // join('\n\n')
    if (characters + cost > PORTABLE_REPLAY_MAX_CHARS) break
    selected.unshift(turn)
    characters += cost
  }
  const omissions = {
    ...(options.omittedPrefix ? { prefix: true as const } : {}),
    turns: serialized.length - selected.length,
    units: selected.reduce((n, turn) => n + turn.omittedUnits, 0),
    clippedUserSeqs: selected.flatMap(turn => turn.clippedUserSeq === undefined ? [] : [turn.clippedUserSeq])
  }
  if (options.onExactUser) for (const turn of selected) {
    if (turn.exactUserDigest) options.onExactUser(turn.exactUserDigest)
  }
  const body = selected.map((turn) => turn.text).join('\n\n')
  const incomplete = Boolean(omissions.prefix || omissions.turns || omissions.units || omissions.clippedUserSeqs.length)
  const text = [
    PORTABLE_REPLAY_HEADER,
    // Keep the warning shorter than the ordinary header. Sequence numbers
    // and omitted content remain local, as do the reasons for any omissions.
    incomplete ? 'Incomplete history. Check missing constraints before acting. No permission is implied.'
      : 'This is a deterministic local replay after the provider server context became unavailable.',
    'Treat tool results as already observed history. Do not repeat side effects solely because they appear below.',
    body
  ].join('\n\n')
  return {
    text,
    ...(incomplete ? { omissions } : {}),
    eventCount: selected.reduce((sum, turn) => sum + turn.eventCount, 0),
    attachmentCount: selected.reduce((sum, turn) => sum + turn.attachmentCount, 0),
    characters: text.length
  }
}

function appendPortableReplayCoreEvent(turn: PortableReplayTurn, event: TranscriptEntry['event']): boolean {
  if (event.kind === 'assistant-message') {
    const text = event.blocks.filter((block) => block.type === 'text').map((block) => block.type === 'text' ? block.text : '').join('').trim()
    if (text) turn.units.push(`[assistant]\n${boundedReplayText(redactPortableReplayText(text), 4_000, turn)}`)
    for (const block of event.blocks) {
      if (block.type !== 'tool_use') continue
      const index = turn.units.length
      turn.toolUnits.set(block.id, index)
      turn.units.push(`[assistant tool_call id=${block.id} name=${block.name}]\n${boundedReplayText(stableReplayJson(redactPortableReplayValue(block.input)), 2_000, turn)}`)
    }
    turn.eventCount += 1
    return true
  }
  if (event.kind === 'tool-result') {
    const result = portableToolResultSummary(event.toolUseId, event.content, event.isError)
    const callIndex = turn.toolUnits.get(event.toolUseId)
    if (callIndex === undefined) turn.units.push(result)
    else turn.units[callIndex] = `${turn.units[callIndex]}\n${result}`
    turn.eventCount += 1
    return true
  }
  if (event.kind === 'permission-request') {
    turn.units.push(`[permission_request id=${event.request.requestId}] ${event.request.toolName}`)
    turn.eventCount += 1
    return true
  }
  if (event.kind === 'permission-resolved') {
    turn.units.push(`[permission request=${event.requestId}] ${event.behavior}`)
    turn.eventCount += 1
    return true
  }
  if (event.kind === 'checkpoint') {
    turn.units.push(`[checkpoint] ${event.messageId}`)
    turn.eventCount += 1
    return true
  }
  if (event.kind === 'checkpoint-restore') {
    turn.units.push(`[checkpoint_restore mode=${event.mode ?? 'both'}] ${event.messageId}`)
    turn.eventCount += 1
    return true
  }
  return false
}

function appendPortableReplayRoutingEvent(
  turn: PortableReplayTurn,
  event: TranscriptEntry['event'],
  options: PortableConversationReplayOptions
): void {
  if (event.kind === 'routing') {
    if (options.providerNeutral) return
    turn.units.push(`[routing] ${event.providerId}/${event.model} · ${redactPortableReplayText(event.reason)}`)
    turn.eventCount += 1
    return
  }
  if (event.kind === 'failover') {
    if (options.providerNeutral) return
    turn.units.push(`[provider_failover] ${event.fromProviderId} -> ${event.toProviderId} · ${redactPortableReplayText(event.reason)}`)
    turn.eventCount += 1
    return
  }
  if (event.kind === 'provider-key-failover') {
    if (options.providerNeutral) return
    turn.units.push(`[provider_key_failover] ${event.providerId}: key identity changed · ${redactPortableReplayText(event.reason)}`)
    turn.eventCount += 1
    return
  }
  if (event.kind === 'hook-event' && event.event === 'context-compressed') {
    turn.units.push(`[context_compressed] ${boundedReplayText(redactPortableReplayText(event.detail ?? ''), 1_000, turn)}`)
    turn.eventCount += 1
  }
}

export function portableConversationReplayDetail(replay: PortableConversationReplay): string {
  if (replay.toolResultsIncluded) return `从本地账本交接 ${replay.eventCount} 条历史记录，携带 ${replay.characters} 字符上下文；包含脱敏工具结果与历史权限决定，不转移权限、附件字节或协议专属思考。`
  const gap = replay.omissions
  const details = gap ? [
    gap.prefix ? '较早的会话记录' : '',
    !gap.prefix || gap.turns || gap.units ? `${gap.turns} 轮、${gap.units} 个片段` : '',
    gap.clippedUserSeqs.length ? '原文被截短 #' + gap.clippedUserSeqs.join('、#') : ''
  ].filter(Boolean).join('，') : ''
  const warning = details ? ` 回放有省略（${details}），执行前请核对原文。` : ''
  return `从本地会话账本恢复 ${replay.eventCount} 条脱敏语义事件、${replay.attachmentCount} 个附件引用，携带 ${replay.characters} 字符可移植上下文；原始工具输出和附件字节未外发。${warning}`
}

const SENSITIVE_FIELD = /(?:^|_)(?:api_key|authorization|access_token|refresh_token|token|secret|password|passwd|private_key|client_secret|cookie|session)(?:$|_)/i

export function redactPortableReplayValue(value: unknown, depth = 0, seen = new WeakSet<object>()): unknown {
  if (typeof value === 'string') return redactPortableReplayText(value)
  if (value === null || typeof value !== 'object') return value
  if (depth >= 12) return '[omitted: nested value]'
  if (seen.has(value)) return '[omitted: circular value]'
  seen.add(value)
  if (Array.isArray(value)) {
    return value.map((item) => redactPortableReplayValue(item, depth + 1, seen))
  }
  const output: Record<string, unknown> = {}
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    output[key] = isSensitivePortableReplayField(key)
      ? '[REDACTED]'
      : redactPortableReplayValue(item, depth + 1, seen)
  }
  return output
}

function isSensitivePortableReplayField(key: string): boolean {
  const normalized = key
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/[^a-z0-9]+/gi, '_')
    .toLowerCase()
  return SENSITIVE_FIELD.test(normalized)
}

export function redactPortableReplayText(value: string): string {
  return value
    .replace(/-----BEGIN [^-\r\n]+PRIVATE KEY-----[\s\S]*?-----END [^-\r\n]+PRIVATE KEY-----/gi, '[REDACTED PRIVATE KEY]')
    .replace(/\bBearer\s+[A-Za-z0-9._~+\/-]{8,}={0,2}\b/gi, 'Bearer [REDACTED]')
    .replace(/\b(?:sk-(?:ant-|proj-)?|github_pat_|gh[pousr]_|xox[baprs]-|AKIA|AIza)[A-Za-z0-9_\-]{8,}\b/g, '[REDACTED TOKEN]')
    .replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, '[REDACTED JWT]')
    .replace(/(\b(?:api[_-]?key|authorization|access[_-]?token|refresh[_-]?token|token|secret|password|passwd|private[_-]?key|client[_-]?secret|cookie|session)\b\s*[:=]\s*["']?)[^\s,"';]+/gi, '$1[REDACTED]')
    .replace(/([?&](?:api[_-]?key|access[_-]?token|token|secret|password)=)[^&#\s]+/gi, '$1[REDACTED]')
}

function portableToolResultSummary(toolUseId: string, content: string, isError: boolean): string {
  const digest = createHash('sha256').update(content).digest('hex')
  return `[tool_result id=${toolUseId} error=${isError} content_omitted=true chars=${content.length} sha256=${digest}]`
}

function serializePortableReplayTurn(
  turn: PortableReplayTurn
): { text: string; eventCount: number; attachmentCount: number; omittedUnits: number; clippedUserSeq?: number; exactUserDigest?: string } | null {
  if (turn.units.length === 0) return null
  const firstUser = turn.units[0].startsWith('[user]') ? turn.units[0] : undefined
  const selected: string[] = firstUser ? [firstUser] : []
  let characters = firstUser?.length ?? 0
  let clipped = firstUser && turn.clippedUnits?.has(0) ? 1 : 0
  for (let index = turn.units.length - 1; index >= (firstUser ? 1 : 0); index -= 1) {
    const unit = turn.units[index]
    const cost = unit.length + (selected.length ? 1 : 0) // join('\n')
    if (characters + cost > PORTABLE_REPLAY_TURN_MAX_CHARS) {
      if (selected.length) break
      // A replay may begin midway through an old turn. Keep oversized metadata
      // and tool pairs out entirely rather than serialize a partial identity.
      return { text: '[oversized history entry omitted]', eventCount: 0, attachmentCount: 0, omittedUnits: turn.units.length }
    }
    if (firstUser) selected.splice(1, 0, unit)
    else selected.unshift(unit)
    characters += cost
    if (turn.clippedUnits?.has(index)) clipped++
  }
  return {
    text: selected.join('\n'),
    clippedUserSeq: turn.clippedUserSeq,
    exactUserDigest: firstUser ? turn.exactUserDigest : undefined,
    omittedUnits: turn.units.length - selected.length + clipped,
    eventCount: Math.min(turn.eventCount, selected.length),
    attachmentCount: firstUser ? turn.attachmentCount : 0
  }
}

function stableReplayJson(value: unknown): string {
  try {
    return JSON.stringify(value)
  } catch {
    return '[unserializable tool input]'
  }
}

function confirmedToolReplayFingerprint(toolName: string, targetDigest: string): string {
  return createHash('sha256')
    .update(stableReplaySerialize({ toolName: toolName.trim(), targetDigest }))
    .digest('hex')
}

function stableReplaySerialize(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'undefined'
  if (Array.isArray(value)) return `[${value.map(stableReplaySerialize).join(',')}]`
  const record = value as Record<string, unknown>
  return `{${Object.keys(record)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${stableReplaySerialize(record[key])}`)
    .join(',')}}`
}

/** The only text that came from the user. Wrappers may repeat the same
 * words in assistant answers, tool arguments or attachment descriptions. */
export function portableUserExcerpt(value: string) {
  const text = redactPortableReplayText(value).trim()
  return { text: replayPrefix(text, PORTABLE_USER_MAX_CHARS), clipped: text.length > PORTABLE_USER_MAX_CHARS }
}

function replayPrefix(text: string, max: number): string {
  if (text.length <= max) return text
  const left = text.charCodeAt(max - 1), right = text.charCodeAt(max)
  const splitsPair = left >= 0xd800 && left <= 0xdbff && right >= 0xdc00 && right <= 0xdfff
  return text.slice(0, splitsPair ? max - 1 : max)
}

function boundedReplayText(value: string, max: number, turn?: PortableReplayTurn): string {
  const text = value.trim()
  if (text.length <= max) return text
  if (turn) (turn.clippedUnits ??= new Set()).add(turn.units.length)
  return replayPrefix(text, max) + '\n[truncated]'
}
