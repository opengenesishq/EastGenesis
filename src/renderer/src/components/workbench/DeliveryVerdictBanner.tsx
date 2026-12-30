import type { DeliveryVerdictDetail } from '../../store/delivery-verdict'

/** The snapshot verdict is authoritative. A completed run alone never clears acceptance. */
export function DeliveryVerdictBanner({
  detail,
  language = 'zh'
}: {
  detail: DeliveryVerdictDetail
  language?: 'zh' | 'en'
}): React.JSX.Element {
  const en = language === 'en'
  const verified = detail.verdict === 'verifiable'
  const tone = verified ? 'good' : detail.failed ? 'bad' : 'warn'
  const counts = [
    detail.failed && (en ? `${detail.failed} failed` : `${detail.failed} 项失败`),
    detail.pending && (en ? `${detail.pending} pending` : `${detail.pending} 项待验收`),
    detail.verifying && (en ? `${detail.verifying} under review` : `${detail.verifying} 项验收中`)
  ].filter(Boolean).join(' · ')
  const status = verified
    ? (en ? 'Verifiable' : '可验收')
    : detail.failed ? (en ? 'Acceptance failed' : '验收未通过') : (en ? 'Not yet verified' : '尚未验收')
  return (
    <div className={`studio-result-verdict status-${tone}`} role="status" data-studio-result-verdict={detail.verdict}>
      <strong>{status}</strong>
      {counts && <span>{counts}</span>}
      <span className="studio-result-verdict-hint" data-studio-result-verdict-summary>
        {verified
          ? (en ? 'You can mark the goal complete.' : '可将目标标记为完成。')
          : detail.modelReportedDone
            ? (en ? 'The model run ended. The goal is still incomplete.' : '模型运行已结束，目标尚未完成。')
            : (en ? 'The goal is still incomplete.' : '目标尚未完成。')}
      </span>
    </div>
  )
}
