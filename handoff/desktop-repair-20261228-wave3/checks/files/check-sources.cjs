'use strict'
const fs=require('node:fs'),path=require('node:path')
const tmp=__dirname+'/',trial=process.argv[2],w='src/renderer/src/components/workbench/'
const files=fs.readdirSync(w).filter(f=>/^(?:DiffPanel|FilePanel|file-panel-tree|HtmlFileWorkspace|PreviewPanel|PreviewRenderer|PullRequestWorkspace|RefactorPanel|Worktree.*)\.tsx$/.test(f)).concat(fs.readdirSync(w+'office-revision').filter(f=>f.endsWith('.tsx')).map(f=>'office-revision/'+f))
const crypto=require('node:crypto'),hash=f=>crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex')
const d=tmp+trial+'/',r=JSON.parse(fs.readFileSync(d+'report.json','utf8'))
const verified=Object.fromEntries(Object.entries(r.inputs).map(([key,h])=>[key,hash(key.startsWith('src/')?key:tmp+key)===h]))
const mismatch=Object.keys(verified).filter(k=>!verified[k])
const screenshots=Object.fromEntries(r.screens.map(f=>[f,hash(d+f)]))
const counts={},filesSummary={}
for(const f of files){
 const actual=fs.readFileSync(w+f,'utf8'),basePath=process.env.TEMP+'/eg-ui-wave3-20261228-1138/rc/baseline/'+w+f
 if(!fs.existsSync(basePath)){console.log('missing baseline',basePath);continue}
 const base=fs.readFileSync(basePath,'utf8')
 const entries=s=>[...s.matchAll(/<(EGButton bare|EGButton|EGCheck|EGSelect|EGInput|EGTextarea|input|button|select|textarea)\b/g)].map(m=>m[1])
 const raw=s=>entries(s).filter(k=>/^(?:button|input|select|textarea)$/.test(k)).length
 for(const tag of entries(actual))counts[tag]=(counts[tag]||0)+1
 const data=(s)=>[...s.matchAll(/\bdata-[a-zA-Z0-9_-]+/g)].map(m=>m[0]).sort()
 filesSummary[f]={before:raw(base),after:raw(actual),controls:entries(actual).length,dataSelectorsEqual:JSON.stringify(data(base))===JSON.stringify(data(actual)),baselineHash:hash(basePath)}
}
console.log({trial,counts,baseline:Object.values(filesSummary).reduce((a,b)=>a+b.before,0),remaining:Object.values(filesSummary).reduce((a,b)=>a+b.after,0),mismatch,changedData:Object.entries(filesSummary).filter(([_,v])=>!v.dataSelectorsEqual).map(([k])=>k)})
if(mismatch.length||!r.checks.every(c=>c.pass)||r.errors.length||r.warnings.length||r.network.length||r.result!=='passed')throw Error('mismatch/failure')
fs.writeFileSync(d+'verified-sources.json',JSON.stringify({verified,hashes:r.inputs,report:hash(d+'report.json'),screenshots,counts,filesSummary,checks:r.checks.length},null,2)+'\n')
const previous=JSON.parse(fs.readFileSync(path.join(__dirname,'..','files-final','run-bFvo8Y','report.json'),'utf8'))
const differences=Object.entries(previous.inputs).filter(([k,h])=>h!==r.inputs[k]).map(([k,h])=>({source:k,previous:h,current:r.inputs[k]}))
const reconciliation={initial:Object.keys(previous.inputs).length,final:Object.keys(r.inputs).length,matches:Object.keys(previous.inputs).length-differences.length,changed:differences,added:Object.keys(r.inputs).filter(k=>!previous.inputs[k]),verifiedCurrent:Object.keys(verified).length-mismatch.length,frames:r.frames.length,checks:r.checks.length,screens:r.screens.length,errors:r.errors.length,warnings:r.warnings.length,network:r.network.length,script:hash(__filename)}
console.log(reconciliation)
fs.writeFileSync(d+'reconciled.json',JSON.stringify(reconciliation,null,2)+'\n')

