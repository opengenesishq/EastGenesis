import { EGActionIcon, EGButton, EGInput } from '../design-system'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown, ChevronUp, Search } from 'lucide-react'
import type { ChatItem } from '../store'
import type { AppLanguage } from '../../../shared/types'
import { useStore } from '../store'
import { isShortcutCapture, matchesDesktopShortcut } from '../desktop-keyboard'
import './conversation-find.css'

export const CONVERSATION_FIND_EVENT = 'caogen:find-current-conversation'

export function requestConversationFind(): boolean {
  return !window.dispatchEvent(new Event(CONVERSATION_FIND_EVENT, { cancelable: true }))
}

export interface ConversationMatch {
  itemId: string
  before: string
  match: string
  after: string
  /** Line in the same public Markdown text copied by the message action. */
  sourceLine?: number
}

/** Search message bodies, excluding private reasoning and tool parameters. */
export function findConversationMessages(items: ChatItem[], query: string, language: AppLanguage = 'zh'): ConversationMatch[] {
  const needle = query.trim()
  if (!needle) return []
  const expression = new RegExp(needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'iu')
  const matches: ConversationMatch[] = []
  for (const item of items) {
    const text = item.kind === 'notice' && language === 'en' && item.english ? item.english
      : item.kind === 'user' || item.kind === 'notice' ? item.text
      : item.kind === 'assistant' ? item.blocks.filter((block) => block.type === 'text').map((block) => block.text).join('\n\n')
        : item.kind === 'turn-result' && item.isError ? item.resultText ?? '' : ''
    const found = expression.exec(text)
    if (!found) continue
    const at = found.index
    const length = found[0].length
    matches.push({ itemId: item.id,
      ...(item.kind === 'assistant' ? { sourceLine: text.slice(0, at).split(/\r\n?|\n/).length } : {}),
      before: `${at > 48 ? '…' : ''}${text.slice(Math.max(0, at - 48), at)}`,
      match: text.slice(at, at + length),
      after: `${text.slice(at + length, at + length + 96)}${text.length > at + length + 96 ? '…' : ''}` })
  }
  return matches
}

export function useConversationFind(sessionId: string | null, items: ChatItem[], root: React.RefObject<HTMLDivElement>, beforeReveal: () => void) {
  const [openedFor, setOpenedFor] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [revision, setRevision] = useState(0)
  const open = Boolean(sessionId && openedFor === sessionId)
  const language = useStore(state => state.settings.language)
  const matches = useMemo(() => open ? findConversationMessages(items, query, language) : [], [items, open, query, language])
  const index = Math.max(0, matches.findIndex((match) => match.itemId === selectedId))
  const selected = matches[index]
  const sourceOnly = useMessageHighlight(root, selected, revision)
  const inputRef = useRef<HTMLInputElement>(null)
  // The main window portals its header outside the chat root. Keep the actual trigger.
  const openerRef = useRef<HTMLButtonElement>(null)
  const returnTo = useRef<HTMLElement | null>(null)
  const show = useCallback(() => {
    if (!sessionId) return
    if (!open) {
      const active = document.activeElement
      returnTo.current = active instanceof HTMLElement && active !== document.body && !active.closest('[role=menu]')
        ? active : null
    }
    setOpenedFor(sessionId)
    requestAnimationFrame(() => { inputRef.current?.focus(); inputRef.current?.select() })
  }, [open, sessionId])
  const close = (): void => {
    setOpenedFor(null)
    const origin = returnTo.current
    const target = origin?.isConnected && origin.getClientRects().length && !origin.matches(':disabled') ? origin : openerRef.current
    target?.focus({ preventScroll: true })
    returnTo.current = null
  }
  useEffect(() => { setOpenedFor(null); setQuery(''); setSelectedId(null) }, [sessionId])
  useEffect(() => {
    const available = (): boolean => Boolean(sessionId && root.current && root.current.getBoundingClientRect().width > 0)
    const onFind = (event: Event): void => {
      if (!available()) return
      event.preventDefault()
      show()
    }
    const onKey = (event: KeyboardEvent): void => {
      if (isShortcutCapture(event.target) || !matchesDesktopShortcut(event, 'findConversation', useStore.getState().settings.desktopShortcuts) || !available()) return
      // Editors and terminal use their own find shortcuts when focused.
      if ((event.target as Element | null)?.closest?.('.monaco-editor, .xterm')) return
      event.preventDefault()
      event.stopImmediatePropagation()
      show()
    }
    window.addEventListener(CONVERSATION_FIND_EVENT, onFind)
    window.addEventListener('keydown', onKey, true)
    return () => { window.removeEventListener(CONVERSATION_FIND_EVENT, onFind); window.removeEventListener('keydown', onKey, true) }
  }, [root, sessionId, show])
  const changeQuery = (next: string): void => {
    beforeReveal()
    setQuery(next)
    setSelectedId(null)
    setRevision((value) => value + 1)
  }
  const move = (delta: number): void => {
    if (!matches.length) return
    beforeReveal()
    setSelectedId(matches[(index + delta + matches.length) % matches.length].itemId)
    setRevision((value) => value + 1)
  }
  return { open, show, close, query, changeQuery, inputRef, openerRef, index, selected, sourceOnly, count: matches.length, move,
    reveal: selected ? { itemId: selected.itemId, revision, match: selected.match } : undefined }
}

export function ConversationFindBar({ find, zh }: { find: ReturnType<typeof useConversationFind>; zh: boolean }): React.JSX.Element | null {
  const mark = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    const hit = mark.current
    const excerpt = hit?.parentElement
    if (!hit || !excerpt) return
    // Keep the match in the two-line preview without scrolling the conversation.
    const align = (): void => {
      const line = hit.getClientRects()[0]
      if (line) excerpt.scrollTop += line.top - excerpt.getBoundingClientRect().top - 2
    }
    align()
    const observer = new ResizeObserver(align)
    observer.observe(excerpt)
    return () => observer.disconnect()
  }, [find.selected])
  if (!find.open) return null
  return <section className="conversation-find" role="search" aria-label={zh ? '在当前对话中查找' : 'Find in this conversation'}
    onKeyDown={event => {
      if (event.key !== 'Escape' || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return
      event.preventDefault()
      event.stopPropagation()
      find.close()
    }}>
    <div className="conversation-find-controls">
      <Search size={15} aria-hidden="true" />
      <EGInput bare ref={find.inputRef} type="search" value={find.query} placeholder={zh ? '查找消息正文' : 'Find in message text'}
        aria-label={zh ? '查找消息正文' : 'Find in message text'} onChange={(event) => find.changeQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return
          if (event.key === 'Enter') { event.preventDefault(); find.move(event.shiftKey ? -1 : 1) }
        }} />
      <span className="conversation-find-count" role="status" aria-live="polite">{find.query.trim()
        ? `${find.count ? find.index + 1 : 0} / ${find.count}${zh ? ' 条消息' : ' messages'}`
        : (zh ? '当前对话' : 'This conversation')}</span>
      <EGButton variant="text" size="sm" icon={<ChevronUp size={16} />} type="button" className="icon-btn" disabled={!find.count} aria-label={zh ? '上一条匹配消息' : 'Previous matching message'} title="Shift+Enter" onClick={() => find.move(-1)} />
      <EGButton variant="text" size="sm" icon={<ChevronDown size={16} />} type="button" className="icon-btn" disabled={!find.count} aria-label={zh ? '下一条匹配消息' : 'Next matching message'} title="Enter" onClick={() => find.move(1)} />
      <EGButton variant="text" size="sm" className="eg-btn--utility" icon={<EGActionIcon name="close" />} type="button" aria-label={zh ? '关闭对话查找' : 'Close conversation search'} onClick={find.close} />
    </div>
    {find.sourceOnly && find.selected?.sourceLine && <div className="conversation-find-source" role="status">
      {zh ? `仅匹配 Markdown 源码第 ${find.selected.sourceLine} 行` : `Markdown source only · line ${find.selected.sourceLine}`}
    </div>}
    {find.selected && <div className="conversation-find-excerpt">{find.selected.before}<mark ref={mark}>{find.selected.match}</mark>{find.selected.after}</div>}
    {find.query.trim() && !find.count && <div className="conversation-find-excerpt">{zh ? '当前对话中没有匹配的消息。' : 'No matching messages in this conversation.'}</div>}
  </section>
}

/** Only these public fields are searchable. Never traverse an entire assistant row,
 * which also contains private reasoning, tool arguments and tool results. */
function renderedMatch(node: HTMLElement, match: string): Range | undefined {
  const fields = ':scope > .msg-user .msg-user-text, :scope > .msg-user .task-instructions > div, :scope > .msg-assistant > .assistant-text, :scope > .notice, :scope > .turn-result .turn-result-text'
  for (const field of node.querySelectorAll(fields)) {
    let start = (field.textContent ?? '').indexOf(match)
    if (start < 0) continue
    let end = start + match.length
    const range = document.createRange()
    const walker = document.createTreeWalker(field, NodeFilter.SHOW_TEXT)
    for (let text = walker.nextNode(); text; text = walker.nextNode()) {
      const length = text.nodeValue?.length ?? 0
      if (start >= 0 && start < length) range.setStart(text, start)
      if (end <= length) {
        range.setEnd(text, end)
        return range
      }
      start -= length
      end -= length
    }
  }
}

/** Highlight without editing the Markdown DOM or altering the clipboard selection.
 * Wait for a virtual row and lazily loaded Markdown before deciding a hit is source-only. */
function useMessageHighlight(root: React.RefObject<HTMLDivElement>, selected: ConversationMatch | undefined, revision: number) {
  const [sourceOnly, setSourceOnly] = useState(false)
  const id = selected?.itemId, match = selected?.match
  useLayoutEffect(() => {
    setSourceOnly(false)
    const scroll = root.current?.querySelector<HTMLDivElement>('.chat-scroll')
    if (!scroll || !id || !match) return
    let mounted: HTMLElement | undefined
    let highlighted: Range | undefined
    let pendingMarkdown = false
    const update = (changes: MutationRecord[] = []): void => {
      // A revision can replace the public text without changing the message
      // id or the query. Ignore unrelated streaming and control updates.
      const editing = mounted?.isConnected
      if (editing && (!changes.some(change => mounted?.contains(change.target)) ||
        (highlighted?.toString() === match && mounted?.contains(highlighted.startContainer)))) return
      if (mounted) {
        mounted = undefined
        highlighted = undefined
        CSS.highlights?.delete('eg-conversation-hit')
      }
      const node = scroll.querySelector<HTMLElement>('.chat-find-selected')
      if (!node || node.dataset.chatMessageId !== id) return
      if (node.querySelector('.md-fallback')) { pendingMarkdown = true; return }
      mounted = node
      const range = renderedMatch(node, match)
      highlighted = range
      setSourceOnly(!range)
      if (range && typeof Highlight !== 'undefined') CSS.highlights.set('eg-conversation-hit', new Highlight(range))
      if (pendingMarkdown || (editing && range)) {
        pendingMarkdown = false
        // Respect manual scrolling away from a result while it is being edited.
        const box = node.getBoundingClientRect(), view = scroll.getBoundingClientRect()
        if (!editing || (box.top < view.bottom && box.bottom > view.top)) revealConversationMessage(scroll, node, match)
      }
    }
    update()
    // Virtual rows can leave and re-enter the viewport without changing the query.
    const observer = new MutationObserver(update)
    observer.observe(scroll, { childList: true, characterData: true, subtree: true })
    return () => {
      observer.disconnect()
      CSS.highlights?.delete('eg-conversation-hit')
    }
  }, [root, id, match, revision])
  return sourceOnly
}

export function revealConversationMessage(scroll: HTMLDivElement, node: HTMLElement, match?: string): void {
  const range = match ? renderedMatch(node, match) : undefined
  const details = range?.startContainer.parentElement?.closest<HTMLDetailsElement>('details.task-instructions, .inline-viz details, details.inline-viz-invalid')
  if (details && !details.open) {
    details.open = true
    // The virtual list repeats the reveal after measuring the newly expanded row.
    if (node.classList.contains('chat-virtual-row')) return
  }
  const viewport = scroll.getBoundingClientRect()
  const row = node.getBoundingClientRect()
  const tall = row.height > viewport.height - 48
  let hit = range?.getClientRects()[0]
  if (range && hit) {
    for (let el = range.startContainer.parentElement; el && el !== node; el = el.parentElement) {
      if (!el.matches('pre, pre code, .markdown-table-scroll, .inline-viz-table')) continue
      const box = el.getBoundingClientRect()
      if (el.scrollWidth > el.clientWidth && (hit.left < box.left || hit.right > box.right)) {
        el.scrollLeft += hit.left - box.left - Math.max(0, (el.clientWidth - hit.width) / 2)
      }
      if (el.scrollHeight > el.clientHeight && (hit.top < box.top || hit.bottom > box.bottom)) {
        el.scrollTop += hit.top - box.top - Math.max(0, (el.clientHeight - hit.height) / 2)
        hit = range.getClientRects()[0] ?? hit
      }
    }
  }
  const target = tall && hit ? hit : row
  scroll.scrollTop += target.top - viewport.top - Math.max(24, (viewport.height - target.height) / 2)
}
