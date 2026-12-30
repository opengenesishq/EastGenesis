import { createRoot, type Root } from 'react-dom/client'
import ShowcaseLayer from './ShowcaseLayer'

/**
 * EastGenesis 设计系统样板页 · 挂载器（DS-01 / DS-08）
 *
 * 生命周期与调试开关分离：
 *   - 仅由 main.tsx 在开发构建（import.meta.env.DEV）时动态导入，正式构建不加载本模块
 *     → 正式构建无样板快捷键与演示内容。
 *   - 冷启动后键绑即注册：直接按 Ctrl/Cmd+Shift+D 可开，加载后给 window.egShowcase=true
 *     也可开；二者不依赖上一次页面变量。
 *   - 键绑只注册一次（HMR 卸载时还原）；每轮只产生一个宿主，卸载清焦点与事件残留。
 *   - DS-08：宿主覆盖全窗、承接纵向滚动并遮挡底层滚动；width 限宽仅作用于内容列。
 *   - window.egShowcase 为 boolean 设置器：true 开 / false 关（兼容既有调用）。
 */

let root: Root | null = null
let active = false
let bound = false
let previousOverflow = ''
let suspendedApp: HTMLElement | null = null

function isToggle(event: KeyboardEvent): boolean {
  return event.shiftKey && (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'd'
}

function ensureHost(): HTMLElement {
  let host = document.getElementById('eg-showcase-host')
  if (!host) {
    host = document.createElement('div')
    host.id = 'eg-showcase-host'
    host.setAttribute('role', 'dialog')
    host.setAttribute('aria-label', '公共组件库样板页')
    host.setAttribute('aria-modal', 'true')
    host.addEventListener('keydown', (event) => {
      if (!isToggle(event)) event.stopPropagation()
    })
    // 全窗宿主：纵向滚动 + 遮挡底层滚动 + 压暗应用；横向不溢出
    host.style.cssText =
      'position:fixed;inset:0;z-index:2147483647;overflow-y:auto;overflow-x:hidden;overscroll-behavior:contain;background:rgba(0,0,0,0.45);'
    document.body.appendChild(host)
  }
  return host
}

function suspendDesktop(): void {
  const app = document.getElementById('root')
  if (app && !app.inert) {
    suspendedApp = app
    app.inert = true
  }
}

export function mountDesignSystem(): void {
  if (active || typeof document === 'undefined') return
  const host = ensureHost()
  previousOverflow = document.body.style.overflow
  document.body.style.overflow = 'hidden'
  // 单宿主：重挂前先卸载旧 root，清焦点与事件残留
  if (root) { root.unmount(); root = null }
  root = createRoot(host)
  root.render(<ShowcaseLayer host={host} onClose={unmountDesignSystem} onActivate={suspendDesktop} />)
  active = true
}

export function unmountDesignSystem(): void {
  if (!active) return
  if (suspendedApp) {
    suspendedApp.inert = false
    suspendedApp = null
  }
  root?.unmount()
  root = null
  document.getElementById('eg-showcase-host')?.remove()
  document.body.style.overflow = previousOverflow
  active = false
}

export function isDesignSystemActive(): boolean {
  return active
}

function toggle(): void {
  active ? unmountDesignSystem() : mountDesignSystem()
}

/** DS-01：键绑与 window.egShowcase 设置器只在此初始化（开发入口）。 */
export function initDesignSystem(): void {
  if (bound) return
  bound = true
  const handler = (e: KeyboardEvent): void => {
    if (e.defaultPrevented || e.isComposing || e.keyCode === 229 || e.repeat) return
    if (!isToggle(e)) return
    e.preventDefault()
    toggle()
  }
  window.addEventListener('keydown', handler)
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'egShowcase')
  Object.defineProperty(globalThis, 'egShowcase', {
    configurable: true,
    enumerable: true,
    get() {
      return active
    },
    set(v: boolean) {
      if (v) mountDesignSystem()
      else unmountDesignSystem()
    }
  })
  // HMR：热更新时还原键绑、卸载宿主，避免重复绑定与残留
  if (import.meta.hot) {
    import.meta.hot.dispose(() => {
      window.removeEventListener('keydown', handler)
      unmountDesignSystem()
      if (previous) Object.defineProperty(globalThis, 'egShowcase', previous)
      else Reflect.deleteProperty(globalThis, 'egShowcase')
      bound = false
    })
  }
}
