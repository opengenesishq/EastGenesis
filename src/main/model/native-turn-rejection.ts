import type { ContextOverflow } from '../../shared/types'
import { isDigitalWorkerProviderDispatchDeniedError } from '../digital-worker/session-action-policy'
import { OutboundContextPolicyError } from '../project-workspace/outbound-context-policy'
import { isModelRouteError } from './model-route-error'
import { NativeContextOverflowError } from './native-request-cost'
import { ModelContextHandoffError } from './context-handoff-error'

/** Product policy failures must finish the turn before provider recovery or
 * provider-health accounting, including failures at the physical request gate. */
export function nativeTurnRejection(error: unknown, messageId?: string, turnHadToolEvents = false): {
  message: string
  subtype: 'policy-denied' | 'outbound-policy-denied' | 'routing-blocked' | 'handoff-blocked'
  contextOverflow?: ContextOverflow
  cancelledAttemptId?: string
} | undefined {
  if (error instanceof ModelContextHandoffError) {
    return { message: error.message, subtype: 'handoff-blocked' }
  }
  if (isDigitalWorkerProviderDispatchDeniedError(error)) {
    return { message: error.message, subtype: 'policy-denied' }
  }
  if (error instanceof OutboundContextPolicyError) {
    return { message: error.message, subtype: 'outbound-policy-denied' }
  }
  if (error instanceof NativeContextOverflowError && messageId) {
    return {
      message: turnHadToolEvents ? '工具调用后的请求超出模型容量，已停止继续发送。请先核对工具执行结果。' : error.message,
      subtype: 'routing-blocked',
      contextOverflow: {
        source: turnHadToolEvents ? 'tool' : error.source,
        messageId,
        used: error.used,
        limit: error.limit
      }
    }
  }
  if (isModelRouteError(error)) return {
    message: error.message,
    subtype: 'routing-blocked',
    ...(error.cancelledAttemptId && messageId && !turnHadToolEvents ? { cancelledAttemptId: error.cancelledAttemptId } : {})
  }
  return undefined
}
