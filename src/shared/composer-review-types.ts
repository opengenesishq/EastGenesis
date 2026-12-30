export type RevisionTopic = 'owner' | 'deadline' | 'amount' | 'restriction' | 'pending' | 'completed' | 'revoked' | 'reinstated' | 'changed' | 'dispute'
export type SourceNote = {
  seq: number
  messageId?: string
  sentence: number
  text: string
  topics: RevisionTopic[]
  earlier?: RevisionTopic[]
  needsReview?: boolean
}
export interface OutboundResponseReceipt {
  phase: 'turn' | 'summary'
  history: 'inline' | 'local_replay' | 'server_reference' | 'none'
  model: string
  provider: string
  origin: string
  /** A transport call was made locally. Null does not establish server receipt. */
  status: number | null
  requestTag?: string
  elapsedMs?: number
  bodyBytes?: number
  bodyDigest?: string
  sources: string[]
}
export interface SessionSourceReview {
  notes: SourceNote[]
  receipts: (OutboundResponseReceipt & { seq: number })[]
  omittedReceipts: number
  replayLimits?: { turns: number; units: number; clippedUserSeqs: number[] }
  omitted: number
  truncated: boolean
}
export type DraftCopyResult = 'saved' | 'cancelled' | 'exists' | 'failed'
