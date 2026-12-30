import { useEffect, useRef, useState } from 'react'
import { CircleCheck, Eye, Square } from 'lucide-react'
import type { PracticeKind, PracticeResult } from '../../../../shared/desktop-assist-types'
import { EGButton } from '../../design-system'

const names = {
  toggle:['开关','toggle'], select:['选中状态','selection'], scroll:['滚动位置','scroll position']
}
const results:Record<PracticeResult,string[]> = {
  on:['开关已变为开启','The switch is now on.'], off:['开关已变为关闭','The switch is now off.'],
  mixed:['开关已变为混合状态','The switch is now mixed.'], selected:['控件已选中','The control is now selected.'],
  unselected:['控件已取消选中','The control is no longer selected.'],
  up:['位置已向上移动','The scroll position moved up.'], down:['位置已向下移动','The scroll position moved down.'],
  timeout:['未观察到稳定变化，请核对原窗口。','No stable change detected. Check the window.'],
  unavailable:['无法核对原控件，已停止。','The original control could not be verified. Check stopped.'],
  cancelled:['已停止核对。','Check stopped.']
}

export function PracticeCheck({id,kind,zh,onBusy}:{id:string;kind:PracticeKind;zh:boolean;onBusy:(busy:boolean)=>void}):React.JSX.Element {
  const active=useRef(false)
  const stopRequested=useRef(false)
  const stopInFlight=useRef(false)
  const [stopping,setStopping]=useState<'pending'|'failed'>()
  const [seconds,setSeconds]=useState(0)
  const [result,setResult]=useState<PracticeResult>()
  const [checking,setChecking]=useState(false)
  const lang=zh ? 0 : 1
  const changed=result && !['timeout','unavailable','cancelled'].includes(result)
  const Icon=changed ? CircleCheck : Eye
  useEffect(()=>()=> {
    if (!active.current) return
    active.current=false
    onBusy(false)
    if (!stopInFlight.current) void window.agentDesk.stopDesktopPractice(id).catch(()=>undefined)
  },[id,onBusy])
  useEffect(()=>{
    if(!checking)return
    const start=performance.now()
    const timer=window.setInterval(()=>setSeconds(Math.max(0,30-Math.floor((performance.now()-start)/1000))),1000)
    return ()=>window.clearInterval(timer)
  },[checking])
  const stop=async():Promise<void>=>{
    if(!active.current || stopInFlight.current)return
    // A read can already be on the way back when the user presses Stop.
    // Only the explicit stop acknowledgement may release the controls now.
    stopRequested.current=true
    stopInFlight.current=true
    setStopping('pending')
    try {
      await window.agentDesk.stopDesktopPractice(id)
      if(!active.current)return
      active.current=false
      setStopping(undefined)
      setChecking(false)
      setResult('cancelled')
      onBusy(false)
    } catch {
      if(active.current)setStopping('failed')
    } finally {stopInFlight.current=false}
  }
  const check=async():Promise<void>=>{
    if (active.current || result) return
    active.current=true
    setSeconds(30);setChecking(true);onBusy(true)
    try {
      const next=await window.agentDesk.checkDesktopPractice(id)
      if (active.current && !stopRequested.current) setResult(next)
    } catch { if(active.current && !stopRequested.current) setResult('unavailable') }
    finally {
      if (active.current && !stopRequested.current) {
        active.current=false
        setChecking(false)
        onBusy(false)
      }
    }
  }
  const title=stopping==='pending' ? (zh?'正在停止核对…':'Stopping the check…')
    : stopping==='failed' ? (zh?'未能确认停止，请重试。':'Stop not confirmed. Please try again.')
    : checking
    ? (zh?'请在原窗口操作，正在核对'+names[kind][0]+'…':'Try it in the original window. Checking the '+names[kind][1]+'…')
    : result ? results[result][lang] :
      (zh?'自己试一步 · 核对刚标出的'+names[kind][0]:'Try it yourself · Check the highlighted '+names[kind][1])
  return <div className="da-practice" data-practice-state={result??(checking?'watching':'ready')}>
    <Icon aria-hidden="true" size={17}/>
    <div>
      <strong role="status">{title}</strong>
      {checking && !stopping && <span data-practice-timer> · {seconds} s</span>}
      <small>{result
        ? zh?'核对已结束。仅反映这个控件的状态。':'Check ended. This describes that control only.'
        : zh?'仅本机读取控件状态，最长 30 秒。不截屏、不操作、不发送。':
          'Local control check for up to 30 seconds. No screenshots, actions or sharing.'}</small>
    </div>
    {!result && (checking
      ? <EGButton type="button" variant="secondary" size="sm" icon={<Square size={13}/>} data-stop-practice
        disabled={stopping==='pending'} onClick={()=>void stop()}>
        {stopping==='failed' ? (zh?'重试停止':'Retry stop') : (zh?'停止核对':'Stop check')}</EGButton>
      : <EGButton type="button" variant="secondary" size="sm" data-start-practice onClick={()=>void check()}>
          {zh?'开始核对':'Start check'}
        </EGButton>)}
  </div>
}
