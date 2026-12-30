'use strict'

// A tiny inert DOM for React 18's host reconciler. No layout, input, timers,
// browser, user profile or Electron. Nothing here implements subscriptions.
const noop = () => {}
class MemoryNode {
  constructor(tag, document, type = 1) {
    this.nodeType = type
    this.nodeName = this.tagName = tag.toUpperCase()
    this.namespaceURI = 'http://www.w3.org/1999/xhtml'
    this.ownerDocument = document
    this.childNodes = []
    this.attributes = Object.create(null)
    this.listeners = new Map()
    this.style = { setProperty: noop, removeProperty: noop }
    this.scrollHeight = this.clientHeight = this.scrollTop = 0
  }
  get firstChild() { return this.childNodes[0] ?? null }
  get lastChild() { return this.childNodes.at(-1) ?? null }
  get textContent() { return this.nodeType === 3 ? this.nodeValue : this.childNodes.map(child => child.textContent).join('') }
  set textContent(value) {
    for (const child of this.childNodes) child.parentNode = null
    this.childNodes = []
    if (value) this.appendChild(this.ownerDocument.createTextNode(value))
  }
  appendChild(child) { return this.insertBefore(child, null) }
  insertBefore(child, ref) {
    child.parentNode?.removeChild(child)
    const index = ref === null ? this.childNodes.length : this.childNodes.indexOf(ref)
    if (index < 0) throw Error('Unknown sibling')
    this.childNodes.splice(index, 0, child)
    child.parentNode = this
    return child
  }
  removeChild(child) {
    const index = this.childNodes.indexOf(child)
    if (index < 0) throw Error('Unknown child')
    this.childNodes.splice(index, 1)
    child.parentNode = null
    return child
  }
  setAttribute(key, value) { this.attributes[key] = String(value) }
  removeAttribute(key) { delete this.attributes[key] }
  getBoundingClientRect() { return { top: 0, height: 102, bottom: 102 } }
  closest(selector) {
    if (selector === '[data-shortcut-capture]' && Object.hasOwn(this.attributes, 'data-shortcut-capture')) return this
    return this.parentNode?.closest(selector) ?? null
  }
  addEventListener(type, callback, options) {
    const capture = options === true || Boolean(options?.capture)
    const handlers = this.listeners.get(type) ?? new Map()
    handlers.set(callback, capture)
    this.listeners.set(type, handlers)
  }
  removeEventListener(type, callback) { this.listeners.get(type)?.delete(callback) }
  emit(type, fields = {}) {
    const path = []
    for (let node = this; node; node = node.parentNode) path.push(node)
    const event = { type, target: this, defaultPrevented: false, ...fields,
      stopPropagation() { this.cancelBubble = true }, preventDefault() { this.defaultPrevented = true } }
    for (const capture of [true, false]) {
      for (const node of capture ? [...path].reverse() : path) {
        event.currentTarget = node
        for (const [handler, isCapture] of node.listeners.get(type) ?? []) if (capture === isCapture) handler(event)
        if (event.cancelBubble) return event
      }
    }
    return event
  }
  *descendants() {
    yield this
    for (const child of this.childNodes) yield* child.descendants()
  }
}
function installHost(api) {
  const document = new MemoryNode('#document', null, 9)
  document.createElement = name => new MemoryNode(name, document)
  document.createTextNode = value => Object.assign(new MemoryNode('#text', document, 3), { nodeValue: value })
  document.documentElement = document.createElement('html')
  document.body = document.activeElement = document.createElement('body')
  document.getElementById = () => null
  const frames = new Map()
  let frame = 0
  globalThis.requestAnimationFrame = fn => { frames.set(++frame, fn); return frame }
  globalThis.cancelAnimationFrame = id => frames.delete(id)
  globalThis.document = document
  globalThis.ResizeObserver = class { observe() {} disconnect() {} }
  globalThis.Element = MemoryNode
  globalThis.window = document.defaultView = Object.assign(new MemoryNode('#window', document), {
    document, HTMLIFrameElement: class {}, agentDesk: api,
    setTimeout, clearTimeout, requestAnimationFrame, cancelAnimationFrame
  })
  return () => {
    const size = frames.size
    for (const [id, callback] of [...frames]) if (frames.delete(id)) callback(id * 16)
    return size
  }
}
module.exports = { installHost }
