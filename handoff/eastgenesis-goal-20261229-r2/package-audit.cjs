// Offline unsigned QA artifacts only. Run in an isolated clone of a checked build.
'use strict'
const fs=require('fs'),path=require('path'),assert=require('assert/strict')
const {spawnSync}=require('child_process'), { createHash }=require('crypto')
const root=process.cwd(), from=require('module').createRequire(path.join(root,'package.json'))
const source=JSON.parse(fs.readFileSync('inputs.json','utf8'))
const read=name=>fs.readFileSync(path.resolve(root,name))
const sha=data=>createHash('sha256').update(data).digest('hex')
assert(root!==path.resolve(__dirname,'../..') && Object.keys(source.outputs).length>100)
const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>/^(path|pathext|systemroot|windir|comspec|programfiles(?:\(x86\))?|programw6432|systemdrive|number_of_processors|processor_architecture|os|lang|programdata|allusersprofile|public)$/i.test(k)))
for(const [key,dir] of Object.entries({APPDATA:'roaming',LOCALAPPDATA:'local',USERPROFILE:'home',HOME:'home',TEMP:'tmp',TMP:'tmp'})) env[key]=path.join(root,dir)
Object.assign(env,{CAOGEN_USER_DATA_DIR:path.join(root,'tmp','appdata'),CAOGEN_MEMORY_DIR:path.join(root,'tmp','memory'), npm_config_offline:'true',npm_config_update_notifier:'false',CSC_IDENTITY_AUTO_DISCOVERY:'false',ELECTRON_BUILDER_CACHE:path.join(root,'local','builder-cache'),HTTP_PROXY:'http://127.0.0.1:1',HTTPS_PROXY:'http://127.0.0.1:1',NO_PROXY:'127.0.0.1,localhost'})
const info={source:source.inputGroupDigest,output:source.outputGroupDigest,platform:process.platform,arch:process.arch,version:from('./package.json').version,electron:from('electron/package.json').version,builder:from('electron-builder/package.json').version,mode:'local unsigned, no install, no publishing',checks:[]}
const dir='dist/win-unpacked',asar=dir+'/resources/app.asar'
const run=(name,args)=>{
  const time=Date.now()
  const res=spawnSync(process.execPath,args,{env,windowsHide:true,encoding:'utf8',timeout:900000,maxBuffer:10e6})
  const log=[res.stdout,res.stderr,res.error?.message].filter(Boolean).join('\n')
  fs.writeFileSync('logs/'+name+'.txt',log)
  info.checks.push({name,code:res.status,signal:res.signal,ms:Date.now()-time})
  console.log(name,res.status,log.slice(-260))
  return res.status
}
async function main(){
  const reuse=process.argv[2]==='--retry-checks'
  if (!reuse) {
  assert(!fs.existsSync('dist') && !fs.existsSync(env.ELECTRON_BUILDER_CACHE))
  const cache=path.join(process.env.LOCALAPPDATA,'electron-builder','Cache')
  fs.cpSync(cache,env.ELECTRON_BUILDER_CACHE,{recursive:true})
  const electron=path.dirname(from('electron'))
  fs.cpSync(electron,'runtime-copy',{recursive:true})
  for(const [file,id] of Object.entries(source.outputs))assert.equal(sha(read(file)),id)
  const cli=from.resolve('electron-builder/cli.js')
  const flags=['--win','nsis','--x64','--publish','never','-c.npmRebuild=false','-c.win.signExecutable=false','-c.electronDist=runtime-copy']
  info.flags=flags
  const packaged=run('package',[cli,...flags])
  if(packaged!==0)process.exitCode=1
  } else {
    const previous=JSON.parse(read('package-result.json'))
    assert.equal(previous.source,info.source)
    assert.equal(previous.output,info.output)
    info.flags=previous.flags
    info.checks.push(previous.checks[0])
    assert.equal(previous.checks[0].code,0)
  }
  if(!fs.existsSync(asar))throw Error('Unpacked resources missing')
  const {extractFile}=await import(require('url').pathToFileURL(from.resolve('@electron/asar')).href)
  const pkg=JSON.parse(extractFile(asar,'package.json').toString())
  assert.equal(pkg.version,info.version)
  assert.equal(pkg.main,from('./package.json').main)
  info.inPackage={version:pkg.version,main:pkg.main,matchedOutputs:0}
  for(const [file,id] of Object.entries(source.outputs)){
    assert.equal(sha(extractFile(asar,path.normalize(file))),id,file)
    info.inPackage.matchedOutputs++
  }
  info.artifacts={}
  const files=[dir+'/EastGenesis.exe',asar,...fs.readdirSync('dist').filter(f=>/\.exe$/.test(f)).map(f=>'dist/'+f)]
  for(const file of files) info.artifacts[file]={size:fs.statSync(file).size,sha256:sha(read(file))}
  console.log('ASAR matches',info.inPackage,files)
  for(const key of ['ui-click','task-loopback','failover-loopback']){
    const check=run(key,['scripts/packaged-'+key+'-required.mjs','--artifact',dir])
    if(check!==0)process.exitCode=1
  }
}
main().catch(e=>{ console.error(e.stack);process.exitCode=1 }).finally(()=>fs.writeFileSync(process.argv[2]==='--retry-checks'?'package-recheck.json':'package-result.json',JSON.stringify(info,null,2)+'\n',{flag:'wx'}))
