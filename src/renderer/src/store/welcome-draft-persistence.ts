import { AUTO_MODEL } from '../../../shared/types'
import type {
  WelcomeComputeSelectionSource,
  WelcomeDraftState
} from './welcome-draft'

export const WELCOME_DRAFT_STORAGE_KEY = 'caogen.welcome-draft.v1'
export const WELCOME_DRAFT_SCHEMA_VERSION = 5

const MAX_TEXT_LENGTH = 200_000
const MAX_PATH_LENGTH = 32_768
const MAX_ID_LENGTH = 2_048
const DRIVE_MODES = new Set(['spark', 'core', 'forge', 'command', 'genesis'])
const ROUTING_MODES = new Set(['fixed', 'provider', 'global'])
const PERMISSION_MODES = new Set(['default', 'acceptEdits', 'plan', 'bypassPermissions'])
const TASK_STRATEGIES = new Set(['view', 'plan', 'execute'])

export function loadWelcomeDraft(
  fallback: WelcomeDraftState,
  storage: Storage | null = resolveStorage()
): WelcomeDraftState {
  if (!storage) return fallback
  try {
    const raw = storage.getItem(WELCOME_DRAFT_STORAGE_KEY)
    if (!raw) return fallback
    const payload = JSON.parse(raw) as { schemaVersion?: unknown; draft?: unknown }
    const draft = payload.schemaVersion === WELCOME_DRAFT_SCHEMA_VERSION
      ? parseDraft(payload.draft, false)
      : payload.schemaVersion === 4 || payload.schemaVersion === 3 || payload.schemaVersion === 2
        ? parseDraft(payload.draft, false)
      : payload.schemaVersion === 1
        ? parseDraft(payload.draft, true)
        : null
    if (draft) {
      if (payload.schemaVersion !== WELCOME_DRAFT_SCHEMA_VERSION) persistWelcomeDraft(draft, storage)
      return draft
    }
    storage.removeItem(WELCOME_DRAFT_STORAGE_KEY)
  } catch {
    try { storage.removeItem(WELCOME_DRAFT_STORAGE_KEY) } catch { /* best-effort recovery */ }
  }
  return fallback
}

export function persistWelcomeDraft(
  draft: WelcomeDraftState,
  storage: Storage | null = resolveStorage()
): void {
  if (!storage) return
  try {
    if (isEmptyDraft(draft)) storage.removeItem(WELCOME_DRAFT_STORAGE_KEY)
    else storage.setItem(
      WELCOME_DRAFT_STORAGE_KEY,
      JSON.stringify({ schemaVersion: WELCOME_DRAFT_SCHEMA_VERSION, draft })
    )
  } catch {
    // The in-memory draft remains usable when storage is unavailable or full.
  }
}

/** A pre-migration fork may be parked beside a newer home draft. Never add a new fork here. */
export interface PendingWelcomeFork { draft: WelcomeDraftState; ambiguous: boolean; owners?: string }

function readLegacySlot(storage: Storage): { pending: PendingWelcomeFork; home?: WelcomeDraftState } | undefined {
  const raw = storage.getItem(WELCOME_DRAFT_STORAGE_KEY)
  if (!raw) return undefined
  const payload = JSON.parse(raw)
  if (payload?.schemaVersion !== WELCOME_DRAFT_SCHEMA_VERSION) return undefined
  const draft = parseDraft(payload.draft, false)
  if (!draft) return undefined
  const parked = draft.forkFromSdkSessionId ? draft : parseDraft(payload.pendingFork, false)
  if (!parked?.forkFromSdkSessionId) return undefined
  return {
    pending: {
      draft: parked, ambiguous: payload.ambiguousFork === true,
      owners: validString(payload.forkOwners, 64_000) ? payload.forkOwners : undefined
    },
    home: draft.forkFromSdkSessionId ? undefined : draft
  }
}

export function pendingWelcomeFork(): PendingWelcomeFork | undefined {
  const storage = resolveStorage()
  try { return storage ? readLegacySlot(storage)?.pending : undefined } catch { return undefined }
}

export function persistWelcomeHome(draft: WelcomeDraftState): void {
  const storage = resolveStorage()
  if (!storage || draft.forkFromSdkSessionId) return
  try {
    const pending = readLegacySlot(storage)?.pending
    if (!pending) return persistWelcomeDraft(draft, storage)
    storage.setItem(WELCOME_DRAFT_STORAGE_KEY, JSON.stringify({
      schemaVersion: WELCOME_DRAFT_SCHEMA_VERSION, draft, pendingFork: pending.draft,
      ambiguousFork: pending.ambiguous, forkOwners: pending.owners
    }))
  } catch { /* Keep the earlier slot intact on read, quota or serialization failure. */ }
}

/** Only retire the exact legacy record this window resolved. Never overwrite a newer home. */
export function settleWelcomeFork(
  expected: WelcomeDraftState, action: 'ambiguous' | 'bind' | 'retire', owners?: string
): void {
  const storage = resolveStorage()
  if (!storage) return
  try {
    const record = readLegacySlot(storage)
    if (!record || JSON.stringify(record.pending.draft) !== JSON.stringify(expected)) return
    if (action !== 'retire') {
      if (action === 'bind' && (record.pending.ambiguous || record.pending.owners)) return
      storage.setItem(WELCOME_DRAFT_STORAGE_KEY, JSON.stringify({
        schemaVersion: WELCOME_DRAFT_SCHEMA_VERSION, draft: record.home ?? expected,
        ...(record.home ? { pendingFork: expected } : {}), ambiguousFork: action === 'ambiguous', forkOwners: owners
      }))
    } else if (!record.pending.ambiguous) {
      if (record.home) persistWelcomeDraft(record.home, storage)
      else storage.removeItem(WELCOME_DRAFT_STORAGE_KEY)
    }
  } catch { /* A failed cleanup must not erase another draft. */ }
}

function resolveStorage(): Storage | null {
  if (typeof window === 'undefined') return null
  try { return window.localStorage } catch { return null }
}

function parseDraft(value: unknown, legacy: boolean): WelcomeDraftState | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const draft = value as Record<string, unknown>
  if (!validDraftFields(draft, legacy)) return null
  return {
    text: draft.text, projectChoice: draft.projectChoice, cwd: draft.cwd, driveMode: draft.driveMode,
    routingMode: draft.routingMode, providerId: draft.providerId, model: draft.model, permissionMode: draft.permissionMode,
    taskStrategy: draft.taskStrategy, ...(draft.localPlanOnly === true ? { localPlanOnly: true } : {}),
    forkFromSdkSessionId: draft.forkFromSdkSessionId,
    forkCheckpointId: draft.forkCheckpointId, forkSourceTitle: draft.forkSourceTitle,
    draftVersion: Number.isSafeInteger(draft.draftVersion) ? draft.draftVersion : 0,
    computeSelectionSource: legacy
      ? inferLegacyComputeSelectionSource(draft)
      : draft.computeSelectionSource as WelcomeComputeSelectionSource
  } as unknown as WelcomeDraftState
}

function validDraftFields(draft: Record<string, unknown>, legacy: boolean): boolean {
  return [
    validString(draft.text, MAX_TEXT_LENGTH),
    validNullableString(draft.projectChoice, MAX_ID_LENGTH),
    validNullableString(draft.cwd, MAX_PATH_LENGTH),
    validNullableSet(draft.driveMode, DRIVE_MODES),
    validComputeSelectionSource(draft.computeSelectionSource, legacy),
    ROUTING_MODES.has(String(draft.routingMode)),
    validNullableString(draft.providerId, MAX_ID_LENGTH),
    validNullableString(draft.model, MAX_ID_LENGTH),
    validNullableSet(draft.permissionMode, PERMISSION_MODES),
    validOptionalSet(draft.taskStrategy, TASK_STRATEGIES),
    draft.localPlanOnly === undefined || draft.localPlanOnly === true,
    validForkFields(draft)
  ].every(Boolean)
}

function validNullableSet(value: unknown, allowed: Set<string>): boolean {
  return value === null || allowed.has(String(value))
}

function validOptionalSet(value: unknown, allowed: Set<string>): boolean {
  return value === undefined || allowed.has(String(value))
}

function validComputeSelectionSource(value: unknown, legacy: boolean): boolean {
  return legacy || value === 'default' || value === 'user'
}

function validForkFields(draft: Record<string, unknown>): boolean {
  return [
    validOptionalString(draft.forkFromSdkSessionId, MAX_ID_LENGTH),
    validOptionalString(draft.forkCheckpointId, MAX_ID_LENGTH),
    draft.forkCheckpointId === undefined || draft.forkFromSdkSessionId !== undefined,
    validOptionalString(draft.forkSourceTitle, MAX_ID_LENGTH)
  ].every(Boolean)
}

function inferLegacyComputeSelectionSource(
  draft: Record<string, unknown>
): WelcomeComputeSelectionSource {
  return draft.routingMode === 'global' && (draft.model === null || draft.model === AUTO_MODEL)
    ? 'default'
    : 'user'
}

function validString(value: unknown, maxLength: number): value is string {
  return typeof value === 'string' && value.length <= maxLength
}

function validNullableString(value: unknown, maxLength: number): value is string | null {
  return value === null || validString(value, maxLength)
}

function validOptionalString(value: unknown, maxLength: number): value is string | undefined {
  return value === undefined || validString(value, maxLength)
}

function isEmptyDraft(draft: WelcomeDraftState): boolean {
  return draft.text === '' && draft.projectChoice === null && draft.cwd === null && draft.driveMode === null
    && draft.computeSelectionSource === 'default' && draft.routingMode === 'global'
    && draft.providerId === null && draft.model === null
    && draft.permissionMode === null && draft.taskStrategy === undefined && !draft.localPlanOnly
    && draft.forkFromSdkSessionId === undefined && draft.forkCheckpointId === undefined
    && draft.forkSourceTitle === undefined
}
