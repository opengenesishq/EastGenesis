import type { DesktopApproval } from '../../../../shared/desktop-assist-types'

const names = {
  point: ['标出位置', 'Highlight control'], read: ['刷新控件列表', 'Read current controls'],
  set: ['替换文字', 'Replace text'], invoke: ['点击按钮', 'Activate control'],
  toggle: ['切换开关', 'Toggle control'], select: ['选择项目', 'Select item'],
  up: ['向上翻一页', 'Scroll up one page'], down: ['向下翻一页', 'Scroll down one page']
}
export function describeDesktopApproval(detail:DesktopApproval,zh:boolean): string {
  if (detail.op === 'toggle' && (detail.state==='Off' || detail.state==='On')) {
    return detail.state==='Off' ? (zh?'勾选':'Check') : (zh?'取消勾选':'Uncheck')
  }
  return names[detail.op][zh?0:1]
}

const toolNames = {
  gui_type: ['替换文字', 'Replace text'], gui_point: ['标出位置','Highlight'],
  gui_list_windows: ['刷新控件','Read controls'], gui_click:['操作控件','Use control'],
  gui_scroll:['滚动窗口','Scroll']
}
export function desktopToolCard(tool:string, input:Record<string,unknown>, result:string|undefined, zh:boolean) {
  if (!Object.hasOwn(toolNames,tool)) return
  const name=toolNames[tool as keyof typeof toolNames][zh?0:1]
  const ref=typeof input.ref==='string' ? input.ref : ''
  if (!ref && Object.keys(input).length) return
  let detail = ''
  let needsReview = false
  if (result?.startsWith('{')) {
    try {
      const data=JSON.parse(result)
      const outcome=data.shown && data.performed===false ? data.surface : data.observed
      const labels:Record<string,string> = {
        diagram:zh?'示意图已标注，未点击':'Marked on a diagram, no click',
        window:zh?'已在窗口标注，未点击':'Highlighted on window, no click',
        read:zh?'已更新控件列表':'Controls refreshed',
        toggle:zh?'开关状态已改变':'Toggle changed',
        value:zh?'文字回读一致':'Text verified',
        selected:zh?'已选中':'Selection verified',
        scrolled:zh?'滚动位置已改变':'Scroll position changed',
        changed:zh?'界面已变化，请核对结果':'Controls changed, check the result'
      }
      if (Object.hasOwn(labels,outcome)) detail=labels[outcome]
      needsReview = outcome === 'changed' || data.mustCheckOutcome === true
    } catch { /* Raw output remains in the disclosure. */ }
  }
  return { name, needsReview, summary:[ref,detail].filter(Boolean).join(' · ') }
}
