import type { OfflineHistoryView, TranscriptEntry } from '../../shared/types'

type Message = OfflineHistoryView['messages'][number]
const MAX_CHARACTERS = 200_000

/** Plain text only. No tools, attachments, reasoning or transport metadata.
 * Drafts are optional and never replace or crowd out an original message. */
export function recentConversation(
  entries: readonly TranscriptEntry[],
  findDrafts?: (checkpointIds: string[]) => ReadonlyMap<string, string>
): Pick<OfflineHistoryView, 'messages' | 'truncated'> {
  const visible: Array<{ message: Message; checkpoint?: string }> = []
  let answerParts: string[] = []
  for (const { event } of entries) {
    if (event.kind === 'user-message') {
      answerParts = []
      visible.push({ message: { role: 'user', text: event.text },
        checkpoint: event.messageId && !event.attachments?.length ? 'chat:' + event.messageId : undefined })
    } else if (event.kind === 'assistant-message') {
      const parts = event.blocks.flatMap(block => block.type === 'text' ? [block.text] : [])
      for (const text of parts) answerParts.push(text)
      const text = parts.join('\n')
      if (text) visible.push({ message: { role: 'assistant', text } })
    } else if (event.kind === 'turn-result') {
      // A tool turn may emit several text segments followed by their aggregate.
      // Transport errors do not belong in the assistant's answer.
      const text = event.resultText?.trim()
      const last = visible.at(-1)?.message
      if (!event.isError && event.resultText && text &&
          (!answerParts.length || (last?.text.trim() !== text && answerParts.join('').trim() !== text &&
            answerParts.join('\n').trim() !== text))) {
        visible.push({ message: { role: 'assistant', text: event.resultText } })
      }
      answerParts = []
    }
  }
  const messages: Message[] = []
  const requests: Array<[string, Message]> = []
  let room = MAX_CHARACTERS, truncated = false
  for (let i = visible.length - 1; i >= 0; i--) {
    if (messages.length >= 100 || !room) { truncated = true; break }
    const { message, checkpoint } = visible[i]
    if (message.text.length > room) {
      message.text = message.text.slice(-room)
      if (/^[\uDC00-\uDFFF]/.test(message.text)) message.text = message.text.slice(1)
      room = message.text.length
      truncated = true
    } else if (checkpoint && findDrafts) requests.push([checkpoint, message])
    room -= message.text.length
    if (message.text || !truncated) messages.push(message)
  }
  if (findDrafts && requests.length) {
    const drafts = findDrafts(requests.map(([key]) => key))
    let draftRoom = MAX_CHARACTERS
    for (const [key, message] of requests) {
      const draft = drafts.get(key)
      if (!draft) continue
      if (draft.length > draftRoom) { truncated = true; continue }
      message.revisionDraft = draft
      draftRoom -= draft.length
    }
  }
  return { messages: messages.reverse(), truncated }
}
