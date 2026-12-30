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
    void window.agentDesk.stopDesktopPractice(id).catch(()=>undefined)
  },[id,onBusy])
  useEffect(()=>{
    if(!checking)return
    const start=performance.now()
    const timer=window.setInterval(()=>setSeconds(Math.max(0,30-Math.floor((performance.now()-start)/1000))),1000)
    return ()=>window.clearInterval(timer)
  },[checking])
  const check=async():Promise<void>=>{
    if (active.current || result) return
    active.current=true
    setSeconds(30);setChecking(true);onBusy(true)
    try {
      const next=await window.agentDesk.checkDesktopPractice(id)
      if (active.current) setResult(next)
    } catch { if(active.current) setResult('unavailable') }
    finally {
      if (active.current) {
        active.current=false
        setChecking(false)
        onBusy(false)
      }
    }
  }
  const title=checking
    ? (zh?'请在原窗口操作，正在核对'+names[kind][0]+'…':'Try it in the original window. Checking the '+names[kind][1]+'…')
    : result ? results[result][lang] :
      (zh?'自己试一步 · 核对刚标出的'+names[kind][0]:'Try it yourself · Check the highlighted '+names[kind][1])
  return <div className="da-practice" data-practice-state={result??(checking?'watching':'ready')}>
    <Icon aria-hidden="true" size={17}/>
    <div>
      <strong role="status">{title}</strong>
      {checking && <span data-practice-timer> · {seconds} s</span>}
      <small>{result
        ? zh?'核对已结束。仅反映这个控件的状态。':'Check ended. This describes that control only.'
        : zh?'仅本机读取控件状态，最长 30 秒。不截屏、不操作、不发送。':
          'Local control check for up to 30 seconds. No screenshots, actions or sharing.'}</small>
    </div>
    {!result && (checking
      ? <EGButton type="button" variant="secondary" size="sm" icon={<Square size={13}/>} data-stop-practice
        onClick={()=>void window.agentDesk.stopDesktopPractice(id).catch(()=>undefined)}>{zh?'停止核对':'Stop check'}</EGButton>
      : <EGButton type="button" variant="secondary" size="sm" data-start-practice onClick={()=>void check()}>
          {zh?'开始核对':'Start check'}
        </EGButton>)}
  </div>
}
