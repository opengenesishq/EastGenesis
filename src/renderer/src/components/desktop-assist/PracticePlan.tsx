import { useMemo, useState } from 'react'
import { ListChecks } from 'lucide-react'
import { EGButton, EGTextarea } from '../../design-system'
import { DisclosureSummary } from '../DisclosureSummary'
import VoiceDraftInput from '../VoiceDraftInput'
import { localVoiceAdapter } from './local-voice'
import type { ChecklistRequest, DesktopControl } from '../../../../shared/desktop-assist-types'
import { planPractice } from '../../../../shared/desktop-practice-plan'

type Props = {
  controls:DesktopControl[]
  disabled:boolean
  zh:boolean
  speaking:boolean
  onVoice(value:boolean):void
  pending(value:boolean):void
  apply(steps:ChecklistRequest['steps']):void
}

/** The voice adapter has no provider path. Its output only populates this
 * draft. The user reviews the proposed state of each checkbox before Start. */
export function PracticePlan({controls,zh,disabled,speaking,onVoice,pending,apply}:Props):React.JSX.Element {
  const [text,setText]=useState('')
  const [contextId]=useState(()=> 'draft:'+crypto.randomUUID())
  const adapter=useMemo(()=>localVoiceAdapter(window.agentDesk,'dictate',zh?'zh':'en'),[zh])
  const [message,setMessage]=useState('')
  const [error,setError]=useState(false)
  const edit=(s:string):void=>{setText(s);pending(!!s.trim());setMessage('');setError(false)}
  const propose=():void=>{
    const plan=planPractice(text,controls)
    if(plan.ok) {
      pending(false)
      apply(plan.steps)
      setMessage(zh?'已预选 '+plan.steps.length+' 项。核对下方动作后再开始。':
        plan.steps.length+' selected. Check the actions below before starting.')
      setError(false)
      return
    }
    const problems={
      length:['请写 1 到 6 个动作，共不超过 512 字。','Enter 1–6 actions in 512 characters or fewer.'],
      ambiguous:['匹配到多个控件，请改用列表序号。','Multiple matches. Use the item number.'],
      unavailable:['无法在当前状态下练习这个动作。','That action is unavailable in the current state.'],
      duplicate:['同一控件只可选择一次。','Choose each control only once.'],
      unknown:['未匹配。请使用控件全名或列表序号。','No match. Use the full control name or item number.']
    }
    setError(true)
    setMessage((plan.part?(zh?'第 '+plan.part+' 个动作 · ':'Action '+plan.part+' · '):'')+
      problems[plan.issue][zh?0:1]+(zh?' 原勾选未变。':' Existing selection kept.'))
  }
  return <details className="da-plan" data-practice-plan>
    <DisclosureSummary onClick={e=>{if(speaking)e.preventDefault()}}>{zh?'说出或输入想练的动作':'Say or type what you want to practice'}</DisclosureSummary>
    <p>{zh?'例如“打开第一项，关闭第二项”。也可用控件全名，多个动作以逗号分隔。':
      'Try “Turn on item 1, turn off item 2”. You can also use full names, separated by commas.'}</p>
    <EGTextarea rows={2} aria-label={zh?'练习动作':'Practice actions'} data-practice-input
      value={text} maxLength={512} disabled={disabled||speaking} onChange={e=>edit(e.target.value)}/>
    <div className="da-line">
      <VoiceDraftInput local="dictate" api={adapter} contextId={contextId} onOpenChange={onVoice}
        disabled={disabled} onInsert={s=>edit(text.trim()?text.trim()+(zh?'，':', ')+s:s)}/>
      <EGButton type="button" size="sm" variant="secondary" data-practice-apply icon={<ListChecks size={15}/>}
        disabled={disabled||speaking||!text.trim()} onClick={propose}>{zh?'预选动作':'Preview actions'}</EGButton>
    </div>
    {text.trim()&&<EGButton type="button" variant="text" size="sm" disabled={disabled||speaking}
      data-practice-clear onClick={()=>edit('')}>{zh?'清空文字，保留勾选':'Clear text, keep selection'}</EGButton>}
    {message&&<p role={error?'alert':'status'}>{message}</p>}
  </details>
}
