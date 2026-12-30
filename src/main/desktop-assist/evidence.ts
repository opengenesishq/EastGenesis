import type {
  DesktopApproval, DesktopAssistMode, DesktopReceipt, DesktopReceiptStep, DesktopStepOutcome
} from '../../shared/desktop-assist-types'

const evidenceByOperation: Record<DesktopApproval['op'], readonly DesktopStepOutcome[]> = {
  read: ['read'], point: ['shown', 'diagram'], set: ['value'], invoke: ['changed'],
  select: ['selected'], toggle: ['toggle'], up: ['scrolled'], down: ['scrolled']
}

/** Only the main-process descriptor and the worker's readback can settle a step.
 * An approval alone never counts as dispatch. An interrupted dispatch remains
 * uncertain, even if a later model message claims the opposite. */
export class DesktopAttempt {
  private entry: DesktopReceiptStep = { op: 'unknown', outcome: 'blocked' }
  private dispatched = false
  private closed = false
  describe({ op, ref }: Pick<DesktopApproval, 'op' | 'ref'>): void {
    if (this.closed || this.dispatched || this.entry.op !== 'unknown' || !Object.hasOwn(evidenceByOperation,op)) return
    this.entry = { op, outcome: 'cancelled', ...(ref && /^\d{1,3}\.\d{1,3}$/.test(ref) ? {ref} : {}) }
  }
  dispatch(): void {
    if (this.closed || this.dispatched) return
    this.dispatched = true
    this.entry.outcome = 'unconfirmed'
  }
  observe(result: DesktopStepOutcome): void {
    const {op} = this.entry
    if (this.closed || !this.dispatched || op === 'unknown' || this.entry.outcome !== 'unconfirmed') return
    if (evidenceByOperation[op].includes(result)) this.entry.outcome = result
  }
  settle(reason?: string): void {
    if (this.closed) return
    this.closed = true
    if (this.dispatched) return
    if (reason === 'user-denied') this.entry.outcome = 'declined'
    else if (reason === 'runtime-interrupted' || reason === 'authorization-lost') this.entry.outcome = 'cancelled'
    else this.entry.outcome = 'blocked'
  }
  snapshot(): DesktopReceiptStep { return { ...this.entry } }
}

export class DesktopEvidence {
  private readonly attempts: DesktopAttempt[] = []
  private omitted = 0
  constructor(private readonly mode: DesktopAssistMode) {}
  begin(): DesktopAttempt {
    const attempt = new DesktopAttempt()
    if (this.attempts.length < 64) this.attempts.push(attempt)
    else this.omitted++
    return attempt
  }
  receipt(): DesktopReceipt {
    return { version: 1, mode: this.mode, steps: this.attempts.map(a => a.snapshot()),
      ...(this.omitted ? { omitted: this.omitted } : {}) }
  }
}
