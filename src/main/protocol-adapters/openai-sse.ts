/** Distinguish the provider's [DONE] from a transport EOF. */
export class OpenAISseError extends Error {
  readonly name = 'OpenAISseError'
}

type EventRecord = Record<string, unknown>

interface SseOptions {
  signal?: AbortSignal
  maxBytes?: number
  maxEventBytes?: number
}

export async function consumeOpenAISse(
  body: ReadableStream<Uint8Array>,
  consume: (record: EventRecord) => void | Promise<void>,
  options: SseOptions = {}
): Promise<boolean> {
  const reader = body.getReader()
  const abort = (): void => { void reader.cancel(options.signal?.reason).catch(() => undefined) }
  options.signal?.addEventListener('abort', abort, { once: true })
  const decoder = new TextDecoder()
  let buffer = ''
  let bytes = 0
  let eof = false
  try {
    while (!eof) {
      options.signal?.throwIfAborted()
      const { done, value } = await reader.read()
      options.signal?.throwIfAborted()
      eof = done
      if (done) buffer += decoder.decode()
      else {
        bytes += value.byteLength
        if (options.maxBytes && bytes > options.maxBytes) throw new OpenAISseError('OpenAI 响应超过大小限制')
        buffer += decoder.decode(value, { stream: true })
      }
      const parts = buffer.split(/\r?\n\r?\n/)
      buffer = done ? '' : parts.pop() ?? ''
      if (options.maxEventBytes && Buffer.byteLength(buffer) > options.maxEventBytes) {
        throw new OpenAISseError('OpenAI 流式事件超过大小限制')
      }
      for (const part of parts) {
        if (options.maxEventBytes && Buffer.byteLength(part) > options.maxEventBytes) {
          throw new OpenAISseError('OpenAI 流式事件超过大小限制')
        }
        for (const record of parseEvent(part)) {
          options.signal?.throwIfAborted()
          if (record === '[DONE]') return true
          await consume(record)
        }
      }
    }
    return false
  } finally {
    options.signal?.removeEventListener('abort', abort)
    // An explicit terminator, parse failure or callback failure can arrive while
    // the HTTP connection is still open. Release the stream and its deadline.
    if (!eof) await reader.cancel().catch(() => undefined)
    reader.releaseLock()
  }
}

function parseEvent(raw: string): Array<EventRecord | '[DONE]'> {
  const lines = raw.split(/\r?\n/).map(line => line.trim())
  const type = lines.find(line => line.startsWith('event:'))?.slice(6).trim()
  const data = lines.filter(line => line.startsWith('data:')).map(line => line.slice(5).trim())
  const text = data.join('\n').trim()
  if (!text) return []
  const parse = (payload: string): EventRecord | '[DONE]' => {
    if (payload === '[DONE]') return payload
    let value: unknown
    try {
      value = JSON.parse(payload)
    } catch {
      throw new OpenAISseError('OpenAI 流式响应的 JSON 不完整或格式错误')
    }
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new OpenAISseError('OpenAI 流式响应缺少有效事件')
    }
    const record = value as EventRecord
    if (type === 'error' || (type && !record.type)) record.type = type
    return record
  }
  if (data.length === 1) return [parse(text)]
  // SSE normally joins data lines. Some compatible endpoints instead omit
  // blank lines between complete events. Never skip a malformed fragment.
  try {
    return [parse(text)]
  } catch {
    return data.filter(Boolean).map(parse)
  }
}
