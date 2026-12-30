// Isolated desktop fixtures for the real preload, renderer and main handler.
// Each command owns a fresh process. No Electron, network or native input.
import assert from 'node:assert/strict'
import { createRequire, Module } from 'node:module'
import { execFileSync } from 'node:child_process'
import { basename,join,relative } from 'node:path'
import { mkdirSync,mkdtempSync,readFileSync,realpathSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { setPriority,constants } from 'node:os'

const root=fileURLToPath(new URL('../../',import.meta.url))
const require=createRequire(import.meta.url)
export const reference='e12ee01846fa1e4286cc9b3486ae32d0a7309275'
function original(name){
  return execFileSync('git',['show',reference+':'+name],{cwd:root,windowsHide:true,
    env:{...process.env,GIT_NO_LAZY_FETCH:'1',GIT_TERMINAL_PROMPT:'0'}})
}
const logical=file=>relative(root,file).split('\\').join('/')

// Reuse the existing fake window and bridge without running their CLI.
// Additional fixture exports exist only in this process.
export function loadDesktopWindows(baseline=false){
  require('tsx/cjs')
  const normal=Module._extensions['.ts']
  const targets=new Set(['src/main/ipc/desktop-assist-handlers.ts','src/main/desktop-assist/controls.ts',
    'src/main/desktop-assist/runtime.ts','src/main/desktop-assist/indicators.ts'])
  const loaded=new Set()
  if(baseline)Module._extensions['.ts']=(mod,file)=>{
    const name=logical(file)
    if(!targets.has(name))return normal(mod,file)
    loaded.add(name)
    const {transformSync}=require('esbuild')
    mod._compile(transformSync(original(name),{loader:'ts',format:'cjs',target:'node22'}).code,file)
  }
  const entry=join(root,'scripts/desktop-takeover-required.cjs')
  const fixture=new Module(entry)
  fixture.filename=entry
  fixture.paths=Module._nodeModulePaths(join(root,'scripts'))
  try {
    fixture._compile(readFileSync(entry,'utf8')+
      '\nObject.assign(module.exports,{createWindow,RecordingBridge,changed,mocks,handle})\n',entry)
    if(baseline)assert.deepEqual(loaded,targets)
    return fixture.exports
  } finally {Module._extensions['.ts']=normal}
}

export async function desktopTransport(prefix,baseline=false){
  const shell=realpathSync(process.env.EG_CHROME||'')
  assert.match(basename(shell),/^chrome-headless-shell(?:\.exe)?$/i)
  setPriority(0,constants.priority.PRIORITY_BELOW_NORMAL)
  const base=join(root,'tmp/r404')
  mkdirSync(base,{recursive:true})
  const run=mkdtempSync(join(base,prefix))
  const home=join(run,'home'),tmp=join(run,'tmp')
  mkdirSync(home)
  mkdirSync(tmp)
  Object.assign(process.env,{HOME:home,USERPROFILE:home,LOCALAPPDATA:home,APPDATA:home,
    TMP:tmp,TEMP:tmp,TMPDIR:tmp,EG_CHROME:shell,GOMAXPROCS:'1',ELECTRON_OVERRIDE_DIST_PATH:tmp})
  const {offlineRenderer}=await import('./r404-offline-renderer.mjs')
  const fixture=loadDesktopWindows(baseline)
  const report={checks:[],transports:[],unexpected:[]}
  const loaded=new Set()
  const targets=new Set(['src/renderer/src/components/desktop-assist/DesktopAssistPanel.tsx',
    'src/preload/desktop-assist.ts','src/shared/desktop-assist-types.ts'])
  const plugin={name:'in-memory-desktop-preload',setup(builder){
    builder.initialOptions.define['process.platform']='"win32"'
    if(baseline)builder.onLoad({filter:/[\\/](DesktopAssistPanel\.tsx|desktop-assist(-types)?\.ts)$/},args=>{
      const file=logical(args.path)
      if(!targets.has(file))return
      loaded.add(file)
      return {contents:original(file),loader:file.endsWith('.tsx')?'tsx':'ts'}
    })
    builder.onResolve({filter:/^electron$/},()=>({path:'transport',namespace:'mock-ipc'}))
    builder.onLoad({filter:/.*/,namespace:'mock-ipc'},()=>({loader:'js',contents:[
      'const listeners=new Map()',
      'window.notify=(name,data)=>{for(const listener of listeners.get(name)??[])listener({},data)}',
      'export const ipcRenderer={',
      // Puppeteer's JSON argument array changes undefined into null. Omitting
      // only the trailing undefined preserves Electron's no-key release call.
      ' invoke: (...args)=>window.invokeDesktop(...(args.length===4 && args[3]===undefined ? args.slice(0,3) : args)),',
      ' on: (name,fn)=>{const handlers=listeners.get(name)??new Set();handlers.add(fn);listeners.set(name,handlers)},',
      ' removeListener: (name,fn)=>listeners.get(name)?.delete(fn)',
      '}'
    ].join('\n')}))
  }}
  function attach(allowed,callback){
    return async(page,pane)=>{
      if(baseline)assert.deepEqual(loaded,targets)
      await page.exposeFunction('invokeDesktop',async(channel,namespace,action,payload)=>{
        if(channel!=='appFeatures:invoke'||namespace!=='desktop-assist'||!allowed.has(action)){
          report.unexpected.push(String(action))
          throw Error('Unexpected request')
        }
        return callback(action,payload,pane)
      })
    }
  }
  return {fixture,root,run,plugin,report,attach,offlineRenderer}
}
