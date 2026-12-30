'use strict'
// node scripts/verify-r404-device-cut.cjs
// One writer and a separate reader per case. Only the parent can allocate
// profiles. Each intentional hard exit happens inside the writer, while the
// real product lock is still held. No device, OS vault, UI or network is used.
const fs = require('node:fs')
const path = require('node:path')
const { tmpdir } = require('node:os')
const { randomUUID } = require('node:crypto')
const { spawnSync } = require('node:child_process')
const { syncBuiltinESMExports } = require('node:module')
const stages = ['before-pool', 'after-pool', 'after-bind', 'lost-ack', 'rollback-blocked']
const subjects = ['new', 'same', 'additional', 'quick']
const interrupted = 23
const encode = value => JSON.stringify(value) + '\n'
const report = value => fs.writeSync(1, encode(value))
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'))
function check(ok) { if (!ok) throw Error('Fixture invariant failed') }

function laboratory(role, nonce) {
  const root = tmpdir()
  check(/^eg-device-cut-[A-Za-z0-9]{6}$/.test(path.basename(root)) &&
    nonce && read(path.join(root, 'run.json')).nonce === nonce && !fs.lstatSync(root).isSymbolicLink())
  const home = path.join(root, 'app')
  if (role === 'write') fs.mkdirSync(home)
  check(fs.lstatSync(home).isDirectory() && !fs.lstatSync(home).isSymbolicLink())
  process.env.CAOGEN_USER_DATA = home
  // Only random handles carry over between processes. The fixture never
  // serializes a token. Returned values can only test handle identity.
  const handles = new Map()
  const protectedStorage = {
    isEncryptionAvailable: () => true, getSelectedStorageBackend: () => 'fixture',
    encryptString(value) {
      const handle = randomUUID()
      handles.set(value, handle)
      return Buffer.from(handle)
    },
    decryptString(data) { return data.toString() }
  }
  const Module = require('node:module'), original = Module._load
  Module._load = function (id, ...args) {
    if (id === 'electron') return {app: {getPath: () => home, isPackaged:false, getAppPath: () => process.cwd()}}
    if (id.endsWith('/protected-storage-runtime')) return {protectedStorage}
    if (id === './provider-routing-fixture.cjs' && args[0]?.filename === require.resolve('./lib/r404-authorization-fixture.cjs')) {
      return {providers: require('../src/main/providers.ts')}
    }
    return original.call(this, id, ...args)
  }
  const fixture = require('./lib/r404-authorization-fixture.cjs')
  const {login} = require('./lib/r404-device-login.cjs')
  return {...fixture, login, home, handles, control:path.join(root, 'control.json')}
}

async function writeCase(stage, subject, lab) {
  const {control, home, handles, network, p, login, fixture, now, outcome} = lab
  const create = input => p.createProvider({
    name:'local', baseUrl:'http://127.0.0.1:1/v1', engine:'openai', models:['gpt-4o'], openaiProtocol:'chat', ...input
  })
  const c = ['same','additional'].includes(subject) ? fixture(create, {pair:true, activeToken:true}) : undefined
  const id = c?.id || (subject === 'quick' ? undefined : create({}).id)
  const principal = subject === 'same' ? c.a : randomUUID()
  const client = login(id, {principal})
  const flow = await client.start()
  const prior = c ? [[c.a, c.stored()], [c.b, c.stored(c.b)]] : []
  check(!c || (prior[0][1] === handles.get(c.initial) && prior[1][1] === handles.get(c.other)))
  const pool = path.join(home, 'provider-authorizations.json')
  const connection = path.join(home, 'providers.json')
  let pooled = 0, rejected = 0, hit = false
  const rename = fs.renameSync
  const fault = () => Object.assign(Error('Synthetic write failure'), {code:'EIO', syscall:'rename'})
  function cut() {
    check(client.remote.calls.join() === 'metadata,device,token,models' && network() === 0)
    report({stage, hit:true, calls:client.remote.calls.length, network:network()})
    process.exit(interrupted)
  }
  try {
    fs.renameSync = (from,to) => {
      if (to === pool && !pooled) {
        const expected = handles.get(client.remote.replacement)
        check(expected && !prior.some(([,handle]) => handle === expected))
        fs.writeFileSync(control, encode({id, prior, expected, principal}), {flag:'wx', mode:0o600})
        if (stage === 'before-pool') cut()
        rename(from,to)
        pooled++
        if (stage === 'after-pool') cut()
        return
      }
      if (pooled && to === connection && !hit) {
        hit = true
        if (stage === 'rollback-blocked') throw fault()
        rename(from,to)
        if (stage === 'after-bind') cut()
        if (stage === 'lost-ack') throw fault()
        return
      }
      if (to === pool && hit && stage === 'rollback-blocked') {
        rejected++
        throw fault()
      }
      return rename(from,to)
    }
    syncBuiltinESMExports()
    const answer = await outcome(client.poll(flow))
    const replay = await outcome(client.poll(flow, now + 10000))
    check(hit && pooled === 1 && !replay.ok && client.remote.calls.join() === 'metadata,device,token,models')
    check(!answer.ok || (stage === 'lost-ack' && answer.value?.status === 'authorized'))
    report({stage, hit, rejected, calls:client.remote.calls.length, network:network(), returned:answer.ok})
  } finally {
    fs.renameSync = rename
    syncBuiltinESMExports()
  }
}

function readCase(stage, lab) {
  const {p, control, network, accounts, service, home} = lab
  const {id, principal, expected, prior} = read(control)
  const committed = ['after-bind','lost-ack'].includes(stage)
  const expectedPool = new Map(prior)
  if (committed) expectedPool.set(principal, expected)
  const issues = []
  const verify = (ok, reason) => { if (!ok) issues.push(reason) }
  let providers
  try { providers = p.listProviders() }
  catch { issues.push('connections unreadable'); providers = [] }
  verify(providers.length === 1 || (!committed && !id && providers.length === 0), 'connections')
  const target = id || providers[0]?.id
  if (target) {
    try { verify(p.getProviderConnectionIdentity(target)?.revision > 0, 'identity') }
    catch { issues.push('connection blocked') }
    try {
      const bound = p.getProvider(target)?.authorization
      const active = committed ? principal : prior[0]?.[0]
      verify(bound?.accountId === active && (bound?.status === 'authorized') === !!active, 'active')
      const pool = accounts.listProviderAuthorizationAccountsFromStore(target, active, service)
      verify(pool.length === expectedPool.size && new Set(pool.map(item => item.id)).size === expectedPool.size, 'count')
      for (const row of pool) {
        verify(expectedPool.has(row.id), 'unexpected account')
        verify(!row.requiresReauth && accounts.resolveProviderAuthorizationRefreshToken(target, row.id, service) ===
          expectedPool.get(row.id), 'credential')
      }
    } catch { issues.push('accounts unreadable') }
  } else {
    const file = path.join(home, 'provider-authorizations.json')
    verify(!fs.existsSync(file) || !read(file).length, 'orphan account')
  }
  report({issues, network:network()})
}

function run() {
  const rows = []
  for (const stage of stages) for (const subject of subjects) {
    const root = fs.mkdtempSync(path.join(tmpdir(),'eg-device-cut-'))
    const nonce = randomUUID()
    fs.writeFileSync(path.join(root,'run.json'),encode({nonce}),{flag:'wx',mode:0o600})
    const env = {TEMP:root, TMP:root, TMPDIR:root, HOME:root, USERPROFILE:root, APPDATA:root, LOCALAPPDATA:root,
      NODE_ENV:'test', TSX_DISABLE_CACHE:'1', GOMAXPROCS:'2'}
    for (const key of ['SystemRoot','WINDIR','ComSpec','PATHEXT','PATH','SystemDrive']) {
      if (process.env[key]) env[key] = process.env[key]
    }
    function child(role, status) {
      const out = spawnSync(process.execPath,['--import','tsx',__filename, role, stage, subject, nonce],
        {env, windowsHide:true, encoding:'utf8',timeout:90000})
      check(!out.error && !out.signal && out.status === status)
      const result = JSON.parse(out.stdout)
      check(result.network === 0)
      return result
    }
    const row = {stage,subject,issues:[]}
    try {
      const writer = child('write', stage.startsWith('after-') || stage === 'before-pool' ? interrupted : 0)
      check(writer.hit === true && writer.calls === 4 && writer.stage === stage)
      row.hit = writer.hit
      row.calls = writer.calls
      if (writer.rejected !== undefined) Object.assign(row,{rejected:writer.rejected,returned:writer.returned})
      const reader = child('read',0)
      check(Array.isArray(reader.issues))
      row.issues = reader.issues
    } catch { row.issues = [row.hit ? 'reader fixture failed' : 'writer fixture failed'] }
    rows.push(row)
  }
  const failed = rows.filter(item=>item.issues.length)
  const result = {suite:'r404-device-cut', total:rows.length, passed:rows.length-failed.length,
    hits:rows.filter(item=>item.hit).length, calls:rows.reduce((n,item)=>n+(item.calls||0),0), failed, rows}
  report(result)
  if (failed.length || result.hits !== 20 || result.calls !== 80 ||
      new Set(rows.map(item => item.stage+' '+item.subject)).size !== 20) process.exitCode=1
}

async function main() {
  const [role,stage,subject,nonce] = process.argv.slice(2)
  if (!role) return run()
  check(['write','read'].includes(role) && stages.includes(stage) && subjects.includes(subject))
  const lab = laboratory(role,nonce)
  if (role === 'write') return writeCase(stage,subject,lab)
  return readCase(stage,lab)
}
main().catch(()=>{ console.error('Device restart fixture aborted'); process.exitCode=2 })
