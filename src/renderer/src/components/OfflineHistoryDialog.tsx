import { useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { OfflineHistoryView } from '../../../shared/types'
import { EGActionIcon, EGButton, EGModal } from '../design-system'
import { DisclosureSummary } from './DisclosureSummary'
import './offline-history.css'

interface Props {
  view: OfflineHistoryView
  language: 'zh' | 'en'
  busy: boolean
  notice: string
  onClose(): void
  onReview(): void
  onSettings(): void
  onRetry(): void
}

function RevisionDraft({ text, zh }: { text: string; zh: boolean }) {
  const disclosure = useRef<HTMLDetailsElement>(null)
  const feedback = useRef<HTMLSpanElement>(null)
  const attempt = useRef(0)
  const [copied, setCopied] = useState<boolean | null>(null)
  useLayoutEffect(() => {
    // A retry may return a newer draft in the same slot. Keep that text folded.
    attempt.current++
    if (disclosure.current) disclosure.current.open = false
    setCopied(null)
  }, [text])
  useLayoutEffect(() => {
    if (copied !== null) feedback.current?.scrollIntoView({ block: 'nearest' })
  }, [copied])
  const copy = async (): Promise<void> => {
    const current = ++attempt.current
    try {
      await navigator.clipboard.writeText(text)
      if (current === attempt.current) setCopied(true)
    } catch {
      if (current === attempt.current) setCopied(false)
    }
  }
  return (
    <details ref={disclosure} className="offline-history-draft" data-offline-draft>
      <DisclosureSummary>{zh ? '取回改稿' : 'Recover draft'}</DisclosureSummary>
      <p data-offline-draft-text>{text}</p>
      <EGButton type="button" variant="text" size="sm" icon={<EGActionIcon name="copy" />}
        data-offline-copy onClick={() => void copy()}>{zh ? '复制改稿' : 'Copy draft'}</EGButton>
      <span ref={feedback} role="status">
        {copied === true && (zh ? '已复制' : 'Copied')}
        {copied === false && (zh ? '请选中改稿后手动复制。' : 'Select the draft and copy it manually.')}
      </span>
    </details>
  )
}

/** Plain text only. Opening, reading or copying a local record never creates a live chat. */
export default function OfflineHistoryDialog({ view, language, busy, notice, onClose, onReview, onSettings, onRetry }: Props) {
  const zh = language === 'zh'
  const title = view.title || (zh ? '历史会话' : 'Conversation history')
  return createPortal(
    <div className="offline-history-layer" data-offline-history={view.sessionId}>
      <EGModal open lang={language} onClose={onClose}
        title={<span className="offline-history-title" title={title}>{title}</span>}
        footer={<>
          {notice && <div className="offline-history-alert" role="status">{notice}</div>}
          {view.pendingReview && <EGButton type="button" variant="text" data-offline-review disabled={busy} onClick={onReview}>
            {zh ? '核对请求' : 'Review request'}
          </EGButton>}
          <EGButton type="button" variant="secondary" data-offline-retry disabled={busy} onClick={onRetry}>
            {zh ? '重试打开' : 'Try opening again'}
          </EGButton>
          <EGButton type="button" variant="primary" data-offline-settings disabled={busy} onClick={onSettings}>
            {zh ? '原连接设置' : 'Connection settings'}
          </EGButton>
        </>}>
        <div className="offline-history-record" role="region" tabIndex={0}
          aria-label={zh ? '本机只读记录' : 'Read-only local history'}>
          <div className="offline-history-note">
            <strong>{zh ? '只读' : 'Read only'}</strong>
            {zh ? `${view.providerName || '原连接'}暂不可用，以下是本机记录。` :
              `${view.providerName || 'The original connection'} is unavailable. Showing local history.`}
            {view.pendingReview && <p>{zh ? '上次请求的结果和费用待核对，不会自动重发。' :
              'The last request and any charges need review. It will not be resent automatically.'}</p>}
          </div>
          {view.truncated && <p className="offline-history-hint">{zh ? '仅显示最近的对话内容。' : 'Only recent messages are shown.'}</p>}
          {view.messages.map((message, index) => (
            <article className="offline-history-message" data-offline-message={message.role} key={index}>
              <strong>{message.role === 'user' ? (zh ? '你' : 'You') : 'EastGenesis'}</strong>
              <p>{message.text.trim() ? message.text : (zh ? '这条消息没有可显示的文字。' : 'No text to display for this message.')}</p>
              {message.role === 'user' && message.revisionDraft && <RevisionDraft text={message.revisionDraft} zh={zh} />}
            </article>
          ))}
          {!view.messages.length && <p>{zh ? '本机没有可显示的问答。' : 'No local messages are available.'}</p>}
        </div>
      </EGModal>
    </div>, document.body
  )
}
