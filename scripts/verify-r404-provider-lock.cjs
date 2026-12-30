'use strict'
// node --import tsx scripts/verify-r404-provider-lock.cjs
// Real isolation directories and two short-lived Node children. Never use a
// host application profile. Only synchronous operations under this test tree
// are subject to the simulated sharing violations.
const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { syncBuiltinESMExports } = require('node:module')
const assert = require('node:assert/strict')
const base = path.resolve(__dirname, '../tmp/r404')
const { withProviderStoreMutationLock: lock, providerStoreMutationLockPaths: paths } =
  require('../src/main/provider/providerStoreMutationLock.ts')
let network = 0
const deny = () => { network++; throw Error('Network is disabled in this fixture') }
require('node:net').Socket.prototype.connect = require('node:net').Server.prototype.listen = global.fetch = deny
fs.mkdirSync(base, { recursive: true })
const [mode, directory] = process.argv.slice(2)
if (mode) {
  assert(['held','abandon'].includes(mode))
  assert.match(directory, /^provider-lock-[a-zA-Z0-9]{6}$/)
  const work = path.join(base, directory)
  assert.equal(fs.realpathSync(work), work)
  assert.equal(fs.readFileSync(path.join(work, 'fixture'), 'utf8'), String(process.ppid))
  const root = path.join(work, mode)
  assert.equal(fs.realpathSync(root), root)
  if (mode === 'held') {
    assert.throws(() => lock(root, () => { throw Error('child entered') }), { code: 'LOCK_HELD' })
  } else lock(root, () => { process.exit(0) })
  process.exit(0)
}
const home = fs.mkdtempSync(path.join(base, 'provider-lock-'))
assert.equal(fs.realpathSync(home), home)
fs.writeFileSync(path.join(home, 'fixture'), String(process.pid), {flag:'wx'})
const results = []
const win = Object.getOwnPropertyDescriptor(process, 'platform')
const platform = process.platform
const ownerAt = root => fs.readFileSync(paths(root).ownerFile)
const empty = root => !fs.existsSync(paths(root).lockDirectory) &&
  !fs.readdirSync(root).some(name=>name.includes('.candidate-') || name.includes('.released-'))
function probe(name, test) {
  const root = path.join(home,name)
  fs.mkdirSync(root, {mode:0o700})
  const stats = {name, callbacks:0, attempts:0}
  const check = (ok, label) => { if (!ok && !stats.failed) stats.failed = label }
  try { test(root, stats, check) }
  catch (error) { stats.failed = 'fixture exception'; stats.code = String(error.code ?? error.name).slice(0,36) }
  results.push(stats)
}
function child(root, scenario) {
  const env = {}
  for (const key of ['SystemRoot','WINDIR','ComSpec','PATH','PATHEXT','GOMAXPROCS']) if(process.env[key])env[key]=process.env[key]
  for (const key of ['TEMP','TMP','TMPDIR','APPDATA','LOCALAPPDATA','HOME','USERPROFILE']) env[key]=home
  const result = spawnSync(process.execPath, ['--import','tsx',__filename,scenario,path.basename(home)],
    { cwd:path.resolve(__dirname,'..'), env, timeout:60000, windowsHide:true,encoding:'utf8' })
  assert.equal(result.status,0)
}

const capture = fn => { try { fn() } catch (error) { return error } }
let other
probe('nested', (root,s,check) => {
  const value = lock(root, () => {
    s.callbacks++
    other = ownerAt(root)
    return lock(root, () => {
      s.callbacks++
      check(ownerAt(root).equals(other),'nested owner')
      return 31
    })
  })
  check(value===31 && s.callbacks===2 && empty(root),'reentrant')
})
probe('held', (root,s,check) => {
  lock(root, () => {
    s.callbacks++
    const owner = ownerAt(root)
    child(root,'held')
    check(ownerAt(root).equals(owner),'stolen')
  })
  check(empty(root) && s.callbacks===1,'cleanup')
})
probe('abandon', (root,s,check) => {
  child(root,'abandon')
  const prior = ownerAt(root)
  lock(root, () => { s.callbacks++;check(!ownerAt(root).equals(prior),'old owner') })
  check(empty(root) && s.callbacks===1,'dead recovery')
})
probe('invalid', (root,s,check) => {
  fs.mkdirSync(paths(root).lockDirectory,{mode:0o700})
  fs.writeFileSync(paths(root).ownerFile,'invalid',{mode:0o600,flag:'wx'})
  const error = capture(()=>lock(root,()=>s.callbacks++))
  check(error?.code==='LOCK_CORRUPT' && !s.callbacks && ownerAt(root).toString()==='invalid','invalid owner accepted')
})
probe('callback', (root,s,check) => {
  const expected = Error('business error')
  const error = capture(()=>lock(root,()=>{s.callbacks++;throw expected}))
  check(error===expected && s.callbacks===1 && empty(root),'callback error lost')
})

function fault(stage, code, count, variant = '') {
  probe([stage,code,count,variant].filter(Boolean).join('-'),(root,s,check)=>{
    const f = paths(root)
    const previous = {renameSync:fs.renameSync,openSync:fs.openSync}
    function intercept(name) {
      if (name!==stage) return
      s.attempts++
      if (s.attempts > count) return
      if (variant==='replace') {
        if (stage==='acquire') fs.mkdirSync(f.lockDirectory,{mode:0o700})
        fs.writeFileSync(f.ownerFile,other,{mode:0o600})
      }
      throw Object.assign(Error('synthetic sharing failure'), {
        code, syscall: stage==='read'||stage==='candidate'?'open':'rename'
      })
    }
    const callbackError = Error('business error')
    let error
    const began = performance.now()
    try {
      if (platform!=='win32') Object.defineProperty(process,'platform',{value:'win32',configurable:true})
      fs.renameSync = (from,to) => {
        if (to===f.lockDirectory) intercept('acquire')
        if (from===f.lockDirectory && to.startsWith(f.lockDirectory+'.released-')) intercept('release')
        return previous.renameSync(from,to)
      }
      fs.openSync = (file,...args) => {
        if (typeof file==='string' && file.startsWith(f.lockDirectory+'.candidate-') && path.basename(file)==='owner.json') intercept('candidate')
        if (file===f.ownerFile) intercept('read')
        return previous.openSync(file,...args)
      }
      syncBuiltinESMExports()
      error = capture(()=>lock(root,()=>{
        s.callbacks++
        if (variant==='throws') throw callbackError
      }))
    } finally {
      Object.assign(fs,previous)
      syncBuiltinESMExports()
      if (platform!=='win32') Object.defineProperty(process,'platform',win)
    }
    s.elapsedMs = Math.round(performance.now()-began)
    s.code = error?.code ?? error?.name ?? null
    check(s.attempts>0 && s.attempts<=5,'fault hook or retry bound')
    const after = stage==='release'||stage==='read'
    if (variant==='replace') {
      check(error && s.callbacks===Number(after) && s.attempts===1,'owner changed')
      check(ownerAt(root).equals(other),'different owner removed')
      const again = capture(()=>lock(root,()=>s.callbacks++))
      check(again?.code==='LOCK_HELD' && ownerAt(root).equals(other) && s.callbacks===Number(after),'other owner reclaimed')
      return
    }
    if (code==='EIO') {
      check(error?.code==='LOCK_IO' && !s.callbacks && s.attempts===1 && empty(root),'unexpected retry')
      return
    }
    if (count===3) {
      check((variant==='throws'?error===callbackError:!error) && s.callbacks===1 && s.attempts===4 && empty(root),'temporary failure')
      return
    }
    check(s.callbacks===Number(after),'callback count')
    if (variant==='throws') {
      check(error instanceof AggregateError && error.errors[0]===callbackError && error.errors[1]?.code==='LOCK_IO','two causes')
    } else check(error?.code==='LOCK_IO','persistent failure classification')
    let later=0
    const follow = capture(()=>lock(root,()=>later++))
    s.next=follow?.code ?? null
    check(!follow && later===1 && s.callbacks===Number(after) && empty(root),'blocked after recovery')
  })
}
for (const stage of ['candidate','acquire','read','release']) {
  for (const code of ['EPERM','EACCES','EBUSY']) for (const count of [3,99]) fault(stage,code,count)
}
for (const stage of ['acquire','release']) fault(stage,'EPERM',1,'replace')
for (const count of [3,99]) fault('release','EACCES',count,'throws')
fault('acquire','EIO',1)
const failed = results.filter(r=>r.failed)
fs.writeFileSync(path.join(home,'report.json'), JSON.stringify(results,null,2)+'\n',{flag:'wx'})
console.log(JSON.stringify({suite:'r404-provider-lock',directory:path.basename(home),platform,total:results.length,
  passed:results.length-failed.length,failed,children:2,network}))
if (network || failed.length || results.length!==34 || new Set(results.map(r=>r.name)).size!==34)process.exitCode=1
