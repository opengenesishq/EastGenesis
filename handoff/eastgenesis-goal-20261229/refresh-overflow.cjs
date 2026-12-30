'use strict'
// Retain only this disposable runner's local profile. The source tests, application
// and renderer checks are unchanged. Derive the 13 minimal event views from disk.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{spawnSync}=require('node:child_process'),{createHash}=require('node:crypto')
const base=process.cwd(),local=path.join(base,'tmp'),shortPath=process.argv[2]==='short',tmp=shortPath?require('os').tmpdir():local
assert(fs.existsSync('inputs.json')&&!fs.existsSync('.git')&&fs.existsSync(tmp))
const label='scripts/context-pack-electron-runtime-required.mjs'
const old=fs.readFileSync(label,'utf8')
const copy=old.replace('rmSync(tempRoot, { recursive: true, force: true })',"writeFileSync(path.join(repoRoot,'profile-path.txt'),tempRoot,{flag:'wx'})")
assert.notEqual(copy,old)
fs.writeFileSync('retain-profile.mjs',copy,{flag:'wx'})
function run(file,args){
 const outputTmp=file==='retain-profile.mjs'?tmp:local
 const env={...process.env,TEMP:outputTmp,TMP:outputTmp,CAOGEN_USER_DATA_DIR:path.join(local,'home')}
 for(const k of Object.keys(env))if(/^(OPENAI|ANTHROPIC|GEMINI|GOOGLE|AZURE|AWS|MOONSHOT|KIMI)_|^ELECTRON_(RUN_AS_NODE|RENDERER_URL)|_API_KEY$/i.test(k))delete env[k]
 const r=spawnSync(process.execPath,[file,...args],{encoding:'utf8',env,windowsHide:true,timeout:180000})
 console.log(file,r.status,r.stdout.trim().slice(-156),r.stderr.trim().slice(-126))
 assert.equal(r.status,0)
 return r.status
}
const engine=run('retain-profile.mjs',[])
const profile=fs.readFileSync('profile-path.txt','utf8')
assert(path.dirname(path.resolve(profile))===path.resolve(tmp)&&/^caogen-context-pack-electron-[a-z0-9]+$/i.test(path.basename(profile)))
const paths=fs.readdirSync(profile,{recursive:true}).filter(n=>n.endsWith('.jsonl')&&n.includes('overflow-'))
console.log('streams',paths.length,paths.slice(0,2))
const emitted={},references={},receipts={}
for(const name of paths){
 const key=path.basename(name).match(/overflow-((?:chat|responses|anthropic)-[a-z]+)\.jsonl$/)?.[1]
 if(!key)continue
 const events=fs.readFileSync(path.join(profile,name),'utf8').trim().split(/\r?\n/).map(JSON.parse)
 const list=events.filter(r=>(r.event??r).kind==='turn-result')
 assert.equal(list.length,1,name)
 const ev=list[0]
 const identity=[ev.streamId,ev.eventId,ev.seq,(ev.event??ev).isError]
 if(path.basename(path.dirname(name))==='event-receipts'){receipts[key]=identity;continue}
 assert.equal(path.basename(path.dirname(name)),'transcripts')
 references[key]=identity
 const {kind,subtype,isError,messageId,contextOverflow}=ev.event
 const clean=JSON.parse(JSON.stringify({kind,subtype,isError,messageId,contextOverflow}))
 if(emitted[key])assert.deepEqual(emitted[key],clean)
 emitted[key]=clean
}
const values=Object.fromEntries(Object.keys(emitted).sort().map(k=>[k,emitted[k]]))
assert.equal(Object.keys(values).length,13)
assert.deepEqual(references,receipts)
const dest='fresh-events.json'
fs.writeFileSync(dest,JSON.stringify(values,null,2)+'\n',{flag:'wx'})
const prior=JSON.parse(fs.readFileSync('turn-results.json','utf8'))
const differences={}
for(const [k,x] of Object.entries(values)){
 const old=structuredClone(prior[k]),now=structuredClone(x)
 if(old.contextOverflow&&now.contextOverflow){
   const a=old.contextOverflow.used,b=now.contextOverflow.used
   if(a!==b)differences[k]={before:a,now:b,delta:b-a}
   delete old.contextOverflow.used;delete now.contextOverflow.used
 }
 assert.deepEqual(now,old,k)
}
const browser=run('scripts/composer-overflow-required.mjs',['fresh-ui',dest])
const check=JSON.parse(fs.readFileSync('fresh-ui/results.json','utf8'))
const digest=f=>createHash('sha256').update(fs.readFileSync(f)).digest('hex')
assert(check.passed&&check.eventFileSha256===digest(dest)&&check.checks.length===130)
const report={profilePathCharacters:path.join(profile,'user-data').length,quotedPathBytes:Buffer.byteLength(JSON.stringify(path.join(profile,'user-data'))),scope:'Unchanged overflow checks. Read only the test transcripts. Auxiliary runner preserved its temporary folder.',engine,browser,driver:digest(label),modifiedRunner:digest('retain-profile.mjs'),transcriptFiles:Object.keys(references).length,matchedLightweightReceipts:Object.keys(receipts).length,prior:digest('turn-results.json'),fresh:digest(dest),differences,checked:check.checks.length}
fs.writeFileSync('regenerated.json',JSON.stringify(report,null,2)+'\n',{flag:'wx'})
console.log(JSON.stringify(report))
