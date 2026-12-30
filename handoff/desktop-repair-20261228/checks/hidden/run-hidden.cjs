'use strict'
// From the repository root: node <folder>/run-hidden.cjs
// Only the test Electron entry below is launched, in a new empty test directory.
const path = require('node:path'), fs = require('node:fs')
const assert = require('node:assert/strict'), crypto=require('node:crypto')
const {spawnSync}=require('node:child_process')
const cwd=process.cwd(), project=require('node:module').createRequire(path.join(cwd,'package.json'))
const esbuild=project('esbuild'), electron=project('electron')
assert.ok(path.isAbsolute(electron) && fs.existsSync(electron),'local Electron required')
const output=fs.mkdtempSync(path.join(__dirname,'run-')), dir=path.join(output,'isolated')
fs.mkdirSync(dir)
const home=path.join(dir,'home'),profile=path.join(dir,'empty-profile')
const vars=['SystemRoot','WINDIR','ComSpec','PATHEXT','SystemDrive','HOMEDRIVE','OS','NUMBER_OF_PROCESSORS','PROCESSOR_ARCHITECTURE','ProgramFiles','ProgramFiles(x86)','ProgramW6432','ProgramData','PUBLIC']
const env=Object.fromEntries(vars.flatMap(k=>process.env[k]?[ [k,process.env[k]] ]:[]))
Object.assign(env,{PATH:[path.dirname(electron),path.join(env.SystemRoot,'System32'),env.SystemRoot].join(';'),
  TEMP:path.join(dir,'tmp'),TMP:path.join(dir,'tmp'),HOME:home,USERPROFILE:home,LOCALAPPDATA:path.join(home,'AppData','Local'),APPDATA:path.join(home,'AppData','Roaming'),
  ELECTRON_NO_ATTACH_CONSOLE:'1'})
for(const d of [env.TEMP,env.LOCALAPPDATA,env.APPDATA,profile,path.join(dir,'logs'),path.join(dir,'crashes'),path.join(dir,'storage')])fs.mkdirSync(d,{recursive:true})

const sources={},hash=f=>crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex')
const runtime='src/main/native-tool-runtime.ts'
for(const k of ['run-hidden.cjs','hidden-main.cjs','hidden-preload.cjs','hidden-renderer.tsx'])sources[k]=hash(path.join(__dirname,k))
for(const f of [runtime,'src/renderer/src/components/PermissionBar.tsx','src/renderer/src/store.ts','src/renderer/src/store/session-transcript-hydrator.ts','src/renderer/src/i18n.ts','src/renderer/src/design-system/components/Button.tsx','src/renderer/src/design-system/components.css','src/renderer/src/components/codex-desktop-shell.css','src/renderer/src/components/conversation-layout.css','src/renderer/src/design-system/design-tokens.css','src/renderer/src/styles.css','src/preload/index.ts'])sources[f]=hash(f)
const code=esbuild.transformSync(fs.readFileSync(runtime,'utf8'),{loader:'ts',format:'cjs',target:'node22'}).code
// Whitelist dependencies of the permission queue only. No production entry point,
// settings, storage, executor, or file-audit implementation enters the test process.
const createModule=[
  "'use strict'",'module.exports = (deps) => {','const module={exports:{}}',
  'const require=(id)=>Object.hasOwn(deps,id)?deps[id]:Object.freeze({})',
  ';(function(module,exports,require){',code,'})(module,module.exports,require)',
  'return module.exports.NativeToolRuntime','}'
].join('\n')
fs.writeFileSync(path.join(dir,'queue.cjs'),createModule)
const build=esbuild.buildSync({
  stdin:{contents:fs.readFileSync(path.join(__dirname,'hidden-renderer.tsx'),'utf8'),loader:'tsx',resolveDir:cwd},
  platform:'browser',jsx:'automatic',bundle:true,metafile:true,write:false,outfile:path.join(dir,'view.js'),
  define:{'process.env.NODE_ENV':'"development"'},loader:{'.png':'empty','.svg':'empty','.woff2':'empty'}
})
const inputs=Object.keys(build.metafile.inputs)
assert.ok(!inputs.some(x=>x.includes('src/main/')||x.includes('src/preload/')))
for(const name of ['PermissionBar.tsx','store.ts','i18n.ts','conversation-layout.css'])assert.ok(inputs.some(x=>x.endsWith('/'+name)))
for(const out of build.outputFiles)fs.writeFileSync(out.path,out.contents)
for(const file of ['hidden-main.cjs','hidden-preload.cjs'])fs.copyFileSync(path.join(__dirname,file),path.join(dir,file))
const html=`<!doctype html><html lang="zh-CN" data-theme="light"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src data:; font-src 'none'; connect-src 'none'; media-src 'none'; frame-src 'none'; worker-src 'none'; base-uri 'none'; form-action 'none'">
<link rel="icon" href="data:,"><link rel="stylesheet" href="view.css"></head><body><div id="root"></div><script src="view.js"></script></body></html>`
fs.writeFileSync(path.join(dir,'fixture.html'),html)
const args=[
 '--user-data-dir='+profile,'--no-first-run','--disable-sync','--disable-default-apps','--disable-extensions',
 '--disable-background-networking','--disable-domain-reliability','--disable-component-update','--disable-crash-reporter',
 '--disable-gpu','--disable-breakpad','--host-resolver-rules=MAP * ~NOTFOUND','--no-proxy-server','--disable-notifications',
 '--disable-features=MediaRouter,OptimizationHints,AutofillServerCommunication,Translate,NetworkTimeServiceQuerying',
 path.join(dir,'hidden-main.cjs')
]
assert.equal(fs.readdirSync(profile).length,0)
fs.writeFileSync(path.join(dir,'metadata.json'),JSON.stringify({sources,profileInitiallyEmpty:true,networkFlags:args.slice(1,-1),rendererModules:inputs.length},null,2))
const child=spawnSync(electron,args,{cwd:dir,env,windowsHide:true,timeout:35000,stdio:['ignore','pipe','pipe'],encoding:'utf8'})
const evidence=path.join(output,'evidence.json')
const stats=fs.existsSync(evidence)?JSON.parse(fs.readFileSync(evidence,'utf8')):null
console.log(JSON.stringify({evidence,exit:child.status,signal:child.signal,error:child.error?.code,result:stats?.result,
checks:stats?.checks?.length,failed:stats?.checks?.filter(x=>!x.pass),errors:stats?.errors,warnings:stats?.warnings,
stderr:child.status?String(child.stderr||'').slice(-1000):undefined},null,2))
if(child.status!==0||stats?.result!=='passed')process.exitCode=1
