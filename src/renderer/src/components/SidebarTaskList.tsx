import { DisclosureSummary } from './DisclosureSummary'
import './task-entry-groups.css'
import type { ReactNode } from 'react'
import type { SidebarEntry } from './sidebar-project-groups'
import { groupTaskEntries } from './task-entry-groups'

export default function SidebarTaskList({ entries, activeId, language, renderEntry }: {
  language: 'zh' | 'en'
  entries: SidebarEntry[]; activeId?: string | null; renderEntry(entry: SidebarEntry): ReactNode
}): React.JSX.Element {
  const zh = language === 'zh'
  return <>{groupTaskEntries(entries, activeId).map((group) => <div key={group.key} className="sidebar-task-group" data-sidebar-task={group.key}>
    {renderEntry(group.representative)}
    {group.attention.length > 0 && <div className="sidebar-task-attention" role="group" aria-label={zh ? '同一任务的其它待审批执行' : 'Other runs awaiting approval'}>{group.attention.map(renderEntry)}</div>}
    {group.related.length > 0 && <details className="sidebar-task-executions" data-task-executions={group.key}>
      <DisclosureSummary>{zh ? `执行与历史（${group.related.length}）` : `Runs and history (${group.related.length})`}</DisclosureSummary>
      {group.related.map(renderEntry)}
    </details>}
  </div>)}</>
}
