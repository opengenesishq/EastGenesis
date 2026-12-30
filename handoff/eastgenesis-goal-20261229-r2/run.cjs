const fs = require('fs'), path=require('path'),{spawnSync}=require('child_process'),base=process.cwd()
const env={ ...process.env, APPDATA:base+'/roaming',LOCALAPPDATA:base+'/local',USERPROFILE:base+'/home',HOME:base+'/home',TEMP:base+'/tmp',TMP:base+'/tmp',npm_config_update_notifier:'false',npm_config_offline:'true',npm_config_cache:base+'/tmp/cache',CAOGEN_USER_DATA_DIR:base+'/tmp/app-data',CAOGEN_MEMORY_DIR:base+'/tmp/memory'}
for(const key of Object.keys(env))if(/^(?:OPENAI|ANTHROPIC|GEMINI|GOOGLE|AZURE|AWS|MOONSHOT|KIMI)_|^ELECTRON_(?:RUN_AS_NODE|RENDERER_URL)|^CAOGEN_(?:REPO_ROOT|RUN_REAL_PROVIDER|UI_CLICK)|_API_KEY$/i.test(key))delete env[key]
const set=process.argv[2]
const args=process.argv.slice(3)
let results=[]
for(const name of args){
 const cmd= name.startsWith('npm:')?['npm','run',name.slice(4)]:name.startsWith('tsx:')?['node','--import','tsx','scripts/'+name.slice(4)]:['node','scripts/'+name]
 if (/^npm:test:(agent-resilience|agent-core|task-billing|agent-continuity|welcome-task|outbound-context|desktop-controls):required$/.test(name)) { for(const key of ['USERPROFILE','HOME','APPDATA','LOCALAPPDATA']) env[key]=process.env[key] }
 if(name.startsWith('proof:')){
  const mode=name.split(':')[1]
  if(!['original','plain','explicit'].includes(mode))throw Error('variant')
  cmd.splice(1,1,'scripts/context-fidelity-loopback-required.cjs',mode,mode)
 }
 if(name==='desktop-form-matrix-required.mjs')cmd.push('forms')
 if(name==='desktop-control-inventory-required.mjs')cmd.push('control-inventory.json')
 if(name==='composer-outbound-preview-required.mjs')cmd.push('preview')
 if(name==='request-budget-reconciliation-required.mjs')cmd.push('settlement.json')
 if(name==='provider-first-save-restart-loopback-required.cjs')cmd.push('profile-restart')
 if(name==='provider-context-loopback-required.cjs')cmd.push('all','provider-full')
 if(['desktop-form-matrix-required.mjs','composer-outbound-preview-required.mjs','plan-budget-press-required.cjs','composer-overflow-required.mjs','context-fidelity-loopback-required.cjs'].includes(name)){
  for(const key of ['USERPROFILE','HOME','APPDATA','LOCALAPPDATA']) env[key]=process.env[key]
 }
 if(name==='plan-budget-press-required.cjs')cmd.push('press')
 if(name==='context-fidelity-loopback-required.cjs')cmd.push('fidelity')
 if(name==='composer-overflow-required.mjs')cmd.push('overflow','turn-results.json')
 const file=cmd[0]==='npm'?process.env.ComSpec:process.execPath
 const opt=cmd[0]==='npm'?['/d','/c','npm.cmd','run',cmd[2]]:cmd.slice(1)
 const start=Date.now(),result=spawnSync(file,opt,{env,encoding:'utf8',windowsHide:true,timeout:1100000,maxBuffer:8e6})
 const log=[result.stdout,result.stderr,result.error?.message].filter(Boolean).join('\n')
 const clean=log.replaceAll(base.replaceAll('\\','\\\\'),'<fixture>').replaceAll(process.env.USERPROFILE.replaceAll('\\','\\\\'),'<profile>').replaceAll(base,'<fixture>').replaceAll(base.replaceAll('\\','/'),'<fixture>').replaceAll(process.env.USERPROFILE,'<profile>').replaceAll(process.env.USERPROFILE.replaceAll('\\','/'),'<profile>')
 const id=name.replaceAll(':','_').replace(/\.[cmt]?js$|\.ts$/,'')
 fs.writeFileSync(base+'/logs/'+id+'.txt',clean)
 console.log(id,result.status,clean.trim().slice(-205))
 results.push({id,command:cmd.join(' '),code:result.status,signal:result.signal,ms:Date.now()-start})
 fs.writeFileSync(base+'/'+set+'-run.json',JSON.stringify(results,null,2))
}
if(results.some(r=>r.code!==0))process.exitCode=1
