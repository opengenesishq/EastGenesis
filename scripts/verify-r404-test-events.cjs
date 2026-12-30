'use strict'

// Test the real preload subscription and the main-process routing helper
// against in-memory windows. No desktop process, IPC transport or file writes.
const assert=require('node:assert/strict')
const {join}=require('node:path')
const {readFileSync}=require('node:fs')
const Module=require('node:module')
const ts=require('typescript')
function load(file,mocks,extra='') {
  const path=join(__dirname,'../src',file)
  const mod=new Module(path)
  mod.require=id=>mocks[id]??{}
  mod._compile(ts.transpileModule(readFileSync(path,'utf8')+extra,{fileName:path,
    compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,path)
  return mod.exports
}
const channel='project-test:activity'
const listeners=new Set()
const ipcRenderer={
  on:(name,fn)=>{assert.equal(name,channel);listeners.add(fn)},
  removeListener:(name,fn)=>{assert.equal(name,channel);listeners.delete(fn)}
}
const relay=(name,item)=>{assert.equal(name,channel);for(const fn of listeners) fn({},item)}
const {projectTestApi:api}=load('preload/project-test.ts',{electron:{ipcRenderer}})
const original=[],panel=[]
const off=api.onProjectTestActivity(e=>original.push(e))
const close=api.onProjectTestActivity(e=>panel.push(e),true)
const sibling={isDestroyed:()=>false,webContents:{send:()=>assert.fail('unrelated recipient')}}
let role='main', owner='id', closed=false
const win={isDestroyed:()=>closed,webContents:{send:relay}}
const {staleNotice}=load('main/ipc/project-test-handlers.ts',{
  electron:{BrowserWindow:{getAllWindows:()=>[win,sibling]}},
  '../desktop-window-registry':{desktopWindowRole:()=>role},
  '../task-window':{taskSessionForWindow:()=>owner}
},'\nexport { staleNotice }\n')
const stale=staleNotice(win,'id','unit','r1')
const base={sessionId:'id',commandId:'unit',requestId:'r1'}
for(const phase of ['running','finalizing','finished']) relay(channel,{...base,phase})
stale()
assert.deepEqual(original.map(e=>e.phase),['running','finalizing','finished'])
assert.equal(panel.length,4)
assert.deepEqual(panel.at(-1),{...base,phase:'stale'})
role='task';owner='another';stale()
role='unknown';stale()
role='task';owner='id';closed=true;stale()
assert.equal(panel.length,4)
closed=false;stale()
assert.equal(panel.length,5)
close();off()
assert.equal(listeners.size,0)
console.log('Original subscribers, exact recipient, task scope, destroyed views and cleanup passed')
