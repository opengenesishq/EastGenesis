import type { CaoGenDriveMode, CreateSessionOptions, PermissionModeId, TaskStrategy, HistoryEntry, SessionMeta } from '../../../shared/types'
import {
  sessionConversationSource, SESSION_SOURCE_CHANGED, type SessionConversationSource
} from '../../../shared/session-conversation-source'
import {
  loadWelcomeDraft, pendingWelcomeFork, persistWelcomeDraft, persistWelcomeHome, settleWelcomeFork
} from './welcome-draft-persistence'
import { isDeletedComposerDraft } from './composer-draft-persistence'

export type WelcomeRoutingMode = 'fixed' | 'provider' | 'global'
export type WelcomeComputeSelectionSource = 'default' | 'user'

export interface WelcomeDraftState {
  draftVersion?: number
  text: string
  projectChoice: string | null
  cwd: string | null
  driveMode: CaoGenDriveMode | null
  computeSelectionSource: WelcomeComputeSelectionSource
  routingMode: WelcomeRoutingMode
  providerId: string | null
  model: string | null
  permissionMode: PermissionModeId | null
  taskStrategy?: TaskStrategy
  /** Keep an offline choice across navigation and a connection recovering while typing. */
  localPlanOnly?: true
  forkFromSdkSessionId?: string
  forkCheckpointId?: string
  forkSourceTitle?: string
}

export interface WelcomeDraftSlice {
  welcomeDraft: WelcomeDraftState
  welcomeForkPending: boolean
  bindWelcomeFork(options: CreateSessionOptions, draft: WelcomeDraftState, text: string): CreateSessionOptions
  updateWelcomeDraft(patch: Partial<WelcomeDraftState>): void
  openWelcomeFork(source: WelcomeForkSource, draft: WelcomeDraftState): void
  leaveWelcomeFork(): void
  captureWelcomeForkReceipt(draft: WelcomeDraftState): () => void
  forgetWelcomeForks(remove: (source: WelcomeForkSource) => boolean): void
  reconcileWelcomeForks(history: HistoryEntry[], previous: HistoryEntry[]): void
  clearWelcomeDraft(): void
}

interface WelcomeForkSource {
  id: string
  binding: string
  expected: SessionConversationSource
  checkpointId?: string
}

/** A title or SDK session alone can identify several local history records. */
export function welcomeForkSource(entry: HistoryEntry | SessionMeta, checkpointId?: string): WelcomeForkSource {
  const identity = sessionConversationSource(entry)
  return {
    id: entry.id, checkpointId,
    binding: JSON.stringify(identity),
    expected: { ...identity, checkpointId }
  }
}

function matchesLegacyPlacement(item: HistoryEntry, draft: WelcomeDraftState): boolean {
  return item.cwd === draft.cwd && !!item.sdkSessionId?.trim() && !item.archived && !isDeletedComposerDraft(item.id) &&
    (draft.projectChoice === '__unassigned__' ? !!item.unassigned :
      draft.projectChoice === '__new_project__' ? !item.unassigned : draft.projectChoice === item.projectId)
}

// Only the existing legacy slot may hold these identities. They contain no
// messages, provider settings, titles or permissions.
function legacyOwners(history: HistoryEntry[], draft: WelcomeDraftState): string | undefined {
  const matches = history.filter(item => item.sdkSessionId?.trim() === draft.forkFromSdkSessionId?.trim())
  if (!matches.length || matches.some(item => !matchesLegacyPlacement(item, draft) || !item.id ||
      !Number.isFinite(item.createdAt) || history.some(other => other !== item && other.id === item.id))) return
  const owners = JSON.stringify(matches.map(item => welcomeForkSource(item).binding).sort())
  return owners.length <= 64_000 ? owners : undefined
}

// Cross-window deletion can precede the first history response. Only the
// previously verified local ids may invalidate a parked record at this point.
function recordedOwners(owners: string): WelcomeForkSource[] {
  try {
    const records: unknown = JSON.parse(owners)
    if (!Array.isArray(records)) return []
    return records.flatMap(binding => {
      if (typeof binding !== 'string') return []
      const expected = JSON.parse(binding) as SessionConversationSource
      return typeof expected?.id === 'string' ? [{ id: expected.id, expected, binding }] : []
    })
  } catch { return [] }
}

/** Verify against both the on-screen list and a fresh main-process projection before explicit disclosure. */
export function inspectLegacyWelcomeFork(history: HistoryEntry[], fresh: HistoryEntry[]): string | undefined {
  const saved = pendingWelcomeFork()
  if (!saved?.ambiguous || !saved.owners || saved.owners !== legacyOwners(history, saved.draft) ||
      saved.owners !== legacyOwners(fresh, saved.draft)) return
  return saved.draft.text
}

export function emptyWelcomeDraft(): WelcomeDraftState {
  return {
    text: '',
    draftVersion: 0,
    projectChoice: null,
    cwd: null,
    driveMode: null,
    computeSelectionSource: 'default',
    routingMode: 'global',
    providerId: null,
    model: null,
    permissionMode: null
  }
}

type WelcomeDraftStoreState = Pick<WelcomeDraftSlice, 'welcomeDraft'> & { welcomeForkPending?: boolean }

export function createWelcomeDraftSlice(
  set: (
    update: WelcomeDraftStoreState | ((state: WelcomeDraftStoreState) => WelcomeDraftStoreState)
  ) => void
): WelcomeDraftSlice {
  const initialDraft = loadWelcomeDraft(emptyWelcomeDraft())
  // Only the ordinary home draft occupies the existing durable slot. Branch
  // text is local to this renderer and cannot overwrite a user's home draft.
  const forks = new Map<string, { source: WelcomeForkSource; draft: WelcomeDraftState; edit: symbol }>()
  let current: WelcomeForkSource | undefined
  let edit = Symbol()
  let home: WelcomeDraftState | undefined
  const legacySlot = pendingWelcomeFork()
  let pending = legacySlot
  let resolvedLegacy: WelcomeForkSource | undefined
  let keepHome = !initialDraft.forkFromSdkSessionId
  const persistHome = legacySlot ? persistWelcomeHome : persistWelcomeDraft
  const slot = (source: WelcomeForkSource): string => JSON.stringify([source.id,source.binding,source.checkpointId])
  const remember = (draft: WelcomeDraftState): void => {
    if (current && draft.forkFromSdkSessionId) forks.set(slot(current), { source:current, draft, edit })
  }
  const releaseLegacySlot = (source: WelcomeForkSource | undefined): void => {
    if (source && resolvedLegacy && slot(resolvedLegacy) === slot(source) && legacySlot) {
      settleWelcomeFork(legacySlot.draft, 'retire')
      resolvedLegacy = undefined
    }
  }
  const restore = (draft: WelcomeDraftState): WelcomeDraftStoreState => {
    const welcomeDraft = { ...(home ?? emptyWelcomeDraft()), draftVersion: (draft.draftVersion ?? 0) + 1 }
    // Navigating back is not a new edit to the stored home draft.
    if (!draft.forkFromSdkSessionId) persistHome(welcomeDraft)
    else releaseLegacySlot(current)
    current = undefined
    home = undefined
    keepHome = true
    return { welcomeDraft }
  }
  const pruneForks: WelcomeDraftSlice['forgetWelcomeForks'] = remove => {
    for (const [key,item] of forks) if (remove(item.source)) forks.delete(key)
    if (resolvedLegacy && remove(resolvedLegacy)) releaseLegacySlot(resolvedLegacy)
    if (current && remove(current)) set(state => restore(state.welcomeDraft))
  }
  return {
    welcomeDraft: initialDraft.forkFromSdkSessionId ? emptyWelcomeDraft() : initialDraft,
    welcomeForkPending: !!pending,
    bindWelcomeFork(options, draft, text) {
      if (!options.forkFromSdkSessionId && !draft.forkFromSdkSessionId) return options
      const source = current?.expected
      if (!source || isDeletedComposerDraft(source.id) || draft.text.trim() !== text ||
          source.sdkSessionId !== options.forkFromSdkSessionId || draft.forkFromSdkSessionId !== source.sdkSessionId ||
          source.checkpointId !== options.forkCheckpointId || draft.forkCheckpointId !== source.checkpointId ||
          source.cwd !== draft.cwd || source.cwd.trim() !== options.cwd?.trim()) {
        throw new Error(`${SESSION_SOURCE_CHANGED} 所选历史会话或检查点已变更，草稿已保留。`)
      }
      return { ...options, conversationSource: { ...source } }
    },
    updateWelcomeDraft: (patch) =>
      set((state) => {
        const changesContent = Object.keys(patch).some(key => key !== 'draftVersion' && JSON.stringify(patch[key as keyof WelcomeDraftState]) !== JSON.stringify(state.welcomeDraft[key as keyof WelcomeDraftState]))
        if (current && changesContent) edit = Symbol()
        const welcomeDraft = { ...state.welcomeDraft, ...patch, draftVersion: (state.welcomeDraft.draftVersion ?? 0) + (changesContent ? 1 : 0) }
        if (!welcomeDraft.forkFromSdkSessionId) {
          if (changesContent) keepHome = true
          persistHome(welcomeDraft)
        }
        return { welcomeDraft }
      }),
    openWelcomeFork: (source, seed) => set(state => {
      const previous = state.welcomeDraft
      keepHome = true
      if (!previous.forkFromSdkSessionId) home = previous
      // A directly switched legacy fork no longer owns the durable slot.
      if (previous.forkFromSdkSessionId && !home) home = emptyWelcomeDraft()
      if (current && slot(current) !== slot(source)) releaseLegacySlot(current)
      remember(previous)
      current = source
      const prior = forks.get(slot(source))
      edit = prior?.edit ?? Symbol()
      const saved = prior?.draft
      forks.delete(slot(source))
      // Take workspace, strategy and authority from the fresh source. Reuse
      // only the text and explicit routing chosen within this exact branch.
      const welcomeDraft = { ...seed, localPlanOnly: undefined, draftVersion: (previous.draftVersion ?? 0) + 1 }
      if (saved) {
        welcomeDraft.text = saved.text
        welcomeDraft.routingMode = saved.routingMode
        welcomeDraft.providerId = saved.providerId
        welcomeDraft.model = saved.model
      }
      return { welcomeDraft }
    }),
    leaveWelcomeFork: () => set(state => {
      keepHome = true
      if (!state.welcomeDraft.forkFromSdkSessionId) return state
      remember(state.welcomeDraft)
      return restore(state.welcomeDraft)
    }),
    captureWelcomeForkReceipt: submitted => {
      if (!current) return () => {}
      const key = slot(current)
      const sent = edit
      return () => {
        // The same words can be typed twice or into two different branches.
        // Only a successful receipt for this exact edit can retire it.
        if (forks.get(key)?.edit === sent) forks.delete(key)
        if (current && edit === sent) set(state => {
          const draft = state.welcomeDraft
          // The uninterrupted path is cleared by WelcomeView. After a
          // round-trip, keep the visible branch and its new navigation.
          if (draft.draftVersion === submitted.draftVersion) return state
          edit = Symbol()
          return { welcomeDraft: { ...draft, text:'', draftVersion:(draft.draftVersion ?? 0) + 1 } }
        })
      }
    },
    forgetWelcomeForks(remove) {
      if (pending?.owners && recordedOwners(pending.owners).some(remove)) {
        if (pending.ambiguous) {
          // The text has no proven owner. Retain it without a disclosure path.
          settleWelcomeFork(pending.draft, 'ambiguous')
          pending = { draft: pending.draft, ambiguous: true }
        } else {
          settleWelcomeFork(pending.draft, 'retire')
          pending = undefined
          set(state => ({ welcomeDraft: state.welcomeDraft, welcomeForkPending: false }))
        }
      }
      pruneForks(remove)
    },
    reconcileWelcomeForks: (history, previous) => {
      // Old versions also wrote forks into the one home slot. Never infer
      // their local owner from a title or an ambiguous SDK identifier.
      if (pending?.ambiguous && pending.owners && previous.length &&
          legacyOwners(previous, pending.draft) === pending.owners && legacyOwners(history, pending.draft) !== pending.owners) {
        // A removed, archived or replaced candidate must never be revealed again, even after reimport.
        pending = { draft: pending.draft, ambiguous: true }
        settleWelcomeFork(pending.draft, 'ambiguous')
      }
      if (pending && !pending.ambiguous) {
        const { draft } = pending
        const matches = history.filter(item => item.sdkSessionId?.trim() === draft.forkFromSdkSessionId?.trim())
        const item = matches[0]
        const latest = pendingWelcomeFork()
        if (!latest || JSON.stringify(latest.draft) !== JSON.stringify(draft)) {
          pending = undefined
          set(state => ({ welcomeDraft: state.welcomeDraft, welcomeForkPending: false }))
        } else if (latest.ambiguous || matches.length > 1 || (item && history.some(row => row !== item && row.id === item.id)) ||
            (item && latest.owners && latest.owners !== legacyOwners(history, draft))) {
          // Losing one of two candidates later does not prove the survivor owned the draft.
          const owners = latest.ambiguous ? latest.owners : !latest.owners ? legacyOwners(history, draft) : undefined
          pending = { draft, ambiguous: true, owners }
          if (!latest.ambiguous) settleWelcomeFork(draft, 'ambiguous', owners)
        } else if (item && matchesLegacyPlacement(item, draft)) {
          const source = welcomeForkSource(item, draft.forkCheckpointId)
          if (!forks.has(slot(source)) && (!current || slot(current) !== slot(source))) {
            resolvedLegacy = source
            pending = undefined
            if (!latest.owners) settleWelcomeFork(draft, 'bind', legacyOwners(history, draft))
            if (!keepHome) current = source
            else forks.set(slot(source), { source, draft, edit: Symbol() })
            set(state => ({
              welcomeDraft: keepHome ? state.welcomeDraft : draft, welcomeForkPending: false
            }))
          }
        }
      }
      if (!current && !forks.size) return
      const byId = new Map<string,HistoryEntry | null>()
      for (const item of history) byId.set(item.id,byId.has(item.id) ? null : item)
      pruneForks(source => {
        const item = byId.get(source.id)
        if (item === null) return !history.some(entry => entry.id === source.id && welcomeForkSource(entry).binding === source.binding)
        if (item) return welcomeForkSource(item).binding !== source.binding
        // A live checkpoint need not have reached history yet.
        return !source.checkpointId || previous.some(entry => entry.id === source.id)
      })
    },
    clearWelcomeDraft: () => set(state => {
      if (!state.welcomeDraft.forkFromSdkSessionId) home = undefined
      return restore(state.welcomeDraft)
    })
  }
}
