import { useLayoutEffect, useRef } from 'react'

/** 同一渲染窗口只注册一个键盘监听。上层临时覆盖下层，挂载期间保留下层的触发点。 */
interface KeyLayer {
  node?: HTMLElement | null
  onEsc?: () => void
  onTab?: (shift: boolean, event: KeyboardEvent) => void
  returnTo?: HTMLElement
}

const layers: KeyLayer[] = []
const candidates = [
  'a[href]', 'button', 'textarea', 'input:not([type="hidden"])', 'select',
  'summary', 'iframe', '[contenteditable]', '[tabindex]'
].join(',')

function visible(element: HTMLElement): boolean {
  return element.isConnected && !element.matches(':disabled') && !element.closest('[hidden], [inert]') &&
    element.getClientRects().length > 0 && getComputedStyle(element).visibility === 'visible'
}

/** 原生选项不是单独的 Tab 目标。同名 radio 组只有一个顺序焦点。 */
function tabStops(node: HTMLElement, reverse = false): HTMLElement[] {
  const rank = (el: HTMLElement): number => el.tabIndex > 0 ? el.tabIndex : Number.MAX_SAFE_INTEGER
  const stops = Array.from(node.querySelectorAll<HTMLElement>(candidates))
    .filter((el) => (el.tabIndex >= 0 || (el.isContentEditable && !el.hasAttribute('tabindex'))) && visible(el))
    .sort((a, b) => rank(a) - rank(b))
  return stops.filter((el) => {
    if (!(el instanceof HTMLInputElement) || el.type !== 'radio' || !el.name) return true
    const group = stops.filter((item): item is HTMLInputElement => item instanceof HTMLInputElement &&
      item.type === 'radio' && item.form === el.form && item.name === el.name)
    const selected = group.find((item) => item === document.activeElement || item.checked)
    return el === (selected ?? (reverse ? group.at(-1) : group[0]))
  })
}

function focusInside(node: HTMLElement, stops = tabStops(node), reverse = false): void {
  const target = (reverse ? stops.at(-1) : stops[0]) ?? node
  if (target === node && !node.hasAttribute('tabindex')) node.tabIndex = -1
  target.focus()
}

function handleKeyDown(event: KeyboardEvent): void {
  if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return
  const top = layers.at(-1)
  if (!top) return
  if (event.key === 'Escape' && top.onEsc) {
    event.preventDefault()
    event.stopPropagation()
    if (!event.repeat) top.onEsc()
    return
  }
  if (event.key !== 'Tab' || event.ctrlKey || event.altKey || event.metaKey) return
  top.onTab?.(event.shiftKey, event)
  if (event.defaultPrevented) return

  // 只处理 Esc 的菜单不接管 Tab。若菜单位于抽屉内，仍保留外层的首尾边界。
  const node = top.node ?? layers.findLast((item) => item.node?.contains(document.activeElement))?.node
  if (!node) return
  const current = document.activeElement
  const reverse = event.shiftKey
  const stops = tabStops(node, reverse)
  if (current && current !== node && node.contains(current)) {
    const boundary = reverse ? stops[0] : stops.at(-1)
    if (boundary && current !== boundary) {
      if (stops.includes(current as HTMLElement)) return
      // 点击正文等 tabindex=-1 的区域后，仅在该方向确实没有控件时回绕。
      const direction = reverse ? Node.DOCUMENT_POSITION_PRECEDING : Node.DOCUMENT_POSITION_FOLLOWING
      if (current.compareDocumentPosition(boundary) & direction) return
    }
  }
  event.preventDefault()
  focusInside(node, stops, reverse)
}

export function isTopFocusLayer(node: HTMLElement | null): boolean {
  return !!node && layers.at(-1)?.node === node
}

function register(layer: KeyLayer): () => void {
  const { node } = layer
  const hadTabIndex = node?.hasAttribute('tabindex')
  if (!layers.length) document.addEventListener('keydown', handleKeyDown, true)
  // 调试样板可在应用加载前打开。后台树的迟到挂载不能覆盖可见的交互层。
  if (node?.closest('[inert]')) {
    layers.unshift(layer)
  } else {
    layers.push(layer)
    if (node && !node.contains(document.activeElement)) {
      if (document.activeElement instanceof HTMLElement) layer.returnTo = document.activeElement
      focusInside(node)
    }
  }
  return () => {
    const index = layers.indexOf(layer)
    if (index < 0) return
    layers.splice(index, 1)
    if (!layers.length) document.removeEventListener('keydown', handleKeyDown, true)
    if (!node) return
    if (!hadTabIndex && node.getAttribute('tabindex') === '-1') node.removeAttribute('tabindex')

    // 父层可能先于子层卸载。把触发点交给尚未退出的子层，避免焦点短暂落回背景。
    const child = layers.slice(index).find((item) => item.node)
    if (child) {
      if (!child.returnTo || node.contains(child.returnTo)) child.returnTo = layer.returnTo
      return
    }
    const parent = layers.findLast((item) => item.node)?.node
    const target = layer.returnTo
    if (target && (!parent || parent.contains(target)) && visible(target)) target.focus({ preventScroll: true })
    if (parent && !parent.contains(document.activeElement)) focusInside(parent)
  }
}

/** 保持回调最新，重渲染和处理函数替换都不重新排序或抢焦点。 */
export function useKeyLayer({ active, node, onTab, onEsc }: Omit<KeyLayer, 'returnTo'> & { active: boolean }): void {
  const ref = useRef<KeyLayer>({})
  useLayoutEffect(() => {
    ref.current.onTab = onTab
    ref.current.onEsc = onEsc
  })
  useLayoutEffect(() => {
    if (!active) return
    const layer = ref.current
    layer.node = node
    layer.returnTo = undefined
    return register(layer)
  }, [node, active])
}

/** 用稳定的回调 ref 传入容器。仅激活、停用或节点实际更换时转移焦点。 */
export function useFocusTrap(node: HTMLElement | null, active: boolean, onEsc?: () => void): void {
  useKeyLayer({ node, active: active && !!node, onEsc })
}
