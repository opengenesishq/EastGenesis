'use strict'
const path=require('node:path'),fs=require('node:fs'),crypto=require('node:crypto'),assert=require('node:assert/strict')
const {join}=path
const hash=v=>crypto.createHash('sha256').update(v).digest('hex')
const fileHash=p=>hash(fs.readFileSync(p))
function section(filename){
  const raw=fs.readFileSync(filename,'utf8')
  const start=raw.indexOf('const BASE_ENV_KEYS ='),end=raw.indexOf('function normalizeWslPreferences(')
  assert(start>0&&end>start)
  const part=raw.slice(start,end)
  assert(part.includes('function prepareWindowsStorage()')&&part.includes('function verifyWindowsStorage()')&&part.includes('electron.app.isPackaged'))
  assert(!/require\(|fetch\(|\.connect\(|\bnet\b|new BrowserWindow|http:|https:/.test(part))
  return part
}
async function controller(){
  const {spawn}=require('node:child_process')
  const stage=path.resolve(process.argv[2]),output=path.resolve(process.argv[3])
  const dist=join(stage,'node_modules','electron','dist'),source=join(stage,'out','main')
  assert(process.platform==='win32'&&!fs.existsSync(output))
  const base=fs.mkdtempSync(join(require('node:os').tmpdir(),'eg-packaged-readiness-'))
  const appRoot=join(base,'resources','app'),profile=join(base,'sample profile'),main=join(appRoot,'out','main')
  for(const file of fs.readdirSync(dist)){
    if(file==='resources')continue
    fs.cpSync(join(dist,file),join(base,file==='electron.exe'?'EastGenesisProbe.exe':file),{recursive:true,force:false,errorOnExist:true})
  }
  fs.mkdirSync(appRoot,{recursive:true})
  fs.cpSync(source,main,{recursive:true})
  fs.copyFileSync(__filename,join(appRoot,'probe.cjs'))
  fs.writeFileSync(join(appRoot,'package.json'),JSON.stringify({name:'eg-public-readiness-probe',version:'0.0.0',main:'probe.cjs'}))
  const launcher=fs.readFileSync(join(main,'index.js'),'utf8'),chunk=launcher.match(/\.\/(chunks\/storage-sample-[a-zA-Z0-9_-]+\.js)/)[1]
  assert(launcher.includes('require("./desktop.js")')&&launcher.includes('EG_STORAGE_INITIALIZER')&&!/fetch\(|http:|https:|BrowserWindow/.test(launcher))
  assert.equal(require(join(main,chunk)).STORAGE_SAMPLE,'EastGenesis storage readiness v1')
  const exe=join(base,'EastGenesisProbe.exe')
  const manifest={}
  for(const file of ['index.js','desktop.js',chunk]){
    manifest['out/main/'+file]=fileHash(join(source,file))
    assert.equal(fileHash(join(main,file)),manifest['out/main/'+file])
  }
  assert.equal(fileHash(join(dist,'electron.exe')),fileHash(exe))
  const part=section(join(main,'desktop.js'))
  const env={SystemRoot:process.env.SystemRoot,WINDIR:process.env.WINDIR,SystemDrive:process.env.SystemDrive,
    PATH:join(process.env.SystemRoot,'System32'),USERPROFILE:join(base,'home'),HOME:join(base,'home'),
    APPDATA:join(base,'roaming'),LOCALAPPDATA:join(base,'local'),TEMP:join(base,'tmp'),TMP:join(base,'tmp'),CAOGEN_USER_DATA_DIR:profile}
  for(const key of ['HOME','APPDATA','LOCALAPPDATA','TEMP','CAOGEN_USER_DATA_DIR'])fs.mkdirSync(env[key])
  const run=phase=>new Promise((resolve,reject)=>{
    const marker=join(base,phase+'.json')
    const child=spawn(exe,['--disable-background-networking','--disable-component-update','--disable-sync','--disable-gpu','--user-data-dir='+profile],{cwd:base,windowsHide:true,stdio:'ignore',env:{...env,EG_PROBE_PHASE:phase}})
    let killed=false,timedOut=false
    const timer=setInterval(()=>{
      if(phase==='first'&&!killed&&fs.existsSync(marker))killed=child.kill('SIGKILL')
    },5)
    const timeout=setTimeout(()=>{timedOut=true;child.kill('SIGKILL')},14000)
    child.on('error',reject)
    child.on('exit',(code,signal)=>{
      clearInterval(timer);clearTimeout(timeout)
      try{
        const row=JSON.parse(fs.readFileSync(marker,'utf8'))
        console.log(phase,JSON.stringify(row),code,signal,killed)
        assert(!timedOut&&row.isPackaged&&row.desktopSection&&row.isolated&&row.permitted&&row.readiness&&row.externalAttempts===0)
        assert.equal(row.pid,child.pid)
        assert.equal(row.helperCount,phase==='first'?1:0)
        assert.equal(killed,phase==='first')
        if(phase==='first')assert(row.helperPackaged&&row.noScriptArg&&row.helperExit===0&&row.helperPid!==row.pid&&row.beforeReadyBlocked&&row.proofAvailable)
        else assert(code===0&&row.readback)
        resolve({...row,killed,exit:code,signal})
      }catch(error){reject(error)}
    })
  })
  const first=await run('first'),second=await run('restart')
  assert(new Set([first.pid,first.helperPid,second.pid]).size===3)
  fs.mkdirSync(output)
  const report={scope:'Windows Electron resources/app synthetic offline outer fixture. Unmodified index.js, shared sample chunk and byte-exact startup section of desktop.js. No desktop UI, live account, credentials, installer or release.',passed:true,
    checkedAt:new Date(),electron:first.electron,sha256:manifest,desktopSectionSha256:hash(part),fixtureSha256:fileHash(__filename),runtimeSha256:fileHash(exe),freshProfile:true,processes:[first,second]}
  fs.copyFileSync(__filename,join(output,'probe.cjs'))
  fs.writeFileSync(join(output,'report.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx'})
}
function fixture(){
  const electron=require('electron'),{app,safeStorage}=electron,Module=require('node:module')
  const base=path.dirname(process.execPath),profile=join(base,'sample profile')
  const child=process.env.EG_STORAGE_INITIALIZER==='1',phase=child?'helper':process.env.EG_PROBE_PHASE
  assert(['helper','first','restart'].includes(phase))
  const emit=(row)=>{
    const temp=join(base,phase+'.writing')
    fs.writeFileSync(temp,JSON.stringify(row),{flag:'wx'})
    fs.renameSync(temp,join(base,phase+'.json'))
  }
  const row={phase,pid:process.pid,isPackaged:app.isPackaged,electron:process.versions.electron,externalAttempts:0,helperCount:0}
  const fail=e=>{row.error=String(e?.name||'Failure').slice(0,30);row.location=String(e?.stack||'').split('\n').find(s=>s.includes('probe.cjs:'))?.match(/probe.cjs:\d+:\d+/)?.[0];try{emit(row)}catch{}app.exit(78)}
  process.on('uncaughtException',fail)
  process.on('unhandledRejection',fail)
  assert(app.isPackaged&&process.env.CAOGEN_USER_DATA_DIR===profile&&app.commandLine.getSwitchValue('user-data-dir')===profile)
  assert(path.resolve(app.getAppPath())===path.resolve(__dirname))
  for(const flag of ['disable-background-networking','disable-component-update','disable-sync','disable-gpu'])assert(app.commandLine.hasSwitch(flag))
  app.commandLine.appendSwitch('host-resolver-rules','MAP * ~NOTFOUND')
  app.commandLine.appendSwitch('disable-domain-reliability')
  app.commandLine.appendSwitch('no-proxy-server')
  app.disableHardwareAcceleration()
  const deny=()=>{row.externalAttempts++;throw Error('offline fixture')}
  globalThis.fetch=deny
  require('node:net').Socket.prototype.connect=deny
  require('node:dgram').Socket.prototype.send=deny
  for(const module of ['node:http','node:https'])require(module).get=require(module).request=deny
  for(const key of ['request','fetch'])Object.defineProperty(electron.net,key,{value:deny})
  app.on('web-contents-created',deny)
  app.setName('EastGenesis')
  for(const name of ['userData','sessionData','logs','crashDumps'])app.setPath(name,profile)
  row.isolated=app.getPath('userData')===profile
  const main=join(__dirname,'out','main'),desktop=join(main,'desktop.js'),launcher=join(main,'index.js')
  if(child){
    emit(row)
    require(launcher)
    return
  }
  const cp=require('node:child_process'),original=cp.spawnSync
  cp.spawnSync=function(exe,args,opts){
    row.helperCount++
    assert(row.helperCount===1&&phase==='first'&&exe===process.execPath&&opts.env.EG_STORAGE_INITIALIZER==='1'&&opts.env.CAOGEN_USER_DATA_DIR===profile)
    row.noScriptArg=!args.some(arg=>arg.endsWith('.js'))
    assert(row.noScriptArg)
    const r=original(exe,args,opts)
    row.helperExit=r.status
    row.proofAvailable=Buffer.isBuffer(r.output?.[3])&&r.output[3].length>0
    const helper=JSON.parse(fs.readFileSync(join(base,'helper.json'),'utf8'))
    row.helperPid=helper.pid;row.helperPackaged=helper.isPackaged&&helper.isolated
    return r
  }
  const loader=Module._extensions['.js']
  Module._extensions['.js']=function(mod,filename){
    if(filename!==desktop)return loader(mod,filename)
    const chunk=fs.readdirSync(join(main,'chunks')).find(file=>/^storage-sample-/.test(file))
    const code='const electron=require("electron"),node_fs=require("node:fs"),path=require("node:path"),node_child_process=require("node:child_process"),storageSample=require("./chunks/'+chunk+'")\n'+section(filename)+'\nmodule.exports={prepareWindowsStorage,verifyWindowsStorage,canWriteProtectedStorage,sample:storageSample.STORAGE_SAMPLE}'
    mod._compile(code,filename)
    row.desktopSection=true
    mod.exports.prepareWindowsStorage()
    row.beforeReadyBlocked=!mod.exports.canWriteProtectedStorage()
  }
  try{require(launcher)}finally{Module._extensions['.js']=loader}
  const probe=require.cache[desktop].exports
  app.whenReady().then(()=>{
    probe.verifyWindowsStorage()
    row.permitted=probe.canWriteProtectedStorage()
    row.readiness=safeStorage.isEncryptionAvailable()
    assert(row.permitted&&row.readiness)
    const sampleFile=join(base,'public-sample.bin')
    if(phase==='first'){
      fs.writeFileSync(sampleFile,safeStorage.encryptString(probe.sample),{flag:'wx',flush:true})
      emit(row)
      setInterval(()=>{},1000)
    }else{
      row.readback=safeStorage.decryptString(fs.readFileSync(sampleFile))===probe.sample
      emit(row);app.quit()
    }
  }).catch(fail)
}
if(process.versions.electron)fixture()
else controller().catch(error=>{console.error(error);process.exitCode=1})

