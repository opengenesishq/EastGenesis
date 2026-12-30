'use strict'
// An add-on to the isolated paired check. The submitted application and original tests stay intact.
// Store only boolean field matches, selector labels and geometry, never credential values.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto')
const {spawnSync}=require('node:child_process')
const cwd=process.cwd(),read=f=>JSON.parse(fs.readFileSync(f,'utf8'))
const sha=f=>crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex')
const manifest=read('inputs.json')
assert.deepEqual(manifest,read(path.join(__dirname,'release','manifest.json')))
assert.equal(read('compare/summary.json').runs.length,12)
fs.mkdirSync('probe')
const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>/^(path|pathext|systemroot|windir|comspec|programfiles(?:\(x86\))?|programw6432|systemdrive|number_of_processors|processor_architecture|os|lang|programdata|allusersprofile|public)$/i.test(k)))
for(const [key,dir] of Object.entries({APPDATA:'roaming',LOCALAPPDATA:'local',USERPROFILE:'home',HOME:'home',TEMP:'tmp',TMP:'tmp'}))env[key]=path.join(cwd,dir)
Object.assign(env,{CAOGEN_USER_DATA_DIR:path.join(cwd,'tmp','appdata'),CAOGEN_MEMORY_DIR:path.join(cwd,'tmp','memory'),HTTP_PROXY:'http://127.0.0.1:1',HTTPS_PROXY:'http://127.0.0.1:1',NO_PROXY:'127.0.0.1,localhost',npm_config_offline:'true'})
function record(){
 const marks=[]
 const query=k=>document.querySelector('[data-provider-quick-field="'+k+'"]')
 const marker=el=>el?.closest?.('[data-provider-quick-action]')?.dataset.providerQuickAction||el?.closest?.('[data-provider-quick-field]')?.dataset.providerQuickField||el?.tagName||''
 const save=()=>document.querySelector('[data-provider-quick-action="save"]')
 let entered=0
 function capture(kind,evt){
   const button=save(), rect=button?.getBoundingClientRect()
   const data={kind,at:Math.round(performance.now()),active:marker(document.activeElement),viewHasFocus:document.hasFocus(),
     pending:button?.disabled??null,visible:!!rect?.width,addrOK:/^http:\/\/127\.0\.0\.1:\d{2,5}$/.test(query('base-url')?.value||''),
     keyOK:['synthetic-loopback-key','synthetic-primary-key','synthetic-fallback-key'].includes(query('api-key')?.value),
     invalid:Array.from(document.querySelectorAll('[data-provider-quick-field][aria-invalid="true"]')).map(n=>marker(n)),
     alert:!!document.querySelector('[data-provider-quick-setup] [role=alert]'),receipt:!!document.querySelector('[data-provider-setup-receipt]')}
   if(evt){data.target=marker(evt.target);data.xy=[evt.clientX,evt.clientY]}
   if(rect)data.center=[Math.round(rect.x+rect.width/2),Math.round(rect.y+rect.height/2)]
   marks.push(data)
 }
 for(const event of ['pointerdown','pointerup','click'])document.addEventListener(event,evt=>{
    if(!save()||!entered)return
    capture(event,evt)
    if(event==='click')setTimeout(()=>capture('after'),350)
 },true)
 document.addEventListener('input',evt=>{if(marker(evt.target)==='api-key')entered++},true)
 window.__qaSelection=()=>{capture('end');return marks}
}
for(const name of ['task','failover']){
 const f='scripts/packaged-'+name+'-loopback-required.mjs',source=fs.readFileSync(f,'utf8')
 assert.equal(sha(f),manifest.files[f])
 const old='await exercise(await waitForPage(browser))'
 assert.equal(source.split(old).length,2)
 const instrumented=source.replace(old,'const inspected=await waitForPage(browser); await inspected.evaluate('+record.toString()+');try{await exercise(inspected)}finally{report.selectorTrace=await inspected.evaluate(()=>window.__qaSelection())}')
 fs.writeFileSync('scripts/'+name+'-selector-trial.mjs',instrumented,{flag:'wx'})
}
const samples=[]
for(const n of [1,2,3,4])for(const name of ['task','failover'])for(const label of ['R3-unpacked']){
 const f='scripts/'+name+'-selector-trial.mjs'
 const key=n+'-'+name+'-'+label
 const r=spawnSync(process.execPath,[f,'--artifact',label],{cwd,env,encoding:'utf8',timeout:125000,windowsHide:true})
 const entry=read('test-results/packaged-'+name+'-loopback/latest.json')
 assert.equal(entry.artifact,label);assert(Array.isArray(entry.selectorTrace))
 assert((entry.status==='passed'&&r.status===0)||(entry.status==='failed'&&r.status===1))
 const c={key,label,name,code:r.status,status:entry.status,error:entry.error||null,requestPaths:entry.requestPaths,trace:entry.selectorTrace}
 samples.push(c)
 fs.writeFileSync('probe/summary.json',JSON.stringify({scope:'Supplemental test-only DOM event tracing, no changes to the packaged apps. No input values recorded.',samples},null,2)+'\n')
 console.log(key,r.status,c.trace.filter(t=>t.kind==='click').map(t=>[t.target,t.addrOK,t.keyOK]))
}

assert.equal(samples.length,8)
for(const t of samples){assert.equal(t.code,0);const saves=t.trace.filter(d=>d.kind==='click'&&d.target==='save');assert.equal(saves.length,t.name==='task'?1:2);assert(saves.every(e=>e.addrOK&&e.keyOK))}
