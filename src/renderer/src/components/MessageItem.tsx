import { EGActionIcon, EGButton, EGTextarea } from '../design-system'
import { memo, Suspense, lazy, useEffect, useRef, useState } from 'react'
import { ArrowUp, GitBranch } from 'lucide-react'
import type { ChatItem, ToolResultInfo } from '../store'
import { useStore } from '../store'
import { matchesDesktopShortcut } from '../desktop-keyboard'
import type { CheckpointRestoreMode } from '../../../shared/types'
import { useT } from '../i18n'
import { formatCost, formatDuration, formatTokens } from '../format'
import ToolCallCard from './ToolCallCard'
import { DesktopReceiptView } from './desktop-assist/DesktopReceiptView'
import { FileTurnReceiptView } from './FileTurnReceiptView'
import { ContextOverflowNotice } from './ContextOverflowNotice'
import { DisclosureSummary } from './DisclosureSummary'
import RewindButton from './RewindButton'
import {
  FailoverMessage,
  ProviderKeyFailoverMessage,
  ProviderModelFailoverMessage,
  ProviderProtocolFailoverMessage,
  ProviderRecoveryExhaustedMessage,
  RoutingMessage
} from './experience/RoutingMessage'
import CopyButton from './CopyButton'
import { taskDisplayText } from './experience/task-display'

// Markdown 依赖 highlight.js(~700KB),懒加载拆出首屏包;未加载完先按纯文本显示
const Markdown = lazy(() => import('./Markdown'))

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return ''
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

interface Props {
  sessionId?: string
  item: ChatItem
  toolResults: Record<string, ToolResultInfo>
  runningTools: Record<string, true>
  revision?: MessageRevision
  onRevise?: (revision: MessageRevision, text: string) => Promise<boolean>
  fork?: MessageFork
  onFork?: (fork: MessageFork) => void
}

type RoutingChatItem = Extract<ChatItem, {
  kind: 'routing' | 'failover' | 'provider-key-failover' | 'provider-model-failover' |
    'provider-protocol-failover' | 'provider-recovery-exhausted'
}>

export interface MessageRevision {
  checkpointId: string
  restoreMode: CheckpointRestoreMode
  kind: 'edit' | 'regenerate'
  text: string
}

export interface MessageFork {
  checkpointId: string
  text: string
}

function MessageItem({
  sessionId,
  item,
  toolResults,
  runningTools,
  revision,
  onRevise,
  fork,
  onFork
}: Props): React.JSX.Element | null {
  // useT 直接订阅 store 的语言字段,语言切换时即使 memo 也会触发重渲染
  const t = useT()
  const zh = useStore(s=>s.settings.language==='zh')
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  const [recoverable, setRecoverable] = useState<string | null>(null)
  const editInput = useRef<HTMLTextAreaElement>(null)
  const checkpoint = revision?.kind === 'edit' && revision.restoreMode === 'chat' ? revision.checkpointId : undefined
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    setEditing(false)
    setDraft('')
    setBusy(false)
    setError('')
  }, [item.id, sessionId])

  useEffect(() => {
    setRecoverable(null)
    if (!editing || !checkpoint || !sessionId || !window.agentDesk?.getRevisionDraft) return
    let disposed = false
    void window.agentDesk.getRevisionDraft(sessionId, checkpoint).then(text => {
      if (!disposed && text) setRecoverable(text)
    }).catch(() => { /* Retain the user's current edit if local history is unavailable. */ })
    return () => { disposed = true }
  }, [editing, sessionId, checkpoint, item.id])

  const submitRevision = async (text: string): Promise<void> => {
    if (!revision || !onRevise || busy || !text.trim()) return
    setBusy(true)
    setError('')
    try {
      const applied = await onRevise(revision, text.trim())
      if (applied) setEditing(false)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  if (isRoutingChatItem(item)) return <RoutingEventItem item={item} />
  switch (item.kind) {
    case 'user': {
      const rewind = item.checkpointId && <RewindButton messageId={item.checkpointId} sourceText={item.text} />
      return (
        <div className="msg-user" data-local-request={item.localOnly || undefined}>
          <div className="msg-user-body">
            {editing ? (
              <div className="message-edit" data-message-editing="true">
                {item.localOnly && <p className="local-decision-note" role="note">{zh
                  ? '上次只在本机核对。编辑后重新发送时，如果你已明确选择，新消息可能会发给当前模型。'
                  : 'The original was checked locally. A new message that settles the choice may be sent to the selected model.'}</p>}
                <EGTextarea
                  ref={editInput}
                  autoFocus
                  className="message-edit-input"
                  value={draft}
                  rows={3}
                  aria-label={t('editMessage')}
                  onChange={(event) => setDraft(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return
                    if (event.key === 'Escape') {
                      event.preventDefault()
                      setEditing(false)
                      setError('')
                    } else if (matchesDesktopShortcut(event.nativeEvent, 'submitMultiline', useStore.getState().settings.desktopShortcuts)) {
                      event.preventDefault()
                      void submitRevision(draft)
                    }
                  }}
                />
                <div className="message-edit-actions">
                  {recoverable && checkpoint && draft === item.text && (
                    <EGButton variant="secondary" size="sm" type="button"
                      data-recover-revision="true" disabled={busy}
                      title={t('recoverRevisionHint')}
                      onClick={() => {
                        const input = editInput.current
                        if (!input || input.value !== item.text || useStore.getState().activeId !== sessionId) return
                        setDraft(recoverable)
                        setRecoverable(null)
                        input.focus()
                      }}
                    >{t('recoverRevision')}</EGButton>
                  )}
                  {rewind}
                  <EGButton variant="text" size="sm" icon={<EGActionIcon name="close" />}
                    type="button"
                    className="message-action-button"
                    aria-label={t('cancel')}
                    title={t('cancel')}
                    disabled={busy}
                    onClick={() => {
                      setEditing(false)
                      setError('')
                    }}
                  />
                  <EGButton variant="primary" size="sm" icon={<ArrowUp size={15} strokeWidth={2.2} aria-hidden="true" />}
                    type="button"
                    className="message-action-button message-action-primary"
                    aria-label={t('send')}
                    title={t('send')}
                    disabled={busy || !draft.trim()}
                    onClick={() => void submitRevision(draft)}
                  />
                </div>
              </div>
            ) : item.text ? <UserPrompt text={item.text} /> : null}
            {item.attachments && item.attachments.length > 0 && (
              <div className="msg-user-attachments">
                {item.attachments.map((attachment, index) => (
                  <div key={`${attachment.id}-${index}`} className="msg-user-attachment">
                    <span>{t('attachmentImage')}</span>
                    <span>{attachment.mime.replace('image/', '').toUpperCase()}</span>
                    <span>{formatBytes(attachment.bytes)}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
          {!editing && (
            <div className="message-actions">
              {rewind}
              {fork && onFork && (
                <EGButton variant="text" size="sm" icon={<GitBranch size={14} aria-hidden="true" />}
                  type="button"
                  className="message-action-button"
                  data-message-action="fork"
                  aria-label={t('forkFromMessage')}
                  title={t('forkFromMessage')}
                  onClick={() => onFork(fork)}
                />
              )}
              {revision?.kind === 'edit' && onRevise && (
                <EGButton variant="text" size="sm" icon={<EGActionIcon name="edit" />}
                  type="button"
                  className="message-action-button"
                  data-message-action="edit"
                  aria-label={t('editMessage')}
                  title={t('editMessage')}
                  onClick={() => {
                    setDraft(item.text)
                    setError('')
                    setEditing(true)
                  }}
                />
              )}
              <CopyButton text={item.text} kind="message" />
            </div>
          )}
          {error && <div className="message-revision-error" role="status">{error}</div>}
        </div>
      )
    }

    case 'assistant': {
      const publicText = item.blocks
        .filter((block) => block.type === 'text')
        .map((block) => block.text)
        .join('\n\n')
      return (
        <div className="msg-assistant" data-local-review={item.localOnly || undefined}>
          {item.localOnly && <div className="local-decision-note" role="note">{zh ? '仅本机核对' : 'Checked on this device'}</div>}
          {item.blocks.map((block, i) => {
            if (block.type === 'text') {
              return (
                <div key={i} className="assistant-text">
                  <Suspense fallback={<div className="md-fallback">{block.text}</div>}>
                    <Markdown text={block.text} sessionId={sessionId} messageId={item.id} />
                  </Suspense>
                </div>
              )
            }
            if (block.type === 'thinking') {
              return (
                <details key={i} className="thinking-block">
                  <DisclosureSummary className="disclosure-muted">{t('thinkingProcess')}</DisclosureSummary>
                  <div className="thinking-text">{block.text}</div>
                </details>
              )
            }
            if (block.type === 'redacted_thinking') return null
            return (
              <ToolCallCard
                key={block.id || i}
                sessionId={sessionId}
                block={block}
                result={toolResults[block.id]}
                running={Boolean(runningTools[block.id])}
              />
            )
          })}
          <div className="message-actions">
            {!item.localOnly && revision?.kind === 'regenerate' && onRevise && (
              <EGButton variant="text" size="sm" icon={<EGActionIcon name={busy ? 'loading' : 'refresh'} />}
                type="button"
                className="message-action-button"
                data-message-action="regenerate"
                aria-busy={busy}
                aria-label={t('regenerateResponse')}
                title={t('regenerateResponse')}
                disabled={busy}
                onClick={() => void submitRevision(revision.text)}
              />
            )}
            <CopyButton text={publicText} kind="message" />
          </div>
          {error && <div className="message-revision-error" role="status">{error}</div>}
        </div>
      )
    }

    case 'turn-result':
      if (item.localOnly && !item.isError) return (
        <div className="turn-result" data-local-review-status role="status">
          <span className="turn-result-tag">{zh ? '本轮停在选择这一步，未执行操作' : 'Paused for your choice. No action taken this turn.'}</span>
        </div>
      )
      return (
        <div className={`turn-result ${item.isError ? 'turn-result-error' : ''}`}>
          {item.desktopReceipt && <DesktopReceiptView receipt={item.desktopReceipt}/>}
          {item.fileReceipt && <FileTurnReceiptView receipt={item.fileReceipt} sessionId={sessionId}/>}
          {item.isError && item.overflow ? <ContextOverflowNotice sessionId={sessionId} zh={zh}
            overflow={item.overflow} failure={item.compressionFailure}/> : item.isError ? (
            <>
              {/* subtype 为 success/空时不显示——"本轮异常(success)"是自相矛盾的 */}
              <span className="turn-result-tag">
                {item.subtype && item.subtype !== 'success'
                  ? t('turnErrorTag', { subtype: item.subtype })
                  : t('turnErrorPlain')}
              </span>
              {item.resultText && <span className="turn-result-text">{item.resultText}</span>}
            </>
          ) : (
            <details className="task-process">
              <DisclosureSummary>{t('taskProcessSummary')}</DisclosureSummary>
              <span className="turn-result-tag">{item.desktopReceipt ? (zh?'本轮已结束':'Turn ended') : t('turnDone')} · {formatDuration(item.durationMs)}
              {item.usage &&
                ` · ↑${formatTokens(
                  item.usage.input + item.usage.cacheRead + item.usage.cacheCreation
                )} ↓${formatTokens(item.usage.output)}`}
              {item.costUsd !== undefined && ` · ${t('cumulative')} ${formatCost(item.costUsd)}`}
              </span>
            </details>
          )}
        </div>
      )

    case 'notice':
      return <div className={`notice notice-${item.level}`}>{!zh && item.english ? item.english : item.text}</div>

    default:
      return null
  }
}

function isRoutingChatItem(item: ChatItem): item is RoutingChatItem {
  return item.kind === 'routing' || item.kind === 'failover' ||
    item.kind === 'provider-key-failover' || item.kind === 'provider-model-failover' ||
    item.kind === 'provider-protocol-failover' || item.kind === 'provider-recovery-exhausted'
}

function RoutingEventItem({ item }: { item: RoutingChatItem }): React.JSX.Element {
  switch (item.kind) {
    case 'routing': return <RoutingMessage item={item} />
    case 'failover': return <FailoverMessage item={item} />
    case 'provider-key-failover': return <ProviderKeyFailoverMessage item={item} />
    case 'provider-model-failover': return <ProviderModelFailoverMessage item={item} />
    case 'provider-protocol-failover': return <ProviderProtocolFailoverMessage item={item} />
    case 'provider-recovery-exhausted': return <ProviderRecoveryExhaustedMessage item={item} />
  }
}

/**
 * memo:流式输出时 streamText 每字更新会重渲染 ChatView,但已成型的消息内容不变。
 * item 引用稳定(来自 items 数组),tool 相关在纯文本流式期间也稳定,故 memo 生效,
 * 避免每个 delta 重跑所有 MessageItem + 重解析 Markdown。
 */
export default memo(MessageItem)

function UserPrompt({ text }: { text: string }): React.JSX.Element {
  const t = useT()
  const { prompt, context } = taskDisplayText(text)
  return <>
    <div className="msg-user-text">{prompt}</div>
    {context && <details className="task-instructions">
      <DisclosureSummary>{t('taskContextSummary')}</DisclosureSummary>
      <div>{context}</div>
    </details>}
  </>
}
