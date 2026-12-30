'use strict'
// Compare extracted payloads without running either installer. Run only in an unused QA clone.
const path=require('node:path'),fs=require('node:fs'),assert=require('node:assert/strict'),crypto=require('node:crypto')
const {spawnSync}=require('node:child_process')
const cwd=process.cwd(),read=f=>JSON.parse(fs.readFileSync(f,'utf8'))
const sha=f=>crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex')
const manifest=read('inputs.json'),expected=read(path.join(__dirname,'verified','pre-focus-manifest.json'))
assert.deepEqual(manifest,expected)
assert(!fs.existsSync('compare') && !fs.existsSync('dist') && !fs.existsSync('test-results'))
const result={source:manifest.inputGroupDigest,output:manifest.outputGroupDigest,scope:'Fresh copies of extracted unsigned NSIS payloads only. Same unmodified local click tests in three alternating rounds. Never install.',payloads:{},runs:[]}
fs.mkdirSync('compare')
const labels=['R2-unpacked','trial-unpacked']
for(const [idx,stage] of process.argv.slice(2).entries()){
 const label=labels[idx], v=read(path.join(stage,'verification.json'))
 assert.equal(v.fileCount,idx?437:433)
 assert.equal(v.changedOrMissing.length,0)
 assert.equal(v.extractExit,0)
 assert.equal(v.installer,idx?'782c177445858a3af401edeb3d95bf745921a783d5f0c8989ed6a330ff9f53cb':'e1df5eec9ac4799fa647436a128d6244aa4f3feea0a2c071dad4437164ab3d5e')
 result.payloads[label]={installer:v.installer,files:v.fileCount}
 fs.mkdirSync(label)
 for(const [rel,id] of Object.entries(v.contents)){
  const target=path.resolve(label,rel)
  assert(target.startsWith(path.resolve(label)+path.sep))
  fs.mkdirSync(path.dirname(target),{recursive:true})
  fs.copyFileSync(path.join(stage,'extracted',rel),target,fs.constants.COPYFILE_EXCL)
  assert.equal(sha(target),id)
 }
}
assert.equal(Object.keys(result.payloads).length,2)
const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>/^(path|pathext|systemroot|windir|comspec|programfiles(?:\(x86\))?|programw6432|systemdrive|number_of_processors|processor_architecture|os|lang|programdata|allusersprofile|public)$/i.test(k)))
for(const [key,dir] of Object.entries({APPDATA:'roaming',LOCALAPPDATA:'local',USERPROFILE:'home',HOME:'home',TEMP:'tmp',TMP:'tmp'}))env[key]=path.join(cwd,dir)
Object.assign(env,{CAOGEN_USER_DATA_DIR:path.join(cwd,'tmp','appdata'),CAOGEN_MEMORY_DIR:path.join(cwd,'tmp','memory'),HTTP_PROXY:'http://127.0.0.1:1',HTTPS_PROXY:'http://127.0.0.1:1',NO_PROXY:'127.0.0.1,localhost',npm_config_offline:'true'})
const logFile=l=>path.join(l,'debug.log')
function count(l){return fs.existsSync(logFile(l))?fs.readFileSync(logFile(l),'utf8').split(/\r?\n/).filter(x=>x.includes('locale_file_path.empty()')).length:0}
for(const n of [1,2,3])for (const name of ['task','failover'])for(const label of (n===2?[...labels].reverse():labels)){
 const job='packaged-'+name+'-loopback',file='scripts/'+job+'-required.mjs',key=n+'-'+name+'-'+label
 assert.equal(sha(file),manifest.files[file])
 const before=count(label),t=Date.now()
 const r=spawnSync(process.execPath,[file,'--artifact',label],{cwd,env,encoding:'utf8',timeout:125000,windowsHide:true})
 const entry=read('test-results/'+job+'/latest.json')
 assert.equal(entry.artifact,label)
 assert((entry.status==='passed'&&r.status===0)||(entry.status==='failed'&&r.status===1))
 fs.writeFileSync('compare/'+key+'.json',JSON.stringify(entry,null,2)+'\n',{flag:'wx'})
 result.runs.push({key,name,label,n,code:r.status,status:entry.status,ms:Date.now()-t,warningDelta:count(label)-before,error:entry.error||null})
 console.log(key,r.status,entry.error||entry.status)
 fs.writeFileSync('compare/summary.json',JSON.stringify(result,null,2)+'\n')
}
assert.equal(result.runs.length,12)
