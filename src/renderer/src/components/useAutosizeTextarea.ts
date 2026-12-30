import { useLayoutEffect } from 'react'

interface AutosizeTextareaOptions {
  maxHeight?: number
  minHeight?: number
}

export function resizeAutosizeTextarea(
  element: HTMLTextAreaElement,
  options: AutosizeTextareaOptions = {}
): void {
  const minHeight = options.minHeight ?? 36
  const viewportLimit = Math.max(240, Math.min(460, window.innerHeight * 0.5))
  const cssMax = Number.parseFloat(window.getComputedStyle(element).maxHeight)
  const maxHeight = Math.min(Math.max(minHeight, options.maxHeight ?? viewportLimit), cssMax || Infinity)

  element.style.height = '0px'
  const contentHeight = element.scrollHeight
  const nextHeight = Math.min(Math.max(minHeight, contentHeight), maxHeight)
  element.style.height = `${nextHeight}px`
  // The CSS minimum (one line) can win over max-height in a very short window.
  element.style.overflowY = contentHeight > element.clientHeight ? 'auto' : 'hidden'
}

export function useAutosizeTextarea(
  ref: React.RefObject<HTMLTextAreaElement | null>,
  value: string,
  options: AutosizeTextareaOptions = {}
): void {
  useLayoutEffect(() => {
    const element = ref.current
    if (!element) return
    resizeAutosizeTextarea(element, options)
    // A narrower column has already rewrapped the text by the time resize fires.
    // Remember the previous scroll position so reading or selecting text never jumps to the end.
    const atBottom = (): boolean => element.scrollHeight - element.clientHeight - element.scrollTop <= 2
    let following = atBottom()
    const rememberScroll = (): void => { following = atBottom() }
    const resize = (): void => {
      const followCaret = following && document.activeElement === element &&
        element.selectionStart === element.selectionEnd && element.selectionEnd === element.value.length
      resizeAutosizeTextarea(element, options)
      if (followCaret) element.scrollTop = element.scrollHeight
      rememberScroll()
    }
    // Side panels can resize the text column without a window resize.
    let width = element.clientWidth
    const observer = new ResizeObserver(() => {
      if (width === element.clientWidth) return
      width = element.clientWidth
      resize()
    })
    observer.observe(element)
    element.addEventListener('scroll', rememberScroll)
    window.addEventListener('resize', resize)
    return () => {
      observer.disconnect()
      element.removeEventListener('scroll', rememberScroll)
      window.removeEventListener('resize', resize)
    }
  }, [options.maxHeight, options.minHeight, ref, value])
}
