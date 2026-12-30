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


const args=['--import','tsx','scripts/office-revision-lifecycle-required.ts']
const r=spawnSync(process.execPath,args,{env,encoding:'utf8',timeout:100000,maxBuffer:9000000,windowsHide:true})
const log=(r.stdout||'')+'\n'+(r.stderr||'')
fs.writeFileSync(path.join(logs,dest+'-office-second.txt'),log)
const out={command:'node '+args.join(' '),reason:'standalone confirmation of failing second subcommand in test:office-local-revision:required',code:r.status,passes:log.split(/\r?\n/).filter(x=>x.startsWith('PASS ')),hasError:r.status!==0}
fs.writeFileSync(path.join(report,dest+'.json'),JSON.stringify(out,null,2)+'\n',{flag:'wx'})
console.log(out)
if(r.status!==0)console.log(log.replaceAll(temp,'...').slice(-1100))
process.exitCode=r.status||0

