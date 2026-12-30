import type { CaoGenDriveMode, PermissionModeId, TaskStrategy, HistoryEntry, SessionMeta } from '../../../shared/types'
import { loadWelcomeDraft, persistWelcomeDraft } from './welcome-draft-persistence'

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
  checkpointId?: string
}

/** A title or SDK session alone can identify several local history records. */
export function welcomeForkSource(entry: HistoryEntry | SessionMeta, checkpointId?: string): WelcomeForkSource {
  return {
    id: entry.id, checkpointId,
    binding: JSON.stringify([entry.sdkSessionId?.trim(), entry.cwd, entry.projectId, entry.workspaceId,
      entry.goalId, entry.workItemId, Boolean('archived' in entry && entry.archived)])
  }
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

type WelcomeDraftStoreState = Pick<WelcomeDraftSlice, 'welcomeDraft'>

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
  let legacy = initialDraft.forkFromSdkSessionId ? initialDraft : undefined
  const slot = (source: WelcomeForkSource): string => JSON.stringify([source.id,source.binding,source.checkpointId])
  const remember = (draft: WelcomeDraftState): void => {
    if (current && draft.forkFromSdkSessionId) forks.set(slot(current), { source:current, draft, edit })
  }
  const releaseLegacySlot = (): void => {
    // Another window may already have replaced the old on-disk fork.
    if (initialDraft.forkFromSdkSessionId &&
        JSON.stringify(loadWelcomeDraft(emptyWelcomeDraft())) === JSON.stringify(initialDraft)) {
      persistWelcomeDraft(emptyWelcomeDraft())
    }
  }
  const restore = (draft: WelcomeDraftState): WelcomeDraftStoreState => {
    const welcomeDraft = { ...(home ?? emptyWelcomeDraft()), draftVersion: (draft.draftVersion ?? 0) + 1 }
    // Navigating back is not a new edit to the stored home draft.
    if (!draft.forkFromSdkSessionId) persistWelcomeDraft(welcomeDraft)
    else if (!home) releaseLegacySlot()
    current = undefined
    home = undefined
    legacy = undefined
    return { welcomeDraft }
  }
  const forgetWelcomeForks: WelcomeDraftSlice['forgetWelcomeForks'] = remove => {
    for (const [key,item] of forks) if (remove(item.source)) forks.delete(key)
    if (current && remove(current)) set(state => restore(state.welcomeDraft))
  }
  return {
    welcomeDraft: initialDraft,
    updateWelcomeDraft: (patch) =>
      set((state) => {
        const changesContent = Object.keys(patch).some(key => key !== 'draftVersion' && JSON.stringify(patch[key as keyof WelcomeDraftState]) !== JSON.stringify(state.welcomeDraft[key as keyof WelcomeDraftState]))
        if (current && changesContent) edit = Symbol()
        const welcomeDraft = { ...state.welcomeDraft, ...patch, draftVersion: (state.welcomeDraft.draftVersion ?? 0) + (changesContent ? 1 : 0) }
        if (!welcomeDraft.forkFromSdkSessionId) persistWelcomeDraft(welcomeDraft)
        return { welcomeDraft }
      }),
    openWelcomeFork: (source, seed) => set(state => {
      const previous = state.welcomeDraft
      if (!previous.forkFromSdkSessionId) home = previous
      // A directly switched legacy fork no longer owns the durable slot.
      if (previous.forkFromSdkSessionId && !home) {
        home = emptyWelcomeDraft()
        legacy = undefined
        releaseLegacySlot()
      }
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
    forgetWelcomeForks,
    reconcileWelcomeForks: (history, previous) => {
      // Old versions also wrote forks into the one home slot. Never infer
      // their local owner from a title or an ambiguous SDK identifier.
      if (legacy) {
        const draft = legacy
        legacy = undefined
        const matches = history.filter(item => item.sdkSessionId?.trim() === draft.forkFromSdkSessionId?.trim() &&
          item.cwd === draft.cwd)
        if (matches.length !== 1 || matches[0].archived) {
          set(state => restore(state.welcomeDraft))
          return
        }
        current = welcomeForkSource(matches[0],draft.forkCheckpointId)
      }
      if (!current && !forks.size) return
      const byId = new Map<string,HistoryEntry | null>()
      for (const item of history) byId.set(item.id,byId.has(item.id) ? null : item)
      forgetWelcomeForks(source => {
        const item = byId.get(source.id)
        if (item) return welcomeForkSource(item).binding !== source.binding
        // A live checkpoint need not have reached history yet.
        return item === null || !source.checkpointId || previous.some(entry => entry.id === source.id)
      })
    },
    clearWelcomeDraft: () => set(state => {
      if (!state.welcomeDraft.forkFromSdkSessionId) home = undefined
      return restore(state.welcomeDraft)
    })
  }
}
