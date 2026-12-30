// The actual outbound popover, with no agent IPC or user profile.
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import '../src/renderer/src/design-system/design-tokens.css'
import '../src/renderer/src/styles.css'
import '../src/renderer/src/components/conversation-layout.css'
import { useStore } from '../src/renderer/src/store'
import { OutboundContextPreview } from '../src/renderer/src/components/OutboundContextPreview'

const root = createRoot(document.getElementById('root'))
const meta = { id: 'coverage', status: 'idle', contextTokens: 2367, model: 'demo' }
const request = { sessionId: meta.id, images: [], documents: [], text: 'HIDE-PROMPT' }
window.inspectCoverage = (language, items, blocked) => {
  const manifest = {
    receiver: { providerId: 'offline', providerName: 'Demo', model: meta.model, locality: 'remote',
      endpointOrigin: 'https://example.invalid/HIDE-PATH?name=HIDE-QUERY' },
    scopeCompleteness: 'partial', dataClasses: ['S1', 'S2'], items, blocked,
    routingMayChangeReceiver: true, failoverAllowed: false
  }
  flushSync(() => {
    useStore.setState({ settings: { ...useStore.getState().settings, language } })
    root.render(<OutboundContextPreview preview={{ request, manifest }} meta={meta} />)
  })
  const panel = document.querySelector('[data-outbound-context-preview]')
  const read = key => panel.querySelector('[data-outbound-' + key + ']')?.textContent ?? ''
  return {
    html: panel.outerHTML, text: panel.innerText, blocked: panel.dataset.outboundBlocked,
    coverage: read('resource-coverage'), policy: read('resource-policy'),
    width: panel.clientWidth, overflow: panel.scrollWidth - panel.clientWidth
  }
}
