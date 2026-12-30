import type { ContextOverflow } from '../../../shared/types'
import { useStore } from '../store'
import { EGButton } from '../design-system'
import { DisclosureSummary } from './DisclosureSummary'
import './context-overflow-notice.css'

export function ContextOverflowNotice({ sessionId, overflow, zh, failure }: {
  sessionId?: string
  overflow: ContextOverflow
  zh: boolean
  failure?: string
}): React.JSX.Element {
  const goal = useStore(s => sessionId && s.sessions[sessionId]?.meta.goalId)
  const recovery = useStore(s => s.setShowTaskRecovery)
  const tool = overflow.source === 'tool'
  const format = (n: number) => n.toLocaleString(zh ? 'zh-CN' : 'en-US')
  const reason = {
    history: zh ? '对话历史超出容量' : 'Conversation history is too long',
    tool: zh ? '工具返回后空间不足' : 'Not enough room after the tool response',
    request: zh ? '完整请求超出容量' : 'The full request exceeds the limit',
    message: zh ? '本次输入超出容量' : 'This message exceeds the limit'
  }[overflow.source]
  const action = {
    history: zh ? '保留了原始对话。可缩短本轮输入或切换到更大窗口的模型。' :
      'The conversation is preserved. Shorten this message or use a model with a larger context window.',
    tool: zh ? '工具可能已执行。请先核对实际结果，避免重复操作。' :
      'The tool may already have run. Check its effects before taking further action.',
    request: zh ? '可降低输出上限或切换到更大窗口的模型。' :
      'Lower the output limit or use a model with a larger context window.',
    message: zh ? '请缩短内容或减少附件，核对后手动发送。' :
      'Shorten the text or remove attachments, then review and send manually.'
  }[overflow.source]
  return <section className="context-overflow-notice" aria-label={reason} role="status">
    <div><strong>{reason}</strong><span>{zh ? (tool ? '已停派' : '本轮对话未发出') :
      tool ? 'Stopped' : 'Chat request not sent'}</span></div>
    <p>{action}</p>
    {goal && !tool && <p>{zh ? '若有待核对的请求，先查看「目标预算」。重启后可在主窗口的恢复中心授权重试，再恢复运行并手动发送。' :
      'Check Goal budget for pending charges. After restart, use Recovery in the main window to authorize retry and resume, then send manually.'}</p>}
    {goal && !tool && !window.agentDesk?.taskWindowSessionId && <EGButton size="sm" variant="secondary"
      aria-haspopup="dialog" onClick={() => recovery(true)}>{zh ? '查看恢复中心' : 'Open recovery'}</EGButton>}
    <details onToggle={event => {
      const details = event.currentTarget
      if (details.open && details.contains(document.activeElement)) {
        details.closest('.context-overflow-notice')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
      }
    }}>
      <DisclosureSummary>{zh ? '预计占用' : 'Estimated size'} · {format(overflow.used)} / {format(overflow.limit)} tokens</DisclosureSummary>
      <p>{zh ? '含预留输出，不能用于计算费用。' : 'Includes reserved output. This is not a billing amount.'}</p>
      {failure && <p>{zh ? failure : 'A summary request failed. Earlier summary requests may have incurred costs.'}</p>}
    </details>
  </section>
}
