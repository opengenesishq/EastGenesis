import type { ChatItem } from '../../store'
import { createDefaultBusinessLines } from '../../../../shared/business-line-types'
import { businessLineTaskPrompt } from '../../../../shared/business-line-task-context'

// Only collapse a complete, known generated suffix. Custom instructions, historical
// variants and user-written headings must remain visible in full.
const assistant = createDefaultBusinessLines().find(line => line.id === 'assistant')
const suffix = assistant ? businessLineTaskPrompt(assistant, '') : ''

export function taskDisplayText(text: string): { prompt: string; context?: string } {
  if (suffix && text.endsWith('\n\n' + suffix)) {
    const prompt = text.slice(0, -(suffix.length + 2))
    if (prompt.trim()) return { prompt, context: suffix }
  }
  return { prompt: text }
}

/** Only the latest conversation boundary can describe the current follow-up.
 * Historical task status is kept separate from this presentation hint. */
export function lastTurnWasLocalReview(items: readonly ChatItem[]): boolean {
  const last = items.findLast(item => item.kind === 'turn-result' || item.kind === 'user')
  return last?.kind === 'turn-result' && !!last.localOnly && !last.isError
}

export function firstPublicRequest(items: readonly ChatItem[]): string | undefined {
  for (const item of items) if (item.kind === 'user' && !item.localOnly) return item.text
}

export function taskDisplayTitle(title: string, firstMessage?: string): string {
  if (!firstMessage || !title) return title
  const { prompt, context } = taskDisplayText(firstMessage)
  if (!context) return title
  const normalized = (s: string): string => s.replace(/\s+/g, ' ').trim()
  const prefix = normalized(title).replace(/(?:…|\.{3})$/, '')
  return prefix.length > normalized(prompt).length && normalized(firstMessage).startsWith(prefix)
    ? normalized(prompt) : title
}
