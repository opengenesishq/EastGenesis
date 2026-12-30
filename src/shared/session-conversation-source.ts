import type { HistoryEntry, SessionMeta } from './types'

/** The selection is a consistency check, never a grant or a source of task ownership. */
export type SessionConversationSource = Pick<HistoryEntry,
  'id' | 'sdkSessionId' | 'createdAt' | 'cwd' | 'projectId' | 'workspaceId' | 'personalWorkspaceId' |
  'goalId' | 'workItemId' | 'businessLineId'
> & { unassigned: boolean; archived: boolean; checkpointId?: string }

export function sessionConversationSource(
  entry: HistoryEntry | SessionMeta, checkpointId?: string
): SessionConversationSource {
  return {
    id: entry.id, sdkSessionId: entry.sdkSessionId?.trim() ?? '', createdAt: entry.createdAt, cwd: entry.cwd,
    projectId: entry.projectId, workspaceId: entry.workspaceId, personalWorkspaceId: entry.personalWorkspaceId,
    goalId: entry.goalId, workItemId: entry.workItemId, businessLineId: entry.businessLineId,
    unassigned: !!entry.unassigned, archived: 'archived' in entry && !!entry.archived,
    checkpointId
  }
}

export function matchesSessionConversationSource(
  expected: SessionConversationSource, entry: HistoryEntry | SessionMeta, checkpointId?: string
): boolean {
  const current = sessionConversationSource(entry, checkpointId)
  return (Object.keys(current) as Array<keyof SessionConversationSource>).every(key => expected[key] === current[key])
}

// Electron adds an IPC prefix to thrown errors. Match this fixed public tag only.
export const SESSION_SOURCE_CHANGED = '[EG_SESSION_SOURCE_CHANGED]'
export const LEGACY_FORK_EXISTS = '[EG_LEGACY_FORK_EXISTS]'
