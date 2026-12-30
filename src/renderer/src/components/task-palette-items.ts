import type { CommandDescriptor } from '../commands'
import type { HistoryEntry } from '../../../shared/types'
import type { AppStore } from '../store'
import type { SidebarEntry } from './sidebar-project-groups'
import { groupTaskEntries, taskEntryRecord } from './task-entry-groups'

export type PaletteSection = 'command' | 'session' | 'history' | 'plugin'
export interface PaletteItem extends CommandDescriptor {
  section: PaletteSection
  children?: PaletteItem[]
  historyEntry?: HistoryEntry
}

export function taskPaletteItems(input: {
  order: string[]; sessions: AppStore['sessions']; history: HistoryEntry[]
  language?: string
  selectSession(id: string): void
}): PaletteItem[] {
  const open = new Set(input.order)
  const sdk = new Set(input.order.map((id) => input.sessions[id]?.meta.sdkSessionId).filter(Boolean))
  const entries: SidebarEntry[] = input.order.flatMap((id) => {
    const session = input.sessions[id]
    return session
      ? [{ kind: 'active' as const, id, meta: session.meta, pendingCount: session.pendingPermissions.length }] : []
  })
  for (const history of input.history) {
    if (!open.has(history.id) && !sdk.has(history.sdkSessionId)) entries.push({ kind: 'history', id: history.id, history })
  }
  const zh = input.language !== 'en'
  return groupTaskEntries(entries).flatMap((group) => {
    const primary = entryItem(group.representative, input)
    const attention = group.attention.map((entry) => ({ ...entryItem(entry, input),
      hint: zh ? '同一任务的其它待审批执行' : 'Another run of this task needs approval' }))
    if (group.entries.length === 1) return [primary]
    const history: PaletteItem = { id: `${group.key}:executions`,
      title: zh ? `${primary.title} · 执行与历史（${group.entries.length}）` : `${primary.title} · Runs and history (${group.entries.length})`,
      hint: zh ? '查看每次执行，处理审批或恢复历史' : 'Review runs, handle approvals or restore history', section: primary.section,
      searchText: group.entries.map((entry) => taskEntryRecord(entry).title).join(' '),
      children: group.entries.map((entry) => entryItem(entry, input)) }
    return [primary, ...attention, history]
  })
}

function entryItem(entry: SidebarEntry, handlers: { language?: string; selectSession(id: string): void }): PaletteItem {
  const record = taskEntryRecord(entry)
  const attention = entry.kind === 'active' && entry.pendingCount > 0
    ? `${handlers.language === 'en' ? 'Pending approval' : '待审批'} ${entry.pendingCount} · ` : ''
  return { id: `${entry.kind === 'active' ? 'session' : 'history'}:${entry.id}`, title: record.title,
    hint: `${attention}${record.sourceCwd ?? record.cwd}`, searchText: `${record.title} ${record.cwd} ${record.sourceCwd ?? ''}`,
    section: entry.kind === 'active' ? 'session' : 'history',
    ...(entry.kind === 'active' ? { run: () => handlers.selectSession(entry.id) } : { historyEntry: entry.history }) }
}

export function runPaletteItem(
  item: PaletteItem | undefined,
  close: () => void,
  openGroup: (item: PaletteItem) => void,
  openHistory: (entry: HistoryEntry) => void
): void {
  if (!item) return
  if (item.children) { openGroup(item); return }
  // Keep the dialog mounted until navigation succeeds or the user dismisses it.
  if (item.historyEntry) { openHistory(item.historyEntry); return }
  close(); item.run?.()
}
