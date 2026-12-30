'use strict'
// Windows desktop IPC, without importing Electron or invoking a native bridge.
// Only synthetic process-owned records in this throwaway directory.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { EventEmitter } = require('node:events')
const { Module, syncBuiltinESMExports } = require('node:module')
const { pathToFileURL } = require('node:url')
const { randomUUID } = require('node:crypto')
const root = path.resolve(__dirname, '..', '..')
const parent = path.join(root, 'tmp/r404')
if (process.platform !== 'win32') throw Error('Windows IPC contract required')
os.setPriority(0, os.constants.priority.PRIORITY_BELOW_NORMAL)
fs.mkdirSync(parent, { recursive: true })
const work = fs.mkdtempSync(path.join(parent, 'desktop-revoke-'))
for (const key of ['HOME','USERPROFILE','APPDATA','LOCALAPPDATA','TEMP','TMP','TMPDIR',
  'CAOGEN_HOME','CAOGEN_USER_DATA_DIR','CAOGEN_USER_DATA','ELECTRON_OVERRIDE_DIST_PATH']) process.env[key] = work
for (const name of Object.keys(process.env)) {
  if (/^(?:OPENAI|ANTHROPIC|CLAUDE|AWS|AZURE|GOOGLE|GEMINI|ELECTRON_RENDERER)_/i.test(name)) delete process.env[name]
}
process.env.GOMAXPROCS = '1'
const blocked = { network:0, subprocess:0, unexpected:0, loaderPipe:0, repositoryProbe:0 }
const deny = kind => () => { blocked[kind]++; throw Error('Blocked ' + kind) }
const net = require('node:net')
net.Socket.prototype.connect = net.Server.prototype.listen = deny('network')
// tsx probes a parent named pipe even when started by plain Node. Refuse the
// probe before opening a socket and account for it separately.
net.createConnection = target => {
  if (typeof target==='string' && target.startsWith('\\\\?\\pipe\\'+work+path.sep) &&
      target.endsWith(path.sep+process.ppid+'.pipe')) return deny('loaderPipe')()
  return deny('network')()
}
const cp = require('node:child_process')
const spawn = cp.spawn
cp.spawn = function(exe, args, options) {
  // TypeScript transpilation may start the local esbuild service.
  if (path.resolve(exe) === path.join(root, 'node_modules/@esbuild/win32-x64/esbuild.exe') &&
      args?.[0]?.startsWith('--service=')) return spawn(exe, args, { ...options, windowsHide:true })
  return deny('subprocess')()
}
for (const method of ['exec','execSync','execFile','execFileSync','fork','spawnSync']) cp[method] = deny('subprocess')
cp.execFileSync = (command, args, options) => {
  // The personal workspace under tmp must not resolve its parent repository.
  if (command==='git' && options?.cwd?.startsWith(work + path.sep) &&
      args?.slice(-2).join(' ')==='rev-parse --is-inside-work-tree') {
    blocked.repositoryProbe++
    return 'false\n'
  }
  return deny('subprocess')()
}
syncBuiltinESMExports()
global.fetch = deny('network')
require('tsx/cjs')
require('tsx/esm/api').register()
const { create, providers } = require('../lib/provider-routing-fixture.cjs')
const data = process.env.CAOGEN_USER_DATA
assert.ok(data.startsWith(work + path.sep))
delete process.env.OPENAI_API_KEY
delete process.env.OPENAI_BASE_URL
let scene, sequence = 0
const appFrame = { url:pathToFileURL(path.join(root, 'src/main/renderer/index.html')).href }
const windows = []
class FakeWindow extends EventEmitter {
  static getAllWindows() { return windows.filter(w => !w.isDestroyed()) }
  static getFocusedWindow() { return windows[0] }
  static fromWebContents(sender) { return this.getAllWindows().find(w => w.webContents === sender) }
  constructor() {
    super()
    const id = ++sequence
    this.id = id
    const handlers = new Map()
    this.webContents = Object.assign(new EventEmitter(), {
      id, mainFrame:appFrame, isDestroyed:() => this.isDestroyed(),
      setWindowOpenHandler(){}, ipc:{ handle:(key,value) => handlers.set(key, value) },
      send:(key, payload) => {
        if (scene && key === 'desktop-assist:state') scene.updates.push(payload)
      }
    })
    windows.push(this)
  }
  isVisible() { return !this.destroyed }
  isMinimized() { return false }
  isFocused() { return true }
  isDestroyed() { return !!this.destroyed }
  getBounds() { return { x:0, y:0, width:1000, height:600 } }
  setAlwaysOnTop() {}
  showInactive() {}
  setIgnoreMouseEvents() {}
  async loadURL(value) { assert(value.startsWith('data:text/html')) }
  destroy() { this.destroyed = true; this.emit('closed') }
}
const main = new FakeWindow()
const electron = {
  app: Object.assign(new EventEmitter(), { getPath:() => data, getAppPath:() => root,
    isPackaged:false, getVersion:() => '0.1.9', isReady:() => true }),
  BrowserWindow:FakeWindow,
  powerSaveBlocker:{ start:() => 1, stop(){}, isStarted:() => false },
  Notification:{ isSupported:() => false }, globalShortcut:{ register:() => false },
  screen:{ getDisplayMatching:() => ({ workArea:main.getBounds() }) }
}
const event = { sender:main.webContents, senderFrame:appFrame }
function controls(view) {
  const make = (key, scope, label, role, action, state) => ({
    x:5, y:10 + 30 * (scope - 1), width:90, height:25, key:key.repeat(64), scope:String(scope).repeat(64),
    label, role, actions:[action], ...(state && { state })
  })
  return {x:0,y:0,width:300,height:180,version:String.fromCharCode(65+view).repeat(64),truncated:false,
    controls:[make('2',1,'Project name','Edit','set'),make('3',2,'Offline copy','CheckBox','toggle',view>=2?'On':'Off'),
      make('4',3,'Save draft','Button','invoke'),make('5',4,'Change page','Button','invoke'),
      make('6',5,'HIDDEN_NEVER_SHARE','Button','invoke')]}
}
class RecordingBridge {
  constructor() { this.owner = scene }
  async list() { return [{ app:'Simulator', title:'East test private', pid:process.pid + 1, hwnd:31, stamp:'1'.repeat(64) }] }
  async observe() { return controls(0) }
  async act(target, version, key, op, text) {
    const s = this.owner
    const index = s.writes.length
    const view = controls(index)
    const item = view.controls.find(item => item.key === key)
    s.writes.push({ version:version===view.version, label:item?.label, op, text:text==='原型 Alpha' })
    assert.equal(s, scene)
    assert.equal(target.hwnd, 31)
    assert.equal(version, view.version)
    assert.ok(item.actions.includes(op))
    if (s.mode === 'stop-dispatched') {
      s.dispatched.resolve()
      await s.resume.promise
    }
    return { verified:s.mode === 'uncertain' ? 'unconfirmed' : ({set:'value',toggle:'toggle',invoke:'changed'})[op],
      after:controls(index+1) }
  }
  close() { this.owner.closed++ }
}
const original = Module._load
Module._load = function(id, ...rest) {
  if (id === 'electron') return electron
  if (id === '../desktop-assist/windows-bridge') return { ...original.call(this,id,...rest),WindowsAssistBridge:RecordingBridge }
  return original.call(this, id, ...rest)
}
global.fetch = async (url, init) => {
  const s = scene
  if (!s || String(url) !== s.url || init?.method !== 'POST') return deny('unexpected')()
  const body = JSON.parse(init.body)
  const n = s.posts.length
  const call = s.plan[n]
  const name = call?.[0], args = call?.[1]
  const id = 'desktop_step_' + n
  const assistant = '模拟结果，请核对。'
  const history = body.messages ?? body.input
  const lastResult = history.findLast(m=>m.role==='tool')?.content ??
    history.findLast(m=>m.type==='function_call_output')?.output ??
    history.flatMap(m=>Array.isArray(m.content)?m.content:[]).findLast(m=>m.type==='tool_result')?.content
  const headers = new Headers(init.headers)
  const credential = headers.get('authorization') || headers.get('x-api-key')
  s.posts.push({ tools:body.tools?.map(tool => tool.name ?? tool.function?.name),
    selected:init.body.includes('Save draft'), observed:!!lastResult && JSON.stringify(lastResult).includes('observed'),
    private:/HIDDEN_NEVER_SHARE|TEST_PERSONAL_RULE_NEVER_SHARE|ORIGINAL_PRIVATE_VALUE|data:image|data:audio|East test private|win32:|[A-F0-9]{64}/u.test(init.body),
    credential:!!(s.token && init.body.includes(s.token)) ||
      !!(credential && (!s.token || (credential!==s.token && credential!=='Bearer '+s.token))) })
  const packets = []
  if (s.protocol === 'chat') {
    const delta = name ? { role:'assistant',tool_calls:[{ index:0, id, type:'function',function:{name,arguments:JSON.stringify(args)} }] }
      : { role:'assistant',content:assistant }
    packets.push({ choices:[{ index:0,delta,finish_reason:null }] },
      { choices:[{ index:0,delta:{},finish_reason:name?'tool_calls':'stop' }],usage:{prompt_tokens:10,completion_tokens:8} })
  } else if (s.protocol === 'responses') {
    const item = {type:'function_call',id:'fc_'+n,call_id:id,name,status:'completed',arguments:JSON.stringify(args)}
    packets.push(name ? {type:'response.output_item.done',output_index:0,item}
      : {type:'response.output_text.delta',delta:assistant})
    packets.push({type:'response.completed',response:{id:'resp_'+n,status:'completed',usage:{input_tokens:10,output_tokens:8},
      ...(name?{output:[item]}:{output_text:assistant})}})
  } else {
    packets.push({type:'message_start',message:{id:'msg_'+n,type:'message',role:'assistant',content:[],model:s.model,usage:{input_tokens:10,output_tokens:0}}},
      {type:'content_block_start',index:0,content_block:name?{type:'tool_use',id,name,input:{}}:{type:'text',text:''}},
      {type:'content_block_delta',index:0,delta:name?{type:'input_json_delta',partial_json:JSON.stringify(args)}:{type:'text_delta',text:assistant}},
      {type:'content_block_stop',index:0},
      {type:'message_delta',delta:{stop_reason:name?'tool_use':'end_turn',stop_sequence:null},usage:{output_tokens:8}},
      {type:'message_stop'})
  }
  return new Response(packets.map(p => 'data: '+JSON.stringify(p)+'\n\n').join('') +
    (s.protocol==='messages'?'':'data: [DONE]\n\n'),{headers:{'content-type':'text/event-stream'}})
}
const { sessionManager: manager } = require('../../src/main/sessionManager.ts')
const { handleDesktopAssistIpc: desktop, revokeDesktopAccess: revoke } = require('../../src/main/ipc/desktop-assist-handlers.ts')
const { registerSettingsDomainIpc } = require('../../src/main/ipc/settings-domain-handlers.ts')
const { registerDesktopWindow } = require('../../src/main/desktop-window-registry.ts')
const { sessionPermissionSnapshot, submitSessionPermission } = require('../../src/main/session-permission-state.ts')
const { desktopTools } = require('../../src/main/desktop-assist/runtime.ts')
registerDesktopWindow(main,'main')
const handlers = new Map()
registerSettingsDomainIpc({ handle:(id,callback) => handlers.set(id,callback) })
const settings = patch => handlers.get('settings-domain:update')(event, patch)
const ipc = (key, value) => desktop(event, key, value)
const engine = id => manager.getPermissionEngine(id)
const snapshot = id => sessionPermissionSnapshot(engine(id))
const submit = (id, req, allow, instance) => submitSessionPermission(engine(id),req,allow,undefined,instance)
manager.subscribe(({sessionId,event}) => {
  if (scene && (!scene.id || scene.id===sessionId)) scene.events.push(event)
})
module.exports = {root, work, data, manager, create, providers, settings, ipc, snapshot, submit, desktopTools,
  revoke, blocked, setScene: active => { scene=active } }
