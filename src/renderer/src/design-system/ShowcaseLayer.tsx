import { useLayoutEffect } from 'react'
import { useFocusTrap } from '../hooks/use-focus-trap'
import ComponentShowcase from './ComponentShowcase'

interface ShowcaseLayerProps {
  host: HTMLElement
  onClose: () => void
  onActivate: () => void
}

// 独立导出组件，避免挂载器热更新时由 Fast Refresh 重载整个桌面。
export default function ShowcaseLayer({ host, onClose, onActivate }: ShowcaseLayerProps) {
  useFocusTrap(host, true, onClose)
  // 先记录实际焦点入口，再暂停桌面，防止后台组件延迟挂载时抢焦点。
  useLayoutEffect(onActivate, [onActivate])
  return <ComponentShowcase />
}
