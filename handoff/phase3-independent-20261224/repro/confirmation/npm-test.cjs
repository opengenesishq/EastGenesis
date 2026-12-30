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
const t=Date.now()
const r=spawnSync(process.execPath,[cli,'test'],{env,encoding:'utf8',timeout:720000,windowsHide:true,maxBuffer:28000000})
const log=(r.stdout||'')+'\n'+(r.stderr||'')
fs.writeFileSync(path.join(logs,'npm-confirm-attempt.txt'),log)
const checks=JSON.parse(fs.readFileSync('package.json','utf8')).scripts.test.split('&&').map(s=>s.trim().replace('npm run ',''))
const baseline='test-results/baseline/latest.json'
const base=fs.existsSync(baseline)?JSON.parse(fs.readFileSync(baseline)):null
const output={command:'npm test',code:r.status,error:r.error?.code||null,durationMs:Date.now()-t,scriptCount:checks.length,
  baseline:base?.checks.map(x=>({name:x.name,status:x.status,exitCode:x.exitCode,reason:x.error?.match(/spawnSync npm [A-Z]+/)?.[0]})),
  started:checks.filter(s=>log.split(/\r?\n/).some(line=>/^> [^ ]+@[^ ]+ /.test(line)&&line.endsWith(' '+s)))}
fs.writeFileSync(path.join(report,dest+'.json'),JSON.stringify(output,null,2)+'\n')
console.log(JSON.stringify(output))
process.exitCode=r.status??2
