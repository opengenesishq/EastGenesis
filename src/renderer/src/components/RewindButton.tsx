import { EGButton } from '../design-system'
import { RotateCcw } from 'lucide-react'
import { useStore } from '../store'

/**
 * 用户消息旁的"回退"入口:打开全局回溯面板,先 dryRun 预览,确认后恢复代码。
 */
export default function RewindButton({
  messageId,
  sourceText
}: {
  messageId: string
  sourceText?: string
}): React.JSX.Element {
  const openRewindPanel = useStore((s) => s.openRewindPanel)
  const zh = useStore((s) => s.settings.language === 'zh')

  return (
    <span className="rewind">
      <EGButton variant="text" size="sm" icon={<RotateCcw size={13} />}
        className="rewind-trigger"
        aria-haspopup="dialog"
        title={zh ? '预览此轮之前的回退范围' : 'Preview rewind to before this turn'}
        onClick={() => openRewindPanel(messageId, sourceText, 'button')}
      >
        {zh ? '回退' : 'Rewind'}
      </EGButton>
    </span>
  )
}
