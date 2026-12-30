'use strict'
// node --import tsx scripts/verify-r404-device-commit.cjs
// Real local account and connection stores; in-process identities, vault,
// endpoints and a one-shot fault before the final connection file is replaced.
const fs = require('node:fs')
const { syncBuiltinESMExports } = require('node:module')
const { join } = require('node:path')
const { randomUUID } = require('node:crypto')
const { accounts, fixture, auth, setAvailable, p, service, now, outcome, network } =
  require('./lib/r404-authorization-fixture.cjs')
const { create } = require('./lib/provider-routing-fixture.cjs')
const { login } = require('./lib/r404-device-login.cjs')
const home = process.env.CAOGEN_USER_DATA
const pool = join(home, 'provider-authorizations.json')
const file = join(home, 'providers.json')
const read = target => fs.existsSync(target) ? JSON.parse(fs.readFileSync(target,'utf8')) : []
function providers() {
  const document = read(file)
  return Array.isArray(document) ? document : document.entries
}
const rows = []
const list = () => p.listProviders().map(({id})=>id)
const view = id => accounts.listProviderAuthorizationAccountsFromStore(id, undefined, service)
const usual = () => fixture(create,{pair:true,activeToken:true})
const timer = setTimeout(() => {console.error('Login commit fixture stalled');process.exit(2)},300000)

function state() {
  // A staged membership change may advance the revision even after rollback.
  // The account document, real recipients, access, policies and stored secrets
  // must still match. Never print values, file paths, headers or credentials.
  const stable = ({connectionIdentity,...entry}) => ({...entry,generation:connectionIdentity?.generationId})
  const current = list().map(id=>{
    p.getProviderConnectionIdentity(id)
    return [stable(p.getProvider(id)),view(id).map(item=>[item.id,
      accounts.resolveProviderAuthorizationRefreshToken(id,item.id,service)]).sort()]
  })
  return JSON.stringify([current,providers().map(stable),read(pool)])
}

async function fault(run) {
  const raw = fs.renameSync
  let poolWrites = 0, injections = 0
  try {
    fs.renameSync = (from,to) => {
      if (to===file && poolWrites && !injections) {
        injections++
        throw Object.assign(Error('simulated connection write stopped before replacement'), {code:'EIO',syscall:'rename'})
      }
      const value = raw(from,to)
      if (to===pool) poolWrites++
      return value
    }
    syncBuiltinESMExports()
    const result = await outcome(run())
    return {result,injections,poolWrites}
  } finally { fs.renameSync=raw;syncBuiltinESMExports() }
}

function verify(client, result, storage, check) {
  check(client.bound(result),'not bound')
  const id = result.provider.id, account = client.remote.principal
  check(view(id).find(item=>item.id===account)?.credentialStorage===storage,'credential mode')
  check(read(pool).filter(item=>item.providerId===id && item.id===account).length===1,'account file')
  check(providers().filter(item=>item.id===id && item.authorization?.accountId===account &&
    item.authorization.status==='authorized').length===1,'connection file')
  check(p.getProviderConnectionIdentity(id).revision>0,'revision')
}

async function run(storage, name, operation) {
  const before = new Set(list())
  const row = {name:storage+'/'+name,issues:[]}
  const check = (ok,label) => {if(!ok)row.issues.push(label)}
  try { await operation(check,row) }
  catch { row.issues.push('capture error') }
  finally {
    for(const id of list()) if(!before.has(id)){
      auth.removeProviderAuthorizations(id)
      p.deleteProvider(id)
    }
  }
  rows.push(row)
}

async function publication(storage, subject, fail) {
  await run(storage,(fail?'refused':'accepted')+'/'+subject,async (check,row)=>{
    const c = ['same','new account'].includes(subject) ? usual() : undefined
    const id = c?.id ?? (subject==='quick'?undefined:create({token:undefined}).id)
    const principal = subject==='same'?c.a:randomUUID()
    const client = login(id,{principal})
    const prior = state()
    const flow = await client.start()
    check(prior===state(),'pending changed state')
    if (fail) {
      const {result,injections,poolWrites}=await fault(()=>client.poll(flow))
      row.injections=injections
      row.poolWrites=poolWrites
      check(injections===1 && poolWrites>=1 && !result.ok,'failure not injected')
      check(client.remote.calls.join()==='metadata,device,token,models','repeated transport')
      check(prior===state(),'partial login')
      if (c) check(c.stored()===c.initial && c.stored(c.b)===c.other,'original credential replaced')
      check(!(await outcome(client.poll(flow,now+10000))).ok && client.remote.calls.length===4,'retry without start')
      const again=login(id,{principal})
      verify(again,await again.poll(await again.start()),storage,check)
    } else verify(client,await client.poll(flow),storage,check)
    check(list().length===1 && providers().length===1,'duplicate connection')
    check(read(pool).length===(c ? subject==='same'?2:3 : 1),'membership')
    if(c) check(c.stored(c.b)===c.other && (subject==='same'||c.stored()===c.initial),'other credential changed')
  })
}

async function boundaries(storage) {
  await run(storage,'disabled target',async check=>{
    const c=usual()
    c.disable()
    const before=state(), client=login(c.id,{principal:c.a})
    const answer=await outcome(client.poll(await client.start()))
    check(!answer.ok && client.remote.calls.join()==='metadata,device,token' && state()===before,'disabled account')
  })
  await run(storage,'unrelated disabled',async check=>{
    const c=usual()
    c.disable(c.b)
    const client=login(c.id,{principal:c.a})
    verify(client,await client.poll(await client.start()),storage,check)
    check(view(c.id).find(it=>it.id===c.b)?.policy.enabled===false && c.stored(c.b)===c.other,'disabled account changed')
  })
  await run(storage,'unrelated connection',async check=>{
    const a=usual(),b=usual()
    const client=login(a.id,{principal:a.a})
    const flow=await client.start()
    b.replace()
    const before=b.stored()
    verify(client,await client.poll(flow),storage,check)
    check(b.stored()===before && b.active()===b.a,'other connection changed')
  })
  for(const kind of ['other provider','other mode','removed','replaced']) await run(storage,kind,async check=>{
    const a=usual(), b=usual()
    const client=login(a.id,{principal:a.a})
    const flow=await client.start()
    const {fetch,calls}=client.remote
    if(kind==='other provider'||kind==='other mode'){
      const wrong=await outcome(kind==='other provider'?auth.pollProviderAuthorization(b.id,flow.flowId,fetch,now):
        auth.pollQuickProviderAuthorization(flow.flowId,fetch,now))
      check(!wrong.ok && calls.length===2,'wrong owner')
      verify(client,await client.poll(flow),storage,check)
    } else {
      if(kind==='removed')auth.removeProviderAuthorizations(a.id)
      else {
        const next=login(a.id,{principal:a.a})
        verify(next,await next.poll(await next.start()),storage,check)
      }
      const prior=state()
      check(!(await outcome(client.poll(flow))).ok && calls.length===2 && state()===prior,'consumed obsolete code')
    }
    check(b.stored()===b.initial && b.active()===b.a,'unrelated provider')
  })
}

async function main() {
  for (const storage of ['encrypted','session']) {
    setAvailable(storage==='encrypted')
    for (const fail of [false,true]) for (const subject of ['new','same','new account','quick']) {
      await publication(storage,subject,fail)
    }
    await boundaries(storage)
  }
  const failures=rows.filter(row=>row.issues.length)
  const injected=rows.reduce((n,row)=>n+(row.injections??0),0)
  const summary={checks:rows.length,passed:rows.length-failures.length,injected,network:network(),failures}
  console.log(JSON.stringify(summary))
  if (failures.length || rows.length!==30 || new Set(rows.map(row=>row.name)).size!==30 || injected!==8 || network())process.exitCode=1
}
main().catch(()=>{console.error('Device commit fixture aborted');process.exitCode=2}).finally(()=>clearTimeout(timer))
