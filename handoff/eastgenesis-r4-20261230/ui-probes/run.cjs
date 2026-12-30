'use strict'
// Run against a built, isolated candidate, never an installed app.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path')
const {createHash}=require('node:crypto'),{spawn}=require('node:child_process')
const assert=require('node:assert/strict')
assert(process.argv[2] && process.argv[3],'node run.cjs <isolated-built-root> <new-result-folder>')
const base=path.resolve(process.argv[2]), out=path.resolve(process.argv[3])
const historical=path.resolve(__dirname,'../../agent-core-repair-20261228')
const digest=f=>createHash('sha256').update(fs.readFileSync(f)).digest('hex')
const inputs=['preview/run.cjs','preview/scene.tsx','ui/electron/run-electron.cjs','ui/electron/electron-flow.cjs',
  ...['verify-public.cjs','verify-header.cjs','verify-header-tall.cjs','fixture-public.tsx','fixture.tsx','fixture-tall.tsx'].map(f=>'ui/long/'+f)]
const direct=['scripts/welcome-task-strategy-required.mjs','scripts/lib/welcome-task-strategy-fixture.tsx','scripts/welcome-personal-task-runtime-required.cjs','scripts/lib/welcome-personal-local-plan.cjs','out/main/desktop.js','out/main/index.js','out/renderer/index.html','out/preload/index.js']
const manifest=path.join(base,'manifest.json')
const bind=()=>{
  if(!fs.existsSync(manifest))return null
  const m=JSON.parse(fs.readFileSync(manifest,'utf8').replace(/^\uFEFF/,''))
  const row={sha256:digest(manifest)}
  for(const [group,label] of [['files','inputGroupDigest'],['support','supportDigest'],['outputs','outputGroupDigest']]){
    const items=m[group]
    assert(Object.keys(items).length>0)
    for(const [name,sha] of Object.entries(items)){
      assert(!path.isAbsolute(name) && !name.split(/[\\/]/).includes('..'))
      assert.equal(digest(path.join(base,name)),sha,name)
    }
    row[label]=createHash('sha256').update(JSON.stringify(items)).digest('hex')
    assert.equal(row[label],m[label],label)
    row[group]=Object.keys(items).length
  }
  return row
}
const versions=()=>Object.fromEntries([...inputs.map(f=>['archive/'+f,digest(path.join(historical,f))]),
  ...direct.map(f=>[f,digest(path.join(base,f))]),['runner',digest(__filename)],
  ['verifier',digest(require.resolve('./verify.cjs'))],['manifest',bind()]])
const hashes=versions()
fs.mkdirSync(out)
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'eg-uiprobes-'))
const original=f=>path.join(temp,path.basename(f))
for(const f of inputs){
  fs.copyFileSync(path.join(historical,f),original(f),fs.constants.COPYFILE_EXCL)
  assert.equal(digest(original(f)),hashes['archive/'+f])
}
// Reproduce Vite's URL import for the new AudioWorklet asset, as done by
// scripts/welcome-task-strategy-required.mjs. Keep the original assertions.
const adapted={}
for(const f of ['run.cjs','verify-public.cjs','verify-header.cjs','verify-header-tall.cjs']){
  const source=fs.readFileSync(original(f),'utf8')
  const marker='setup(build){'
  assert.equal(source.split(marker).length,2)
  let next=source.replace(marker,marker+"build.onLoad({filter:/\\.js$/},args=>args.suffix==='?url&no-inline'?{contents:fs.readFileSync(args.path),loader:'dataurl'}:undefined);")
  if(f==='run.cjs'){
    assert(next.includes("Object.keys(build.metafile.inputs);"))
    next=next.replace("Object.keys(build.metafile.inputs);","Object.keys(build.metafile.inputs).map(f=>f.split('?')[0]);")
  }
  fs.writeFileSync(original(f),next)
  adapted[f]=digest(original(f))
}
// Old UI fixtures predate matchesDraft(). Match the current synthetic IPC
// schema in scripts/fixtures/composer-outbound-preview.jsx for the same S3 draft.
{
  const f=original('scene.tsx')
  let scene=fs.readFileSync(f,'utf8')
  const replace=(target,value)=>{
    assert.equal(scene.split(target).length,2)
    scene=scene.replace(target,value)
  }
  replace("id:'img',bytes:5328","id:'img',hash:'a'.repeat(64),bytes:5328")
  replace("id:'doc',bytes:7412","id:'doc',hash:'c'.repeat(64),bytes:7412")
  replace("return {receiver:{providerId:'mock'",[
    "const items=[{kind:'user_prompt',decision:'included'}]",
    "for(const [kind,files] of [['image',images],['document',documents]])for(const file of files){",
    "  items.push({kind:kind+'_attachment',decision:'included',id:'message:'+kind+':'+file.id,",
    "    digest:'sha256:'+file.hash,bytes:file.bytes,dataClass:file.dataClass??'S2'})",
    "}",
    "return {sessionId,schemaVersion:1,outboundPreviewDigest:'sha256:'+window.reads.length.toString(16).padStart(64,'0'),receiver:{providerId:'mock'"
  ].join('\n'))
  replace("items:[{decision:'included'}]","items")
  fs.writeFileSync(f,scene)
  adapted['scene.tsx']=digest(f)
}
// Source-search fixtures have a blank draft. Match their simulated receiver to
// the selected auto model so they do not render a spurious preview warning.
for(const name of ['fixture.tsx','fixture-public.tsx','fixture-tall.tsx']){
  const f=original(name), source=fs.readFileSync(f,'utf8')
  const key="case 'previewOutboundContext':return {receiver:{providerId:'local',model:'small'"
  assert.equal(source.split(key).length,2)
  const value="case 'previewOutboundContext':return {sessionId:id,schemaVersion:1,outboundPreviewDigest:'sha256:'+'d'.repeat(64),receiver:{providerId:'local',model:'auto'"
  fs.writeFileSync(f,source.replace(key,value))
  adapted[name]=digest(f)
}
const rel=f=>path.relative(temp,path.join(out,f))
assert(!path.isAbsolute(rel('preview')),'Use an evidence folder on the same drive as the temporary directory')
const calls={
  filters:[original('run-electron.cjs'),base,path.join(out,'filters'),'candidate'],
  mode:[direct[0],path.join(out,'mode')],
  layout:[original('run.cjs'),rel('layout')],
  find:[original('verify-public.cjs'),base,rel('find')],
  runtime:['--import','tsx',direct[2],path.join(out,'runtime.json')],
  history:[original('verify-header.cjs'),base,rel('history')],
  tall:[original('verify-header-tall.cjs'),base,rel('tall')],
  css:[original('run.cjs'),rel('css'),'--built']
}
const report={started:new Date().toISOString(),hashes,adapted,steps:{},complete:false}
const save=()=>fs.writeFileSync(path.join(out,'runs.json'),JSON.stringify(report,null,2)+'\n')
save()
const scrub=s=>[base,temp,out,process.env.USERPROFILE].filter(Boolean).reduce((v,f)=>v.replaceAll(f,'[local]').replaceAll(f.replaceAll('\\','/'),'[local]').replaceAll(f.replaceAll('\\','\\\\'),'[local]'),s)
const todo=Object.keys(calls)
async function worker(){
  while(todo.length){
    const name=todo.shift()
    const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>/^(path|pathext|systemroot|windir|comspec|programfiles(?:\(x86\))?|programw6432|homedrive|systemdrive|number_of_processors|processor_architecture|os|lang|programdata|allusersprofile|public)$/i.test(k)))
    // Browser launch needs Windows' standard paths. Chromium receives a fresh
    // --user-data-dir in every script. App data and runtime profiles stay isolated.
    const chrome=!['filters','runtime'].includes(name)
    for(const key of ['TEMP','TMP','APPDATA','LOCALAPPDATA','USERPROFILE','HOME','CAOGEN_USER_DATA_DIR','CAOGEN_MEMORY_DIR']){
      if(chrome && process.env[key] && !key.startsWith('CAOGEN_')){env[key]=process.env[key];continue}
      env[key]=path.join(temp,name,key==='HOME'?'USERPROFILE':key)
      fs.mkdirSync(env[key],{recursive:true})
    }
    const step=report.steps[name]={started:new Date().toISOString(),exit:null}
    save()
    const proc=spawn(process.execPath,calls[name],{cwd:base,env,windowsHide:true,stdio:['ignore','pipe','pipe']})
    let output=''
    for(const stream of [proc.stdout,proc.stderr])stream.setEncoding('utf-8').on('data',chunk=>{output+=chunk})
    const [exit,signal]=await new Promise(resolve=>proc.once('close',(...args)=>resolve(args)))
    fs.writeFileSync(path.join(out,name+'.log'),scrub(output))
    Object.assign(step,{exit,signal,ended:new Date().toISOString()})
    save()
    console.log(name,exit,signal||'')
  }
}
async function main(){
  await Promise.all(Array.from({length:4},worker))
  assert.deepEqual(versions(),hashes,'Candidate or probe changed during UI verification')
  report.complete=Object.values(report.steps).every(s=>s.exit===0)
  report.ended=new Date().toISOString()
  save()
  if(!report.complete) process.exitCode=1
  require('./verify.cjs')(base,out)
}
main().catch(error=>{console.error(scrub(error.message));process.exitCode=1})
