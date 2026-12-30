import { earlierBillingDeadline } from '../../shared/goal-billing-deadline'
import { assertReservedRequestBudget, reserveRequestBudget, settleRequestBudget, type RequestBudgetScope } from '../budget/request-budget-store'
import type { VoiceTarget } from './service'

/** A prepared voice request is still local. A rejected upload releases the hold. */
export function reserveVoiceInputBudget(rootDir: string, requestId: string, target: Pick<VoiceTarget, 'providerId' | 'model'>,
  readScope: () => RequestBudgetScope) {
  const input = { rootDir, id: `voice-input:${requestId}`, kind: 'media' as const, providerId: target.providerId, model: target.model }
  const reserved = readScope()
  const admission = reserveRequestBudget({ ...input, scope: reserved })
  if (admission.reused) throw new Error('此语音请求已有用量记录，不能重复发送。')
  let sent = false
  return {
    sent() {
      if (sent) throw new Error('此语音请求已发送。')
      const current = readScope()
      const billingDeadlineAt = earlierBillingDeadline(reserved.billingDeadlineAt, current.billingDeadlineAt)
      assertReservedRequestBudget({ ...input, scope: { ...current, billingDeadlineAt } })
      sent = true
    },
    finish() {
      settleRequestBudget({ rootDir, id: input.id, status: sent ? 'unknown' : 'released', ...(sent ? {} : { actualUsd: 0 }) })
    }
  }
}
