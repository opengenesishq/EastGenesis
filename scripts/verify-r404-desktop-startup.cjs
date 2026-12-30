'use strict'
// Isolated transport replay. The tested IPC, ControlMap and Windows bridge are
// real. Every native process, pipe, clock, permission and owner is in memory.
// Optional --compare only reads the three pinned sources from the local Git DB.
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')
const { createHash } = require('node:crypto')

const root = path.resolve(__dirname, '..')
const base = '081feb2dac3db7683f1991fbfa6fd7d49c8db7e4'
const archive = 'handoff/eastgenesis-r4-20261230/desktop/r403'
const old = name => JSON.parse(fs.readFileSync(path.join(root, archive, name), 'utf8'))
const cold = old('cold-review.json')
const follow = old('repeat-review.json')
assert.equal(cold.status, 'failed')
assert.equal(cold.strictExit, 1)
assert.equal(cold.firstReadWithoutRefresh, 0)
assert.equal(cold.reopenedWithoutRefresh, 3)
assert.equal(cold.additionalSelections, 3)
assert.deepEqual(cold.runs.map(r => [r.first,r.reopen,r.pageFocusLosses,r.requests,r.sessions]),
  Array(3).fill([2,1,0,0,0]))
assert.equal(follow.initialColdHasCpuSamples, false)
assert.equal(follow.originalRepeat.noSelection, 1)
assert.equal(follow.alternateRepeat.firstReadWithoutRefresh, 3)
assert.equal(follow.causalImprovementEstablished, false)
assert.equal(follow.thirdReadObservedInFullPractice, null)
assert.deepEqual(follow.diagnostics.map(d => [d.firstPendingMs,d.closedSecondMs,d.selection.after]),
  [ [256,116,{focus:false,hidden:false,code:'cancelled'}], [260,390,{focus:false,hidden:false,code:'cancelled'}] ])

const flush = () => new Promise(resolve => setImmediate(resolve))
function clock() {
  let ms = 0, next = 0
  const jobs = new Map()
  const setTimeout = (callback, delay) => {
    jobs.set(++next,{callback, at: ms + delay})
    return next
  }
  const clearTimeout = id => jobs.delete(id)
  function pause(delay, value, { signal }) {
    return new Promise((resolve,reject) => {
      if (signal.aborted) return reject(new Error('aborted'))
      const id = setTimeout(() => {
        signal.removeEventListener('abort',abort)
        resolve(value)
      },delay)
      function abort() { clearTimeout(id); reject(new Error('aborted')) }
      signal.addEventListener('abort',abort,{once:true})
    })
  }
  async function advance(delta) {
    await flush()
    const end = ms + delta
    while (jobs.size) {
      const [id,job] = [...jobs].sort((a,b)=> a[1].at - b[1].at)[0]
      if (job.at > end) break
      jobs.delete(id)
      ms = job.at
      job.callback()
      await flush()
    }
    ms = end
  }
  return {now:()=>ms,advance,pause,setTimeout,clearTimeout,jobs}
}

function sources(ref) {
  const hashes = {}
  function compile(file) {
    const source = (ref ? require('node:child_process').execFileSync('git',['show',ref+':'+file],{
      cwd:root, windowsHide:true, encoding:'utf8',
      env:{...process.env,GIT_NO_LAZY_FETCH:'1',GIT_TERMINAL_PROMPT:'0'}
    }) : fs.readFileSync(path.join(root,file),'utf8')).replace(/\r\n/g,'\n')
    hashes[file] = createHash('sha256').update(source).digest('hex')
    return new vm.Script(ts.transpileModule(source,{compilerOptions:{
      module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022
    }}).outputText,{filename:file})
  }
  return {hashes,bridge:compile('src/main/desktop-assist/windows-bridge.ts'),
    follow:ref?undefined:compile('src/main/desktop-assist/follow.ts'),
    controls:compile('src/main/desktop-assist/controls.ts'),ipc:compile('src/main/ipc/desktop-assist-handlers.ts')}
}
function track(promise) {
  const state = {status:'pending'}
  promise.then(value => Object.assign(state,{status:'ok',value}),error => {
    state.status=error.code ?? 'rejected'
    state.rejected=true
  })
  return state
}
const native = {hwnd:5,pid:29,stamp:'D'.repeat(64),title:'fixture-title',app:'chrome'}
const view = {x:0,y:0,width:300,height:120,version:'A'.repeat(64),truncated:false,
  controls:[{x:2,y:3,width:40,height:18,key:'B'.repeat(64),scope:'C'.repeat(64),
    label:'fixture-control',role:'CheckBox',state:'Off',actions:['toggle']}]}

function fixture(test) {
  const time = clock()
  const workers = [], traces = []
  const f = {time,workers,traces,focused:true,visible:true,minimized:false,denied:false}
  const owner = f.owner = Object.assign(new EventEmitter(),{isDestroyed:()=>false})
  f.window = Object.assign(new EventEmitter(),{isVisible:()=>f.visible,isMinimized:()=>f.minimized,
    isFocused:()=>f.focused,isDestroyed:()=>false})
  const spawn = (_exe,args,options) => {
    // No program or worker source can execute. Only simulate its compilation
    // signal when the product actually requests one after Add-Type.
    assert.equal(options.windowsHide,true)
    const program = args.at(-1)
    const marker = program.indexOf("[Console]::WriteLine('uia-compiled')")
    if (marker !== -1) {
      assert(marker > program.indexOf('Add-Type -TypeDefinition'))
      assert(marker < program.indexOf('[EastGenesisAssist]::Run()'))
      assert(program.includes('[Console]::Out.Flush()'))
    }
    const child = Object.assign(new EventEmitter(),{compiled:false,ops:[],killed:0,exitCode:null})
    workers.push(child)
    child.kill = () => {child.killed++}
    child.stdin = Object.assign(new EventEmitter(),{
      destroy(){child.destroyed=true},
      write(line) {
        if (!child.source) {
          assert.equal(Buffer.from(line,'base64').toString('utf8'),'fixture only')
          child.source=true
          return true
        }
        const req=JSON.parse(line)
        child.ops.push({op:req.op,at:time.now(),compiled:child.compiled,
          same:!req.target || Object.keys(native).every(k=>req.target[k]===native[k])})
        if (child.failWrite) throw new Error('fixture-write')
        return true
      }
    })
    child.stderr = Object.assign(new EventEmitter(),{resume(){}})
    child.stdout = Object.assign(new EventEmitter(),{setEncoding(){return this}})
    child.start = (parts=['uia-com','piled\r\n']) => {
      child.compiled=true
      if (marker!==-1) for (const part of parts) child.stdout.emit('data',part)
    }
    const reply = json => {
      const line=JSON.stringify(json)+'\r\n'
      child.stdout.emit('data',line.slice(0,10))
      child.stdout.emit('data',line.slice(10))
    }
    child.reply = (result=view) => reply({ok:true,result})
    child.fail = (error='browser-pending') => reply({ok:false,error})
    return child
  }
  let nextId=0
  const common = {
    'node:crypto':{randomUUID:()=>'fixture-id-'+(++nextId)},
    '../../shared/types':{AUTO_MODEL:'fixture-only'},
    '../../shared/desktop-assist-types':{DESKTOP_PREVIEW_MS:120000},
    '../../shared/desktop-practice-handoff':{}
  }
  function load(code,mocks) {
    const exports={}
    code.runInNewContext({exports,require(name) {
      if (Object.hasOwn(mocks,name)) return mocks[name]
      if (Object.hasOwn(common,name)) return common[name]
      throw new Error('Unmocked import '+name)
    },process:{platform:'win32',env:{},pid:17},Buffer,
    performance:{now:time.now},Date:{now:()=>1800000000000+time.now()},
    setTimeout:time.setTimeout,clearTimeout:time.clearTimeout,AbortController})
    return exports
  }
  const bridge = load(test.bridge,{
    'node:child_process':{spawn},'node:path':path.win32,
    '../security/subprocess-environment':{buildMinimalSubprocessEnv:()=>({})},
    './windows-worker-source':{WINDOWS_WORKER_SOURCE:'fixture only'}
  })
  f.Bridge=bridge.WindowsAssistBridge
  const controls = load(test.controls,{
    '../../shared/desktop-control-projection':{},'./practice':{},'./windows-bridge':bridge
  })
  const handlers = load(test.ipc,{
    'node:timers/promises':{setTimeout:time.pause},
    'node:diagnostics_channel':{channel(name) {
      assert.equal(name,'eastgenesis.desktop-assist.chrome-preview')
      return {hasSubscribers:true,publish:t=>traces.push(JSON.parse(JSON.stringify(t)))}
    }},
    electron:{BrowserWindow:{fromWebContents:()=>f.window}},
    '../desktop-window-registry':{desktopWindowRole:()=> 'main'},
    '../settings':{getSettings:()=>({guiAutomationEnabled:true})},
    '../permission/tool-permission':{evaluateToolPermission(_,req) {
      f.original ??= req.desktopWindow
      return {kind:f.denied?'deny':'ask'}
    }},
    '../providers':{listProviders:()=>[]},'../provider/providerRuntimeTarget':{},'../sessionManager':{},
    '../desktop-assist/windows-bridge':bridge,'../desktop-assist/controls':controls,
    ...(test.follow?{'../desktop-assist/follow':load(test.follow,{})}:{}),
    '../desktop-assist/indicators':{DesktopIndicators:class{close(){}}},
    '../desktop-assist/offline-speech':{},'../desktop-assist/practice-audio':{},
    '../desktop-assist/practice':{},'../desktop-assist/checklist':{},
    '../../shared/desktop-practice-guide':{},'../desktop-assist/runtime':{},
    './workflow-ledger-handlers':{assertTrustedWorkflowLedgerSender(){}},'./unassigned-session':{}
  })
  f.ipc = (action,data)=>handlers.handleDesktopAssistIpc({sender:owner},action,data)
  f.revoke=handlers.revokeDesktopAccess
  f.list = async () => {
    const listed=track(f.ipc('list'))
    const worker=workers.at(-1)
    worker.start()
    worker.reply([native])
    await flush()
    assert.equal(listed.status,'ok')
    f.key=listed.value[0].key
    return worker
  }
  f.select = () => track(f.ipc('observe',f.key))
  f.prepare = async () => {
    const first=await f.list()
    f.read=f.select()
    first.fail()
    await time.advance(200)
    first.fail()
    await flush()
    assert.equal(workers.length,2)
    assert.equal(first.killed,1)
    return workers[1]
  }
  return f
}

async function exercise(ref) {
  const test=sources(ref),rows=[]
  async function check(name,body) {
    const f=fixture(test)
    const row={name}
    function expect(actual,expected) {
      row.actual=actual
      row.expected=expected
      row.passed=JSON.stringify(actual)===JSON.stringify(expected)
    }
    await body(f,expect)
    await flush()
    assert.notEqual(row.passed,undefined,name)
    for(const t of f.traces) {
      assert.deepEqual(Object.keys(t).sort(),['elapsedMs','initiallyFocused','outcome','reads','replacementStarted'])
      assert(t.reads.length<=3)
      for (const read of t.reads) assert.deepEqual(Object.keys(read).sort(),['atMs','durationMs','outcome'])
      assert(!JSON.stringify(t).includes('fixture-'))
    }
    for (const worker of f.workers) assert(worker.ops.every(op=>op.same))
    f.revoke()
    await flush()
    assert.equal(f.window.eventNames().length,0,name)
    assert.equal(f.time.jobs.size,0,name)
    for (const worker of f.workers) assert(worker.destroyed && worker.killed<=1,name)
    rows.push(row)
  }

  for (const d of follow.diagnostics) {
    await check('second read loses focus at +'+d.closedSecondMs+' ms',async(f,expect)=>{
      const worker=await f.list()
      const read=f.select()
      await f.time.advance(d.firstPendingMs)
      worker.fail()
      await f.time.advance(200+d.closedSecondMs)
      f.focused=false
      f.window.emit('blur')
      worker.reply()
      await flush()
      const t=f.traces[0]
      expect([read.status,t.outcome,t.replacementStarted,t.reads.map(r=>[r.durationMs,r.outcome])],
        ['cancelled','blur',false,[[d.firstPendingMs,'browser-pending'],[d.closedSecondMs,'cancelled']]])
    })
  }
  for (const delay of [20,500,650,1550]) {
    await check('worker compiles in '+delay+' ms',async(f,expect)=>{
      const next=await f.prepare()
      await f.time.advance(delay)
      next.start()
      await f.time.advance(Math.max(500-delay,0))
      next.reply()
      await flush()
      const ops=next.ops.map(r=>[r.op,r.at,r.compiled])
      expect([ops,f.read.status,f.read.value?.controls.length,f.traces[0]?.outcome],
        [[['observe',200+Math.max(delay,500),true]],'ok',1,'ready'])
    })
  }
  for(const reason of ['blur','hide','minimize','denied','target','timeout']) {
    await check('state before compilation / '+reason,async(f,expect)=>{
      const next=await f.prepare()
      await f.time.advance(reason==='timeout'?2300:600)
      if(reason==='blur')f.focused=false
      if(reason==='hide')f.visible=false
      if(reason==='minimize')f.minimized=true
      if(reason==='denied')f.denied=true
      if(reason==='target')f.original.pid++
      next.start()
      await flush()
      if(next.ops.length)next.reply()
      await flush()
      expect([next.ops.length,f.read.rejected,f.traces[0]?.outcome,f.traces[0]?.reads.length],
        [0,true,reason,2])
    })
  }
  const close={
    revoked:f=>f.revoke(),
    released:f=>f.ipc('release',f.key),
    superseded:f=>f.list(),
    'renderer-gone':f=>f.owner.emit('render-process-gone'),
    navigation:f=>f.owner.emit('did-start-navigation',{},'',false,true),
    blur:f=>f.window.emit('blur'),hide:f=>f.window.emit('hide'),minimize:f=>f.window.emit('minimize')
  }
  for(const [reason,cancel] of Object.entries(close)) {
    await check('cancel before compilation / '+reason,async(f,expect)=>{
      const next=await f.prepare()
      await f.time.advance(620)
      await cancel(f)
      next.start()
      next.reply()
      await flush()
      expect([next.ops.length,next.killed,f.read.status,f.traces[0]?.outcome],
        [0,1,'cancelled',reason])
    })
    await check('late reply after / '+reason,async(f,expect)=>{
      const worker=await f.list()
      const read=f.select()
      await cancel(f)
      worker.reply()
      await flush()
      if(reason==='superseded') {
        const current=f.select()
        f.workers[1].reply()
        await flush()
        assert.equal(current.status,'ok')
        assert.equal(current.value.target.key,f.key)
      }
      expect([read.status,f.traces[0]?.outcome,worker.killed,worker.ops.length],['cancelled',reason,1,2])
    })
  }

  const faults={
    'exit':w=>w.emit('exit',1),
    'close':w=>w.emit('close',1),
    'error':w=>w.emit('error',new Error('fixture-pipe')),
    'stdout EOF':w=>w.stdout.emit('end'),
    'stdout close':w=>w.stdout.emit('close'),
    'stdout error':w=>w.stdout.emit('error',new Error('fixture-pipe')),
    'stderr error':w=>w.stderr.emit('error',new Error('fixture-pipe')),
    'stdin error':w=>w.stdin.emit('error',new Error('fixture-pipe')),
    'stdin close':w=>w.stdin.emit('close'),
    'invalid output':w=>w.stdout.emit('data','fixture-private\n'),
    'extra frame':w=>w.stdout.emit('data','{"ok":false,"error":"target"}\n{}\n'),
    'oversize':w=>w.stdout.emit('data','x'.repeat(3_000_001)),
    'missing result':w=>w.stdout.emit('data','{"ok":true}\n'),
    'null result':w=>w.reply(null),
    'contradictory failure':w=>w.stdout.emit('data','{"ok":false,"error":"changed","result":{}}\n'),
    'contradictory success':w=>w.stdout.emit('data','{"ok":true,"error":"changed","result":{}}\n'),
    'unknown failure':w=>w.fail('fixture-unknown')
  }
  async function inject(worker,fault) {
    let uncaught=false
    try {fault(worker)}
    catch(error) {assert.equal(error.message,'fixture-pipe');uncaught=true}
    await flush()
    return uncaught
  }
  for (const [name,fault] of Object.entries(faults)) {
    await check('compilation failure / '+name,async(f,expect)=>{
      const next=await f.prepare()
      const uncaught=await inject(next,fault)
      const immediate=f.read.status
      await f.time.advance(2300)
      next.start()
      next.reply()
      await flush()
      const stale=f.select()
      await flush()
      expect([uncaught,immediate,next.ops.length,f.traces[0]?.outcome,stale.status],
        [false,'unavailable',0,'startup','rejected'])
    })
    await check('first read interrupted / '+name,async(f,expect)=>{
      const worker=await f.list()
      const read=f.select()
      const uncaught=await inject(worker,fault)
      const immediate=read.status
      await f.time.advance(8500)
      worker.reply()
      await flush()
      const stale=f.select()
      await flush()
      expect([uncaught,immediate,f.traces[0]?.outcome,stale.status,worker.ops.length],
        [false,'unavailable','disconnected','rejected',2])
    })
    await check('action never replays / '+name,async(f,expect)=>{
      const bridge=new f.Bridge()
      const worker=f.workers[0]
      worker.start()
      const write=track(bridge.act(native,view.version,view.controls[0].key,'toggle'))
      const uncaught=await inject(worker,fault)
      const immediate=write.status
      await f.time.advance(8500)
      worker.reply()
      bridge.close()
      await flush()
      expect([uncaught,immediate,write.status,worker.ops.map(r=>r.op)],[false,'unconfirmed','unconfirmed',['toggle']])
    })
  }
  for(const write of [false,true]) {
    await check('synchronous pipe write exception / '+(write?'action':'read'),async(f,expect)=>{
      const bridge=new f.Bridge()
      const worker=f.workers[0]
      worker.start()
      worker.failWrite=true
      const result=track(write?bridge.act(native,view.version,view.controls[0].key,'toggle'):bridge.observe(native,true))
      await flush()
      const code=write?'unconfirmed':'unavailable'
      expect([result.status,worker.destroyed,worker.ops.length],[code,true,1])
      bridge.close()
    })
  }
  for (const parts of [['uia-compiled\n'],[...'uia-compiled\r\n']]) {
    await check('valid compilation frame in '+parts.length+' fragments',async(f,expect)=>{
      const next=await f.prepare()
      await f.time.advance(920)
      next.start(parts)
      await flush()
      next.reply()
      await flush()
      expect([f.read.status,next.ops.map(op=>op.at)],['ok',[1120]])
    })
  }
  for (const [name,parts] of Object.entries({
    'unrecognized prefix':['uia-X'],'extra bytes':['uia-compiled\r\nx'],
    'duplicate frame':['uia-compiled\n','uia-compiled\n']
  })) {
    await check('refuse compilation / '+name,async(f,expect)=>{
      const next=await f.prepare()
      next.start(parts)
      await flush()
      expect([next.ops.length,f.read.status,next.killed,f.traces[0]?.outcome],[0,'unavailable',1,'startup'])
    })
  }
  for(const boundary of [2499,2500]) {
    await check('late response after '+boundary+' ms of retry budget',async(f,expect)=>{
      const next=await f.prepare()
      await f.time.advance(boundary-200)
      next.start()
      await f.time.advance(2500-boundary)
      next.reply()
      await flush()
      expect([f.read.status,f.traces[0]?.outcome,f.traces[0]?.elapsedMs,next.ops.map(op=>op.at)],
        ['cancelled','timeout',2500,boundary===2499?[2499]:[]])
    })
  }
  await check('8500 ms ceiling wins over shorter retry budget',async(f,expect)=>{
    const worker=await f.list()
    const read=f.select()
    await f.time.advance(7900)
    worker.fail()
    await f.time.advance(200)
    worker.fail()
    await f.time.advance(400)
    const next=f.workers[1]
    // The pinned implementation started a worker even though less than
    // 500 ms remained. Still inject its late frame when that worker exists.
    if(next){next.start();next.reply()}
    await flush()
    assert.equal(f.workers.length,ref?2:1)
    assert.deepEqual(worker.ops.map(op=>op.op),['list','observe','observe'])
    const later=f.workers.slice(1).reduce((n,w)=>n+w.ops.length,0)
    expect([read.status,f.traces[0]?.outcome,f.traces[0]?.elapsedMs,later],
      ['cancelled','timeout',8500,0])
  })
  await check('failed compilation after confirmation but before 500 ms',async(f,expect)=>{
    const next=await f.prepare()
    next.start()
    await f.time.advance(100)
    next.emit('exit',1)
    await flush()
    expect([f.read.status,next.ops.length,f.traces[0]?.outcome],['unavailable',0,'startup'])
  })
  await check('late old worker cannot reply for its replacement',async(f,expect)=>{
    const next=await f.prepare()
    next.start()
    await f.time.advance(500)
    const old=f.workers[0]
    old.reply()
    old.emit('exit',0)
    old.emit('close',0)
    await flush()
    const before=f.read.status
    next.reply()
    await flush()
    expect([before,f.read.status,next.ops.length,old.killed],['pending','ok',1,1])
  })
  await check('duplicate release of superseded target does not close new read',async(f,expect)=>{
    const first=await f.list()
    const old=f.key
    const read=f.select()
    const next=await f.list()
    const current=f.select()
    await f.ipc('release',old)
    first.reply()
    next.reply()
    await flush()
    expect([read.status,f.traces[0]?.outcome,current.status,next.killed],['cancelled','superseded','ok',0])
  })
  for (const first of ['reply','exit','revoked']) {
    await check('same-tick exit, revoke, reply / '+first+' first',async(f,expect)=>{
      const worker=await f.list()
      const read=f.select()
      if(first==='reply')worker.reply()
      if(first==='revoked')f.revoke()
      worker.emit('exit',1)
      worker.emit('close',1)
      worker.emit('error',new Error('fixture-late-error'))
      worker.reply()
      f.revoke()
      await flush()
      expect([read.rejected,f.traces[0]?.outcome,worker.killed],
        [true,first==='revoked'?'revoked':'disconnected',1])
    })
  }
  await check('confirmed action remains confirmed on later disconnect',async(f,expect)=>{
    const bridge=new f.Bridge()
    const worker=f.workers[0]
    worker.start()
    const write=track(bridge.act(native,view.version,view.controls[0].key,'toggle'))
    worker.reply({verified:'toggle',after:view})
    worker.emit('exit',0)
    worker.reply()
    await flush()
    expect([write.status,write.value?.verified,worker.ops.map(op=>op.op)],['ok','toggle',['toggle']])
  })
  for(const [name,result] of Object.entries({
    'wrong operation':{verified:'selected',after:view},
    'missing evidence':{after:view},
    'missing after':{verified:'toggle'},
    'invalid after':{verified:'toggle',after:{}}
  })) {
    await check('invalid action acknowledgement / '+name,async(f,expect)=>{
      const bridge=new f.Bridge()
      const worker=f.workers[0]
      worker.start()
      const write=track(bridge.act(native,view.version,view.controls[0].key,'toggle'))
      worker.reply(result)
      await flush()
      expect([write.status,worker.ops.map(op=>op.op),worker.killed],['unconfirmed',['toggle'],1])
      bridge.close()
    })
  }
  for(const [op,verified] of Object.entries({
    invoke:'changed',select:'selected',toggle:'toggle',set:'value',up:'scrolled',down:'scrolled'
  })) {
    await check('valid action acknowledgement / '+op,async(f,expect)=>{
      const bridge=new f.Bridge()
      const worker=f.workers[0]
      worker.start()
      const write=track(bridge.act(native,view.version,view.controls[0].key,op))
      worker.reply({verified,after:view})
      await flush()
      expect([write.status,write.value?.verified,worker.ops.map(r=>r.op)],['ok',verified,[op]])
      bridge.close()
    })
  }
  await check('single flight blocks dispatch until compilation, even for actions',async(f,expect)=>{
    const bridge=new f.Bridge({confirmCompilation:true})
    const worker=f.workers[0]
    const read=track(bridge.observe(native,true))
    const write=track(bridge.act(native,view.version,view.controls[0].key,'toggle'))
    await flush()
    expect([read.status,write.status,worker.ops.length],['unavailable','unavailable',0])
    bridge.close()
  })
  for(const code of ['target','changed','unsupported','unavailable']) {
    await check('typed native failure / '+code,async(f,expect)=>{
      const worker=await f.list()
      const read=f.select()
      worker.fail(code)
      await f.time.advance(1000)
      expect([read.status,f.traces[0]?.outcome,worker.ops.map(op=>op.op),f.workers.length],
        [code,code,['list','observe'],1])
    })
  }
  return {ref:ref??'workspace',sha256LF:test.hashes,passed:rows.filter(r=>r.passed).length,total:rows.length,rows}
}
async function main() {
  const report={scope:'IPC and bridge with simulated pipes, owner, worker and time. No native UIA or browser.'}
  if(process.argv.includes('--compare')) report.before=await exercise(base)
  report.current=await exercise()
  const parent=path.join(root,'tmp','r404')
  fs.mkdirSync(parent,{recursive:true})
  const output=fs.mkdtempSync(path.join(parent,'desktop-startup-'))
  fs.writeFileSync(path.join(output,'result.json'),JSON.stringify(report,null,2)+'\n')
  const summary=run=>run && [run.passed,run.total]
  console.log(JSON.stringify({output:path.relative(root,output),before:summary(report.before),
    current:summary(report.current),failed:report.current.rows.filter(r=>!r.passed).map(r=>r.name)}))
  if(report.current.passed!==report.current.total)process.exitCode=1
}
main().catch(error=>{console.error(error);process.exitCode=1})
