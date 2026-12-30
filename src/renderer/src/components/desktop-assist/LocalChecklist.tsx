import { useEffect, useRef, useState } from 'react'
import { Check, CircleDashed, RotateCcw, ShieldCheck, Square, Volume2, MicOff } from 'lucide-react'
import type { ChecklistGoal, ChecklistMark, ChecklistRequest, ChecklistSnapshot, DesktopObservation, PracticePosition } from '../../../../shared/desktop-assist-types'
import { CHECKLIST_DURATION, MAX_CHECKLIST_STEPS, checklistGoals } from '../../../../shared/desktop-assist-types'
import { EGButton, EGCheck, EGSelect } from '../../design-system'
import { VoicePractice,type PracticeAudioStatus } from './voice-practice'
import { practiceCue,practiceVoicePhrases } from '../../../../shared/desktop-practice-guide'
import { canReviewPracticeStep } from '../../../../shared/desktop-practice-handoff'
import type { PracticeHandoff, DesktopAssistMode } from '../../../../shared/desktop-assist-types'
import { PracticePlan } from './PracticePlan'
import './local-checklist.css'

type Phase='choose'|'starting'|'watching'|'complete'|'cancelled'|'timeout'|'unavailable'
type Step=ChecklistRequest['steps'][number]
const goals:Record<ChecklistGoal,[string,string]>={
  on:['打开','Turn on'],off:['关闭','Turn off'],selected:['选中','Select'],unselected:['取消选中','Deselect'],
  up:['向上滚动','Scroll up'],down:['向下滚动','Scroll down']
}
const labels:Record<ChecklistMark,[string,string]>={
  pending:['等待操作','Waiting'],checking:['再次确认中','Confirming'],matched:['已核对','Matched'],
  reverted:['状态已变，请复核','Changed back'],opposite:['方向相反','Wrong direction']
}
const audioLabel:Record<PracticeAudioStatus['phase'],[string,string]>={
  starting:['正在准备本机语音','Starting local audio'],
  speaking:['本机语音提示','Local voice prompts'],
  listening:['可以说口令','Ready for a command'],
  recognizing:['正在听口令','Listening'],
  muted:['语音已关闭，继续看位置提示','Voice off. Follow the visual cues.'],
  unsupported:['语音不可用，已关闭。可继续看位置提示。','Audio unavailable. Continue with visual hints.'],
  missed:['没听清，请再说一次','Please repeat the command']
}
interface Props {
  view:DesktopObservation
  zh:boolean
  blocked:boolean
  enabled:boolean
  disabled:boolean
  speaking:boolean
  onVoice(value:boolean):void
  focus:string
  highlight:(ref:string)=>void
  consume:()=>boolean
  reset:()=>void
  enable:()=>void
  reviewStep?:(step:PracticeHandoff)=>void
}

/** A checklist lives for this modal only. The preview is kept static during
 * a check. Progress events contain no labels, pixels or input values. */
export function LocalChecklist({view,zh,blocked,enabled,disabled,speaking,onVoice,focus,highlight,consume,reset,enable,reviewStep}:Props):React.JSX.Element {
  const controls=view.truncated?[]:view.controls.filter(item=>checklistGoals(item).length)
  const [spoken,setSpoken]=useState(false)
  const [handsFree,setHandsFree]=useState(false)
  const [sound,setSound]=useState<PracticeAudioStatus>()
  const [position,setPosition]=useState<PracticePosition>()
  const audio=useRef<VoicePractice|undefined>(undefined)
  const [draftPending,setDraftPending]=useState(false)
  const [steps,setSteps]=useState<Step[]>([])
  const [phase,setPhase]=useState<Phase>('choose')
  const [marks,setMarks]=useState<ChecklistMark[]>([])
  const [seconds,setSeconds]=useState(CHECKLIST_DURATION/1000)
  const active=useRef(false)
  const latest=useRef<ChecklistSnapshot|undefined>(undefined)
  const mounted=useRef(true)
  const timer=useRef<number | undefined>(undefined)
  const deadline=useRef(0)
  const lang=zh?0:1
  const api=window.agentDesk
  const target=view.target.key
  const reviewing=phase==='watching'||phase==='starting'
  const picking=phase==='choose'
  const matched=marks.filter(m=>m==='matched').length
  const next=steps.find((_,i)=>marks[i]!=='matched')
  const limit=steps.length>=MAX_CHECKLIST_STEPS
  const stop=(end:Phase):void=>{
    if(!active.current)return
    active.current=false
    audio.current?.close()
    window.clearTimeout(timer.current)
    void api.releaseDesktopTarget(target).catch(()=>undefined)
    if(mounted.current)setPhase(end)
  }
  useEffect(()=>{
    mounted.current=true
    const hide=():void=>{if(document.hidden)stop('cancelled')}
    const off=api.onDesktopChecklistStop(key=>{
      if(target!==key||!mounted.current)return
      if(active.current)stop('cancelled')
      // A pending poll may have reported a closed bridge in the same tick.
      else setPhase(value=>value==='unavailable'?'cancelled':value)
    })
    document.addEventListener('visibilitychange',hide)
    return ()=>{
      mounted.current=false
      off()
      document.removeEventListener('visibilitychange',hide)
      stop('cancelled')
    }
  },[target])
  useEffect(()=>{
    if(!reviewing)return
    if(blocked||!enabled){stop('unavailable');return}
    const tick=window.setInterval(()=>{
      const left=Math.ceil((deadline.current-performance.now())/1000)
      setSeconds(Math.max(0,left))
      if(left<=0)stop('timeout')
    },300)
    return ()=>window.clearInterval(tick)
  },[reviewing,blocked,enabled])
  const update=(snapshot:ChecklistSnapshot):void=>{
    if(!mounted.current||!active.current)return
    if(document.hidden){stop('cancelled');return}
    if(snapshot.marks.length!==steps.length){stop('unavailable');return}
    latest.current=snapshot
    setMarks(snapshot.marks)
    deadline.current=Math.min(deadline.current,performance.now()+snapshot.remainingMs)
    if(snapshot.phase!=='watching'){
      highlight('')
      stop(snapshot.phase)
      return
    }
    setPhase('watching')
    const index=snapshot.marks.findIndex(mark=>mark!=='matched')
    highlight(steps[index]?.ref??'')
    setPosition(snapshot.position)
    if(spoken&&snapshot.position&&index>=0) {
      audio.current??=new VoicePractice(snapshot.id,zh,handsFree,snapshot.remainingMs,
        state=>{if(mounted.current&&active.current)setSound(state)},()=>stop('cancelled'))
      const {column,row}=snapshot.position
      audio.current.update(snapshot.marks[index]==='checking'?'':[steps[index].ref,column,row,snapshot.marks[index]].join('/'))
    }
    timer.current=window.setTimeout(()=>{
      if(!mounted.current||!active.current)return
      if(document.hidden){stop('cancelled');return}
      if(performance.now()>=deadline.current){stop('timeout');return}
      void api.pollDesktopChecklist(snapshot.id).then(update).catch(()=>stop(
        deadline.current-performance.now()<500?'timeout':'unavailable'))
    },850)
  }
  const begin=():void=>{
    if(!picking||active.current||!steps.length||!enabled||blocked||disabled||speaking||draftPending||document.hidden||!consume())return
    active.current=true
    setPhase('starting')
    setMarks(steps.map(()=>'pending'))
    deadline.current=performance.now()+CHECKLIST_DURATION
    void api.startDesktopChecklist({target,revision:view.revision,steps,guide:handsFree?'listen':spoken?'speak':'map'}).then(update).catch(()=>stop('unavailable'))
  }
  const control=next && controls.find(item=>item.ref===next.ref)
  const review=(mode:DesktopAssistMode):void=>{
    const snapshot=latest.current
    if(!reviewStep || !active.current || !snapshot || !next || !control || document.hidden ||
       disabled || blocked || !enabled || snapshot.phase!=='watching' || performance.now()>=deadline.current ||
       snapshot.marks[steps.indexOf(next)]==='checking' || !canReviewPracticeStep(control,next.goal,mode))return
    // The main process consumes the original binding and mints a fresh one.
    active.current=false
    window.clearTimeout(timer.current)
    audio.current?.close()
    setPhase('cancelled')
    reviewStep({id:snapshot.id,ref:next.ref,goal:next.goal,mode})
  }
  const title:Record<Phase,[string,string]>={
    choose:['选出要练习的动作','Choose actions to practice'],
    starting:['正在核对起始状态','Verifying starting states'],
    watching:['请在原窗口操作','Try it in the original window'],
    complete:['所有目标状态均已核对','All target states matched'],
    cancelled:['已停止核对','Check stopped'],timeout:['本次核对已到时','Time is up'],
    unavailable:['无法继续核对，请重新选择窗口','Check interrupted. Select the window again.']
  }
  const label=(ref:string):string=>controls.find(c=>c.ref===ref)?.label??''
  return <div className="da-local" data-checklist-state={phase}>
    <div className="da-list-heading">
      <strong role="status">{title[phase][lang]}</strong>
      <span>{picking ? steps.length+' / '+MAX_CHECKLIST_STEPS : matched+' / '+steps.length}</span>
    </div>
    {picking ? <>
      <p>{zh?'自己动手，程序核对开关、选项和滚动方向。最多选 6 项，可以任意顺序完成。':
        'Check up to six switches, selections or scroll directions. Complete them yourself in any order.'}</p>
      {controls.length>0&&<PracticePlan controls={controls} disabled={disabled} speaking={speaking} onVoice={onVoice}
        zh={zh} pending={setDraftPending} apply={actions=>{setSteps(actions);highlight(actions[0].ref)}}/>}
      {controls.length>0?<div className="da-options" role="group" aria-label={zh?'练习目标':'Practice goals'}>
        {controls.map((control,index)=>{
          const ref=control.ref
          const options=checklistGoals(control)
          const entry=steps.find(item=>item.ref===ref)
          return <div key={ref} data-goal-ref={ref} data-pointed={ref===focus} data-included={!!entry}>
            <label>
              <EGCheck bare checked={!!entry} disabled={disabled||speaking||(!entry&&limit)}
                aria-label={label(ref)} onChange={e=>{
                  setSteps(e.target.checked?[...steps,{ref,goal:options[0]}]:steps.filter(item=>item.ref!==ref))
                  highlight(e.target.checked?ref:'')
                }}/>
              <span><small>{index+1} · {ref}</small>{control.label}</span>
            </label>
            {options.length>1?<EGSelect native aria-label={label(ref)} disabled={!entry||disabled||speaking}
              value={entry?.goal??options[0]} onChange={e=>{
                const goal=e.target.value as ChecklistGoal
                setSteps(steps.map(item=>item.ref===ref?{ref,goal}:item))
              }}>{options.map(goal=><option key={goal} value={goal}>{goals[goal][lang]}</option>)}</EGSelect>:
              <small>{goals[options[0]][lang]}</small>}
          </div>
        })}
      </div>:<p className="da-unavailable">{view.truncated
        ? zh?'窗口信息不完整，无法安全核对。':'This window has incomplete control data.'
        : zh?'当前窗口没有可核对状态的控件。输入框和普通按钮不参与练习。':
          'This window has no checkable controls. Text inputs and ordinary buttons are excluded.'}</p>}
      <div className="da-consent">
        <div><ShieldCheck size={16}/><strong>{zh?'只在本机核对 90 秒内的变化':'Local check for up to 90 seconds'}</strong></div>
        <p>{zh?'只核对所选状态和窗口内的大致方位。不再截屏，不代操作，不发给模型，结束后不保存练习。':
          'Checks selected states and positions within the window. No new screenshots, automated actions, model calls or saved practice.'}</p>
        {controls.length>0&&<>
          <label className="da-voice-option">
            <EGCheck bare data-practice-speak checked={spoken} disabled={disabled||speaking}
              onChange={e=>{setSpoken(e.target.checked);if(!e.target.checked)setHandsFree(false)}}/>
            <span>{zh?'本机朗读下一步和纠错提示':'Speak hints on this device'}</span>
          </label>
          {spoken&&<label className="da-voice-option">
            <EGCheck bare data-practice-listen checked={handsFree} disabled={disabled||speaking} onChange={e=>setHandsFree(e.target.checked)}/>
            <span>{zh?'开启麦克风听口令，最长 90 秒':'Listen for commands for up to 90 seconds'}</span>
          </label>}
          {spoken&&<p>{handsFree
            ?zh?'开始后持续使用麦克风。只在本机识别短口令，不保存录音。口令不会点击、输入或批准操作。':
              'The microphone stays on during practice. Short commands are recognized locally and not saved. They cannot click, type or approve.'
            :zh?'只朗读动作和大致方位，不读控件名称，不开启麦克风。':'Only the action and location are spoken. No control names or microphone.'}</p>}
          {handsFree&&<small className="da-word-list">{practiceVoicePhrases[zh?'zh':'en'].join(zh?'、':' · ')}</small>}
        </>}
        {blocked?<p role="alert">{zh?'当前执行范围不允许桌面协作。':'Your current policy blocks desktop assistance.'}</p>:
          !enabled&&<label><EGCheck bare data-checklist-enable checked={false} disabled={disabled||speaking} onChange={enable}/>
            <span>{zh?'在权限设置中启用桌面协作':'Enable desktop assistance in Settings'}</span></label>}
      </div>
      {draftPending&&<small role="status">{zh?'开始前请预选动作或清空文字。':'Preview or clear the text before starting.'}</small>}
      <EGButton type="button" variant="primary" disabled={disabled||speaking||draftPending||!steps.length||!enabled||blocked} data-checklist-start onClick={begin}>
        {handsFree?(zh?'开始核对并听口令':'Start with microphone'):zh?'开始核对':'Start checking'}
      </EGButton>
    </> : <>
      <progress value={matched} max={steps.length} aria-label={zh?'核对进度':'Progress'}/>
      {reviewing&&position&&next&&<div className="da-next" data-practice-next>
        <div className="da-map" aria-hidden="true">{Array.from({length:25},(_,i)=><i key={i}
          data-here={i===position.row*5+position.column}/>)}</div>
        <div><b>{zh?'下一步 · ':'Next · '}{next.ref}</b>
          <p>{practiceCue(position,next.goal,marks[steps.indexOf(next)]??'pending',zh)}</p>
        </div>
      </div>}
      {reviewing&&sound&&<div className="da-sound" data-practice-audio={sound.phase} data-live={sound.mic}>
        <strong role="status">{sound.mic&&(zh?'麦克风开启 · ':'Mic on · ')}{audioLabel[sound.phase][lang]}</strong>
        {sound.command&&<small>{zh?'听到“'+sound.command+'”':'Heard “'+sound.command+'”'}</small>}
        {sound.mic&&<small className="da-word-list">{practiceVoicePhrases[zh?'zh':'en'].join(zh?'、':' · ')}</small>}
        {sound.phase!=='muted'&&sound.phase!=='unsupported'&&<div className="da-line">
          <EGButton type="button" size="sm" variant="secondary" data-practice-repeat icon={<Volume2 size={14}/>}
            disabled={sound.phase==='starting'} onClick={()=>audio.current?.repeat()}>{zh?'重复提示':'Repeat hint'}</EGButton>
          <EGButton type="button" size="sm" variant="secondary" data-practice-mute icon={<MicOff size={14}/>}
            onClick={()=>audio.current?.close()}>{zh?'关闭语音':'Turn off voice'}</EGButton>
        </div>}
      </div>}
      <ol className="da-marks">
        {steps.map(({ref,goal},i)=>{
          const mark=marks[i]??'pending'
          const Icon=mark==='matched'?Check:mark==='reverted'?RotateCcw:CircleDashed
          return <li key={ref} data-step-ref={ref} data-mark={mark} aria-current={next?.ref===ref&&reviewing?'step':undefined}>
            <Icon size={16} aria-hidden="true"/>
            <span><b>{goals[goal][lang]}</b> · {label(ref)}</span><small>{labels[mark][lang]}</small>
          </li>
        })}
      </ol>
      <div className="da-consent">
        <div><ShieldCheck size={16}/><strong>{zh?'本机核对':'On-device check'}{reviewing&&' · '+seconds+' s'}</strong></div>
        <p role="status">{reviewing
          ? zh?'每个状态要连续两次一致。如果已完成的状态改变，进度会回退。':
            'Each state needs two matching readings. Changing it back removes the check.'
          : zh?'核对已结束。以上只反映当时的控件状态。':
            'Check ended. This shows the last observed states only.'}</p>
      </div>
      {phase==='watching'&&next&&control&&reviewStep&&<div className="da-step-help">
        <p>{zh?'卡在这一步？停止练习并重新核对。发送给模型前仍需确认。':
          'Stuck? End practice and review this step. You decide whether to share it.'}</p>
        <div className="da-line">
          <EGButton type="button" size="sm" variant="secondary" data-review-step="guide"
            disabled={disabled||marks[steps.indexOf(next)]==='checking'} onClick={()=>review('guide')}>
            {zh?'教我这一步':'Guide me here'}
          </EGButton>
          {canReviewPracticeStep(control,next.goal,'assist')&&<EGButton type="button" size="sm" variant="secondary" data-review-step="assist"
            disabled={disabled||marks[steps.indexOf(next)]==='checking'} onClick={()=>review('assist')}>
            {zh?'帮我这一步':'Do this step'}
          </EGButton>}
        </div>
      </div>}
      {reviewing?<EGButton type="button" variant="secondary" data-checklist-stop icon={<Square size={14}/>}
        onClick={()=>stop('cancelled')}>{zh?'停止核对':'Stop checking'}</EGButton>:
        <EGButton type="button" variant="secondary" data-checklist-reset onClick={reset}>
          {zh?'重新选择窗口':'Choose a window again'}
        </EGButton>}
    </>}
  </div>
}
