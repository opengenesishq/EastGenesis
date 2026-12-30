/** Local, operator-reviewed receipts only. No provider account or payment API. */
export interface TaskChargeRow {
  token: string
  requestCode: string
  kind: 'model' | 'media'
  providerCode: string
  model: string
  at: number
  estimate?: number
  observed?: number
  receipt?: { usd: number; reviewedAt: number; referenceTag: string }
}

/** Links only. Opening another session never transfers its receipt token. */
export interface PendingChargeTask { sessionId: string; pending: number; createdAt: number }

export function goalChargeNotice(action: 'send' | 'switch', zh: boolean, pending: boolean): string {
  const operation = action === 'send' ? (zh ? '消息未发送。' : 'Message not sent. ')
    : (zh ? '模型未切换。' : 'Model unchanged. ')
  if (!pending) return operation + (zh ? '此目标仍有请求正在计费，请等待请求完成后再试。'
    : 'A request for this goal is still in progress. Wait for it to finish before retrying.')
  return operation + (zh ? '此目标有费用待核对。请打开原任务，逐笔核对账单后再试。'
    : 'This goal has unresolved charges. Open the original task and check each charge before retrying.')
}

/** Electron can add its own prefix to errors thrown by a model-change IPC. */
export function isPendingGoalNotice(error: string): boolean {
  const message = error.replace(/^Error invoking remote method 'sessions:set(?:Model|RoutingControl)': Error: /, '')
  return [true, false].some(zh => message === goalChargeNotice('send', zh, true) ||
    message === goalChargeNotice('switch', zh, true))
}

export interface TaskChargeList {
  sources?: PendingChargeTask[]
  sessionId: string
  goalId: string
  workItemId: string
  pending: number
  reviewed: number
  rows: TaskChargeRow[]
}

export interface ChargeReviewInput {
  token: string
  amount: string
  /** SHA-256 of an operator's reference to one line of a redacted statement. */
  referenceHash: string
}

export type ChargeReviewResult = 'recorded' | 'dismissed' | 'busy' | 'stale' | 'duplicate' | 'invalid' | 'unavailable'
export interface TaskChargeApi {
  getMonthlyCharges(): Promise<import('./budget').MonthReadout>
  listTaskCharges(sessionId: string, includeSources?: boolean): Promise<TaskChargeList>
  confirmTaskCharge(sessionId: string, input: ChargeReviewInput): Promise<ChargeReviewResult>
}

export function reviewedAmount(input: unknown): number | undefined {
  if (typeof input !== 'string' || !/^(?:0|[1-9]\d{0,6})(?:\.\d{1,9})?$/.test(input)) return
  const usd = Number(input)
  const [whole, fraction = ''] = input.split('.')
  if (Number.isSafeInteger(Math.round(usd * 1e9)) && usd.toFixed(9) === whole + '.' + fraction.padEnd(9, '0')) return usd
}
