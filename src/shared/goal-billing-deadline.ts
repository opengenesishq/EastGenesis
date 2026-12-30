/** Absolute UTC milliseconds. The delivery date and routine cadence are independent. */
export function isBillingDeadlineAt(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= 8_640_000_000_000_000
}

/** A running or already prepared request can be tightened, never silently extended. */
export function earlierBillingDeadline(first?: number, second?: number): number | undefined {
  if (first === undefined) return second
  if (second === undefined) return first
  return Math.min(first, second)
}
