import { EGSelect } from '../../design-system'
import type { SessionFollowUpBehavior } from '../../../../shared/session-follow-up'

export default function SessionFollowUpSelect({ value, onChange, zh = true, labelledByRow = false, 'aria-describedby': describedBy }: {
  value: SessionFollowUpBehavior; onChange(value: SessionFollowUpBehavior): void; zh?: boolean
  labelledByRow?: boolean; 'aria-describedby'?: string
}): React.JSX.Element {
  const select = <EGSelect native aria-label={zh ? '运行中追问行为' : 'Follow-up behavior'} aria-describedby={describedBy} value={value} onChange={event => onChange(event.target.value as SessionFollowUpBehavior)}>
      <option value="queue">{zh ? '本轮结束后自动继续' : 'Queue for the next turn'}</option>
      <option value="pause_and_apply">{zh ? '安全暂停后应用' : 'Pause safely and apply'}</option>
      <option value="manual">{zh ? '保存后手动继续' : 'Save for manual continuation'}</option>
    </EGSelect>
  return labelledByRow ? select : <label className="composer-follow-up-choice"><span>{zh ? '运行中追问' : 'Follow-ups while running'}</span>{select}</label>
}
