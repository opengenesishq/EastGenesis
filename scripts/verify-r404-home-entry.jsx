// Reuse the existing actual App + store mount. All IPC, including settings
// queries that would ordinarily inspect the OS, is replaced inside this tab.
import './verify-r404-discovery.jsx'
import { useStore } from '../src/renderer/src/store'
import { emptyWelcomeDraft } from '../src/renderer/src/store/welcome-draft'
import { loadWelcomeDraft } from '../src/renderer/src/store/welcome-draft-persistence'
import { APP_NAME, BRAND_COLORS, ENABLE_PALACE_EXPERIENCE } from '../src/renderer/src/brand'

const noService = async () => { throw Error('Fixture service offline') }
const emptyUsage = {
  from: 1_700_000_000_000, to: 1_700_086_400_000, requests: 0, failed: 0, succeeded: 0,
  inputTokens: 0, outputTokens: 0, cacheWriteTokens: 0, cacheReadTokens: 0,
  pricedRequests: 0, unpricedRequests: 0, costUsd: 0, costSources: [], requestsByCredential: [],
  requestsByProvider: [], requestsByModel: [], buckets: [], recentRequests: [], sources: []
}
const read = useStore.getState
const originalStart = read().startSessionWithPrompt
let catalog=[]
let finish, submits=[]
const services = {
  listHistory: () => catalog,
  setHistoryArchived: (id,archived) => {
    catalog=catalog.map(entry=>entry.id===id?{...entry,archived}:entry)
  },
  deleteHistory: id => {
    catalog=catalog.filter(entry=>entry.id!==id)
    return true
  },
  listMigrationHistory: () => ({entries:[],truncated:false}),
  listProviders: () => read().providers,
  previewOutboundContext: id => ({ sessionId:id, schemaVersion:1, outboundPreviewDigest:'sha256:'+'a'.repeat(64),
    receiver:{providerId:'mock',model:'demo',locality:'remote'},scopeCompleteness:'complete',
    items:[],dataClasses:[],blocked:false,blockReasons:[],failoverAllowed:false }),
  getFeedbackAppInfo: () => ({ platform: 'fixture', version: '0', architecture: 'x64', electron: '0', chromium: '0', node: '0' }),
  getProviderGatewayStatus: () => ({ state: 'stopped', activeRequests: 0 }),
  getMonthlyCharges: () => ({ state: 'ready', monthKey: '2026-12', textUsd: 0, mediaUsd: 0, legacyUsd: 0,
    heldUsd: 0, heldCount: 0, unknownCount: 0, accountedUsd: 0, providers: [] }),
  inspectLocalRuntimes: noService, inspectWsl: noService,
  verifyWorkflowLedger: noService, queryWorkflowEvidence: noService,
  getDataRetentionAuthority: noService, getDataRetentionPendingDeletions: noService,
  getBrowserPreferences: () => ({ revision: 1, preferences: {
    recordHistory: false, downloadDirectory: '', askDownloadLocation: true, retentionDays: 7,
    siteRules: [], defaultSiteAccess: 'block'
  } }),
  listBrowserHistory: () => ({ items: [] }),
  getRoutingRuleSet: () => ({ mode: 'legacy_active', legacyDigest: 'fixture', expectedRevision: 0, legacyCount: 0,
    migration: [], diagnostics: [], catalogDigest: 'test' }),
  scanPluginRegistry: () => ({ items: [], sources: [] }),
  queryProviderUsage: () => emptyUsage
}
for (const [name, get] of Object.entries(services)) {
  window.agentDesk[name] = async (...args) => { window.reads.push(name); return get(...args) }
}
for (const name of ['prompt','alert']) window[name] = () => { window.forbidden.push(name); throw Error(name) }

const history = ['a','b'].map(id => ({
  id, sdkSessionId: 'source-'+id, cwd: '/fixture/'+id, title: 'Identical title', taskStrategy: 'execute',
  driveMode: 'core', providerId: 'mock', model: 'demo', unassigned:true, routingScope:'provider',
  createdAt: 100, updatedAt: 200, status: 'idle', archived: false, pinned: false
}))
window.home = {
  mount(config) {
    catalog=[]
    if (!config.preserve) localStorage.clear()
    window.example.welcome(config)
  },
  history() {
    catalog=history.map(entry=>({...entry}))
    useStore.setState({history:catalog})
  },
  replace(id, patch) {
    catalog=catalog.map(entry=>entry.id===id?{...entry,...patch}:entry)
    useStore.setState({history:catalog})
  },
  clearHistory() { catalog=[]; useStore.setState({history:catalog}) },
  archive(id,archived) { return read().archiveHistory(id,archived) },
  remove(id) { return read().deleteHistoryEntry(id) },
  fork(id) { read().forkFromHistory(catalog.find(item=>item.id===id)) },
  stale(id) { read().forkFromHistory(history.find(item=>item.id===id)) },
  edit(patch) { read().updateWelcomeDraft(patch) },
  home() { read().setShowNewSession(true) },
  clear() { read().clearWelcomeDraft() },
  activate(id) {
    useStore.setState({activeId:id,showNewSession:false})
  },
  prepareSubmit() {
    submits=[]
    // Keep the production submit path through store.startSessionWithPrompt.
    // Neither a session nor a provider is actually created.
    useStore.setState({startSessionWithPrompt:originalStart,
      createSession:async options=>{
        submits.push({sdk:options.forkFromSdkSessionId,cwd:options.cwd})
        return 'fake-receipt'
      },
      sendMessage:async (text,id)=>{
        if(!submits.length||id!=='fake-receipt')throw Error('Unexpected submission')
        submits.at(-1).text=text
        await new Promise((resolve,reject)=>{finish=ok=>ok?resolve():reject(new Error('Fixture failed'))})
      }})
  },
  submissions() {return submits},
  finish(ok) { finish(ok) },
  configure(ready) {
    const providers = ready ? [{ id:'mock',engine:'local',name:'Demo',models:['demo'],ready:true,hasToken:false,authMode:'none' }] : []
    useStore.setState({ providers })
  },
  snapshot() {
    const s=read()
    return {
      displayed:document.querySelector('.welcome-composer-input')?.value,
      stored:loadWelcomeDraft(emptyWelcomeDraft()),
      draft:s.welcomeDraft, active:s.activeId, showNew:s.showNewSession, settings:s.showSettings, context:s.settingsContext,
      sessions:s.order.length, forbidden:window.forbidden, copies:window.copies.length,
      app:APP_NAME, colors:BRAND_COLORS, palace:ENABLE_PALACE_EXPERIENCE
    }
  },
  settings(tab) { read().setShowSettings(true,tab) },
  checkpoint(id, text) {
    const item=history.find(h=>h.id===id)
    const meta={ ...item, engine:'local',usage:{input:0,output:0,cacheRead:0,cacheCreation:0},contextTokens:0,costUsd:0 }
    const session={ meta,items:[],streamThinking:'',streamText:'',toolResults:{},runningTools:{},
      pendingPermissions:[],childResults:{} }
    useStore.setState({ activeId:id,order:[id],sessions:{[id]:session} })
    read().forkFromCheckpoint('checkpoint-'+id,text)
  }
}
