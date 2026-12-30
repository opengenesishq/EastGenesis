'use strict'
// In-memory provider transport. Credentials and principals are random per run.
// Never bind a socket, fetch real metadata, emit secrets or read user profiles.
const { randomUUID } = require('node:crypto')
const { providers: p, setAvailable } = require('./provider-routing-fixture.cjs')
delete process.env.OPENAI_API_KEY
delete process.env.OPENAI_BASE_URL
let network = 0
const deny = ()=>{ network++; throw Error('Network forbidden') }
require('node:net').Socket.prototype.connect = require('node:net').Server.prototype.listen = global.fetch = deny
const auth = require('../../src/main/provider/providerAuthorizationService.ts')
const accounts = require('../../src/main/provider/providerAuthorizationStore.ts')
const routing = require('../../src/main/provider/providerAuthorizationAccountService.ts')
const { redeemProviderCredentialLease: redeem } = require('../../src/main/providerCredentialRuntime.ts')
const service = 'xai-oauth'
const now = Date.now()
const authorization = accountId => ({
  method:'device-code', schemaVersion:1, provider:service, status:'authorized', accountId,
  accountLabel:'Local authorization', accountRoutingMode:'manual', expiresAt:now+3600000
})
function put(id, accountId, value=randomUUID(), at=now) {
  accounts.storeProviderAuthorizationAccount({
    id:accountId, providerId:id, label:'Synthetic record', service, refreshToken:value, authenticatedAt:at
  })
  return value
}
function fixture(create, {pair=false, activeToken=false, input={}}={}) {
  const a=randomUUID(), b=randomUUID()
  const {id}=create({name:'Fixture '+randomUUID(), token:activeToken?randomUUID():undefined,
    authorization:authorization(a), ...input})
  const initial=put(id,a), other=pair?put(id,b):undefined
  const get=()=>p.getProvider(id)
  const list=()=>accounts.listProviderAuthorizationAccountsFromStore(id,get()?.authorization?.accountId,service)
  return {
    a,b,id,initial,other,get,list,active:()=>get()?.authorization?.accountId,
    present:(principal=a)=>list().some(row=>row.id===principal),
    stored:(principal=a)=>accounts.resolveProviderAuthorizationRefreshToken(id,principal,service),
    replace:(principal=a)=>put(id,principal), bindState:(principal=b)=>p.updateProvider(id,{authorization:authorization(principal)}),
    revoke:(principal=a)=>auth.revokeProviderAuthorization(id,principal),
    disable:(principal=a)=>accounts.updateStoredProviderAuthorizationAccountPolicy(id,principal,service,{enabled:false}),
    async issue(api,principal=a,at=now) {
      const scope={providerId:id,projectId:randomUUID(),sessionId:randomUUID(),operationId:randomUUID()}
      const request=await auth.issueProviderAuthorizationAccountLease(get(),principal,scope,api.fetch,at)
      return ()=>redeem(request.lease,scope).token
    }
  }
}
function api(principal, {pause, refused=false, quota=401}={}) {
  const reached=Promise.withResolvers(), resume=Promise.withResolvers()
  const claims=Buffer.from(JSON.stringify({sub:principal})).toString('base64url')
  const token='test.'+claims+'.'+randomUUID(), replacement=randomUUID()
  const calls=[]
  const fetch=async url=>{
    const parsed=new URL(url)
    const stage=parsed.pathname.includes('well-known')?'metadata':parsed.pathname==='/token'?'token'
      :parsed.pathname.endsWith('/models')?'models':'quota'
    calls.push(stage)
    if(stage===pause){reached.resolve();await resume.promise}
    switch(stage){
      case 'metadata':return Response.json({issuer:parsed.origin, token_endpoint:parsed.origin+'/token', device_authorization_endpoint:parsed.origin+'/device'})
      case 'token':return refused?Response.json({error:'invalid_grant'},{status:401})
        :Response.json({access_token:token,refresh_token:replacement,expires_in:3600})
      case 'models':return Response.json({data:[{id:'gpt-4o'}]})
      default:return new Response(null,{status:quota})
    }
  }
  return {calls,fetch,reached:reached.promise,resume:resume.resolve,token,replacement}
}
const outcome=async op=>{try{return {ok:true,value:await op}}catch{return {ok:false}}}
async function interleave(api, operation, change) {
  const result=outcome(operation())
  try {
    const ready=await Promise.race([api.reached.then(()=>true),result.then(()=>false)])
    if(!ready)throw Error('Operation did not reach selected stage')
    await change()
  } finally {api.resume()}
  return result
}
module.exports={p,auth,accounts,routing,setAvailable,service,now,api,fixture,outcome,interleave,network:()=>network}
