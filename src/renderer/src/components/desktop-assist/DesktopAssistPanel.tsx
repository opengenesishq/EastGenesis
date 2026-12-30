import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, Check, Crosshair, Eye, ListChecks, Monitor, MousePointer2, RefreshCw, Search, ShieldCheck } from 'lucide-react'
import type { DesktopAssistMode, DesktopControl, DesktopObservation, DesktopPollToken, DesktopTarget } from '../../../../shared/desktop-assist-types'
import { desktopVoicePhrases, previewRemaining } from '../../../../shared/desktop-assist-types'
import { localVoiceAdapter } from './local-voice'
import { AUTO_MODEL } from '../../../../shared/types'
import { EGButton, EGCheck, EGInput, EGModal, EGSelect, EGTextarea } from '../../design-system'
import { useStore } from '../../store'
import { isTopFocusLayer } from '../../hooks/use-focus-trap'
import type { PracticeHandoff, PracticeReview } from '../../../../shared/desktop-assist-types'
import { SharedControls } from './SharedControls'
import { PracticeReviewCard } from './PracticeReviewCard'
import { LocalChecklist } from './LocalChecklist'
import VoiceDraftInput from '../VoiceDraftInput'

interface Props { previousSessionId?:string; seed: string; providerId?: string; model?: string; close(): void }

function displayOrigin(raw: string): string {
  try { return new URL(raw).host } catch { return '' }
}

// A disabled control in a newer dialog can leave body focused temporarily.
// Only the top layer may recover focus, and only if the user has not moved it.
function recoverFocus(candidate?: HTMLElement | null): void {
  if (!candidate || !document.hasFocus() || document.activeElement !== document.body) return
  const dialog = candidate.closest<HTMLElement>('[role="dialog"]')
  if (!isTopFocusLayer(dialog)) return
  const next = candidate.matches(':disabled') ? dialog?.querySelector<HTMLElement>('[data-assist-cancel]') : candidate
  next?.focus()
}

function Preview({view, selected, onSelect, zh, disabled}: {
  view:DesktopObservation; selected?:DesktopControl; onSelect(ref:string):void; zh:boolean; disabled:boolean
}): React.JSX.Element {
  const { width,height,controls } = view
  const rect = selected?.rect
  const caption = zh?'点选预览中的控件，或在下方选择。':'Pick a control in the image or the list below.'
  if (!view.preview) return <div className="da-no-frame"><ShieldCheck size={19}/>
    {zh?'无法安全预览画面，请通过控件列表选择。':'Preview unavailable. Choose from the control list.'}
  </div>
  return <div className="da-preview">
    <div className="da-picture" style={{aspectRatio:width+'/'+height, width:'min(100%, '+(width/height*33)+'vh)'}}>
      <img draggable={false} alt={caption} src={view.preview} onClick={event=>{
        if (disabled) return
        const bounds=event.currentTarget.getBoundingClientRect()
        const x=(event.clientX-bounds.left)/bounds.width*width
        const y=(event.clientY-bounds.top)/bounds.height*height
        const candidates=controls.filter(({rect:r})=>x>=r.x && y>=r.y && x<r.x+r.width && y<r.y+r.height)
        candidates.sort((a,b)=>a.rect.width*a.rect.height-b.rect.width*b.rect.height)
        onSelect(candidates[0]?.ref ?? '')
      }}/>
      {controls.filter(c=>c.role==='Edit').map(c=><div key={'masked-'+c.ref} className="da-covered" aria-hidden="true" style={{
        left:c.rect.x/width*100+'%',top:c.rect.y/height*100+'%',width:c.rect.width/width*100+'%',height:c.rect.height/height*100+'%'
      }}>{zh?'输入框已遮盖':'Input masked'}</div>)}
      {view.changes?.items.slice(0,12).map(change=>{
        const r=controls.find(c=>c.ref===change.ref)?.rect
        if(!r || selected?.ref===change.ref)return null
        return <div className="da-difference" data-difference={change.kind} key={change.ref} aria-hidden="true" style={{
          left:r.x/width*100+'%',top:r.y/height*100+'%',width:r.width/width*100+'%',height:r.height/height*100+'%'
        }}/>
      })}
      {rect && <div className="da-outline" aria-hidden="true" style={{
        left:rect.x/width*100+'%',top:rect.y/height*100+'%',width:rect.width/width*100+'%',height:rect.height/height*100+'%'
      }}><span>{selected?.ref}</span></div>}
    </div>
  </div>
}

export default function DesktopAssistPanel({seed,providerId,model,close,previousSessionId}:Props):React.JSX.Element {
  const settings=useStore(s=>s.settings)
  const providers=useStore(s=>s.providers)
  const zh=settings.language==='zh'
  const t=(a:string,b:string):string=>zh?a:b
  const api=window.agentDesk
  const models=useMemo(()=>providers.flatMap(p=>p.ready && p.credentialSelectable!==false
    ? p.models.filter(name=>name && name!==AUTO_MODEL).map(name=>({key:JSON.stringify([p.id,name]),name,p})) : []),[providers])
  const [modelKey,setModelKey]=useState(()=> (models.find(m=>m.p.id===providerId && m.name===model) ??
    models.find(m=>m.p.id===(providerId||settings.defaultProviderId)) ?? models[0])?.key ?? '')
  const receiver=models.find(option=>option.key===modelKey)
  const [targets,setTargets]=useState<DesktopTarget[]>([])
  const [refreshNeeded,setRefreshNeeded]=useState(false)
  const [accessLost,setAccessLost]=useState(false)
  const [view,setView]=useState<DesktopObservation>()
  const [local,setLocal]=useState(false)
  const [single,setSingle]=useState<PracticeReview>()
  const [consumed,setConsumed]=useState(false)
  const [invalid,setInvalid]=useState<string>()
  const [reselect,setReselect]=useState<string>()
  const expiryAction=useRef<HTMLDivElement>(null)
  const deadline=useMemo(()=>view?performance.now()+previewRemaining(view):0,[view])
  const remaining=():number=>view ? Math.min(deadline-performance.now(),previewRemaining(view)) : 0
  const expired=Boolean(view && !consumed && (view.revision===invalid || remaining()<=0))
  const readyNow=():boolean=>{
    if (!view || consumed || expired) return false
    if (remaining()>0) return true
    setInvalid(view.revision)
    return false
  }
  const [follow,setFollow]=useState(false)
  const pauseFollow=useRef<(() => void) | undefined>(undefined)
  const [changes,setChanges]=useState(0)
  const [onlyChanges,setOnlyChanges]=useState(false)
  const [polling,setPolling]=useState(false)
  const [point,setPoint]=useState('')
  const [pins,setPins]=useState<string[]>()
  const select=(ref:string):void=>{
    setPoint(ref)
    if (ref&&!local)setPins(previous=>previous && !previous.includes(ref) ? [...previous,ref] : previous)
  }
  const resetPins=():void=>{setPins(previous=>previous?[]:undefined);setPoint('')}
  const [query,setQuery]=useState('')
  const [mode,setMode]=useState<DesktopAssistMode>('guide')
  const [text,setText]=useState('')
  // A generated one-step command must never replace the user's draft.
  const instruction=single ? single.instruction : text
  // Consent is tied to exactly one rendered proposal. A passive effect could
  // clear a new check late or briefly leave the previous check actionable.
  // Returning to a formerly selected option also requires a fresh decision.
  const proposal=useMemo(()=>Symbol(),[
    mode,local,modelKey,receiver?.p.baseUrl,receiver?.p.engine,receiver?.p.name,receiver?.p.openaiProtocol,
    receiver?.p.activeKeyId,receiver?.p.configuredKeyId,view,expired,point,pins,instruction,settings.language,
    settings.guiAutomationEnabled,settings.sandboxMode,settings.driveMode,settings.limitedFileExecutionEnabled
  ])
  const [approved,setApproved]=useState<symbol>()
  const reviewed=!expired && approved===proposal
  const setReviewed=(checked:boolean):void=>setApproved(checked?proposal:undefined)
  const [busy,setBusy]=useState('')
  const search=useRef<HTMLInputElement>(null)
  const windowList=useRef<HTMLDivElement>(null)
  const keyboardTarget=useRef<string | null>(null)
  // Keyboard activation replaces the focused button. Restore focus only if
  // the user has not moved elsewhere while the desktop read was pending.
  useEffect(()=>{
    const key=keyboardTarget.current
    if(busy || key===null)return
    keyboardTarget.current=null
    const previous=Array.from(windowList.current?.querySelectorAll<HTMLButtonElement>('[data-desktop-target]') ?? [])
      .find(button=>button.dataset.desktopTarget===key)
    recoverFocus(previous ?? search.current ?? expiryAction.current?.querySelector('button'))
  },[busy,view,targets])
  const [warning,setWarning]=useState('')
  const [notice,setNotice]=useState('')
  const [voice,setVoice]=useState(false)
  const [listen,setListen]=useState<'dictate'|'command'|'provider'>('dictate')
  const language=zh?'zh':'en'
  const commands=desktopVoicePhrases[language]
  const localVoice=useMemo(()=>listen==='provider'?undefined:localVoiceAdapter(api,listen,language),[api,language,listen])
  const [contextId]=useState(()=> 'draft:'+crypto.randomUUID())
  const live=useRef(true)
  const generation=useRef(0)
  const held=useRef(false)
  const submitted=useRef(false)
  const promptId=useId()
  const q=query.trim().toLocaleLowerCase()
  const windows=targets.filter(w=>(w.app+' '+w.title).toLocaleLowerCase().includes(q))
  const differences=useMemo(()=>new Map(view?.changes?.items.map(item=>[item.ref,item])),[view])
  const controls=view?.controls.filter(c=>(!onlyChanges || differences.has(c.ref)) &&
    (c.ref+' '+c.label+' '+c.role).toLocaleLowerCase().includes(q)) ?? []
  const differenceLabel=(item:DesktopControl):string=>{
    const change=differences.get(item.ref)
    if(!change) return ''
    if(change.kind==='state')return change.before && item.state
      ? change.before+' → '+item.state : t('状态变化','State changed')
    if(change.kind==='moved')return t('位置变化','Layout changed')
    if(change.kind==='appeared')return t('新出现','New')
    return t('已变化','Updated')
  }
  const selected=view?.controls.find(c=>c.ref===point)
  const policyBlocked=settings.sandboxMode==='disabled' || settings.driveMode==='spark' || settings.limitedFileExecutionEnabled
  const access=useRef({blocked:policyBlocked,enabled:settings.guiAutomationEnabled})
  useLayoutEffect(()=>{
    const previous=access.current
    access.current={blocked:policyBlocked,enabled:settings.guiAutomationEnabled}
    // The main process discards pending pickers on revocation. Retire their
    // renderer state before paint, including reads already crossing IPC.
    if (!(policyBlocked && !previous.blocked) && !(previous.enabled && !settings.guiAutomationEnabled)) return
    generation.current++
    held.current=false
    setBusy('');setPolling(false);setFollow(false);setVoice(false)
    setReviewed(false);setWarning('');setNotice('')
    if (submitted.current) return
    keyboardTarget.current=''
    setView(undefined);setTargets([]);setRefreshNeeded(true);setAccessLost(true)
    setConsumed(false);setSingle(undefined);setMode('guide');setLocal(false)
    setChanges(0);setOnlyChanges(false);setQuery('');resetPins()
    void api.releaseDesktopTarget(view?.target.key).catch(()=>undefined)
  },[settings.guiAutomationEnabled,policyBlocked])
  const providerLabel=receiver ? receiver.p.name + ' · ' + receiver.name : ''
  const failed=t('无法读取，请刷新窗口列表后重试。','Could not read the window. Refresh the list and try again.')
  const run=async (label:string,operation:(current:()=>boolean)=>Promise<void>):Promise<void>=>{
    if(held.current) return
    const seq=++generation.current
    const current=()=>live.current && seq===generation.current
    held.current=true
    setWarning('');setNotice('');setBusy(label)
    try { await operation(current) }
    catch(e) {
      if(current()) {
        // A cancelled first preview can discard the main-process picker.
        // Its old keys cannot be offered as safe choices after a failed read.
        if(label==='list' || (label==='observe' && !view)){
          setTargets([]);setRefreshNeeded(true)
        }
        setWarning(e instanceof Error?e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/,''):failed)
        setReviewed(false)
      }
    } finally {if(current()){held.current=false;setBusy('')}}
  }
  const list=(event?:{detail:number}):void=>{void run('list',async current=>{
    if(policyBlocked)return
    if(event?.detail===0)keyboardTarget.current=view?.target.key ?? ''
    setAccessLost(false)
    if(single){setSingle(undefined);setMode('guide')}
    setConsumed(false);setLocal(false)
    setFollow(false);setChanges(0);setOnlyChanges(false)
    if(view)setQuery('')
    setView(undefined);setTargets([]);resetPins();setReviewed(false)
    const choices=await api.listDesktopTargets()
    if (current()) {setTargets(choices);setRefreshNeeded(false)}
  })}
  const observe=(key:string,detail?:number):void=>{void run('observe',async current=>{
    if(policyBlocked)return
    if(detail===0)keyboardTarget.current=key
    setReviewed(false);resetPins();setOnlyChanges(false)
    if(view)setQuery('')
    try {
      const observation=await api.observeDesktopTarget(key)
      if (current()) {
        setQuery('');setView(observation)
        if (expired) setNotice(t('已刷新，请重新选择控件并核对。','Preview refreshed. Select controls and review again.'))
      }
    } catch (error) {
      // The main process discards the old selection before starting a new read.
      if (current()) {
        void api.releaseDesktopTarget(key).catch(()=>undefined)
        if (view) {
          setInvalid(view.revision)
          setReselect(view.revision)
        }
      }
      throw error
    }
  })}
  useEffect(()=>{
    live.current=true
    if (policyBlocked) setRefreshNeeded(true)
    else if (previousSessionId) {
      void run('observe',async current=>{
        const observation=await api.reopenDesktopTarget(previousSessionId)
        if (!current())return
        setPins([]);setView(observation);setReviewed(false);setMode('guide')
        setNotice(t('已重新读取。请勾选控件，填写新要求。','Fresh preview. Choose controls and enter a new request.'))
      })
    } else list()
    return ()=>{
      live.current=false;generation.current++;held.current=false
      if(!submitted.current) void api.releaseDesktopTarget().catch(()=>undefined)
    }
  },[])
  // A suspended tab may miss its timer. Recheck on resume and again on input.
  // Never auto-capture new pixels to extend the user's review.
  useEffect(()=>{
    if(!view || consumed)return
    let timer:number|undefined
    const check=():void=>{
      window.clearTimeout(timer)
      const left=remaining()
      if(left>0){timer=window.setTimeout(check,Math.ceil(left));return}
      setInvalid(view.revision)
    }
    check()
    window.addEventListener('focus',check)
    window.addEventListener('pageshow',check)
    document.addEventListener('visibilitychange',check)
    return ()=>{
      window.clearTimeout(timer)
      window.removeEventListener('focus',check)
      window.removeEventListener('pageshow',check)
      document.removeEventListener('visibilitychange',check)
    }
  },[view,consumed,deadline])
  useEffect(()=>{
    if(!expired || !view)return
    setInvalid(view.revision)
    setFollow(false);setReviewed(false);setVoice(false);setNotice('')
    recoverFocus(expiryAction.current?.querySelector('button'))
  },[expired,view])
  // Opt-in local observation. Never queue another read while one is pending,
  // and never make a consent decision or trigger a send in response to a change.
  useEffect(()=>{
    if(!follow || !view || local || expired || policyBlocked)return
    const seq=generation.current
    const current=()=>live.current && generation.current===seq
    let stopped=false
    let timer:number|undefined
    let pending:DesktopPollToken|undefined
    const cancel=():void=>{
      if(stopped)return
      if (timer)window.clearTimeout(timer)
      stopped=true
      // Unmount and policy revocation already release the full picker.
      if(pending && current())void api.cancelDesktopPoll(pending).catch(()=>undefined)
    }
    const stop=():void=>{
      cancel()
      setFollow(false)
      setReviewed(false)
    }
    pauseFollow.current=stop
    const pauseWhenHidden=():void=>{ if(document.hidden) stop() }
    const poll=async ():Promise<void>=>{
      if(stopped || !current())return
      if(document.hidden || remaining()<=5000 || policyBlocked){
        stop();setNotice(t('本地跟随已暂停，请刷新后核对。','Local updates paused. Refresh before reviewing.'))
        return
      }
      setPolling(true)
      try {
        pending={target:view.target.key,revision:view.revision,pollId:crypto.randomUUID()}
        const next=await api.pollDesktopTarget(pending.target,pending.revision,pending.pollId)
        pending=undefined
        if(!current())return
        // A change committed before cancellation may still be crossing IPC.
        // Neither the old view nor the late one can be reviewed after pause.
        if(stopped && next)throw new Error('Follow paused')
        if(next) {
          setView(next);setReviewed(false);resetPins();setChanges(n=>n+1);setQuery('')
          if(!next.changes?.items.length)setOnlyChanges(false)
          setNotice(t('控件有变化，已清空选择。','Controls changed. Selection cleared.'))
        } else if(!stopped) timer=window.setTimeout(poll,1350)
      } catch {
        pending=undefined
        if(current()) {
          stop();setPoint('');setPins([]);setView(undefined);setTargets([]);setRefreshNeeded(true);setQuery('')
          setWarning(t('已停止跟随。窗口或权限已变化，请重新选择。','Stopped following. Refresh the list and choose a window again.'))
          void api.releaseDesktopTarget(view.target.key).catch(()=>undefined)
        }
      } finally {if(current())setPolling(false)}
    }
    document.addEventListener('visibilitychange',pauseWhenHidden)
    timer=window.setTimeout(poll,1350)
    return ()=>{
      cancel()
      if(pauseFollow.current===stop)pauseFollow.current=undefined
      document.removeEventListener('visibilitychange',pauseWhenHidden)
    }
  },[follow,view?.revision,policyBlocked,local,expired])
  const showPoint=():void=>{void run('point',async current=>{
    if(!view || !selected || !readyNow()) return
    const surface=await api.pointAtDesktopControl(view.target.key,view.revision,selected.ref)
    if(current()) setNotice(surface==='window'?t('已在应用上标出位置，没有点击。','Highlighted in the app. No click was sent.'):
      t('窗口被遮挡，已在示意图标出位置。','Window covered. Position shown in a diagram.'))
  })}
  const reviewStep=(step:PracticeHandoff):void=>{void run('review',async current=>{
    setReviewed(false)
    try {
      const review=await api.reviewPracticeStep(step)
      if(!current())return
      const {controls}=review.view
      if(controls.length!==1 || review.mode!==step.mode || review.goal!==step.goal)throw new Error()
      setSingle(review)
      setView(review.view)
      setMode(review.mode)
      setPoint(controls[0].ref)
      setPins([controls[0].ref])
      setQuery('');setOnlyChanges(false)
      setConsumed(false);setLocal(false)
      setNotice(t('本机核对完成，尚未发送。','Local check complete. Nothing sent.'))
    } catch {
      if(!current())return
      await api.releaseDesktopTarget().catch(()=>undefined)
      throw new Error(t('控件或权限已变化，没有发送。请重新选择窗口。','Control or access changed. Nothing was sent. Choose the window again.'))
    }
  })}
  const chooseMode=(next:DesktopAssistMode|'local'):void=>{
    if(held.current||consumed||voice||follow||polling||single)return
    if(next==='local'||local){
      setReviewed(false)
      setPoint('');setQuery('');setOnlyChanges(false)
      setNotice('');setWarning('')
      setPins([])
    }
    setLocal(next==='local')
    if(next!=='local')setMode(next)
  }
  const canStart=Boolean(!consumed && !local && view && view.controls.length && (!pins || (pins.length>0 && (!point || pins.includes(point)))) && instruction.trim() && instruction.length<=4000 && !policyBlocked &&
    settings.guiAutomationEnabled && receiver && reviewed && !voice && !busy && !follow && !polling && !submitted.current)
  const start=():void=>{void run('start',async current=>{
    if(!view || !receiver || !canStart || !readyNow()) return
    if(single)setNotice('')
    let id:string
    try {
      id=await api.startDesktopAssist({
        target:view.target.key, revision:view.revision, point:point || undefined, sharedRefs:pins, instruction:instruction.trim(),
        mode, model:receiver.name, providerId:receiver.p.id, expectedEndpoint:receiver.p.baseUrl
      })
    } catch (error) {
      if(current()) {
        void api.releaseDesktopTarget(view.target.key).catch(()=>undefined)
        setInvalid(view.revision)
        setReselect(view.revision)
      }
      throw error
    }
    if(!current()) {void api.takeOverDesktop(id).catch(()=>undefined);return}
    submitted.current=true
    setReviewed(false);setView(undefined);setSingle(undefined)
    try {
      if(await useStore.getState().syncSession(id) && current()) {
        useStore.getState().selectSession(id)
        close()
        return
      }
    } catch { /* A rejected session lookup also leaves no visible task. */ }
    void api.takeOverDesktop(id).catch(()=>undefined)
    throw new Error(t('界面同步失败，已请求接管。请核对任务记录，勿重复提交。',
      'Could not display the task. Takeover requested. Check its history before retrying.'))
  })}
  const receiveVoice=(transcript:string):void=>{
    setReviewed(false)
    if(listen!=='command') { setText(value=>value?value+'\n'+transcript:transcript);return }
    const index=commands.findIndex(item=>item===transcript)
    if(index<0 || !view)return
    if(index===0 || index===1)setMode(index===0?'guide':'assist')
    if(index===2 || index===3) {
      if(!controls.length)return
      const pos=controls.findIndex(c=>c.ref===point)
      const next=pos<0?(index===2?controls.length-1:0):(pos+(index===2?-1:1)+controls.length)%controls.length
      select(controls[next].ref)
    }
    if(index===4) {
      if(selected)showPoint()
      else setWarning(t('请先选一个控件。','Select a control first.'))
    }
    if(index===5)select('')
  }
  useEffect(()=>{
    if(point && !voice)document.querySelector<HTMLElement>('[data-assist-ref="'+point+'"]')?.scrollIntoView({block:'nearest'})
  },[point,voice])
  const disabled=Boolean(busy || voice || follow || polling || consumed)
  const stale=expired && busy!=='start' && !submitted.current
  const chooseAgain=Boolean(single || (view && reselect===view.revision))
  const refresh=t('刷新','Refresh')
  const status=busy==='review'?t('正在重新核对这一步…','Checking this step…'):busy==='list'?t('正在查找窗口…','Finding windows…'):busy==='observe'?t('正在读取控件…','Reading controls…'):
    busy==='start'?t('正在核对并创建独立任务…','Checking and creating a task…'):busy==='point'?t('正在核对位置…','Checking position…'):''
  return <div className="desktop-assist-shell">
    <EGModal open title={<span className="da-title"><Monitor size={18}/>{t('桌面协作','Desktop assistance')}</span>}
      onClose={close} lang={zh?'zh':'en'} onCloseOnOverlayClick={false} footer={<>
        <div className="da-footer-status" role={warning?'alert':'status'}>{warning || notice || status ||
          (stale && t('未重新授权，不会自动发送。','Sharing requires a new review.')) ||
          (local?t('仅在本机练习，不创建任务。','Local practice only. No task is created.'):view?t('新任务独立运行，原草稿会保留。','A new task keeps your original draft intact.'):t('只在本地列出窗口','Window list stays on this device'))}</div>
        <EGButton variant="secondary" type="button" data-assist-cancel onClick={close}>{local||submitted.current?t('关闭','Close'):t('取消','Cancel')}</EGButton>
        {view && !local && !stale && <EGButton variant="primary" type="button" data-assist-start disabled={!canStart} onClick={start}>
          {mode==='guide'?t('开始指导','Start guidance'):t('开始协作','Start assistance')}
        </EGButton>}
      </>}>
      {submitted.current ? <div className="da-choose" data-assist-submitted>
        <h3 role="status">{t('桌面任务已提交','Desktop task submitted')}</h3>
        <p>{busy?t('正在载入任务…','Loading the task…'):t('请从最近任务中核对进度和执行结果。','Check Recent tasks for progress and results.')}</p>
      </div> : !view ? <div className="da-choose">
        <h3>{t('选择一个应用窗口','Choose one application window')}</h3>
        {policyBlocked ? <p role="alert" data-assist-recover>
          {t('当前执行范围不允许读取窗口。恢复权限后，请手动刷新列表。','Window access is blocked. Refresh the list after access is restored.')}
        </p> : refreshNeeded ? <p role="status" data-assist-recover>
          {accessLost ? t('权限已撤销，旧预览已清除。请刷新列表后重新选择窗口。','Access revoked. The preview was cleared. Refresh the list and choose a window again.') :
            t('请保持此面板在前台，刷新列表后重新选择窗口。','Keep this panel in front, refresh the list and choose the window again.')}
          {text.trim() && t(' 你的要求已保留。',' Your instructions are still here.')}
        </p> : <p>{t('选中后会读取控件并在本机预览。不会操作鼠标，也不会自动发送。','Preview controls locally. No pointer movement or automatic sharing.')}</p>}
        <div className="da-line">
          <EGInput ref={search} type="search" prefix={<Search size={15}/>} value={query} disabled={policyBlocked} onChange={event=>setQuery(event.target.value)}
            aria-label={t('查找应用或窗口','Find an app or window')} placeholder={t('查找应用或窗口','Find an app or window')}/>
          <EGButton type="button" data-assist-list icon={<RefreshCw size={15}/>} disabled={disabled || policyBlocked} onClick={list}
            variant={refreshNeeded?'primary':'secondary'}>{refreshNeeded?t('刷新列表','Refresh list'):refresh}</EGButton>
        </div>
        <div ref={windowList} className="da-windows">
          {windows.map(w=><EGButton key={w.key} bare className="da-window" data-desktop-target={w.key}
            onClick={event=>observe(w.key,event.detail)} disabled={disabled}>
            <Monitor size={17}/><span><strong>{w.title}</strong><small>{w.app}</small></span>
          </EGButton>)}
          {!busy && !refreshNeeded && !windows.length && <p>{t('没有可用窗口。展开应用窗口后刷新。','No matching windows. Restore a window and refresh.')}</p>}
        </div>
      </div> : stale ? <div key="expired" className="da-choose" data-assist-expired>
        <h3 className="da-title" role="status"><ShieldCheck size={18}/>
          {reselect===view.revision?t('请重新选择窗口','Choose the window again'):t('预览已过期','Preview expired')}
        </h3>
        <p>{single ? t('这一步的授权已失效。请重新选择窗口并核对练习步骤。',
          'This step has expired. Choose a window and review the practice step again.') :
          t('已取消本次同意。继续前请重新核对控件和接收模型。','Consent cleared. Review the controls and receiving model before sharing.')}
          {text.trim() && t(' 你的要求已保留。',' Your instructions are still here.')}</p>
        <div className="da-line" ref={expiryAction}>
          {!chooseAgain && <EGButton type="button" variant="primary" icon={<RefreshCw size={15}/>} data-assist-refresh
            disabled={disabled} onClick={event=>observe(view.target.key,event.detail)}>{t('刷新预览','Refresh preview')}</EGButton>}
          <EGButton type="button" variant={chooseAgain?'primary':'secondary'} data-assist-back disabled={disabled}
            onClick={list}>{t('重新选择窗口','Choose another window')}</EGButton>
        </div>
      </div> : <div className="da-work">
        {single?<PracticeReviewCard review={single} zh={zh} disabled={disabled} back={list} showPoint={showPoint}/>:
        <div className="da-review">
          <div className="da-line">
            <EGButton variant="ghost" size="sm" data-assist-back aria-label={t('重新选择','Choose another window')}
              icon={<ArrowLeft size={16}/>} disabled={disabled} onClick={list}/>
            <strong title={view.target.title}>{view.target.app} · {view.target.title}</strong>
            <EGButton variant="ghost" size="sm" title={refresh} aria-label={refresh} icon={<RefreshCw size={15}/>}
              data-assist-refresh disabled={disabled} onClick={event=>observe(view.target.key,event.detail)}/>
          </div>
          {!local && <div className="da-follow" data-follow-state={follow?'on':'off'}>
            <label><EGCheck bare data-assist-follow checked={follow} disabled={!!busy || voice || !follow && polling || policyBlocked}
              onChange={event=>{
                const on=event.target.checked
                if(!on)pauseFollow.current?.()
                setReviewed(false);setNotice('');setWarning('');setFollow(on)
                if(on)setChanges(0)
              }}/>
              {t('本地跟随','Follow locally')}</label>
            <small role="status">{follow
              ? t('仅本机更新 · 已变化 '+changes+' 次 · 暂停后可发送','Local only · '+changes+' changes · pause to send')
              : t('按控件变化刷新预览，不发送。','Update preview on control changes. No sharing.')}</small>
          </div>}
          {consumed && <p className="da-initial-image">{t('起始预览 · 核对时画面不会刷新，位置可能已变化。','Starting view · positions may change. This preview stays frozen.')}</p>}
          <Preview view={view} selected={selected} disabled={disabled} zh={zh} onSelect={ref=>{select(ref);setQuery('');setOnlyChanges(false)}}/>
          {!local && view.changes && <div className="da-differences" data-assist-differences>
            <span role="status">{t('本次变化 ','Latest changes ')}{differences.size}
              {view.changes.gone>0 && t(' · 不再显示 '+view.changes.gone,' · no longer shown '+view.changes.gone)}
              {differences.size>12 && t(' · 预览标出前 12 项',' · first 12 outlined')}
            </span>
            {!!differences.size && <label>
              <EGCheck bare data-assist-only-changes checked={onlyChanges} disabled={!!busy || voice}
                onChange={e=>{setOnlyChanges(e.target.checked);setQuery('')}}/>
              {t('只看变化','Changes only')}
            </label>}
          </div>}
          {!consumed && <><div className="da-line">
            <EGInput ref={search} type="search" prefix={<Search size={15}/>} value={query} onChange={event=>setQuery(event.target.value)}
              aria-label={t('筛选控件','Find controls')} placeholder={t('筛选控件','Find controls')+' · '+view.controls.length}/>
            <EGButton icon={<Crosshair size={14}/>} size="sm" variant="secondary" onClick={showPoint} disabled={disabled || !selected} data-assist-point>
              {t('在应用上标出','Highlight in app')}
            </EGButton>
          </div>
          {!local && <label className="da-scope">
            <EGCheck bare data-assist-restrict checked={Boolean(pins)} disabled={disabled}
              onChange={e=>setPins(e.target.checked?(point?[point]:[]):undefined)}/>
            <span>{t('只分享勾选的控件','Share checked controls only')}</span>
            <small>{pins ? pins.length : view.controls.length} / {view.controls.length}</small>
          </label>}
          <div className="da-controls" aria-label={t('窗口控件','Window controls')}>
            {controls.map(item=><div key={item.ref} className="da-row">
              {!local && pins && <EGCheck bare checked={pins.includes(item.ref)} disabled={disabled} data-share-ref={item.ref}
                aria-label={t('分享 ','Share ')+item.label} onChange={event=>{
                  const checked=event.target.checked
                  if(!checked && point===item.ref)setPoint('')
                  setPins(checked?[...pins,item.ref]:pins.filter(ref=>ref!==item.ref))
                }}/>}
              <EGButton className="da-control" bare aria-pressed={item.ref===point}
              disabled={disabled} onClick={()=>select(point===item.ref?'':item.ref)} data-assist-ref={item.ref}>
              <span>{item.ref}</span><b>{item.label}
                {differences.has(item.ref) && <span className="da-diff-tag" data-control-change={differences.get(item.ref)?.kind}>{differenceLabel(item)}</span>}
              </b><small>{item.state || item.role}</small>
              {point===item.ref && <Check size={14}/>}
              </EGButton>
            </div>)}
            {!controls.length && <p>{view.controls.length ? t('没有匹配的控件。','No matches.'):
              t('应用没有提供可识别控件，暂时不能操作。','No supported controls in this window.')}</p>}
          </div>
          {view.truncated && <p>{t('只列出部分控件。已隐藏敏感内容或达到读取上限。','Some controls are hidden or the scan limit was reached.')}</p>}
          </>}
        </div>}
        <div className="da-command">
          {!single&&<div className="da-modes" role="group" aria-label={t('协作模式','Assistance mode')}>
            <EGButton variant="ghost" size="sm" icon={<Eye size={16}/>} aria-pressed={!local&&mode==='guide'} data-assist-mode="guide"
              disabled={disabled} onClick={()=>chooseMode('guide')}>{t('教我做','Guide me')}</EGButton>
            <EGButton variant="ghost" size="sm" icon={<MousePointer2 size={16}/>} aria-pressed={!local&&mode==='assist'} data-assist-mode="assist"
              disabled={disabled} onClick={()=>chooseMode('assist')}>{t('帮我做','Do it for me')}</EGButton>
            <EGButton variant="ghost" size="sm" icon={<ListChecks size={16}/>} aria-pressed={local} data-assist-mode="local"
              disabled={disabled} onClick={()=>chooseMode('local')}>{t('自己做','Practice')}</EGButton>
          </div>}
          {local ? <LocalChecklist key={view.revision} view={view} zh={zh} blocked={policyBlocked}
            enabled={settings.guiAutomationEnabled} disabled={!!busy} focus={point} highlight={setPoint}
            speaking={voice} onVoice={setVoice} reviewStep={models.length?reviewStep:undefined}
            consume={()=>{
              if (!readyNow()) return false
              setConsumed(true);setReviewed(false);setPins([]);setNotice('');setWarning('')
              return true
            }}
            enable={()=>void run('setting',async()=>useStore.getState().updateSettings({guiAutomationEnabled:true}))}
            reset={list}/> : <>
          {single?<h3>{mode==='guide'?t('教我这一步','Guide me here'):t('帮我这一步','Do this step')}</h3>:<>
          <p>{mode==='guide'?t('标出下一步，由你操作。','Highlights the next step. You take the action.'):
            t('只操作所选窗口。点击、填写、滚动前都需你批准。','Only in this window. Approve each click, text change or scroll.')}</p>
          <div className="da-line">
            <label htmlFor={promptId}>{selected?t('已指向 ','Pointing at ')+selected.label:t('你想做什么？','What would you like to do?')}</label>
            <EGSelect native className="da-speech-mode" data-assist-voice-mode aria-label={t('语音识别方式','Voice input mode')}
                value={listen} disabled={disabled} onChange={event=>setListen(event.target.value as typeof listen)}>
              <option value="dictate">{t('本机听写','Offline dictation')}</option>
              <option value="command">{t('本机口令','Offline commands')}</option>
              {settings.voiceInput?.providerId && <option value="provider">{t('厂商转写','Provider audio')}</option>}
            </EGSelect>
            <VoiceDraftInput key={listen+language} contextId={contextId} disabled={Boolean(busy || polling || follow)} api={localVoice}
              local={listen==='provider'?undefined:listen} commands={commands} onOpenChange={setVoice} onInsert={receiveVoice}/>
          </div>
          <EGTextarea id={promptId} rows={3} data-assist-instruction maxLength={4000} value={text} disabled={Boolean(voice || busy)}
            onChange={event=>setText(event.target.value)} placeholder={mode==='guide'?t('比如，在哪里保存草稿？','Where can I save a draft?'):
              t('比如，填写名称，保留为草稿','Enter the name and keep it as a draft')}/>
          {text.length>4000 && <p role="alert">{t('请缩短到 4,000 个字符内。','Use up to 4,000 characters.')}</p>}
          {!text && seed.trim() && <EGButton variant="text" size="sm" disabled={disabled} onClick={()=>setText(seed)}>{t('使用当前草稿文字','Use current draft text')}</EGButton>}
          </>}
          <label className="da-model">{t('接收模型','Send to')}
            <EGSelect native value={modelKey} data-assist-model disabled={disabled} onChange={event=>setModelKey(event.target.value)}>
              {!receiver && <option value="">{t('选择已连接的模型','Select a connected model')}</option>}
              {models.map(m=><option key={m.key} value={m.key}>{m.p.name} · {m.name}</option>)}
            </EGSelect>
          </label>
          {receiver && <small>{displayOrigin(receiver.p.baseUrl)} · {t('固定模型，不切换厂商','Fixed model, no provider switching')}</small>}
          {!models.length && <p>{t('可先在本地选择和标注。使用模型前请在设置里添加连接。','Local highlighting is available. Connect a model in Settings to continue.')}</p>}
          <div className="da-consent">
            <div><ShieldCheck size={16}/><strong>{t('发送前核对','Review before sending')}</strong></div>
            <p>{single?t('发送这条要求和一个控件。后续只更新该控件，任务会留记录。',
              'Share the request and one control. Only this control can update. Task history is kept.'):
              pins?t('发送要求、指向编号和勾选控件的资料及变化。点选会自动勾选。任务会留记录。',
              'Share your request, pointer, checked controls and their updates. Pointing checks a control. Task history is kept.'):
              t('发送要求、指向编号、全部可见控件和后续变化。筛选不缩小分享范围。任务会留记录。',
              'Share your request, pointer, all listed controls and updates. Filtering does not limit sharing. Task history is kept.')}</p>
            <SharedControls view={view} mode={mode} point={point} pins={pins} zh={zh}/>
            {policyBlocked?<p role="alert">{t('当前执行范围不允许桌面协作。','Current execution policy blocks assistance.')}</p>:
              !settings.guiAutomationEnabled?<label>
                <EGCheck bare data-assist-enable checked={false} disabled={disabled}
                  onChange={()=>void run('setting',async()=>useStore.getState().updateSettings({guiAutomationEnabled:true}))}/>
                <span>{t('在权限设置中启用桌面协作，仍需逐步审批。','Enable desktop assistance in Settings. Each step still requires approval.')}</span>
              </label>:receiver && <label>
                <EGCheck bare data-assist-review checked={reviewed} disabled={disabled}
                  onChange={event=>setReviewed(event.target.checked)}/>
                <span>{t('同意本次发送给 ','Share this task with ')}{providerLabel}</span>
              </label>}
          </div>
          </>}
        </div>
      </div>}
    </EGModal>
  </div>
}
