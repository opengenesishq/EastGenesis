import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, CircleStop, MessageCircle, Plus, Send } from 'lucide-react'
import type { SideChatSendInput, SideChatView } from '../../../../shared/side-chat-types'
import { useStore } from '../../store'
import { matchesDesktopShortcut } from '../../desktop-keyboard'
import { appendPersistentComposerDraft } from '../../store/composer-draft-persistence'
import { EGActionIcon, EGButton, EGSelect, EGTextarea } from '../../design-system'
import './side-chat-panel.css'

export default function SideChatPanel({ sourceSessionId, active }: { sourceSessionId: string | null; active: boolean }): React.JSX.Element {
  return <BoundSideChatPanel key={sourceSessionId ?? 'no-task'} sourceSessionId={sourceSessionId} active={active} />
}

function BoundSideChatPanel({ sourceSessionId, active }: { sourceSessionId: string | null; active: boolean }): React.JSX.Element {
  const zh = useStore(s => s.settings.language === 'zh')
  const [items, setItems] = useState<SideChatView[]>([])
  const [current, setCurrent] = useState<SideChatView | null>(null)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [adopted, setAdopted] = useState(false)
  const createRequest = useRef<string | null>(null)
  const selection = useRef(0)
  const pendingSend = useRef(new Map<string, SideChatSendInput>())
  const drafts = useRef(new Map<string, string>())
  const running = current?.status === 'running' || current?.status === 'starting'
  useEffect(() => {
    if (!active || !sourceSessionId) return
    let live = true
    const revision = selection.current
    void window.agentDesk.listSideChats(sourceSessionId).then(list => {
      if (!live || revision !== selection.current) return
      setItems(list)
      setCurrent(previous => previous ? list.find(item => item.id === previous.id) ?? null : list[0] ?? null)
    }).catch(e => { if (live) setError(e instanceof Error ? e.message : String(e)) })
    return () => { live = false }
  }, [active, sourceSessionId])
  useEffect(() => {
    if (!current || !active || busy) return
    let live = true, loading = false
    const id = current.id, revision = selection.current
    const timer = window.setInterval(async () => {
      if (loading) return
      loading = true
      try {
        const next = await window.agentDesk.getSideChat(id)
        if (live && revision === selection.current) {
          if (next.closed) {
            drafts.current.delete(id)
            pendingSend.current.delete(id)
            setItems(previous => previous.filter(item => item.id !== id))
            setAdopted(false)
          }
          setCurrent(next.closed ? null : next)
        }
      } catch (e) {
        if (live && revision === selection.current) setError(e instanceof Error ? e.message : String(e))
      } finally { loading = false }
    }, 1200)
    return () => { live = false; window.clearInterval(timer) }
  }, [active, current?.id, busy])
  const send = async (): Promise<void> => {
    if (!current || !text.trim() || busy || running) return
    const revision = selection.current
    const value = text; setText(''); setBusy(true); setError(''); setAdopted(false)
    const unconfirmed = pendingSend.current.get(current.id)
    const input = unconfirmed?.text === value ? unconfirmed
      : { sideChatId: current.id, requestId: `side-${crypto.randomUUID()}`, text: value }
    pendingSend.current.set(current.id, input)
    try {
      const result = await window.agentDesk.sendSideChatMessage(input)
      if (revision !== selection.current) return
      setCurrent(result.view)
      if (result.input.phase === 'applied') {
        pendingSend.current.delete(current.id)
        drafts.current.delete(current.id)
      } else {
        setText(value)
        setError(result.input.error || (zh ? '提交仍待确认；重试会核对同一份回执。' : 'Submission is unconfirmed. Retry checks the same receipt.'))
      }
    } catch (e) { if (revision === selection.current) { setText(value); setError(e instanceof Error ? e.message : String(e)) } }
    finally { setBusy(false) }
  }
  const create = async (): Promise<void> => {
    if (!sourceSessionId || busy) return
    ++selection.current; setBusy(true); setError(''); setAdopted(false)
    const requestId = createRequest.current ?? `side-create-${crypto.randomUUID()}`
    createRequest.current = requestId
    try {
      const result = await window.agentDesk.createSideChat({ sourceSessionId, requestId })
      createRequest.current = null
      setCurrent(result); setText(''); setItems(previous => [result, ...previous.filter(item => item.id !== result.id)])
    } catch (e) { setError(e instanceof Error ? e.message : String(e)) }
    finally { setBusy(false) }
  }
  const select = async (id: string): Promise<void> => {
    const revision = ++selection.current
    setError('')
    setAdopted(false)
    setBusy(true)
    try {
      const next = await window.agentDesk.getSideChat(id)
      if (revision !== selection.current) return
      if (next.closed) {
        setItems(previous => previous.filter(item => item.id !== id))
        drafts.current.delete(id)
        pendingSend.current.delete(id)
        return
      }
      setCurrent(next)
      setText(drafts.current.get(id) ?? '')
    }
    catch (e) { if (revision === selection.current) setError(e instanceof Error ? e.message : String(e)) }
    finally { if (revision === selection.current) setBusy(false) }
  }
  const adopt = async (messageId: string): Promise<void> => {
    if (!current || !sourceSessionId) return
    const revision = selection.current
    setAdopted(false)
    setError('')
    try {
      const result = await window.agentDesk.adoptSideChatAnswer({ sideChatId: current.id, messageId })
      if (result.sourceSessionId !== sourceSessionId) throw new Error(zh ? '侧聊不属于当前任务，请重新打开。' : 'This side chat belongs to another task. Reopen it from its source.')
      appendPersistentComposerDraft(window.localStorage, result.sourceSessionId, result.text, result.adoptionId)
      if (revision === selection.current) setAdopted(true)
    } catch (e) { if (revision === selection.current) setError(e instanceof Error ? e.message : String(e)) }
  }
  const close = async (): Promise<void> => {
    if (!current || busy) return
    setBusy(true)
    setError('')
    setAdopted(false)
    ++selection.current
    try {
      await window.agentDesk.closeSideChat(current.id)
      drafts.current.delete(current.id)
      pendingSend.current.delete(current.id)
      setCurrent(null)
      setText('')
      setItems(previous => previous.filter(item => item.id !== current.id))
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally { setBusy(false) }
  }
  const interrupt = async (): Promise<void> => {
    if (!current || busy) return
    setBusy(true)
    try { await window.agentDesk.interruptSideChat(current.id) }
    catch (e) { setError(e instanceof Error ? e.message : String(e)) }
    finally { setBusy(false) }
  }
  const messages = useMemo(() => current?.messages ?? [], [current])
  const createLabel = zh ? '新建侧聊' : 'New side chat'
  const closeLabel = zh ? '结束侧聊' : 'Close side chat'
  const selectLabel = zh ? '选择侧聊' : 'Select side chat'
  const sendLabel = zh ? '发送侧聊消息' : 'Send message'
  const stopLabel = zh ? '停止侧聊回答' : 'Stop side chat response'
  return (
    <section className="side-chat-panel" data-side-chat>
      <header>
        <strong><MessageCircle size={16} aria-hidden="true" />{zh ? '侧聊' : 'Side chat'}</strong>
        {current && (
          <div className="side-chat-head-actions">
            <EGButton variant="text" size="sm" icon={<Plus size={16} />} title={createLabel} aria-label={createLabel}
              onClick={() => void create()} disabled={!sourceSessionId || busy} />
            <EGButton variant="text" size="sm" icon={<EGActionIcon name="close" />} title={closeLabel} aria-label={closeLabel}
              onClick={() => void close()} disabled={busy} />
          </div>
        )}
      </header>
      {(items.length > 1 || (!current && items.length > 0)) && (
        <EGSelect native aria-label={selectLabel} value={current?.id ?? ''} disabled={busy}
          onChange={event => void select(event.target.value)}>
          <option value="" disabled>{selectLabel}</option>
          {items.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
        </EGSelect>
      )}
      {!current ? (
        <div className="side-chat-empty">
          <p>{sourceSessionId ? (zh ? '单独讨论，不打断当前任务。' : 'Discuss without interrupting this task.')
            : (zh ? '先打开一个任务。' : 'Open a task first.')}</p>
          {sourceSessionId && (
            <EGButton variant="secondary" icon={<Plus size={15} />} onClick={() => void create()} disabled={busy}>
              {createLabel}
            </EGButton>
          )}
        </div>
      ) : (
        <>
          <div className="side-chat-context">
            {zh ? '只读快照' : 'Read-only snapshot'} · {new Date(current.capturedAt).toLocaleString(zh ? 'zh-CN' : 'en-US')}
            <br />{zh ? '原任务后续变化不会同步。' : 'Later task changes are not synced.'}
          </div>
          <div className="side-chat-messages">
            {messages.map(message => (
              <article key={message.id} className={`side-chat-message is-${message.role}`}>
                <p>{message.text}</p>
                {message.role === 'assistant' && message.complete && (
                  <EGButton variant="text" size="sm" icon={<Check size={14} />} onClick={() => void adopt(message.id)}>
                    {zh ? '加入原任务草稿' : 'Add to task draft'}
                  </EGButton>
                )}
              </article>
            ))}
          </div>
          <div className="side-chat-compose">
            <EGTextarea rows={2} value={text} aria-label={zh ? '侧聊消息' : 'Side chat message'}
              onChange={event => {
                const value = event.currentTarget.value
                setText(value)
                if (value) drafts.current.set(current.id, value)
                else drafts.current.delete(current.id)
              }}
              onKeyDown={event => {
                if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || event.repeat || event.defaultPrevented) return
                if (matchesDesktopShortcut(event.nativeEvent, 'submitMultiline', useStore.getState().settings.desktopShortcuts)) {
                  event.preventDefault()
                  void send()
                }
              }}
              placeholder={zh ? '继续讨论…' : 'Continue the discussion…'} disabled={busy} />
            {running ? (
              <EGButton variant="secondary" className="side-chat-interrupt" icon={<CircleStop size={16} />}
                title={stopLabel} aria-label={stopLabel} onClick={() => void interrupt()} disabled={busy} />
            ) : (
              <EGButton variant="primary" icon={<Send size={16} />} title={sendLabel} aria-label={sendLabel}
                onClick={() => void send()} disabled={busy || !text.trim()} />
            )}
          </div>
        </>
      )}
      {error ? <p className="side-chat-error" role="alert">{error}</p>
        : adopted && <p role="status">{zh ? '已加入原任务草稿。' : 'Added to the source draft.'}</p>}
    </section>
  )
}
