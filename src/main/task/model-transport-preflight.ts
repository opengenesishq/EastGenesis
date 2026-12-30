import { ModelRouteError } from '../model/model-route-error'

export type BeforeModelTransport = (wireBody: unknown) => void
export type PrepareModelTransport = (
  prepare: (send: typeof fetch) => Promise<Response>,
  refuse: (error: unknown) => Error
) => Promise<Response>

/**
 * One gate per persisted attempt. Wire approval and transport invocation are
 * distinct: credential redemption and local policy checks can still fail after
 * approval. Only the native preparation callback can attest that no send took
 * place. Opaque operations (including other adapters) remain conservative.
 */
export class ModelTransportPreflight {
  private closed = false
  private approved = false
  private preparing = false
  private dispatched = false
  private failure?: Error

  constructor(private readonly verify: BeforeModelTransport) {}

  get denied(): Error | undefined { return this.failure }

  close(): void { this.closed = true }

  readonly beforeTransport: BeforeModelTransport = body => {
    if (this.closed || this.approved) throw duplicateSend()
    if (this.failure) throw this.failure
    try { this.verify(body) }
    catch (error) {
      this.failure = error instanceof Error ? error : unavailable()
      throw this.failure
    }
    this.approved = true
  }

  readonly prepare: PrepareModelTransport = async (prepare, refuse) => {
    if (this.failure) throw this.failure
    if (this.closed || this.preparing || this.approved) throw duplicateSend()
    this.preparing = true
    try {
      const response = await prepare((url, init) => {
        if (this.failure) throw this.failure
        if (this.closed || !this.preparing || !this.approved || this.dispatched) throw duplicateSend()
        // Even a synchronous throw from fetch cannot prove non-delivery.
        this.dispatched = true
        return fetch(url, init)
      })
      if (!this.dispatched) throw unavailable()
      return response
    } catch (error) {
      if (this.closed || this.dispatched) throw error
      if (!this.failure) {
        try { this.failure = refuse(error) }
        catch { this.failure = unavailable() }
      }
      throw this.failure
    } finally {
      this.preparing = false
    }
  }
}

function duplicateSend() {
  return new ModelRouteError('ROUTING_INVALID_BUDGET', '一次费用预留不能重复发送请求。')
}

function unavailable() {
  return new ModelRouteError('ROUTING_MANUAL_TARGET_UNAVAILABLE', '未发送本次请求，请重新核对连接与发送权限。')
}
