import { checklistGoals, type ChecklistGoal, type DesktopAssistMode, type DesktopControl } from './desktop-assist-types'

const labels: Record<ChecklistGoal, [string, string]> = {
  on: ['打开这个开关', 'turn this switch on'],
  off: ['关闭这个开关', 'turn this switch off'],
  selected: ['选中这一项', 'select this option'],
  unselected: ['取消选中这一项', 'deselect this option'],
  up: ['在这里向上滚动一页', 'scroll up one page here'],
  down: ['在这里向下滚动一页', 'scroll down one page here']
}

/** One fixed task. Neither app labels nor a previous user draft are part of
 * the instruction. The model sees the single approved control separately. */
export function practiceInstruction(goal: ChecklistGoal, mode: DesktopAssistMode, zh: boolean): string {
  if (!Object.hasOwn(labels, goal) || (mode !== 'guide' && mode !== 'assist')) throw new Error('Unknown practice step')
  const action = labels[goal][zh ? 0 : 1]
  if (mode === 'guide') return zh
    ? '请标出这个控件的位置，教我如何' + action + '。由我自己操作。'
    : 'Point to this control and explain how to ' + action + '. I will do it myself.'
  return zh
    ? '只帮我' + action + '。先问我，批准后只操作一次，核对结果后停止。'
    : 'Only ' + action + '. Ask for my approval, act once, check the result, then stop.'
}

export function practiceOperation(goal: ChecklistGoal): 'toggle' | 'select' | 'up' | 'down' | undefined {
  switch (goal) {
    case 'on':
    case 'off': return 'toggle'
    case 'selected': return 'select'
    case 'up':
    case 'down': return goal
    default: return
  }
}

export function canReviewPracticeStep(
  control: Pick<DesktopControl, 'actions' | 'state'>, goal: ChecklistGoal, mode: DesktopAssistMode
): boolean {
  if (!checklistGoals(control).includes(goal)) return false
  if (mode === 'guide') return true
  if (mode !== 'assist') return false
  // UIA Select cannot deselect. A three-state checkbox or a composite button
  // may require extra or different actions. Never offer them for delegation.
  const op = practiceOperation(goal)
  if (!op || control.actions.length !== 1 || control.state === 'Indeterminate') return false
  return control.actions[0] === (op === 'up' || op === 'down' ? 'scroll' : op)
}
