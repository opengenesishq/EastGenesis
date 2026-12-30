// Local text-only QA for the release policy. Never opens a real package.
// Requires the repository's guarded text-fixture subprocess from the 2026-12-17 review.
'use strict'
const fs=require('node:fs'), p=require('node:path'), os=require('node:os')
const {spawnSync,spawn}=require('node:child_process')
const source=process.cwd()
const work=fs.mkdtempSync(p.join(os.tmpdir(),'eg-preview-gate-test-'))
const checks=[]
function save(f,x){fs.mkdirSync(p.dirname(f),{recursive:true});fs.writeFileSync(f,x)}
function prepare(name){
  const cwd=p.join(work,'fixture-'+name)
  for(const input of ['scripts/write-build-log.mjs','scripts/validate-build-uniqueness.mjs','scripts/lib/update-manifest-common.mjs',
    'scripts/validate-windows-signing.mjs','scripts/lib/release-provenance.cjs','electron-builder.release.cjs','electron-builder.windows-preview.cjs',
    'package.json','resources/installer.nsh']){
    save(p.join(cwd,input),fs.readFileSync(p.join(source,input)))
  }
  return cwd
}
for(const dep of ['js-yaml','argparse'])fs.cpSync(p.join(source,'node_modules',dep),p.join(work,'node_modules',dep),{recursive:true})
fs.copyFileSync(p.join(source,'test-results/p0-review-20261217/ledger-next/mock-signing.cjs'),p.join(work,'mock-signing.cjs'))
function call(cwd,argv){
  const r=spawnSync(process.execPath,argv,{cwd,encoding:'utf8',windowsHide:true,timeout:20000})
  if(r.error)throw r.error
  if(![0,1].includes(r.status)||/ERR_MODULE_NOT_FOUND|Cannot find module/.test(r.stderr))throw Error('invalid fixture')
  return r
}
function compare(name,expected,actual,details={}){
  checks.push({name,expected,actual,matched:JSON.stringify(expected)===JSON.stringify(actual),...details})
}
const install='dist/EastGenesis Setup 0.1.9.exe',other='dist/EastGenesis Setup 0.1.10.exe'
const app='dist/win-unpacked/EastGenesis.exe',pkg=JSON.parse(fs.readFileSync('package.json','utf8'))
if(pkg.version!=='0.1.9')throw Error('review fixtures target 0.1.9')
for(const [id,fixtures,options,expected] of [
  ['control-pair',{[install]:'valid',[app]:'valid'},[],0],
  ['control-invalid-app',{[install]:'valid',[app]:'invalid'},[],1],
  ['control-missing-default-app',{[install]:'valid'},[],1],
  ['missing-selected-app',{[install]:'valid'},['--app-exe','dist/absent.exe'],1],
  ['only-other-version',{[other]:'valid',[app]:'valid'},[],1],
  ['selected-different-version',{[other]:'valid',[app]:'valid'},['--artifact',other],1],
  ['not-two-distinct-files',{[install]:'valid'},['--app-exe',install],1],
  ['positive-selected-pair',{[install]:'valid',[app]:'valid',[other]:'valid'},['--app-exe',app,'--artifact',install],0]
]){
  const cwd=prepare('s-'+id)
  for(const [file,state] of Object.entries(fixtures))save(p.join(cwd,file),state)
  const r=call(cwd,['--require',p.join(work,'mock-signing.cjs'),'scripts/validate-windows-signing.mjs',...options])
  const observed=r.stdout.split(/\r?\n/).filter(line=>line.startsWith('[MOCK] ')).map(s=>s.split(' ').slice(1,-1).join(' ').replaceAll('\\','/'))
  if(!observed.length)throw Error('signature fixture did not run')
  compare('REL-02/'+id,expected,r.status,{tested:observed,distinctFiles:new Set(observed).size})
}
const dir=prepare('history'), logfile='build-log.json'
const history=folder=>p.join(dir,folder,logfile)
const write=folder=>['scripts/write-build-log.mjs','--dir',folder]
const verify=folder=>['scripts/validate-build-uniqueness.mjs','--dist',folder,'--platform','all']
const artifact=p.basename(install)
for(const [id,data] of [
  ['null-field',{version:null}],['empty-digest',{sha512:''}],['empty-channel',{channel:''}],['wrong-type',{version:19,artifact:[] }],['invalid-digest',{sha512:'not-a-digest'}]
]){
  save(p.join(dir,id,artifact),'version nine')
  if(call(dir,write(id)).status)throw Error('fixture creation failed')
  const prev=JSON.parse(fs.readFileSync(history(id),'utf8'))[0]
  const invalid=JSON.stringify([{...prev,...data}])
  save(history(id),invalid)
  save(p.join(dir,id,p.basename(other)),'version ten')
  compare('REL-01/'+id+'/verify',1,call(dir,verify(id)).status)
  const result=call(dir,write(id))
  const preserved=fs.readFileSync(history(id),'utf8')===invalid
  compare('REL-01/'+id+'/write',{exit:1,preserved:true},{exit:result.status,preserved})
}
for(const [id,sibling,expected] of [
  ['different-arch','EastGenesis Setup 0.1.9-arm64.exe',0],
  ['different-platform','EastGenesis-0.1.9-x64.dmg',0],
  ['same-type-different-content','EastGenesis Setup 0.1.9-x64-v2.exe',1],
  ['different-channel','EastGenesis-unsigned-preview-0.1.9-x64.exe',0],
  ['different-version','EastGenesis Setup 0.1.10-x64.exe',0]
]){
  save(p.join(dir,id,'EastGenesis Setup 0.1.9-x64.exe'),'windows x64 sample')
  save(p.join(dir,id,sibling),'distinct sample')
  const run=call(dir,verify(id))
  compare('REL-01/'+id,expected,run.status,{collisionReported:/maps to \d+ different builds/.test(run.stderr)})
}
const raceDir='test-writes'
save(p.join(dir,raceDir,artifact),'win')
save(p.join(dir,raceDir,'EastGenesis-unsigned-preview-0.1.9.exe'),'preview')
const target=history(raceDir), original='[]\n'
save(target,original)
// Synchronize two writers immediately after reading THIS NEW TEXT FIXTURE only.
// Also simulate a prefix-only filesystem write. Production scripts are byte copies.
const hook=p.join(dir,'io-fixture.cjs')
save(hook,(
function ioFixture(){
  const fs=require('node:fs'),p=require('node:path')
  if(process.cwd()!==__dirname||!p.basename(__dirname).startsWith('fixture-'))throw Error('fixture-only')
  const dir=p.join(__dirname,'test-writes')
  const target=p.join(dir,'build-log.json')
  const mode=process.env.EG_TEST_MODE
  if(!['release','preview','partial'].includes(mode))throw Error('unknown test mode')
  const read=fs.readFileSync,write=fs.writeFileSync
  if(mode==='partial'){
    fs.writeFileSync=function(filename,data,...etc){
      if(filename===target){write(filename,Buffer.from(data).subarray(0,9));throw Error('simulated partial write')}
      return write(filename,data,...etc)
    }
  }else{
    fs.readFileSync=function(filename,...etc){
      const value=read(filename,...etc)
      if(filename===target){
        write(p.join(dir,mode+'.read'),'ok')
        const end=Date.now()+4000,expected=p.join(dir,(mode==='release'?'preview':'release')+'.read')
        while(!fs.existsSync(expected)&&Date.now()<end)Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,15)
      }
      return value
    }
  }
  require('node:module').syncBuiltinESMExports()
}).toString().replace(/^function ioFixture\(\)\{/,'').replace(/\}\s*$/,''))
async function runWrite(mode){
  const args=['--require',hook,...write(raceDir)]
  if(mode!=='partial')args.push('--channel',mode)
  return new Promise((resolve,reject)=>{
    const child=spawn(process.execPath,args,{cwd:dir,env:{...process.env,EG_TEST_MODE:mode},windowsHide:true,stdio:'ignore',timeout:14000})
    child.once('error',reject)
    child.once('exit',code=>resolve(code))
  })
}
async function main(){
  const exit=await Promise.all([runWrite('release'),runWrite('preview')])
  const logged=JSON.parse(fs.readFileSync(target,'utf8'))
  const channels=logged.map(r=>r.channel)
  const intact=exit.every((code,i)=>code!==0||channels.includes(['release','preview'][i]))
  compare('REL-01/concurrent-successes-durable',true,intact,{exit,channelCount:new Set(channels).size,readMarkers:['release','preview'].map(s=>fs.existsSync(p.join(dir,raceDir,s+'.read')))})
  save(target,original)
  const code=await runWrite('partial')
  compare('REL-01/partial-write-fault',{exit:1,preserved:true},{exit:code,preserved:fs.readFileSync(target,'utf8')===original})
  console.log(JSON.stringify({scope:'Validation behavior only. Local text fixtures. Simulated verifier and write failures. No signing or publication.',targetVersion:pkg.version,
    counts:Object.fromEntries(['REL-01','REL-02'].map(key=>{const list=checks.filter(c=>c.name.startsWith(key));return [key,{passed:list.filter(c=>c.matched).length,total:list.length}]})),checks},null,2))
  process.exitCode=checks.some(c=>!c.matched)?1:0
}
main().catch(e=>{console.error(e);process.exitCode=2})

