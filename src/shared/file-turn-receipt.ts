export type DecisionKind = 'met' | 'below_threshold' | 'incomplete' | 'failed_check' | 'missing_data' | 'conflict' | 'unknown'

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
    decision?: DecisionProof
  }>
}
