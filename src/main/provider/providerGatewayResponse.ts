import { once } from 'node:events'
import type { ServerResponse } from 'node:http'
import type { ProviderGatewayUsageRecord } from '../../shared/provider-gateway-types'
import { GoogleUsage, messageUsage } from '../model/provider-token-usage'

const MAX_USAGE_SCAN_BYTES = 1024 * 1024

export async function discardGatewayUpstreamResponse(
  upstream: Response,
  signal: AbortSignal
): Promise<ProviderGatewayUsageRecord['usage']> {
  if (!upstream.body) return undefined
  const scan = new ProviderGatewayUsageScanner(upstream.headers.get('content-type') ?? '')
  const reader = upstream.body.getReader()
  let bytes = 0
  try {
    while (true) {
      if (signal.aborted) throw signal.reason
      const { done, value } = await reader.read()
      if (done) break
      bytes += value.byteLength
      if (bytes > MAX_USAGE_SCAN_BYTES) {
        await reader.cancel('gateway_error_response_limit').catch(() => undefined)
        return undefined
      }
      scan.push(value)
    }
    return scan.usage()
  } catch {
    await reader.cancel('gateway_error_response_discarded').catch(() => undefined)
    return undefined
  }
}

export async function primeGatewayStreamingResponse(
  upstream: Response,
  signal: AbortSignal
): Promise<Response> {
  if (!upstream.body) return upstream
  const reader = upstream.body.getReader()
  let first: Uint8Array | undefined
  while (!first) {
    if (signal.aborted) throw signal.reason
    const result = await reader.read()
    if (result.done) return cloneResponseWithoutBody(upstream)
    if (result.value.byteLength > 0) first = result.value
  }
  const body = new ReadableStream<Uint8Array>({
    start(controller) { controller.enqueue(first as Uint8Array) },
    async pull(controller) {
      try {
        const result = await reader.read()
        if (result.done) controller.close()
        else controller.enqueue(result.value)
      } catch (error) {
        controller.error(error)
      }
    },
    async cancel(reason) { await reader.cancel(reason) }
  })
  return new Response(body, responseInit(upstream))
}

export async function streamGatewayResponse(
  upstream: Response,
  response: ServerResponse,
  scan: ProviderGatewayUsageScanner,
  signal: AbortSignal
): Promise<void> {
  if (!upstream.body) {
    response.end()
    return
  }
  const reader = upstream.body.getReader()
  try {
    while (true) {
      if (signal.aborted) throw signal.reason
      const { done, value } = await reader.read()
      if (done) break
      scan.push(value)
      if (!response.write(value)) await once(response, 'drain')
    }
    response.end()
  } finally {
    if (signal.aborted) await reader.cancel(signal.reason).catch(() => undefined)
  }
}

export class ProviderGatewayUsageScanner {
  private readonly chunks: Uint8Array[] = []
  private bytes = 0
  private truncated = false

  constructor(private readonly contentType: string) {}

  push(chunk: Uint8Array): void {
    if (this.truncated) return
    if (this.bytes + chunk.byteLength > MAX_USAGE_SCAN_BYTES) {
      this.truncated = true
      this.chunks.length = 0
      return
    }
    this.bytes += chunk.byteLength
    this.chunks.push(chunk)
  }

  usage(): ProviderGatewayUsageRecord['usage'] {
    if (this.truncated || this.chunks.length === 0) return undefined
    const text = Buffer.concat(this.chunks.map((chunk) => Buffer.from(chunk))).toString('utf8')
    const google = new GoogleUsage()
    let usage: ProviderGatewayUsageRecord['usage']
    const collect = (raw: string): boolean => {
      try {
        const snapshot = normalizeGatewayUsage(JSON.parse(raw) as unknown, google)
        if (snapshot) usage = { ...usage, ...snapshot }
        return true
      } catch { return false }
    }
    if (!this.contentType.toLowerCase().includes('text/event-stream')) {
      collect(text)
      return usage
    }
    for (const frame of text.split(/\r?\n\r?\n/)) {
      const data = frame.split(/\r?\n/).filter(line => line.startsWith('data:')).map(line => line.slice(5).trim())
      if (!data.length) continue
      if (data[0] === '[DONE]') break
      if (!collect(data.join('\n')) && data.length > 1) {
        // Some compatible endpoints omit blank lines between complete data records.
        for (const line of data) {
          if (line === '[DONE]') return usage
          collect(line)
        }
      }
    }
    return usage
  }
}

function normalizeGatewayUsage(value: unknown, google: GoogleUsage): ProviderGatewayUsageRecord['usage'] {
  if (!isRecord(value)) return undefined
  const response = isRecord(value.response) ? value.response
    : value.type === 'message_start' && isRecord(value.message) ? value.message : value
  const raw = isRecord(response.usage) ? response.usage : response.usageMetadata
  if (!isRecord(raw)) return undefined
  if (['promptTokenCount', 'candidatesTokenCount', 'thoughtsTokenCount', 'cachedContentTokenCount'].some(key => key in raw)) {
    google.observe(raw)
    return google.reported()
  }
  return messageUsage(raw)
}

function cloneResponseWithoutBody(response: Response): Response {
  return new Response(null, responseInit(response))
}

function responseInit(response: Response): ResponseInit {
  return { status: response.status, statusText: response.statusText, headers: response.headers }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}
