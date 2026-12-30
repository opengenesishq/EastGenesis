import type { ChecklistGoal, ChecklistMark, PracticePosition } from './desktop-assist-types'

export const practiceVoicePhrases = {
  zh:['提示位置','再说一遍','报告进度','关闭语音','停止练习'],
  en:['Where is it','Repeat the hint','Check progress','Turn off voice','Stop practice']
} as const

export type PracticeVoiceAction = 'locate' | 'repeat' | 'progress' | 'mute' | 'stop'
export function practiceVoiceAction(language:'zh'|'en', text:string):PracticeVoiceAction|undefined {
  const index=practiceVoicePhrases[language].findIndex(item=>item===text)
  return (['locate','repeat','progress','mute','stop'] as const)[index]
}

export function practicePosition(value:unknown):PracticePosition {
  const v=value as PracticePosition
  if(!v || typeof v!=='object'||Array.isArray(v)||Object.keys(v).some(k=>k!=='row'&&k!=='column')||
     ![v.row,v.column].every(n=>Number.isInteger(n)&&n>=0&&n<=4))throw new Error('位置不可核对。')
  return {row:v.row,column:v.column}
}

export function practiceArea(value:PracticePosition,zh:boolean):string {
  const {row,column}=practicePosition(value)
  const coarse=(n:number)=>n<2?0:n===2?1:2
  const index=coarse(row)*3+coarse(column)
  return (zh?['左上方','上方','右上方','左侧','中间','右侧','左下方','下方','右下方']:
    ['top left','top','top right','left','center','right','bottom left','bottom','bottom right'])[index]
}

const actions:Record<ChecklistGoal,[string,string]>={
  on:['打开','Turn on'],off:['关闭','Turn off'],selected:['选中','Select'],unselected:['取消选中','Deselect'],
  up:['向上滚动','Scroll up'],down:['向下滚动','Scroll down']
}

// No label, application title, input, handle, ID or user-authored text is a
// speech input. Even the numeric position is translated to a coarse region.
export function practiceCue(position:PracticePosition,goal:ChecklistGoal,mark:ChecklistMark,zh:boolean):string {
  if(!Object.hasOwn(actions,goal))throw new Error('无法核对操作。')
  const area=practiceArea(position,zh)
  const prefix=mark==='reverted'?(zh?'状态变了，请重新核对。':'The state changed back. Check again. '):
    mark==='opposite'?(zh?'方向反了。':'Wrong direction. '):''
  if(mark==='checking')return zh?'正在确认，请稍候。':'Checking. One moment.'
  if(mark==='matched')return zh?'已核对。':'Matched.'
  return prefix+(zh?'窗口'+area+'，'+actions[goal][0]+'。':actions[goal][1]+', '+area+' of the window.')
}

export function practiceProgress(count:number,total:number,zh:boolean):string {
  if(!Number.isSafeInteger(count)||!Number.isSafeInteger(total)||count<0||total<1||total>6||count>total)throw new Error('无效的进度。')
  return zh?'共'+total+'项，已核对'+count+'项。':count+' of '+total+' checked.'
}
