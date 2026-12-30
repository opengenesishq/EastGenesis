import { lazy, Suspense, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { CircleStop, MonitorCog, MousePointer2, X } from 'lucide-react'
import type { DesktopAssistEvent } from '../../../../shared/desktop-assist-types'
import { EGButton } from '../../design-system'
import { useStore } from '../../store'
import { taskWindowSessionId } from '../../task-window-context'
import { PracticeCheck } from './PracticeCheck'
import './desktop-assist.css'

const Panel = lazy(() => import('./DesktopAssistPanel'))
let current: DesktopAssistEvent[] = []
// Each desktop session has exactly one turn. Remember only recent ids, never
// labels or contents, so a repeated start cannot displace a newer session.
const started = new Set<string>()
const listeners = new Set<() => void>()
const snapshot = (): DesktopAssistEvent[] => current
function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
function receive(update: DesktopAssistEvent): void {
  const last = current.at(-1)
  if (update.phase === 'running') {
    if (started.has(update.sessionId)) return
    started.add(update.sessionId)
    if (started.size > 128) started.delete(started.values().next().value!)
    current = []
  } else if (last?.sessionId !== update.sessionId || last.sequence >= update.sequence ||
      ((last.phase === 'stopped' || last.phase === 'ended') && update.phase !== last.phase)) return
  current = [...current.slice(-31),update]
  for (const listener of listeners) listener()
}

export function useDesktopAssistEvents(): void {
  useEffect(() => window.agentDesk?.onDesktopAssist?.(receive),[])
  useEffect(() => window.agentDesk?.onDesktopAssistReturn?.(id=>{
    const last=current.at(-1)
    if (!last || last.sessionId!==id || last.phase==='ended' || last.phase==='stopped') return
    const state=useStore.getState()
    if (!state.sessions[id]?.meta.desktopAssistMode || state.sessions[id].meta.status==='closed') return
    // Selecting a task never answers an approval or discards a settings draft.
    state.setShowCommandPalette(false)
    state.selectSession(id)
  }),[])
}

export function DesktopRecordFooter({ id,providerId,model }:{ id:string;providerId?:string;model?:string }): React.JSX.Element {
  const state = useSyncExternalStore(subscribe,snapshot).at(-1)
  const zh = useStore(s=>s.settings.language==='zh')
  const active = state?.sessionId === id && !['ended','stopped'].includes(state.phase)
  const [reopening,setReopening] = useState(false)
  const [checking,setChecking] = useState(false)
  const [expired,setExpired] = useState(false)
  const until=state?.sessionId===id ? state.returnUntil : undefined
  useEffect(()=>{
    setExpired(false)
    if (!until) return
    const timer=window.setTimeout(()=>setExpired(true),Math.max(0,until-Date.now()))
    return ()=>window.clearTimeout(timer)
  },[until])
  useEffect(()=>setReopening(false),[id])
  const canReturn=until && !expired && Date.now()<until && !taskWindowSessionId()
  return <div className="da-record" data-desktop-record>
    <DesktopAssistProgress id={id}/>
    {canReturn && !active && !reopening && state?.practice &&
      <PracticeCheck key={id} id={id} kind={state.practice} zh={zh} onBusy={setChecking}/>}
    {state?.sessionId===id && state.practiceStopped &&
      <div className="da-practice" role="status" data-practice-state="cancelled">
        {zh?'权限已撤销，已停止核对。':'Access revoked. Check stopped.'}
      </div>}

    {!active && <div className="da-record-end">
      <span>{canReturn ? (zh?'本轮已结束，继续前请核对新画面。':'Access ended. Review a fresh preview to continue.') :
        (zh?'窗口授权已结束。再次协作需重新选择窗口。':'Window access ended. Choose a window for another task.')}</span>
      {canReturn && <EGButton type="button" variant="secondary" size="sm" data-assist-return disabled={checking}
        aria-haspopup="dialog" onClick={()=>setReopening(true)}>{zh?'在原窗口继续':'Continue in this window'}</EGButton>}
      {reopening && createPortal(<Suspense fallback={null}>
        <Panel seed="" previousSessionId={id} providerId={providerId} model={model} close={()=>{setReopening(false);setExpired(true)}}/>
      </Suspense>,document.body)}
      <DesktopAssistButton text="" providerId={providerId} model={model} withLabel disabled={checking}/>
    </div>}
  </div>
}

interface Props { withLabel?: boolean; disabled?: boolean; text:string; providerId?:string; model?:string }

export function DesktopAssistButton({disabled,text,providerId,model,withLabel}: Props): React.JSX.Element | null {
  const [open,setOpen] = useState(false)
  const zh = useStore(state=>state.settings.language==='zh')
  const state = useSyncExternalStore(subscribe,snapshot).at(-1)
  if (!window.agentDesk?.desktopAssistAvailable || taskWindowSessionId()) return null
  const live = state && !['ended','stopped'].includes(state.phase)
  const label = live ? zh ? '返回桌面协作' : 'Return to desktop assistance' : zh ? '桌面协作' : 'Desktop assistance'
  return <>
    <EGButton variant="ghost" className="desktop-assist-button" type="button" data-desktop-assist-open
      icon={<MonitorCog size={17} />} aria-label={label} title={label} aria-haspopup="dialog"
      disabled={disabled && !live} onClick={() => {
        if (live) useStore.getState().selectSession(state.sessionId)
        else setOpen(true)
      }}>{withLabel && (live ? label : zh ? '选择窗口' : 'Choose window')}</EGButton>
    {open && createPortal(<Suspense fallback={null}>
      <Panel seed={text} providerId={providerId} model={model} close={()=>setOpen(false)}/>
    </Suspense>,document.body)}
  </>
}

export function DesktopAssistProgress({id}:{id:string}): React.JSX.Element | null {
  const events = useSyncExternalStore(subscribe,snapshot)
  const [dismissed,setDismissed] = useState(false)
  const [error,setError] = useState('')
  const requested = useRef(false)
  const [pending,setPending] = useState(false)
  const zh = useStore(state=>state.settings.language==='zh')
  const last = events.at(-1)
  if (!last || last.sessionId !== id || dismissed) return null
  const terminal = ['ended','stopped'].includes(last.phase)
  const takeOver = async (): Promise<void> => {
    if (terminal || requested.current) return
    requested.current = true
    setPending(true)
    setError('')
    try {
      await window.agentDesk.takeOverDesktop(id)
    } catch {
      const live = snapshot().at(-1)
      if (live?.sessionId !== id || live.phase === 'ended' || live.phase === 'stopped') return
      requested.current = false
      setPending(false)
      setError(zh?'请核对当前状态。':'Check current status.')
    }
  }
  const action = events.filter(e=>e.ref || e.action).at(-1)
  const status = last.phase === 'waiting' ? (zh?'等待你确认':'Waiting for your decision')
    : last.phase === 'executing' ? (zh?'正在处理':'Working')
    : last.phase === 'stopped' ? (zh?'已接管':'You have control')
    : last.phase === 'ended' ? (zh?'协作结束':'Session ended') : (zh?'桌面协作':'Desktop assistance')
  const verified = action?.verification
  const label = verified && ({
    shown:zh?'已标注，未操作':'Highlighted only',
    diagram:zh?'窗口被遮挡，已在示意图标出':'Window covered, shown on a diagram',
    value:zh?'文字回读一致':'Text matches',
    toggle:zh?'开关状态已改变':'Toggle changed',
    selected:zh?'已读到选中状态':'Selection confirmed',
    scrolled:zh?'滚动位置已改变':'Scroll position changed',
    changed:zh?'画面已变，请核对结果':'Controls changed, check result',
    unconfirmed:zh?'结果待核对，勿重复执行':'Unconfirmed, do not retry'
  })[verified]
  return <div className="desktop-assist-progress" data-assist-phase={last.phase}>
    <MousePointer2 size={15} aria-hidden="true"/>
    <div role="status"><strong>{status}</strong> {terminal && !label ? '' : action?.label} {label}
      {!terminal && error && <span role="alert">{error}</span>}
    </div>
    {terminal
      ? <EGButton variant="ghost" size="sm" aria-label={zh?'收起':'Dismiss'} icon={<X size={14}/>} onClick={()=>setDismissed(true)}/>
      : <EGButton variant="danger" size="sm" icon={<CircleStop size={15}/>} data-assist-take-over
          disabled={pending} onClick={()=>void takeOver()}>
        {zh?'接管':'Take over'}
      </EGButton>}
  </div>
}
