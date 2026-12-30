'use strict'
// node --import tsx scripts/verify-r404-device-recovery.cjs
// Exercise the recovery reader and both durable-file publication guards.
// Every input comes from an isolated synthetic interrupted device login.
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { syncBuiltinESMExports } = require('node:module')
const { spawnSync } = require('node:child_process')
const { tmpdir } = require('node:os')

const poolName = 'provider-authorizations.json'
const fileName = 'providers.json'
const read = file => JSON.parse(fs.readFileSync(file,'utf8'))
const save = (file, body) => fs.writeFileSync(file,JSON.stringify(body), {mode:0o600})
function different(provider) {
  const next = structuredClone(provider)
  next.entries[0].name = 'independent-' + randomUUID()
  return next
}
function processIn(root, file, args, status) {
  const env = {TEMP:root,TMP:root,TMPDIR:root,HOME:root,USERPROFILE:root,APPDATA:root,LOCALAPPDATA:root,
    NODE_ENV:'test',GOMAXPROCS:'2'}
  for (const key of ['SystemRoot','WINDIR','ComSpec','PATHEXT','PATH','SystemDrive']) {
    if (process.env[key]) env[key] = process.env[key]
  }
  const run = spawnSync(process.execPath,['--import','tsx',file,...args],
    {windowsHide:true,timeout:90000,env, encoding:'utf8'})
  if (run.error || run.signal || run.status !== status) throw Error('Fixture process did not complete')
  return JSON.parse(run.stdout)
}
function snapshot(stage) {
  const root = fs.mkdtempSync(path.join(tmpdir(),'eg-device-cut-'))
  const nonce = randomUUID()
  save(path.join(root,'run.json'), {nonce})
  const writer = processIn(root,require.resolve('./verify-r404-device-cut.cjs'),['write',stage,'same',nonce],23)
  assert.ok(writer.hit && writer.calls === 4 && writer.network === 0)
  const pending = read(path.join(root,'app',poolName))
  const provider = read(path.join(root,'app',fileName))
  assert.ok(pending.format === 'caogen.device-login.v1' && pending.previous &&
    pending.accounts.length === 2 && pending.accounts[pending.index].id === pending.previous.id)
  const expected = structuredClone(pending.accounts)
  if (stage === 'after-pool') expected[pending.index] = pending.previous
  return {provider,pending,expected}
}

// Inject a change during fsync of the temporary file, after its bytes are
// written and before the product's last pre-publication check.
function instrument(target, afterSync, onRename = (publish) => publish()) {
  const {openSync,fsyncSync,renameSync} = fs
  let fd, synced = 0, attempts = 0
  fs.openSync = (file,...args) => {
    const result = openSync(file,...args)
    if (typeof file === 'string' && path.dirname(file) === path.dirname(target) &&
        path.basename(file).startsWith('.'+path.basename(target)+'.') && file.endsWith('.tmp')) fd=result
    return result
  }
  fs.fsyncSync = handle => {
    fsyncSync(handle)
    if (handle === fd) {fd=undefined; synced++; afterSync()}
  }
  fs.renameSync = (from,to) => {
    if (to !== target) return renameSync(from,to)
    attempts++
    return onRename(()=>renameSync(from,to))
  }
  syncBuiltinESMExports()
  return {
    counts:()=>({synced,attempts}),
    stop:()=>{Object.assign(fs,{openSync,fsyncSync,renameSync});syncBuiltinESMExports()}
  }
}

function probe(source, kind, alternate) {
  const {readAuthorizationPoolDocument: restore} = require('../src/main/provider/providerAuthorizationPoolIdentity.ts')
  const root = fs.mkdtempSync(path.join(tmpdir(),'eg-device-recover-'))
  const pool = path.join(root,poolName), file = path.join(root,fileName)
  const {provider,pending,expected} = structuredClone(source)
  const other = different(provider)
  save(pool, pending)
  save(file, provider)
  const recover = () => restore(root)
  if (kind === 'settle') {
    assert.deepEqual(recover(),expected)
    assert.deepEqual(recover(),expected)
  } else if (kind === 'refused-twice' || kind === 'ack-lost') {
    const lost = kind === 'ack-lost'
    const monitor=instrument(pool,()=>{},publish=>{
      if (lost) publish()
      throw Object.assign(Error('Synthetic settlement failure'),{code:'EIO',syscall:'rename'})
    })
    try {
      for (let i=0;i<(lost?1:2);i++) {
        assert.throws(recover)
        assert.deepEqual(read(pool),lost?expected:pending)
      }
      assert.equal(monitor.counts().attempts,lost?1:2)
    } finally {monitor.stop()}
    assert.deepEqual(recover(),expected)
  } else {
    let retained=pending, connection=provider
    if (kind==='damaged-account') {
      retained={...pending,accounts:pending.accounts.slice(1)}
      save(pool,retained)
    }
    if (kind==='incomplete') {
      retained={...pending,after:undefined}
      save(pool,retained)
      retained=read(pool)
    }
    if (kind==='future-format') {
      retained={...pending,format:'unknown-future-format'}
      save(pool,retained)
    }
    if (kind==='foreign-receipt') {
      retained=alternate.pending
      save(pool,retained)
    }
    if (kind==='different-store') {connection=other;save(file,connection)}
    const race=kind.startsWith('during-')
    const monitor=instrument(pool,()=>{
      if (kind==='during-provider') {connection=other;save(file,connection)}
      if (kind==='during-pool') {retained=alternate.pending;save(pool,retained)}
    })
    try {
      assert.throws(recover)
      assert.deepEqual(monitor.counts(),{synced:Number(race),attempts:0})
      assert.deepEqual(read(pool),retained)
      assert.deepEqual(read(file),connection)
    } finally {monitor.stop()}
    save(file,provider)
    save(pool,pending)
    assert.deepEqual(recover(),expected)
  }
  assert.deepEqual(read(pool),expected)
  assert.deepEqual(read(file),provider)
}

async function writer(kind) {
  const {fixture,outcome,network}=require('./lib/r404-authorization-fixture.cjs')
  const {create}=require('./lib/provider-routing-fixture.cjs')
  const {login}=require('./lib/r404-device-login.cjs')
  const home=process.env.CAOGEN_USER_DATA
  const pool = path.join(home,poolName), file=path.join(home,fileName)
  const c=fixture(create,{pair:true,activeToken:true})
  const client=login(c.id,{principal:c.a})
  const flow=await client.start()
  const original=read(file)
  const expected=kind==='provider'?different(original):original
  let retained
  const monitor=instrument(file,()=>{
    const pending=read(pool)
    assert.equal(pending.format,'caogen.device-login.v1')
    retained=kind==='pool'?{...pending,checksum:'changed'}:pending
    if(kind==='provider') save(file,expected)
    else save(pool,retained)
  })
  let result
  try {result=await outcome(client.poll(flow))} finally {monitor.stop()}
  const {synced,attempts}=monitor.counts()
  const preserved=JSON.stringify(read(pool))===JSON.stringify(retained) &&
    JSON.stringify(read(file))===JSON.stringify(expected)
  console.log(JSON.stringify({synced,attempts,refused:!result.ok,preserved,network:network(),calls:client.remote.calls.length}))
}

function main() {
  const rows=[]
  const cases=['settle','refused-twice','ack-lost','damaged-account','incomplete','future-format',
    'foreign-receipt','different-store','during-provider','during-pool']
  const sources=['after-pool','after-bind'].map(snapshot)
  for (const [index,source] of sources.entries()) for (const kind of cases) {
    const row={name:(index?'committed/':'uncommitted/')+kind}
    try {probe(source,kind,sources[1-index]);row.ok=true} catch {row.ok=false}
    rows.push(row)
  }
  for (const kind of ['provider','pool']) {
    const root=fs.mkdtempSync(path.join(tmpdir(),'eg-device-guard-'))
    const result=processIn(root,__filename,[kind],0)
    rows.push({name:'publish/'+kind,...result,ok:result.synced===1 && result.attempts===0 &&
      result.refused && result.preserved && result.calls===4 && result.network===0})
  }
  const failed=rows.filter(item=>!item.ok).map(item=>item.name)
  console.log(JSON.stringify({suite:'r404-device-recovery',passed:rows.length-failed.length,total:rows.length,failed,rows}))
  if(failed.length||rows.length!==22||new Set(rows.map(item=>item.name)).size!==22)process.exitCode=1
}
async function run() {
  if (!process.argv[2]) return main()
  assert.ok(['pool','provider'].includes(process.argv[2]))
  return writer(process.argv[2])
}
run().catch(()=>{console.error('Device recovery fixture did not complete');process.exitCode=2})
