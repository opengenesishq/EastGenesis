'use strict'
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),{spawnSync}=require('node:child_process')
const root=process.cwd(), temp=path.dirname(root), report=process.env.EG3_REPORTS
const dest=process.argv[2]||'retest'
const results={}
const logs=path.join(temp,'logs')
fs.mkdirSync(logs,{recursive:true})
const tmp=path.join(temp,'tmp')
fs.mkdirSync(tmp,{recursive:true})
const allowed=/^(path|pathext|systemroot|windir|comspec|programfiles(?:\(x86\))?|programw6432|userprofile|appdata|localappdata|homedrive|homepath|username|computername|systemdrive|number_of_processors|processor_architecture|os|lang|programdata|allusersprofile|public)$/i
const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>allowed.test(k)))
Object.assign(env,{TEMP:tmp,TMP:tmp,TMPDIR:tmp,CAOGEN_RUN_REAL_PROVIDER:'',OPENAI_API_KEY:'',ANTHROPIC_API_KEY:'',ANTHROPIC_AUTH_TOKEN:'',npm_config_offline:'true',CAOGEN_USER_DATA_DIR:path.join(tmp,dest+'-userdata'),CAOGEN_MEMORY_DIR:path.join(tmp,dest+'-memory'),NO_PROXY:'localhost,127.0.0.1'})
fs.mkdirSync(env.CAOGEN_USER_DATA_DIR,{recursive:true})
const pathkey=Object.keys(env).find(k=>k.toLowerCase()==='path')
if(fs.existsSync('C:/Program Files/Git/usr/bin/printf.exe')) env[pathkey]+=';C:\\Program Files\\Git\\usr\\bin'

// Launch the unedited npm test command with isolated data and an offline npm configuration.
const h=path.join(tmp,'test-home')
for (const role of ['USERPROFILE','HOME','APPDATA','LOCALAPPDATA']){
  const target=role==='USERPROFILE'||role==='HOME'?h:path.join(h,role)
  fs.mkdirSync(target,{recursive:true})
  env[role]=target
}
Object.assign(env,{npm_config_cache:path.join(tmp,'npm-test-cache'),npm_config_update_notifier:'false',npm_config_userconfig:path.join(tmp,'npm-test-profile.npmrc'),npm_config_audit:'false'})
const cli=path.join(path.dirname(process.execPath),'node_modules/npm/bin/npm-cli.js')

if(!process.env.EG3_ROOT||path.resolve(process.env.EG3_ROOT,'regression')!==root)throw Error('use the temporary regression copy')
const checks=[]
function run(label,command,changes){
  const r=spawnSync(process.execPath,command,{env,encoding:'utf8',timeout:125000,maxBuffer:12000000,windowsHide:true})
  const log=(r.stdout||'')+'\n'+(r.stderr||'')
  fs.writeFileSync(path.join(logs,'probe-'+label+'.txt'),log)
  const row={label,code:r.status,changes:changes||'unmodified separate subcommand'}
  if(r.error)row.error=r.error.code
  const n=log.match(/(\d+)\/(\d+) passed|passed \((\d+)\/(\d+)\)/i)
  if(n)row.counts={passed:+(n[1]||n[3]),total:+(n[2]||n[4])}
  row.passLines=log.split('\n').filter(l=>/^PASS\b|\[PASS\]/.test(l)).length
  checks.push(row)
  fs.writeFileSync(path.join(report,dest+'.json'),JSON.stringify({scope:'Diagnostic controls, never replaces any original exit code',checks},null,2)+'\n')
  console.log(row.label,row.code,row.passLines,JSON.stringify(row.counts||null))
}
function diagnostic(src,label,description,changes){
  const file=path.join(root,'scripts',src)
  const original=fs.readFileSync(file,'utf8')
  let updated=original
  for(const [a,b] of changes){
    if(updated.split(a).length!==2)throw Error('expected 1 anchor: '+src+' '+a)
    updated=updated.replace(a,()=>b)
  }
  const copy=path.join('scripts','independent-'+src)
  if(fs.existsSync(copy)&&fs.readFileSync(copy,'utf8')!==updated)throw Error('would overwrite previous fixture')
  if(!fs.existsSync(copy))fs.writeFileSync(copy,updated,{flag:'wx'})
  run(label,src.endsWith('.ts')?['--import','tsx',copy]:[copy],description)
}
run('brand-restored',[cli,'run','test:eastgenesis-branding:required'],'unchanged after restoring the root Markdown inputs')
diagnostic('product-launch-fixture-runtime.ts','tsx-runtime','invoke same tsx readback via node --import tsx',[
  ["execFileSync(join(process.cwd(), 'node_modules', '.bin', 'tsx'), [","execFileSync(process.execPath, ['--import', 'tsx',"]
])
diagnostic('context-pack-electron-runtime-required.mjs','context-electron','invoke locally installed Electron with same runner and arguments',[
  ["const electron = process.platform === 'win32' ? 'npx.cmd' : 'npx'","import { createRequire } from 'node:module'\nconst electron = createRequire(import.meta.url)('electron')"],
  ["execFileSync(electron, ['electron', runner,","execFileSync(electron, [runner,"]
])
const base=fs.readFileSync('scripts/provider-quick-setup-ui-required.mjs','utf8')
const oldPath=base.match(/path.join\(('[^']+\/test-results\/provider-simple-ui'), stage/)[1]
diagnostic('provider-quick-setup-ui-required.mjs','quick-setup','write captures to the temporary harness profile',[[oldPath,"__dirname"]])
diagnostic('office-revision-lifecycle-required.ts','office-path','compare Windows and POSIX path separators consistently',[
  ['target.workspacePath.startsWith('+String.fromCharCode(96)+'$'+'{cwd}/artifacts/'+String.fromCharCode(96)+')',"target.workspacePath.replaceAll('\\\\','/').startsWith(cwd.replaceAll('\\\\','/')+'/artifacts/')"]
])
diagnostic('task-execution-authority-required.ts','authority-junction','junction to the same temporary target, distinct from the required symlink',[
  ["symlinkSync(f.data, join(f.cwd, 'reports/link'))","symlinkSync(f.data, join(f.cwd, 'reports/link'), 'junction')"],
  ["'test-results', 'task-execution-authority',","'test-results', 'authority-junction',"]
])
diagnostic('browser-research-source-required.mjs','browser-junction','junction for temporary dependency resolution',[
  ["join(root, 'node_modules'), 'dir'","join(root, 'node_modules'), 'junction'"]
])
diagnostic('preparation-portability-required.ts','preparation-junction','directory junction instead of symlink for a temporary test root',[
  ["symlinkSync(external, join(unsafe, 'preparation-drafts'))","symlinkSync(external, join(unsafe, 'preparation-drafts'), 'junction')"]
])
diagnostic('submission-receipt-purge-required.ts','purge-junction','directory junction instead of symlink for a temporary test root',[
  ["symlinkSync(join(outside, 'private', 'session-inputs'), join(dir, 'private', 'session-inputs'))","symlinkSync(join(outside, 'private', 'session-inputs'), join(dir, 'private', 'session-inputs'), 'junction')"]
])
for(const label of ['task-execution-authority-marker','task-execution-authority-purge','task-execution-authority-private-marker','preparation-office-portability']){
 run(label,['--import','tsx','scripts/'+label+'-required.ts'])
}
run('authority-ipc',['scripts/task-execution-authority-ipc-required.mjs'])
process.exitCode=checks.some(t=>t.code!==0)?1:0
