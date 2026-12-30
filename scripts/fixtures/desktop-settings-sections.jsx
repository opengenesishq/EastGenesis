import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import '../../src/renderer/src/design-system/design-tokens.css'
import '../../src/renderer/src/styles.css'
import { useStore } from '../../src/renderer/src/store'
import RoutineEditor from '../../src/renderer/src/components/RoutineEditor'
import SettingsPage from '../../src/renderer/src/components/SettingsModal'
import ProviderProfileManager from '../../src/renderer/src/components/settings/ProviderProfileManager'
import ProviderAdvancedConfigEditor from '../../src/renderer/src/components/ProviderAdvancedConfigEditor'
import ProviderSetupModelCapabilities from '../../src/renderer/src/components/ProviderSetupModelCapabilities'
import BrowserPreferences from '../../src/renderer/src/components/settings/BrowserPreferences'

const root = createRoot(document.getElementById('root'))
const defaults = useStore.getState().settings
const backup = { id: 'backup', createdAt: 1, providerName: 'Demo', action: 'create', reason: 'import', providerCount: 1 }
const emptyUsage = {
  from: 1_700_000_000_000, to: 1_700_086_400_000,
  requests: 0, failed: 0, succeeded: 0, inputTokens: 0, outputTokens: 0, cacheWriteTokens: 0, cacheReadTokens: 0,
  pricedRequests: 0, unpricedRequests: 0, costUsd: 0, costSources: [], requestsByCredential: [], requestsByProvider: [],
  requestsByModel: [], buckets: [], recentRequests: [], sources: []
}
const preferenceSample = {
  recordHistory: false, downloadDirectory: '', askDownloadLocation: true, retentionDays: 7,
  siteRules: [], defaultSiteAccess: 'block'
}
const sample = {
  id: 'fixture', warnings: [], allowedActions: ['create', 'skip'], defaultAction: 'create',
  previewId: 'fixture', providerName: 'Demo', models: [], diffs: [], ignoredSections: [],
  client: 'codex', protocol: 'chat', credentialKind: 'none', authMode: 'none', changedFields: []
}
window.forbidden = []
window.reads = []
window.confirmations = []
window.confirm = text => { window.confirmations.push(text); return false }
const noOp = () => {}
const unavailable = () => { throw Error('Unavailable in this test profile') }
const services = {
  getMonthlyCharges: () => ({ state: 'ready', monthKey: '2026-12', textUsd: 0, mediaUsd: 0, legacyUsd: 0,
    heldUsd: 0, heldCount: 0, unknownCount: 0, accountedUsd: 0, providers: [] }),
  getProviderProfileSyncStatus: unavailable,
  getProviderProfileWebDavConfig: unavailable,
  getProviderProfileS3Config: unavailable,
  inspectLocalRuntimes: unavailable,
  inspectWsl: unavailable,
  verifyWorkflowLedger: unavailable,
  queryWorkflowEvidence: unavailable,
  previewNativeProviderImports: () => new Promise(resolve => { window.revealPreview = () => resolve([sample]) }),
  previewProviderProfileImport: () => ({ ...sample, fileName: 'demo', items: [] }),
  previewProviderProfileBackup: () => ({ backup, items: [], createCount: 1, updateCount: 0, deleteCount: 0, unchangedCount: 0 }),
  listProviderProfileBackups: () => window.scene === 'profile' ? [backup] : [],
  listProviderNativeImportBackups: () => window.scene === 'profile' ? [backup] : [],
  getBrowserPreferences: () => window.scene === 'browser' ? new Promise(resolve => {
    window.revealBrowser = () => resolve({ revision: 1, preferences: {
      ...preferenceSample, siteRules: [{ origin: 'https://fixture.invalid', access: 'block', downloads: 'inherit' }]
    } })
  }) : { revision: 1, preferences: preferenceSample },
  listBrowserDownloads: () => window.scene === 'browser' ? ['progressing', 'completed'].map((state, index) => ({
    id: String(index), filename: 'demo.txt', state, url: 'https://fixture.invalid', receivedBytes: 32
  })) : [],
  listBrowserHistory: () => window.scene === 'browser' ? {
    items: [{ id: 'visit', title: 'fixture', url: 'https://fixture.invalid', visitedAt: 1 }], nextBefore: 1
  } : { items: [] },
  getRoutingRuleSet: () => ({ mode: 'legacy_active', legacyDigest: 'fixture', expectedRevision: 0, legacyCount: 0,
    migration: [], diagnostics: [], catalogDigest: 'test' }),
  scanPluginRegistry: () => ({ items: [], sources: [] }),
  queryProviderUsage: () => emptyUsage
}
window.agentDesk = new Proxy({}, { get: (_, name) => {
  if (typeof name !== 'string' || name === 'then') return undefined
  if (name.startsWith('on')) return () => noOp
  return async () => {
    window.reads.push(name)
    if (services[name]) return services[name]()
    if (name.startsWith('list')) return []
    window.forbidden.push(name)
    throw Error('Unexpected call ' + name)
  }
} })
function Advanced() {
  const [value, change] = useState(JSON.stringify({
    runtime: { reasoningEffort: 'low' }, reliability: { enabled: true },
    endpoints: [{ id: 'one', url: 'http://localhost' }], modelProfiles: [{ model: 'demo' }],
    appBindings: { app: { accountId: 'demo' } }
  }))
  return <ProviderAdvancedConfigEditor value={value} onChange={change} engine="openai" availableModels={[]} />
}
window.mount = (scene, theme, density, language = 'zh') => {
  document.documentElement.lang = language === 'zh' ? 'zh-CN' : 'en'
  window.closeCount = 0
  window.scene = scene
  Object.assign(document.documentElement.dataset, { theme, density })
  useStore.setState({
    settings: { ...defaults, language, theme, layout: { ...defaults.layout, chatDensity: density } },
    settingsTab: 'general', settingsContext: scene === 'profile' ? 'welcome-provider-import' : undefined,
    providers: [], providersLoaded: true, refreshProviders: async () => {}, refreshProjectWorkspaces: async () => {}
  })
  root.render(<div className="app" key={scene + theme + density + language}>
    {scene === 'settings' ? <SettingsPage /> : scene === 'routine' ? <RoutineEditor onClose={() => { window.closeCount++ }} /> :
      <div className="desktop-settings settings-page"><section className="settings-pane"><div className="settings-pane-content">
        {scene === 'advanced' && <Advanced />}
        {scene === 'capabilities' && <ProviderSetupModelCapabilities profile={{ model: 'fixture' }} disabled={false} dirty={true} onChange={noOp} onSave={noOp} onReset={noOp} />}
        {scene === 'profile' && <ProviderProfileManager providers={[]} onAdd={noOp} />}
        {scene === 'browser' && <BrowserPreferences />}
      </div></section></div>}
  </div>)
}
