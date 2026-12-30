import type { ArgumentMove } from './argument-moves'

export type DecisionKind = 'met' | 'below_threshold' | 'incomplete' | 'failed_check' | 'missing_data' | 'conflict' | 'unknown'

/** A static counterexample on the read-back version. One-based positions
 * only. A uniquely matching argument value does not imply a repair. */
export interface AssertionMismatch {
  assertion: number
  outputSlot: number
  fromParameter: number
  expectedValueMatchesParameter?: number
}

/** Main-process projection of a confirmed ordered edit. The source is the
 * redacted relative target from the user's list, never a local backup path. */
export interface CodeEditReceipt {
  source: string
  line: number
  bytes: number
  fingerprint: string
  unchangedSelection?: true
  argumentMoves?: ArgumentMove[]
}

/** Derived from the exact, already authorized historical record. No paths,
 * access tokens, question contents, source text or live file handles. */
export interface DecisionProof {
  finding: DecisionKind
  modelFinding: DecisionKind
  check: 'citations' | 'missing_data' | 'conflict' | 'count'
  sources: Array<{
    name: string
    fingerprint: string
    lines: number[]
  }>
}

/** Historical tool evidence from one host turn. Not a delivery verdict.
 * It contains no raw model text, file contents, absolute paths or grants. */
export interface FileTurnReceipt {
  version: 1
  reads: number
  citedSources?: { complete: number; total: number }
  /** Latest confirmed writes with a matching full readback, by requested file. */
  codeReview?: { verified: number; total: number }
  confirmed: number
  failed: number
  pending: number
  outputs: Array<{
    name: string
    bytes: number
    fingerprint: string
    readback?: 'same' | 'different'
    readbackRequired?: true
    laterError?: true
    /** A static comparison of a pure selector, never a project test result. */
    unchangedSelection?: true
    /** Static source positions at write time. Not a test or a correctness verdict. */
    argumentMoves?: ArgumentMove[]
    assertionMismatch?: AssertionMismatch
    decision?: DecisionProof
  }>
}
