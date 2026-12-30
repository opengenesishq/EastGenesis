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
const h=path.join(tmp,'npm-confirm-home')
for(const item of ['Downloads','Desktop','Documents','Pictures','Music','Videos'])fs.mkdirSync(path.join(h,item),{recursive:true})
for (const role of ['USERPROFILE','HOME','APPDATA','LOCALAPPDATA']){
  const target=role==='USERPROFILE'||role==='HOME'?h:path.join(h,role)
  fs.mkdirSync(target,{recursive:true})
  env[role]=target
}
Object.assign(env,{npm_config_cache:path.join(tmp,'npm-test-cache'),npm_config_update_notifier:'false',npm_config_userconfig:path.join(tmp,'npm-test-profile.npmrc'),npm_config_audit:'false'})
const cli=path.join(path.dirname(process.execPath),'node_modules/npm/bin/npm-cli.js')

const all=JSON.parse(fs.readFileSync('package.json','utf8')).scripts
const names=all.test.split('&&').map(s=>s.trim().replace('npm run ',''))
const checks=[]
function runOne(name,cmd){
  const started=Date.now()
  const r=spawnSync(process.execPath,[cli,...cmd],{env,encoding:'utf8',timeout:230000,maxBuffer:30000000,windowsHide:true})
  const log=(r.stdout||'')+'\n'+(r.stderr||'')
  fs.writeFileSync(path.join(logs,dest+'-'+name.replaceAll(':','_')+'.txt'),log)
  const failure=['spawnSync npx.cmd EINVAL','spawnSync npm ENOENT','EPERM','ENOENT','ERR_MODULE_NOT_FOUND','AssertionError','TimeoutError','Error: Waiting','routing (across providers) is not the visible default scope'].find(k=>log.includes(k))
  const phases=all[name]?.split('&&')||[]
  const row={name,code:r.status,subcommands:phases.length,elapsedMs:Date.now()-started}
  if (r.error)row.executionError=r.error.code
  if (row.code!==0&&failure)row.observed=failure
  checks.push(row)
  console.log(name,row.code,row.observed||'')
  const doc={command:'npm run <name>, each group started independently',targetCount:names.length,previouslyBlocked:'test:baseline',
    reached:checks.length,passed:checks.filter(t=>t.code===0).length,checks}
  fs.writeFileSync(path.join(report,dest+'.json'),JSON.stringify(doc,null,2)+'\n')
}
for (const name of names.slice(1)) {
 if(!/^test:[a-z0-9:-]+$/.test(name))throw Error('unexpected package script')
 if(name==='test:provider-quick-setup-ui:required') {
   const probe=fs.readFileSync('scripts/provider-quick-setup-ui-required.mjs','utf8')
   const target=probe.match(/path[.]join[(]'([^']+provider-simple-ui)', stage/)?.[1]
   if(!target || fs.existsSync(path.resolve(target)))throw Error('check the screenshot destination in the isolated harness')
 }
 runOne(name,['run',name])
}
process.exitCode=checks.every(t=>t.code===0)?0:1

