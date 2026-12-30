import { checklistGoals, MAX_CHECKLIST_STEPS, type ChecklistGoal, type ChecklistRequest, type DesktopControl } from './desktop-assist-types'

type Issue = 'ambiguous' | 'unavailable' | 'duplicate' | 'unknown' | 'length'
type Result = { ok:true; steps:ChecklistRequest['steps'] } | { ok:false; issue:Issue; part:number }
const verbs:Record<ChecklistGoal,string[]> = {
  on:['打开','开启','启用','勾选','turn on','switch on','enable','check'],
  off:['关闭','关掉','停用','取消勾选','turn off','switch off','disable','uncheck'],
  selected:['选中','选择','select'],
  unselected:['取消选中','取消选择','deselect','unselect'],
  up:['向上滚动','往上滚动','上滚','scroll up'],
  down:['向下滚动','往下滚动','下滚','scroll down']
}
const normalize=(s:string)=>s.trim().replace(/\s+/g,' ').toLowerCase()
const chinese=['一','二','三','四','五','六','七','八','九','十']
const ordinal=['first','second','third','fourth','fifth','sixth','seventh','eighth','ninth','tenth']
const forbidden=/[\u0000-\u0008\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]|(?:https?|data):|[<>{}]|(?:不要|不用|不要再|禁止|不得|不许|切勿|别|如果|要是|或者|还是)|\b(?:unless|do not|don't|never|if|or)\b/i

function referenceNames(control:DesktopControl,index:number):string[] {
  const label=normalize(control.label)
  const names=[label,'“'+label+'”','"'+label+'"',control.ref,'第'+(index+1)+'项','item '+(index+1)]
  if(index<chinese.length)names.push('第'+chinese[index]+'项')
  if(index<ordinal.length)names.push('the '+ordinal[index]+' item')
  return names
}

// Intersect a closed action grammar with a static, already visible checklist.
// This proposes non-text states only. It never starts a check or an action,
// and does not interpret a partial match as an instruction.
export function planPractice(text:string, controls:DesktopControl[]):Result {
  if(!text.trim() || text.length>512 || controls.length>300) return {ok:false,issue:'length',part:0}
  const parts=text.trim().replace(/[。.!！]$/,'').split(/\s*(?:[，,；;、。\n]\s*(?:然后|接着|(?:and then|then|and)\s+)?|然后|接着|\s+(?:and then|then|and)\s+)\s*/i)
  if(parts.length>MAX_CHECKLIST_STEPS) return {ok:false,issue:'length',part:0}
  const steps:ChecklistRequest['steps']=[]
  const items=controls.filter(c=>checklistGoals(c).length>0)
  const names=items.map(referenceNames)
  for(const [i,input] of parts.entries()) {
    const part=i+1
    const value=normalize(input).replace(/^(?:请帮我|请|先|再|please )/,'').trim()
    if(!value || forbidden.test(value))return {ok:false,issue:'unknown',part}
    const candidates=new Map<string,ChecklistRequest['steps'][number]>()
    for(const [goal,forms] of Object.entries(verbs) as [ChecklistGoal,string[]][]) {
      for(const word of forms) {
        const en=/^[a-z]/.test(word)
        const prefix=word+(en?' ':'')
        const remainder=value.startsWith(prefix)?value.slice(prefix.length).trim():
          !en && value.endsWith(word)?value.slice(0,-word.length).replace(/^把/,'').trim():''
        if(!remainder)continue
        for(const [idx,item] of items.entries()) {
          if(!names[idx].includes(remainder))continue
          candidates.set(idx+':'+goal,{ref:item.ref,goal})
        }
      }
    }
    if(candidates.size!==1)return {ok:false,issue:candidates.size?'ambiguous':'unknown',part}
    const step=[...candidates.values()][0]
    if(!checklistGoals(items.find(c=>c.ref===step.ref)!).includes(step.goal))return {ok:false,issue:'unavailable',part}
    if(steps.some(s=>s.ref===step.ref))return {ok:false,issue:'duplicate',part}
    steps.push(step)
  }
  return {ok:true,steps}
}
