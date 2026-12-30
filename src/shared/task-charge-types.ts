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

export interface TaskChargeList {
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
  listTaskCharges(sessionId: string): Promise<TaskChargeList>
  confirmTaskCharge(sessionId: string, input: ChargeReviewInput): Promise<ChargeReviewResult>
}

export function reviewedAmount(input: unknown): number | undefined {
  if (typeof input !== 'string' || !/^(?:0|[1-9]\d{0,6})(?:\.\d{1,9})?$/.test(input)) return
  const usd = Number(input)
  const [whole, fraction = ''] = input.split('.')
  if (Number.isSafeInteger(Math.round(usd * 1e9)) && usd.toFixed(9) === whole + '.' + fraction.padEnd(9, '0')) return usd
}
