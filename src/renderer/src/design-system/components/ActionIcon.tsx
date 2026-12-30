import { Check, Copy, Download, Ellipsis, FileScan, LoaderCircle, Pencil, Play, Plus, RefreshCw, RotateCcw, Square, Trash2, X } from 'lucide-react'

// 同一个动作在不同宿主上使用相同的图形与视图框。按钮负责热区和可访问名称。
const close = [X, 15] as const
const actions = {
  more: [Ellipsis, 16],
  add: [Plus, 14],
  download: [Download, 14],
  scan: [FileScan, 14],
  rollback: [RotateCcw, 14],
  refresh: [RefreshCw, 14],
  copy: [Copy, 14],
  check: [Check, 14],
  edit: [Pencil, 14],
  run: [Play, 14],
  stop: [Square, 14],
  loading: [LoaderCircle, 14],
  close,
  closePanel: close,
  remove: [Trash2, 14]
} as const

export type EGActionIconName = keyof typeof actions

export function EGActionIcon({ name, className }: { name: EGActionIconName; className?: string }): React.JSX.Element {
  const [Icon, size] = actions[name]
  const classes = ['eg-action-icon', name === 'loading' && 'eg-action-icon--loading', className].filter(Boolean).join(' ')
  return <Icon className={classes} size={size} strokeWidth={2} aria-hidden="true" />
}
