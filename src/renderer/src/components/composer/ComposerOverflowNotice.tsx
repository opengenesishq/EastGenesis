import { TriangleAlert } from 'lucide-react'
import { useEffect, useState, type RefObject } from 'react'
import type { DocumentAttachmentView, ImageAttachmentView } from '../../../../shared/types'
import type { DraftCopyResult } from '../../../../shared/composer-review-types'
import { EGActionIcon, EGButton, EGNotice } from '../../design-system'
import { exceedsComposerStorageLimit, recoveredComposerDraft } from '../../store/composer-draft-persistence'
import { appendOverflowDraft, clearComposerOverflow, composerOverflow, type ComposerOverflow } from '../../store/composer-send-recovery'
import './composer-overflow.css'

const headings = {
  message: { zh: '本轮输入超限', en: 'Input exceeds the context limit' },
  history: { zh: '加入历史后仍超限', en: 'Conversation history exceeds the remaining space' },
  tool: { zh: '工具调用后超限', en: 'Context limit reached after tool use' },
  request: { zh: '完整请求超限', en: 'Request exceeds the context limit' }
}

// Selection only. Never cut, enqueue or send either half. Prefer a nearby
// line break, otherwise keep the grapheme at the midpoint intact.
function selectForEditing(input: HTMLTextAreaElement | null): void {
  if (!input) return
  const value = input.value
  const middle = Math.floor(value.length / 2)
  const newline = value.lastIndexOf('\n', middle)
  const start = newline >= middle / 2 && newline + 1 < value.length
    ? newline + 1 : new Intl.Segmenter().segment(value).containing(middle)?.index ?? 0
  input.focus()
  input.setSelectionRange(start, value.length)
  input.scrollTop = input.scrollHeight
}

export default function ComposerOverflowNotice({ sessionId, notice, input, text, zh, onModel, busy, id, unsaved, images, documents }: {
  images: ImageAttachmentView[]
  documents: DocumentAttachmentView[]
  unsaved?: boolean
  sessionId: string
  notice?: ComposerOverflow
  input: RefObject<HTMLTextAreaElement | null>
  text: string
  zh: boolean
  onModel(): void
  busy: boolean
  id: string
}): React.JSX.Element | null {
  const oversized = exceedsComposerStorageLimit(text)
  const recovery = recoveredComposerDraft(sessionId)
  const windowOnly = !!text && recovery?.text === text
  const canSave = !!text && (oversized || unsaved || windowOnly)
  const copyOnly = !notice && !oversized && !unsaved
  const [review, setReview] = useState<ComposerOverflow>()
  const [saving, setSaving] = useState(false)
  const [copy, setCopy] = useState<{
    text: string; result: DraftCopyResult; source?: ComposerOverflow; recovery?: typeof recovery
  }>()
  useEffect(() => { setReview(undefined) }, [notice])
  useEffect(() => {
    if (copy && (copy.source ? copy.source !== notice : copy.text !== text || copy.recovery !== recovery)) setCopy(undefined)
  }, [copy, text, notice, recovery])
  if (copyOnly && !windowOnly) return null
  const staged = notice?.staged
  // The attachment store is keyed by ID. Never silently keep a different revision.
  const conflict = staged && (staged.images.some(file => images.some(item => item.id === file.id &&
    (item.hash !== file.hash || item.bytes !== file.bytes || item.mime !== file.mime || item.path !== file.path))) ||
    staged.documents.some(file => documents.some(item => item.id === file.id &&
      (item.hash !== file.hash || item.bytes !== file.bytes || item.path !== file.path || item.dataClass !== file.dataClass || item.name !== file.name))))
  const remote = !!notice?.unverifiedId
  const verifying = remote && !!notice?.staged
  const original = staged && (!verifying || review === notice) ? staged.text : undefined
  const save = async (source?: ComposerOverflow): Promise<void> => {
    const value = source ? original : text
    if (saving || !value) return
    if (source ? composerOverflow(sessionId) !== source :
        recoveredComposerDraft(sessionId) !== recovery || (recovery && recovery.text !== value)) return
    setCopy(undefined)
    setSaving(true)
    try { setCopy({ text: value, source, recovery, result: await window.agentDesk.saveDraftCopy(sessionId, value) }) }
    catch { setCopy({ text: value, source, recovery, result: 'failed' }) }
    finally { setSaving(false) }
  }
  const copyLabel = {
    saved: zh ? '已另存完整文字，附件未导出。' : 'Full text saved. Attachments were excluded.',
    exists: zh ? '文件已存在，请换个文件名。' : 'This file already exists. Choose a new name.',
    failed: zh ? '未能写入文件，请检查可用空间和权限后重试。' : 'Save failed. Check free space and access, then retry.',
    cancelled: zh ? '已取消，原稿仍在本窗口。' : 'Cancelled. The draft remains in this window.'
  }
  const detail = notice?.detail
  const language = zh ? 'zh' : 'en'
  const close = verifying ? (zh ? '放弃本次候选原稿，保留当前输入' : 'Discard this candidate and keep current input')
    : remote ? (zh ? '收起核对提示，保留当前输入' : 'Dismiss review and keep current input') : zh ? '收起超限提示，保留草稿' : 'Dismiss warning and keep draft'
  const separateCopy = windowOnly && !oversized && !unsaved
  const copyStatus = copy && (copy.source ? copy.source === notice && original === copy.text :
    canSave && copy.text === text && copy.recovery === recovery) && <div role="status">{copyLabel[copy.result]}</div>
  const copyButton = canSave && <EGButton variant="secondary" size="sm" disabled={busy || saving}
    aria-describedby={separateCopy ? id + '-copy' : undefined}
    data-overflow-action="save" onClick={() => void save()}>{zh ? '另存文字' : 'Save text copy'}</EGButton>
  // Saving the window-local text stays available after dismissing the
  // refusal. Keep it outside the bounded warning and its recovery controls.
  const recoveryCopy = separateCopy ? <div className="composer-recovery-copy" id={copyOnly ? id : undefined}>
    <div>
      <span id={id + '-copy'}>{zh ? '恢复稿仅在本窗口。关闭前请另存文字，附件需单独保留。'
        : 'Save this draft before closing the window. Keep attachments separately.'}</span>
      {!copy?.source && copyStatus}
    </div>
    {copyButton}
  </div> : null
  if (copyOnly) return recoveryCopy
  const warning = <EGNotice variant="warning" className="composer-overflow" data-composer-overflow={remote ? undefined : detail?.source ?? 'storage'}
    data-unverified-submission={remote || undefined}
    icon={<TriangleAlert size={16} aria-hidden="true" />}>
    <div role="alert" id={id}>
      {detail && <>
        <strong>{headings[detail.source][language]}</strong>{' · '}
        {zh ? '估算用量与上限' : 'Estimate / limit'} {detail.used.toLocaleString(language)} / {detail.limit.toLocaleString(language)}
        <div>{detail.source === 'tool'
          ? zh ? '工具可能已执行。先核对记录，再缩小范围。' : 'Tools may have run. Check the activity before narrowing the request.'
          : detail.source === 'request'
            ? zh ? '请核对预留输出上限，或选择更大窗口的模型。' : 'Check the output limit or choose a larger context window.'
            : zh ? '可缩短输入、减少附件或选择更大窗口的模型。' : 'Shorten the draft, remove files or choose a larger context window.'}</div>
      </>}
      {remote && <div>
        <strong>{zh ? '错误未标明对应消息' : 'Error has no message ID'}</strong>
        <div>{zh ? '工具可能已经执行。请先核对对话、文件和回执，不会自动重发。'
          : 'Tools may have run. Check the conversation, files and receipts. No automatic resend.'}</div>
        {verifying && review === notice && notice.staged && <div className="composer-recovery-review">
          <div>{zh ? '本窗口提交的原稿' : 'Submission from this window'} · {notice.unverifiedId?.slice(-12)}</div>
          <div>{notice.staged.text || (zh ? '仅附件' : 'Attachments only')}</div>
          {[...notice.staged.images, ...notice.staged.documents].map((file, index) =>
            <span key={index}>{file.name.split(/[\\/]/).pop()} · {file.bytes.toLocaleString(language)} B</span>)}
        </div>}
      </div>}
      {notice?.previous && <div>{zh ? '还有较早的原稿待核对，处理后可继续查看。' : 'Earlier drafts are available for review after this one.'}</div>}
      {notice?.routingId && <div>{zh ? '上次发送未通过模型路由检查。' : 'Model routing rejected the previous submission.'}</div>}
      {conflict && (!verifying || review === notice) && <div role="alert" data-recovery-conflict>
        {zh ? '相同编号的附件已变化，未追加。请先核对并移除冲突附件，或从原稿中复制文字。'
          : 'An attachment with the same ID has changed. Nothing was appended. Check and remove the conflicting file, or copy the original text.'}
        {!verifying && <div className="composer-recovery-review">{staged.text}</div>}
      </div>}
      {notice?.staged && !remote && <div>{zh ? '新草稿未改动。上次的内容和附件已单独保留。'
        : 'Your new draft is unchanged. The previous draft and files are held separately.'}</div>}
      {notice && !notice.staged && !oversized && <div>{zh ? '草稿留在本窗口，不会自动重发。'
        : 'Draft kept in this window. No automatic resend.'}</div>}
      {unsaved && <div>{zh ? '本地草稿写入失败。请在关闭窗口前另存，重开时可能只看到旧稿。'
        : 'Local draft save failed. Save a copy before closing. An older draft may appear after restart.'}</div>}
      {(!separateCopy || copy?.source) && copyStatus}
      {oversized && <div>{zh ? '完整草稿仅保留在此窗口，关闭前请缩短或另存。'
        : 'The full draft is only in this window. Shorten it or save a copy before closing.'}</div>}
    </div>
    <div className="composer-overflow-actions">
      {!separateCopy && copyButton}
      {verifying && <EGButton variant="secondary" size="sm" disabled={busy} data-overflow-action="review"
        aria-expanded={review === notice} onClick={() => setReview(review === notice ? undefined : notice)}>
        {review === notice ? (zh ? '收起原稿' : 'Hide original') : (zh ? '核对原稿' : 'Review original')}
      </EGButton>}
      {!!original && <EGButton variant="secondary" size="sm" disabled={busy || saving}
        data-overflow-action="save-original" onClick={() => void save(notice)}>{zh ? '另存原稿文字' : 'Save original text'}</EGButton>}
      {notice?.staged
        ? (!verifying || review === notice) && <EGButton variant="secondary" size="sm" disabled={busy || conflict} data-overflow-action="append"
            onClick={() => appendOverflowDraft(sessionId, notice, text)}>
            {verifying ? (zh ? '已核对，追加原稿及附件' : 'Checked. Append draft and files') :
              zh ? '追加原稿及附件' : 'Append previous draft and files'}
          </EGButton>
        : text.length > 0 && <EGButton variant="secondary" size="sm" disabled={busy} data-overflow-action="select"
            onClick={() => selectForEditing(input.current)}>
            {zh ? '选中后半段' : 'Select second half'}
          </EGButton>}
      {detail && <EGButton variant="secondary" size="sm" disabled={busy} data-overflow-action="model" onClick={onModel}>
        {zh ? '选择模型' : 'Choose model'}
      </EGButton>}
      {notice && (!notice.staged || (verifying && review === notice)) && <EGButton variant={verifying ? 'danger' : 'ghost'} size="sm" title={close} aria-label={close}
        data-overflow-action="dismiss" icon={verifying ? undefined : <EGActionIcon name="close" />}
        onClick={() => clearComposerOverflow(sessionId, notice)}>{verifying ? (zh ? '放弃此原稿' : 'Discard this draft') : undefined}</EGButton>}
    </div>
  </EGNotice>
  return <>{warning}{recoveryCopy}</>
}
