import { randomUUID } from 'node:crypto'
import { CHECKLIST_DURATION, MAX_CHECKLIST_STEPS, checklistGoals } from '../../shared/desktop-assist-types'
import type { ChecklistGoal, ChecklistMark, ChecklistSnapshot } from '../../shared/desktop-assist-types'
import { comparePracticeState, type PracticeHint } from './practice'
import type { ControlMap } from './controls'

interface Step {
  ref:string
  hint:PracticeHint
  goal:ChecklistGoal
  previous?:string
  matched:boolean
}

/** One renderer, one already selected window, one bounded check. No message,
 * task, native input, model call, persisted grant or pixel data is involved. */
export class PracticeChecklist {
  readonly id=randomUUID()
  readonly deadline=performance.now()+CHECKLIST_DURATION
  private readonly steps:Step[]
  private lastRead?:number
  private done=false
  private marks:ChecklistMark[]
  constructor(map:Pick<ControlMap,'resolve'|'practice'>,items:unknown){
    if(!Array.isArray(items)||!items.length||items.length>MAX_CHECKLIST_STEPS)throw new Error('请选择 1 至 6 个可核对控件。')
    const used=new Set<string>()
    this.steps=items.map(item=>{
      if(!item || typeof item!=='object'||Array.isArray(item)||typeof item.ref!=='string'||
        typeof item.goal!=='string'||Object.keys(item).some(key=>key!=='ref'&&key!=='goal'))throw new Error('无效的核对项。')
      const hint=map.practice(item.ref)
      if(!hint || used.has(hint.scope) || !checklistGoals(map.resolve(item.ref).item).includes(item.goal)){
        throw new Error('请核对控件及目标状态，不能重复选择或核对输入框。')
      }
      used.add(hint.scope)
      return {ref:item.ref,hint,goal:item.goal,matched:false}
    })
    this.marks=this.steps.map(()=>'pending')
  }
  // Show the next anonymous reference, never the label or application title.
  indicator():{ref:string;goal:ChecklistGoal;count:number;total:number;reverted:boolean}|undefined {
    const i=this.marks.findIndex(m=>m!=='matched')
    if(this.done||i<0)return
    return {ref:this.steps[i].ref,goal:this.steps[i].goal,count:this.marks.filter(m=>m==='matched').length,
      total:this.steps.length,reverted:this.marks[i]==='reverted'}
  }
  get scopes():string[]{return this.steps.map(s=>s.hint.scope)}

  // Return a main-process identity only for the current, still pending step.
  // No state change, checked step or merely one successful reading can be
  // transferred as an instruction to another executor.
  handoff(ref: string, goal: ChecklistGoal, now=performance.now()): PracticeHint {
    const i=this.marks.findIndex(mark=>mark!=='matched')
    const next=this.steps[i]
    if(this.done || !next || next.ref!==ref || next.goal!==goal || this.lastRead===undefined ||
       !Number.isFinite(now) || now<this.lastRead || now>=this.deadline || now-this.lastRead>4500 ||
       this.marks[i]==='checking') throw new Error('这一步已经变化，请重新核对。')
    return {...next.hint,baseline:next.previous!}
  }

  // Use a monotonic clock. Late or rapid repeated samples cannot establish
  // stability. Two identical readings must belong to a single active check.
  sample(states:unknown,now=performance.now()):ChecklistSnapshot {
    if(this.done)throw new Error('本次核对已结束。')
    if(!Number.isFinite(now) || (this.lastRead!==undefined && now-this.lastRead<450))throw new Error('核对过于频繁。')
    if(now>=this.deadline) {
      this.done=true
      return {id:this.id,phase:'timeout',remainingMs:0,marks:[...this.marks]}
    }
    if(!Array.isArray(states)||states.length!==this.steps.length)throw new Error('控件已经变化。')
    const first=this.lastRead===undefined
    this.lastRead=now
    this.marks=this.steps.map(({hint,goal,matched,previous},i):ChecklistMark=>{
      const value=states[i]
      const change=comparePracticeState(hint,value)
      if(change==='unavailable'||(first&&value!==hint.baseline))throw new Error('控件已经变化，请重新选择。')
      if(change===goal) {
        if(value!==previous)return 'checking'
        return 'matched'
      }
      if(matched)return 'reverted'
      if(change && (goal==='up'||goal==='down'))return 'opposite'
      return 'pending'
    })
    this.steps.forEach((s,i)=>{
      s.previous=states[i]
      if(this.marks[i]==='matched')s.matched=true
    })
    this.done=this.marks.every(s=>s==='matched')
    return {id:this.id,phase:this.done?'complete':'watching',remainingMs:Math.ceil(this.deadline-now),marks:[...this.marks]}
  }
}
