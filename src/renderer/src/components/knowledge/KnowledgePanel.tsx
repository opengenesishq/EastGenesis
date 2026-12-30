import { useCallback, useState } from 'react'
import { EGActionIcon, EGButton, EGInput, EGTextarea } from '../../design-system'
import { BookOpen, MessageSquarePlus } from 'lucide-react'
import type { KnowledgeDoc } from '../../../../shared/knowledge-corpus'
import type { KnowledgeAskResult, KnowledgeSource } from '../../../../shared/knowledge-types'
import { useStore } from '../../store'
import './knowledge-panel.css'

const MAX_NOTE = 4000

export default function KnowledgePanel({ sessionId, active }: { sessionId: string | null; active: boolean }): React.JSX.Element {
  const zh = useStore(state => state.settings.language === 'zh')
  if (!active) return <></>
  if (!sessionId) return <div className="knowledge-empty">{zh ? '开始会话后可向知识库提问。' : 'Start a session to ask your knowledge base.'}</div>
  return <Ask key={sessionId} sessionId={sessionId} zh={zh} />
}

function Ask({ sessionId, zh }: { sessionId: string; zh: boolean }): React.JSX.Element {
  const [query, setQuery] = useState('')
  const [result, setResult] = useState<KnowledgeAskResult | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const ask = useCallback(async () => {
    const text = query.trim()
    if (!text || busy) return
    setBusy(true); setError(''); setResult(null)
    try {
      setResult(await window.agentDesk.knowledgeAsk(sessionId, text))
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }, [busy, query, sessionId])

  return (
    <section className="knowledge">
      <EGTextarea
        className="knowledge-input"
        aria-label={zh ? '向知识库提问' : 'Ask your knowledge base'}
        rows={3}
        placeholder={zh ? '向你的知识库提问，引用会从资料里标出来。' : 'Ask your knowledge base; citations come from the docs.'}
        value={query}
        onChange={e => setQuery(e.target.value)}
        onKeyDown={e => {
          if (e.nativeEvent.isComposing || e.keyCode === 229) return
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
            e.preventDefault()
            void ask()
          }
        }}
      />
      <div className="knowledge-actions">
        <EGButton variant="primary" size="sm" type="button" icon={<MessageSquarePlus size={14} />}
          className="btn btn-primary btn-sm" loading={busy} disabled={busy || !query.trim()} onClick={() => void ask()}>
          {zh ? '提问' : 'Ask'}
        </EGButton>
      </div>
      {error ? <div className="knowledge-error" role="alert">{error}</div> : null}
      {result ? <Citations result={result} zh={zh} /> : null}
      <Docs sessionId={sessionId} zh={zh} />
    </section>
  )
}

function Citations({ result, zh }: { result: KnowledgeAskResult; zh: boolean }): React.JSX.Element {
  const entries = result.citationSources ?? result.sources
  // Stable within this answer even if its citations are reordered. Never render a raw storage key.
  const ids = [...new Set(entries.map(item => item.docId))].sort()
  const numbers = new Map(ids.map((id, i) => [id, i + 1]))
  const clean = (value?: string) => value?.replace(/\p{Bidi_Control}/gu, '').trim() || ''
  const rows = entries.map(({ docId, title, source }: KnowledgeSource) => {
    const name = clean(title) || (zh ? '未命名文档' : 'Untitled document')
    const path = clean(source)
    const key = [name, path].filter(Boolean).join(' · ').normalize('NFC').replace(/\s+/g, ' ')
    return { docId, name, path, key }
  })
  const owners = new Map<string, string>()
  const ambiguous = new Set<string>()
  for (const { key, docId } of rows) {
    if (owners.has(key) && owners.get(key) !== docId) ambiguous.add(key)
    else owners.set(key, docId)
  }

  return (
    <div className="knowledge-result">
      <div className="knowledge-result-head">
        <BookOpen size={14} /> {zh ? `引用 · ${result.hitCount} 处命中` : `Sources · ${result.hitCount} hits`}
      </div>
      {!result.accepted ? (
        <div className="knowledge-note" role="status">
          {result.hitCount === 0
            ? (zh ? '未找到足够相关的资料，问题未发送。请换个关键词或补充文档。' : 'No matching passages. Your question was not sent. Try another keyword or add a document.')
            : (zh ? '会话未接受该增强提问，请重试。' : 'The session did not accept the augmented question.')}
        </div>
      ) : null}
      <ol className="knowledge-citations">
        {rows.map(({ docId, name, path, key }, index) => (
          <li key={docId + '-' + index}>
            <span className="knowledge-citation-tag">[{index + 1}]</span>{' '}
            <bdi className="knowledge-citation-title">{name}</bdi>
            {path ? <span className="knowledge-citation-source"> · <bdi>{path}</bdi></span> : null}
            {ambiguous.has(key) ? (
              <span className="knowledge-citation-document">
                {' · '}{zh ? '本次文档 ' : 'Document in this answer '}{numbers.get(docId)}
                {!path ? (zh ? '（未注明来源）' : ' (source unavailable)') : null}
              </span>
            ) : null}
          </li>
        ))}
      </ol>
    </div>
  )
}

function Docs({ sessionId, zh }: { sessionId: string; zh: boolean }): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const [title, setTitle] = useState('')
  const [content, setContent] = useState('')
  const [count, setCount] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')

  const store = useCallback(async () => {
    const docContent = content.trim()
    if (!docContent || busy) return
    setBusy(true); setNote('')
    try {
      const doc: KnowledgeDoc = {
        id: `doc-${Date.now()}`,
        title: title.trim() || (zh ? `文档 ${(count ?? 0) + 1}` : `Document ${(count ?? 0) + 1}`),
        content: docContent.slice(0, MAX_NOTE)
      }
      const res = await window.agentDesk.knowledgeStore(sessionId, [doc])
      setCount(res.stored); setContent(''); setTitle('')
      setNote(zh ? `已存入 ${res.stored} 份文档。` : `Stored ${res.stored} document(s).`)
    } catch (err) {
      setNote(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }, [busy, content, count, sessionId, title, zh])

  const clear = useCallback(async () => {
    if (busy) return
    setBusy(true); setNote('')
    try {
      await window.agentDesk.knowledgeClear(sessionId)
      setCount(0); setNote(zh ? '知识库已清空。' : 'Knowledge base cleared.')
    } catch (err) {
      setNote(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }, [busy, sessionId, zh])

  return (
    <div className="knowledge-docs">
      <EGButton variant="text" size="sm" type="button" className="link-btn" aria-expanded={open}
        icon={<BookOpen size={14} />} onClick={() => setOpen(o => !o)}>
        {zh ? (open ? '收起知识库' : '管理知识库') : (open ? 'Collapse knowledge base' : 'Manage knowledge base')}
        {count !== null && ` · ${count}`}
      </EGButton>
      {open ? (
        <div className="knowledge-docs-body">
          <EGInput bare
            className="knowledge-doc-title"
            aria-label={zh ? '文档标题（可选）' : 'Document title (optional)'}
            placeholder={zh ? '文档标题（可选）' : 'Title (optional)'}
            value={title}
            onChange={e => setTitle(e.target.value)}
          />
          <EGTextarea
            className="knowledge-doc-content"
            aria-label={zh ? '文档内容' : 'Document content'}
            maxLength={MAX_NOTE}
            rows={4}
            placeholder={zh ? '粘贴或输入要入库的文档内容…' : 'Paste or type the document content to index…'}
            value={content}
            onChange={e => setContent(e.target.value.slice(0, MAX_NOTE))}
          />
          <div className="knowledge-doc-actions">
            <EGButton variant="secondary" size="sm" type="button" className="btn btn-secondary btn-sm" disabled={busy || !content.trim()} onClick={() => void store()}>
              {zh ? '存入' : 'Store'}
            </EGButton>
            <EGButton variant="danger" size="sm" type="button" icon={<EGActionIcon name="remove" />} className="btn btn-secondary btn-sm" disabled={busy} onClick={() => void clear()}>
              {zh ? '清空' : 'Clear'}
            </EGButton>
          </div>
          {note ? <div role="status" className="knowledge-doc-note">{note}</div> : null}
        </div>
      ) : null}
    </div>
  )
}
