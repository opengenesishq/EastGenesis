import { ArrowLeft, Crosshair, ShieldCheck } from 'lucide-react'
import type { PracticeReview } from '../../../../shared/desktop-assist-types'
import { EGButton } from '../../design-system'

interface Props {
  review: PracticeReview
  zh: boolean
  disabled: boolean
  back(): void
  showPoint(): void
}

export function PracticeReviewCard({ review, zh, disabled, back, showPoint }: Props): React.JSX.Element {
  const { view, mode, instruction } = review
  const item = view.controls[0]
  const rect = item.rect
  const x = 100 * (rect.x + rect.width / 2) / view.width
  const y = 100 * (rect.y + rect.height / 2) / view.height
  const label = zh ? '核对这一步' : 'Review this step'
  return <section className="da-review da-step-review" data-practice-review aria-label={label}>
    <div className="da-line">
      <EGButton variant="ghost" size="sm" data-assist-back aria-label={zh ? '重新选择' : 'Choose another window'}
        icon={<ArrowLeft size={16}/>} disabled={disabled} onClick={back}/>
      <strong title={view.target.title}>{view.target.app} · {view.target.title}</strong>
    </div>
    <h3>{label}</h3>
    <div className="da-single-target">
      <div className="da-single-map" aria-hidden="true">
        <i style={{left:x+'%',top:y+'%'}}/>
      </div>
      <div><strong>{item.label}</strong>
        <small>{item.ref} · {item.role} · {item.state}</small>
      </div>
      <EGButton icon={<Crosshair size={14}/>} size="sm" variant="secondary" onClick={showPoint} disabled={disabled} data-assist-point>
        {zh ? '标出位置' : 'Highlight'}
      </EGButton>
    </div>
    <p className="da-step-request" data-practice-request>{instruction}</p>
    <div className="da-consent" role="status">
      <div><ShieldCheck size={16}/><strong>{zh ? '练习已停止，语音已关闭' : 'Practice ended. Audio is off.'}</strong></div>
      <p>{zh ? '已重新核对这一个控件。没有重新截屏，其他练习项不会发送。' :
        'Verified one control again without taking a screenshot. Other practice steps stay private.'}</p>
      <p>{mode === 'guide'
        ? zh ? '只允许标出位置和解释，不能代操作。' : 'The assistant can point and explain. You take the action.'
        : zh ? '你批准后，最多操作一次。位置、内容或状态变化时会重新核对。' :
          'At most one action after your approval. Changes require a fresh check.'}</p>
    </div>
  </section>
}
