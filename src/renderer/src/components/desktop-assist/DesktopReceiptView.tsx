import { CircleCheck, CircleDashed, Eye, ListChecks, OctagonPause } from 'lucide-react'
import type { DesktopReceipt, DesktopReceiptStep, DesktopStepOutcome } from '../../../../shared/desktop-assist-types'
import { useStore } from '../../store'
import { DisclosureSummary } from '../DisclosureSummary'
import './desktop-receipt.css'

type Label = readonly [string, string]
const operations:Record<DesktopReceiptStep['op'], Label> = {
  set:['替换文字','Replace text'], toggle:['切换开关','Toggle'], invoke:['点击按钮','Press button'],
  select:['选择','Select'], up:['向上滚动','Scroll up'], down:['向下滚动','Scroll down'],
  point:['标出位置','Highlight'], read:['刷新控件','Refresh controls'], unknown:['未识别的请求','Unrecognized request']
}
const labels:Record<DesktopStepOutcome, Label> = {
  value:['文字回读一致','Text matched'], toggle:['已读到开关变化','Toggle change observed'],
  selected:['已读到选中状态','Selection observed'], scrolled:['已核对滚动方向','Scroll direction verified'],
  changed:['控件发生变化，操作结果待核对','Controls changed. Verify the outcome.'],
  unconfirmed:['无法确认结果，请勿重复执行','Outcome unknown. Do not retry.'],
  blocked:['已拦截，未执行','Blocked before execution'], declined:['已拒绝，未执行','Declined before execution'],
  cancelled:['已取消，未执行','Cancelled before execution'], read:['已读取所选控件','Read the selected controls'],
  shown:['已标在窗口上，未点击','Highlighted on the window only'], diagram:['已标在示意图上，未点击','Highlighted on the diagram only']
}

const groups = {
  verified: {icon:CircleCheck, label:['已回读','Verified']},
  review: {icon:CircleDashed, label:['待核对','Check']},
  blocked: {icon:OctagonPause, label:['未执行','Not run']},
  viewed: {icon:Eye, label:['查看或标注','Read or highlighted']}
} as const

function groupOf(result:DesktopStepOutcome): keyof typeof groups {
  if (['blocked','cancelled','declined'].includes(result)) return 'blocked'
  if (['shown','diagram','read'].includes(result)) return 'viewed'
  if (['value','toggle','selected','scrolled'].includes(result)) return 'verified'
  return 'review'
}

export function DesktopReceiptView({receipt}:{receipt:DesktopReceipt}):React.JSX.Element | null {
  const lang = useStore(s=>s.settings.language==='zh' ? 0 : 1)
  if (receipt.version!==1 || !Array.isArray(receipt.steps) || receipt.steps.length>64 ||
      receipt.steps.some(row=>!row || !Object.hasOwn(operations,row.op) || !Object.hasOwn(labels,row.outcome))) return null
  const zh = lang===0
  const counts = {verified:0,review:0,blocked:0,viewed:0}
  for (const row of receipt.steps) counts[groupOf(row.outcome)]++
  const omitted = Number.isSafeInteger(receipt.omitted) && (receipt.omitted??0)>0
  const caution = counts.review>0 || omitted
  return <details className="da-receipt" data-desktop-receipt={caution?'review':'record'}>
    <DisclosureSummary>
      <ListChecks size={16} aria-hidden="true"/>
      <b>{zh?'桌面操作记录':'Desktop activity'}</b>
      {receipt.steps.length===0 && <span>{zh?'未记录到操作':'No actions recorded'}</span>}
      {(Object.keys(groups) as Array<keyof typeof groups>).filter(g=>counts[g]>0).map(g=>
        <span key={g} data-outcome={g}>{groups[g].label[lang]} {counts[g]}</span>)}
      {omitted && <span data-outcome="review">{zh?'另有未列出的请求':'Additional requests omitted'}</span>}
    </DisclosureSummary>
    <ol>
      {receipt.steps.map(({op,outcome,ref},index)=>{
        const group = groupOf(outcome)
        const Icon = groups[group].icon
        return <li key={index} data-outcome={group}>
          <Icon size={15} aria-hidden="true"/>
          <span>{operations[op][lang]} {ref && /^\d{1,3}\.\d{1,3}$/.test(ref) && <code>{ref}</code>}</span>
          <span>{labels[outcome][lang]}</span>
        </li>
      })}
    </ol>
    <p>{caution
      ? zh?'请先查看原窗口，确认实际结果后再决定下一步。':'Check the original window before deciding what to do next.'
      : zh?'仅反映当时的控件状态。重新协作需要再次确认。':'Historical observations only. A new session needs your confirmation.'}</p>
  </details>
}
