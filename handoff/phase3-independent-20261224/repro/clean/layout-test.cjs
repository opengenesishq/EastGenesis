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
function run(name,args,options={}) {
 const exe=options.exe||process.execPath
 const t=Date.now()
 const r=spawnSync(exe,args,{env:{...env,...(options.extra||{})},encoding:'utf8',timeout:options.timeout||120000,windowsHide:true,maxBuffer:4000000})
 const stdout=r.stdout||'',stderr=r.stderr||''
 const log=stdout+'\n'+stderr+'\n'+(r.error?.message||'')
 fs.writeFileSync(path.join(logs,dest+'-'+name+'.txt'),log)
 const summary=results[name]={command:(exe===process.execPath?'node':'electron')+' '+args.join(' '),code:r.status,durationMs:Date.now()-t}
 if(r.error) summary.error=r.error.code
 if(options.json && stdout.trim()) {
   const raw=JSON.parse(stdout)
   if(raw.counts) summary.counts=raw.counts
   else if(raw.checks) summary.counts={passed:raw.checks.filter(c=>c.correct).length,total:raw.checks.length}
   fs.writeFileSync(path.join(report,name+'.json'),JSON.stringify(raw,null,2)+'\n')
 }
 if(options.file && fs.existsSync(options.file)) {
   const raw=JSON.parse(fs.readFileSync(options.file,'utf8'))
   const checks=Array.isArray(raw.results) ? raw.results : Array.isArray(raw.checks) ? raw.checks : []
   if(!checks.length) summary.reportStatus=raw.status??(typeof raw.checks==='number'?raw.checks:undefined)
   summary.counts={passed:checks.filter(c=>typeof c==='string'||(c.ok===true||c.status==='passed'||c.passed===true)).length,total:checks.length}
   summary.failing=checks.filter(c=>c?.ok===false||c?.status==='failed'||c?.passed===false).map(c=>c.name||c.id)
   if(raw.releaseClaim!==undefined) summary.releaseClaim=raw.releaseClaim
   if(checks.length && checks[0].name!==undefined) summary.checks=checks.map(c=>({name:c.name,status:c.status}))
   if(raw.requestPaths)summary.requestPaths=raw.requestPaths
 }
 if(summary.counts?.total===0) delete summary.counts
 if(/spawnSync npx\.cmd EINVAL/.test(log))summary.error='spawnSync npx.cmd EINVAL'
 if(/\bEPERM\b.*symlink/i.test(log)) summary.error='EPERM symlink'
 const count=log.match(/(\d+) passed, (\d+) failed/i)
 if(count)summary.counts={passed:+count[1],total:+count[1]+(+count[2])}
 fs.writeFileSync(path.join(report,dest+'.json'),JSON.stringify(results,null,2)+'\n')
 console.log(name,r.status,summary.error||'',JSON.stringify(summary.counts||[]).slice(0,300))
}
run('layout',['layout-inventory.mjs'],{timeout:120000})
process.exitCode=results.layout.code===0?0:1

