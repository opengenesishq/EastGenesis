/** Main-process budget inputs; never accepted from tool arguments or renderer IPC. */
export interface RequestBudgetScope {
  /** Earliest absolute deadline of the owning Goal and active Run, independent of the amount. */
  billingDeadlineAt?: number
  /** Stable canonical memberships, including groups that do not yet have a limit. */
  aggregateBudgetIds?: string[]
  aggregateBudgets?: Array<{ id: string; sessionIds: string[]; limitUsd?: number; textSpentUsd: number;
    textCostFloors?: Array<{ id: string; sessionIds: string[]; observedUsd: number; minimumUsd: number }> }>
  sessionId: string
  sdkSessionId?: string
  /** A task binding taken from the owning main-process session at reservation time. */
  taskOwner?: { projectId: string; goalId: string; workItemId: string; createdAt: number }
  sessionTextCostUsd: number
  sessionLimitUsd?: number
  monthlyLimitUsd?: number
  /** Compatibility input for hosts that supply only an aggregate. Native admission uses dated observations. */
  monthlyTextSpentUsd: number
  monthlyObservations?: import('./monthly-request-usage').MonthlyObservation[]
  observedSessions: Array<{ id: string; sdkSessionId?: string; costUsd: number }>
}

export interface RequestBudgetReservation {
  id: string
  kind: 'model' | 'media'
  sessionKey: string
  taskOwnerDigest?: string
  providerId: string
  model?: string
  estimatedUsd?: number
  /** Priced partial counters on an interrupted request. Never a final bill. */
  observedUsd?: number
  actualUsd?: number
  /** A confirmed local allocation, distinct from an authenticated provider bill. */
  operatorReceipt?: { referenceHash: string; reviewedAt: number; previousObservedUsd?: number }
  status: 'reserved' | 'settled' | 'unknown' | 'released'
  createdAt: number
  updatedAt: number
}

export interface BudgetSession {
  key: string
  sessionIds: string[]
  sdkSessionId?: string
  /** Retained when history is removed or concurrent siblings are not projected yet. */
  aggregateBudgetIds?: string[]
  baselineTextUsd: number
  observedTextUsd: number
  observedAt?: number
  createdAt: number
}

export interface RequestBudgetDocument {
  schemaVersion: 1
  sessions: BudgetSession[]
  reservations: RequestBudgetReservation[]
}

export interface RequestBudgetSnapshot {
  aggregateRemainingUsd?: number[]
  aggregateUsage?: RequestBudgetAggregateUsage[]
  /** Settled text only; excludes media and live reservations. Missing if any
   * completed text request lacks an actual priced usage result. */
  actualTextCostUsd?: number
  sessionSpentUsd: number
  monthlySpentUsd: number
  sessionRemainingUsd?: number
  monthlyRemainingUsd?: number
  sessionUnknown: boolean
  monthlyUnknown: boolean
}

/** A read projection of the same accounting used at request admission. */
export interface RequestBudgetAggregateUsage {
  id: string
  recordedSpentUsd: number
  accountedUsd: number
  reservedUsd: number
  reservedCount: number
  unpricedReservedCount: number
  uncertainHeldUsd: number
  uncertainCount: number
  remainingUsd?: number
  admissionBlocked: boolean
}

export interface ReserveRequestBudgetInput {
  rootDir: string
  id: string
  kind: RequestBudgetReservation['kind']
  providerId: string
  model?: string
  estimatedUsd?: number
  scope: RequestBudgetScope
  now?: number
}
