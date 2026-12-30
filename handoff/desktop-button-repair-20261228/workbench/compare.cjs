'use strict'
const path=require('node:path'),fs=require('node:fs'),crypto=require('node:crypto')
const folder=__dirname,hash=f=>crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex')
const read=name=>JSON.parse(fs.readFileSync(path.resolve(folder,name),'utf8'))
const [probe,extra,files]=process.argv.slice(2)
if(![probe,extra,files].every(x=>/^run-[\w-]+$/.test(x)))throw new Error('Expected three run directories')
const prior=read('prior/buttons.json'),current=read(probe+'/buttons.json'),supplement=read('additional/'+extra+'/additional.json'),regression=read('files/'+files+'/report.json')
const report={inputs:{},checks:[],comparisons:[],results:{},result:'incomplete'}
const check=(name,ok,data)=>{report.checks.push({name,pass:!!ok,data});if(!ok)console.warn(name,data)}
for(const [base,run,s] of [['',probe,current],['additional/',extra,supplement],['files/',files,regression]]){
 const inputs=s.sources||s.inputs
 const drift=Object.keys(inputs).filter(f=>hash(f.startsWith('src/')?f:path.resolve(folder,base,f))!==inputs[f])
 const screenshots=Array.isArray(s.screens)?Object.fromEntries(s.screens.map(f=>[f,hash(path.resolve(folder,base,run,f))])):s.screens
 report.results[base+run]={result:s.result,sha256:screenshots,checks:s.checks.length,frames:s.frames.length,productSources:Object.keys(inputs).filter(k=>k.startsWith('src/')).length}
 for(const [key,digest] of Object.entries(inputs))if(key.startsWith('src/'))report.inputs[key]=digest
 check(run+' control and isolation checks',s.result==='passed'&&s.checks.every(c=>c.pass)&&!s.network.length&&!s.errors.length&&!s.warnings.length)
 check(run+' verified input hashes',!drift.length,drift)
 check(run+' PNG hashes match',Object.entries(screenshots).every(([f,digest])=>hash(path.resolve(folder,base,run,f))===digest))
}
check('same audit script, fixture and test data as before',['audit.cjs','fixture.tsx','state.ts'].every(f=>prior.sources[f]===current.sources[f]))
check('historic screenshots unchanged',fs.readdirSync(path.join(folder,'prior')).filter(f=>f.endsWith('.png')).every(f=>hash(path.resolve(folder,'prior',f))===prior.screens[f]))
const attr=['h','radius','border','background','fg','outline','outlineOffset','shadow','cursor','opacity','disabled','ariaBusy']
const summarize=c=>Object.fromEntries(['text','label','w',...attr,'icon'].map(k=>[k,c[k]]))
const get=(source,name,state,role)=>source.frames.find(f=>f.name===name&&f.state===state).controls[role]
for(const cfg of ['light-400','dark-400','light-320'])for(const role of ['refresh','run'])for(const state of ['idle',role+'-hover',role+'-focus','busy']){
 const prefix=cfg+' '+role+' '+state,make=s=>['diff','tests'].map(v=>summarize(get(s,v+'-'+cfg,state,role)))
 const before=make(prior),after=make(current),[diff,test]=after
 report.comparisons.push({cfg,role,state,before,after})
 const mismatches=attr.filter(a=>diff[a]!==test[a]&&!(role==='refresh'&&state==='busy'&&a==='ariaBusy'))
 check(prefix+' same visual style and enabled state',!mismatches.length,mismatches)
 check(prefix+' height, width rule and 14/2 icons',after.every(b=>b.h===28&&b.radius==='8px'&&b.icon?.width==='14px'&&b.icon.height==='14px'&&b.icon.strokeWidth==='2px')&&test.w===28&&(role==='refresh'?diff.w===28:diff.w>28&&!!diff.text))
 if(role==='run'||state!=='busy')check(prefix+' shared glyph and animation',diff.icon?.name===test.icon?.name&&diff.icon?.animation===test.icon?.animation)
 if(role==='run'&&state==='busy')check(prefix+' loading icon, both busy',after.every(b=>b.ariaBusy==='true'&&b.icon?.name.includes('loader-circle')&&b.icon.animation!=='none'))
}
report.result=report.checks.every(c=>c.pass)?'passed':'failed'
fs.writeFileSync(path.join(folder,'comparison.json'),JSON.stringify(report,null,2)+'\n')
console.log({result:report.result,checks:report.checks.length,inputCount:Object.keys(report.inputs).length,failed:report.checks.filter(c=>!c.pass)})
if(report.result!=='passed')process.exitCode=1
