export type EGApprovalStatus = 'pending' | 'approved' | 'rejected' | 'expired' | 'failed'
type RequestState = Exclude<EGApprovalStatus, 'pending'> | 'submitting'

/** 会话和请求分别编码，保留数字、字符串的身份区别。 */
export function approvalKey(sessionId?: string, requestId?: string | number): string | undefined {
  if (typeof sessionId !== 'string' || !sessionId.trim()) return
  if (typeof requestId === 'string' ? !requestId.trim() : !Number.isFinite(requestId)) return
  return JSON.stringify([sessionId, requestId])
}

/**
 * 由会话/列表持有，让同一请求的多张卡片和重挂载共享提交状态。
 * 这里只防重复派发，核对结果由调用方提供。没有定时解锁或自动重发。
 */
export function createEGApprovalRequests() {
  const states = new Map<string, RequestState>()
  const listeners = new Set<() => void>()
  function notify(): void {
    for (const listener of listeners) listener()
  }
  return {
    subscribe(listener: () => void): () => void {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    get(key: string): RequestState | undefined {
      return states.get(key)
    },
    begin(key: string): boolean {
      if (states.has(key)) return false
      // 先同步占位，再通知视图和派发，覆盖同一帧内的竞争点击。
      states.set(key, 'submitting')
      notify()
      return true
    },
    settle(sessionId: string, requestId: string | number, result: Exclude<EGApprovalStatus, 'pending'>): void {
      const key = approvalKey(sessionId, requestId)
      if (!key) return
      const previous = states.get(key)
      if (previous === result || (previous && previous !== 'submitting' && previous !== 'failed')) return
      states.set(key, result)
      notify()
    },
    /** 仅在调用方复查确认仍待审批时调用。终态不能被旧的 pending 回写重新激活。 */
    confirmPending(sessionId: string, requestId: string | number): void {
      const key = approvalKey(sessionId, requestId)
      if (key && states.get(key) === 'failed') {
        states.delete(key)
        notify()
      }
    }
  }
}

export type EGApprovalRequests = ReturnType<typeof createEGApprovalRequests>
