// Run from the EastGenesis root with Node 24. Uses real source and synthetic IPC.
// The original 11 scenarios come from the startup experiment of 2026-12-24.
// No comparison patch, Electron instance, real credentials or external effects.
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
function keyRouting() {
  const {selectProviderKey} = loadFile('src/main/providerKeyRouting.ts')
  const start = 100000000, key = { id:'A',sessionOnly:true,lastFailureAt:start }
  const other = { id:'B',sessionOnly:true }
  for (const [id,keys,offset,mode,expected,options] of [
    ['before',[key],299999,'preferred','失败冷却中'],
    ['at',[key],300000,'preferred','A'],
    ['after',[key],300001,'preferred','A'],
    ['manual',[key,other],1,'manual','失败冷却中'],
    ['automatic',[key,other],1,'automatic','B'],
    ['preferred',[key,other],1,'preferred','B'],
    ['no-key',[{id:'A'}],1,'automatic','缺少凭据'],
    ['unavailable',[key],1,'preferred','凭据当前不可解密',{available:()=>false}],
    ['disabled',[{...key,disabled:true}],1,'preferred','已禁用'],
    ['budget',[{...key,policy:{monthlyBudgetUsd:5}}],300001,'preferred','已达到月度预算',
      {metrics:new Map([['A',{monthlySpendUsd:5}]])}],
    ['balance',[{...key,policy:{minimumBalanceUsd:5}}],300001,'preferred','余额低于保留底线',
      {metrics:new Map([['A',{balanceRemainingUsd:4}]])}]
  ]) {
    const actual = selectProviderKey(keys,{activeKeyId:'A',routingMode:mode,now:start+offset,...options})
    record('key-'+id,expected,actual.key?.id ?? actual.blocked.get('A') ?? null,{offsetMs:offset,mode})
  }
}
function providerViews() {
  const routing = loadFile('src/main/providerKeyRouting.ts')
  const records = loadFile('src/main/provider/providerKeyRecords.ts',{'../providerKeyRouting':routing})
  const fake = {safeValue:''}
  const providers = loadFile('src/main/providers.ts',{
    './providerKeyRouting':routing, './provider/providerKeyRecords':records,
    './provider/providerStoreRepository':{ProviderStoreRepository:class {}},
    './provider/providerConnectionStore':{providerConnectionStore:()=>({})},
    './provider/providerCredentialMetrics':{providerCredentialMetrics:()=>new Map()},
    './providerCredentialRuntime':{inspectProviderCredential:()=>({storage:'session',available:true})},
    './providerCredentialBroker':{inspectProviderBaseUrl:()=>fake,inspectProviderCustomHeaders:()=>fake},
    './provider/providerCredentialHeaders':{resolvedProviderCredentialHeaderNames:()=>[]},
    './provider/providerEngine':{resolveProviderEngine:()=> 'openai'}
  })
  const key = {id:'A',label:'synthetic',encryptedToken:'',sessionOnly:true,createdAt:1}
  const base = {id:'synthetic',name:'fixture',activeKeyId:'A',authMode:'api-key',apiKeys:[key]}
  for (const [id,change,expected] of [
    ['normal',{},[true,true,true,true,false]],
    ['cooldown',{apiKeys:[{...key,lastFailureAt:Date.now()}]},[true,true,false,false,false]],
    ['migration',{credentialMigrationRequired:true},[false,false,false,false,true]],
    ['disabled',{apiKeys:[{...key,disabled:true}]},[false,false,false,false,false]],
    ['empty',{apiKeys:[]},[false,false,false,false,false]],
    ['no-auth',{authMode:'none',apiKeys:[]},[false,true,false,true,false]]
  ]) {
    const p = {...base,...change}
    const v = providers.toView(p)
    const decision = providers.selectProviderCredential(p)
    const observed = [v.hasToken,v.ready,!!v.activeKeyId,decision.available,v.credentialMigrationRequired]
    record('view-'+id,expected,observed,{
      fields:['hasToken','ready','hasActiveKey','selectionAvailable','migrationRequired'],
      providerHasToken:providers.providerHasToken(p),blocked:v.apiKeys[0]?.routingBlockedReason
    })
  }
}
keyRouting(); providerViews(); console.log(JSON.stringify({passed:checks.filter(x=>x.matched).length,checks},null,2)); if(checks.length!==17 || checks.some(x=>!x.matched))process.exitCode=1
