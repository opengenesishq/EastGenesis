import type { DesktopAssistMode, DesktopObservation } from '../../../../shared/desktop-assist-types'
import { sharedDesktopControls } from '../../../../shared/desktop-control-projection'
import { DisclosureSummary } from '../DisclosureSummary'

interface Props {
  view: DesktopObservation
  mode: DesktopAssistMode
  point: string
  pins?: string[]
  zh: boolean
}

export function SharedControls({view, mode, point, pins, zh}:Props):React.JSX.Element {
  const {controls, partial} = sharedDesktopControls(view, mode, pins)
  return <details className="da-shared" data-assist-data={partial?'partial':'all'}>
    <DisclosureSummary>{zh?'查看首轮分享的控件':'Review initial controls'} · {controls.length}</DisclosureSummary>
    {controls.length===0
      ? <p>{zh?'勾选后才能发送。':'Select controls to continue.'}</p>
      : <ol tabIndex={0} aria-label={zh?'将要分享的控件数据':'Control data to share'}>
        {controls.map(({ref, label, role, state, actions})=><li key={ref} data-shared-ref={ref} aria-current={point===ref?'true':undefined}>
          <div><span>{ref}</span> <bdi>{label}</bdi>{point===ref && <em>{zh?'已指向':'Pointed'}</em>}</div>
          <small dir="auto">{[role,state,actions?.join(', ')].filter(Boolean).join(' · ')}</small>
        </li>)}
      </ol>}
    <p>{zh?'名称和状态按原文显示。预览图、窗口标题、坐标和输入框原值不随控件发送。':
      'Labels and states appear as supplied by the app. The preview, window title, coordinates and existing input values stay local.'}</p>
  </details>
}
