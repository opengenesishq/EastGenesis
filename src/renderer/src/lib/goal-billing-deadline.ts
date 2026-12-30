import { isBillingDeadlineAt } from '../../../shared/goal-billing-deadline'

/** datetime-local is a wall clock. Store only absolute times across restarts. */
export function localBillingDeadline(value?: number): string {
  if (!isBillingDeadlineAt(value)) return ''
  const date = new Date(value)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

export class InvalidBillingDeadline extends RangeError {}

export function parseBillingDeadline(raw: string, existing?: number): number | undefined {
  const value = raw.trim()
  if (!value) return undefined
  // Keep seconds, milliseconds and the original offset in a repeated DST hour.
  if (existing !== undefined && value === localBillingDeadline(existing)) return existing
  const stamp = new Date(value.replace(/^(\d{5,6})-/, (_, year: string) => `+${year.padStart(6, '0')}-`)).getTime()
  // Reject dates normalized by Date, including skipped local hours.
  if (!isBillingDeadlineAt(stamp) || localBillingDeadline(stamp) !== value) throw new InvalidBillingDeadline()
  return stamp
}

export function billingDeadlineHint(zh: boolean): string {
  return zh ? '按本地时间停止新增收费请求。已发出的请求仍可能计费。' :
    'Use local time. New billable requests stop at this time. Requests already sent may still incur charges.'
}

export function goalAmountHint(zh: boolean): string {
  return zh ? '留空或填 0 表示不设目标金额上限。' : 'Leave blank or enter 0 for no goal spending cap.'
}

export function invalidBillingDeadlineMessage(zh: boolean): string {
  return zh ? '请选择有效的本地日期和时间。' : 'Choose a valid local date and time.'
}
