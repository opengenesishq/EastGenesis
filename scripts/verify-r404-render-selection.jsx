import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { create } from 'zustand'
import ChatView from '../src/renderer/src/components/ChatView'
import { requestConversationFind } from '../src/renderer/src/components/conversation-find'
import '../src/renderer/src/design-system/design-tokens.css'
import '../src/renderer/src/styles.css'

window.forbidden = []
window.agentDesk = new Proxy({ taskWindowSessionId: null }, { get(target, key) {
  if (key in target) return target[key]
  window.forbidden.push(String(key))
} })
const root = createRoot(document.getElementById('root'))
const style = document.createElement('style')
style.textContent = '#root > .modern-workbench { display:block; width:100%; height:100vh } #root .chat { display:flex; flex-direction:column; height:100%; min-height:0 }'
document.head.append(style)
const session = (id, count) => ({
  meta: { id, title: 'Conversation ' + id, status: 'running' },
  items: Array.from({ length: count }, (_, index) => ({
    id: id + '-' + index, kind: 'user', text: 'Reading ' + id + ' message ' + index + ' · 标记 ' + index + ' · end'
  })),
  streamText: '', streamThinking: '', toolResults: {}, runningTools: {}, pendingPermissions: []
})
window.store = create(() => ({
  settings: { language: 'en', layout: { chatScale: 1, chatDensity: 'comfortable' } },
  activeId: null, sessions: {}, providers: [], workbench: {}
}))
const update = fn => window.store.setState(s => ({
  sessions: { ...s.sessions, [s.activeId]: fn(s.sessions[s.activeId]) }
}))
const noop = () => {}
window.scenario = {
  // Hold only the first frame of a newly measured virtual list. Scroll away
  // between measurement and its deferred work, without a single stream event.
  lateFrame() {
    const next = window.requestAnimationFrame
    const callbacks = []
    let area
    try {
      window.requestAnimationFrame = fn => -callbacks.push(fn)
      flushSync(() => window.scenario.show(360, 'en'))
      area = document.querySelector('.chat-scroll')
      area.scrollTop = Math.floor((area.scrollHeight - area.clientHeight) * 0.4)
      area.dispatchEvent(new Event('scroll'))
    } finally {
      window.requestAnimationFrame = next
    }
    const before = area.scrollTop
    flushSync(() => callbacks.forEach(fn => fn(performance.now())))
    return { before, after: area.scrollTop, deferred: callbacks.length, streamed: !!document.querySelector('.streaming') }
  },
  show(count, language) {
    const settings = { ...window.store.getState().settings, language }
    window.store.setState({ activeId: 'main', settings, sessions: { main: session('main', count), other: session('other', 6) } })
    root.render(<div className="modern-workbench"><ChatView key={count} sideVisible={false} terminalVisible={false}
      onToggleTerminal={noop} onShowConversation={noop} /></div>)
  },
  search() { return requestConversationFind() },
  patch(id) {
    update(s => ({ ...s, items: s.items.map(row => row.id === id ? { ...row, text: 'Edited ' + id } : row) }))
  },
  stream() { update(s => ({ ...s, streamText: s.streamText + ' reply'.repeat(60) })) },
  switchSession() { window.store.setState({ activeId: 'other' }) }
}
