// Local metadata and message checks. Fake storage and accounting, no real credentials, lease or transport.
'use strict'
const { readFileSync } = require('node:fs')
const path = require('node:path')
const { createRequire } = require('node:module')
const { createHash } = require('node:crypto')
const { deepStrictEqual } = require('node:assert')
const root = process.cwd()
const local = createRequire(path.join(root, 'package.json'))
const { buildSync } = local('esbuild')
const checks = []
function record(id, expected, actual, detail) {
  checks.push({ id, expected, actual, matched: JSON.stringify(expected) === JSON.stringify(actual), detail })
}
const { transformSync } = local('esbuild')
function loadFile(name, deps = {}) {
  const code = transformSync(readFileSync(name,'utf8'),{loader:'ts',format:'cjs',target:'node24'}).code
  const current = {exports:{}}
  new Function('module','exports','require',code)(current, current.exports, id => deps[id] ?? {})
  return current.exports
}
let canRead=true, metrics=new Map(), issueCalls=0
function providerViews() {
  const routing = loadFile('src/main/providerKeyRouting.ts')
  const records = loadFile('src/main/provider/providerKeyRecords.ts',{'../providerKeyRouting':routing})
  const fake = {safeValue:''}
  const providers = loadFile('src/main/providers.ts',{
    './providerKeyRouting':routing, './provider/providerKeyRecords':records,
    './provider/providerStoreRepository':{ProviderStoreRepository:class {}},
    './provider/providerConnectionStore':{providerConnectionStore:()=>({})},
    './provider/providerCredentialMetrics':{providerCredentialMetrics:()=>metrics},
    './providerCredentialRuntime':{inspectProviderCredential:()=>({storage:'session',available:canRead}),issueStoredProviderCredentialLease:()=>{issueCalls++;return {test:true}}},
    './providerCredentialBroker':{inspectProviderBaseUrl:()=>fake,inspectProviderCustomHeaders:()=>fake},
    './provider/providerCredentialHeaders':{resolvedProviderCredentialHeaderNames:()=>[]},
    './provider/providerEngine':{resolveProviderEngine:()=> 'openai'}
  })
  const key = {id:'A',label:'synthetic',encryptedToken:'',sessionOnly:true,createdAt:1}
  const base = {id:'synthetic',name:'fixture',activeKeyId:'A',authMode:'api-key',apiKeys:[key]}
  const auth=loadFile('src/main/provider/openAiAuthorizationRouting.ts',{
    '../providers':providers,'../providerHealth':{configureProviderReliabilityPolicy(){}},
    './openai-provider-utils':{parseProviderHeaders:()=>({})},
    './providerRuntimeTarget':{resolveProviderRuntimeTarget:()=>({baseUrl:'local-fixture'})}
  })
  const source=readFileSync('src/main/openaiEngine.ts','utf8').replace(/\r\n/g,'\n')
  const method=source.match(/  private missingKeyMessage\(auth:[\s\S]*?\n  \}/)
  if(!method)throw Error('missing method anchor')
  const text=transformSync('class Fixture { '+method[0]+' }',{loader:'ts',target:'node24'}).code
  const msg=new Function('getProvider','auth',text+'\nreturn Fixture.prototype.missingKeyMessage.call({meta:{providerId:"test"}},auth)')
  const cold={...key,lastFailureAt:Date.now()-60000,policy:{failureCooldownMinutes:7}}
  const second={...key,id:'B',createdAt:2}
  const table=[
    ['clean',{},'active'],
    ['unconfigured',{apiKeys:[],activeKeyId:undefined},'missing'],
    ['needs-migration',{credentialMigrationRequired:true},'migrate'],
    ['not-readable',{},'unreadable'],
    ['disabled',{apiKeys:[{...key,disabled:true}]},'disabled'],
    ['disabled-no-id',{activeKeyId:undefined,apiKeys:[{...key,disabled:true}]},'disabled'],
    ['cooldown',{apiKeys:[cold]},'cooldown'],
    ['expired',{apiKeys:[{...cold,lastFailureAt:Date.now()-421000}]},'active'],
    ['same-provider-second',{apiKeys:[cold,second]},'active'],
    ['manual',{credentialRoutingMode:'manual',apiKeys:[cold,second]},'cooldown'],
    ['budget',{apiKeys:[{...key,policy:{monthlyBudgetUsd:10}}]},'budget'],
    ['balance',{apiKeys:[{...key,policy:{minimumBalanceUsd:2}}]},'balance'],
    ['no-auth',{apiKeys:[],authMode:'none'},'active']
  ]
  const rows=[]
  for(const [id,change,expected] of table){
    const sample={...base,...change}
    canRead=id!=='not-readable'
    metrics=new Map([['A',{monthlySpendUsd:13,balanceRemainingUsd:1}]])
    const view=providers.toView(sample), chosen=providers.selectProviderCredential(sample)
    const cfg=auth.resolveOpenAiAuthConfig({provider:sample,model:'unit',protocol:'chat'})
    const output=cfg.available?'':msg(()=>sample,cfg)
    const cat=cfg.available?'active':output.includes('缺少 API Key')?'missing':output.includes('需要迁移')?'migrate':
      output.includes('已禁用')?'disabled':output.includes('当前不可解密')?'unreadable':
      output.includes('已达到月度预算')?'budget':output.includes('余额低于保留底线')?'balance':
      output.includes('失败冷却中')?'cooldown':'generic'
    const row={id,ready:view.ready,hasToken:view.hasToken,hasActiveKey:!!view.activeKeyId,selected:chosen.keyId??null,
      selectionAvailable:chosen.available,authAvailable:cfg.available,viewBlocked:view.apiKeys.map(k=>k.routingBlockedReason??null),
      category:cat,timeToRetry:/分钟后|秒后|[0-9]{1,2}:[0-9]{2}/.test(output),expected}
    record('category-'+id,expected,cat)
    if(id==='cooldown')record('estimated-retry-time',true,row.timeToRetry)
    if(id==='same-provider-second')record('preferred-rotates','B',row.selected)
    if(id==='manual')record('manual-stays-blocked',null,row.selected)
    if(['clean','cooldown','manual','budget','balance','disabled','not-readable'].includes(id)){
      issueCalls=0
      // Only a counter is injected for the storage boundary. No lease is created or used.
      const decision=providers.issueProviderCredentialLease(sample,{}, {},'A')
      row.mockStoreCalls=issueCalls
      row.availableWhenRechecked=decision.available
      record('recheck-before-issue-'+id,id==='clean'?1:0,issueCalls)
    }
    rows.push(row)
  }
  console.log(JSON.stringify({scope:'Source functions and extracted engine formatter, simulated credential availability and storage counters only',rows,checks},null,2))
  if(checks.some(x=>!x.matched))process.exitCode=1
}
providerViews()

