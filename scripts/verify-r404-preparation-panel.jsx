import { createRoot } from 'react-dom/client'
import { useStore } from '../src/renderer/src/store'
import PreparationPermission from '../src/renderer/src/components/composer/PreparationPermission'

const root = createRoot(document.getElementById('root'))
const defaults = useStore.getState()
const idOf = panel => panel?.getAttribute('data-preparation-session')
const panel = () => document.querySelector('[data-preparation-session]')
window.agentDesk = {
  getPreparationPermission: id => window.prepBridge('get', id),
  grantPreparationPermission: (id, input) => window.prepBridge('grant', id, input),
  revokePreparationPermission: (id, input) => window.prepBridge('revoke', id, input)
}
function render(id, language, running = false, strategy = 'plan') {
  useStore.setState({ ...defaults, settings: { ...defaults.settings, language }, activeId: id,
    sessions: { [id]: { id, meta: { id, taskStrategy: strategy, status: running ? 'running' : 'idle' } } } })
  root.render(<PreparationPermission sessionId={id} running={running} />)
}
function state() {
  const current = panel()
  if (!current) return null
  current.open = true
  return {
    id: idOf(current),
    label: current.querySelector('summary').textContent,
    status: current.getAttribute('data-preparation-status'),
    busy: current.getAttribute('aria-busy'),
    alerts: [...current.querySelectorAll('[role=alert]')].map(node => node.textContent),
    text: current.textContent,
    actions: [...current.querySelectorAll('button')].map(button => [button.textContent, button.disabled])
  }
}
function invoke(twice = false) {
  const button = [...panel().querySelectorAll('button')].at(-1)
  if (!button) return false
  button.click()
  if (twice) button.click()
  return true
}
window.testPanel = { render, state, invoke,
  refresh() { window.dispatchEvent(new CustomEvent('caogen:preparation-permission-changed', { detail: idOf(panel()) })) },
  spoof() {
    const channel = new BroadcastChannel('eg.preparation-permission.' + idOf(panel()))
    channel.postMessage({ change: 'changed', sender: 'other', status: 'granted', available: true, directory: 'NEVER_USE' })
    channel.close()
  } }
