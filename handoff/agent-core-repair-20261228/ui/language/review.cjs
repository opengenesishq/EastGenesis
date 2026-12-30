'use strict'
const fs=require('node:fs'),path=require('node:path')
const {withBrowser,openFixture,outdir}=require('./settings-harness.cjs')
const report={scope:'Offline local React components with simulated IPC. No real Git, model, user data, settings, or credentials.',checks:[],states:[]}
const save=()=>fs.writeFileSync(path.join(outdir,'report.json'),JSON.stringify(report,null,2))
const check=(name,ok,data)=>{report.checks.push({name,pass:!!ok,observed:data});if(!ok)console.log('FAIL',name,JSON.stringify(data).slice(0,410))}
withBrowser(async browser=>{
 const {page:p,show,frame,capture,observations}=await openFixture(browser,'test')
 report.observations=observations
 const render=async args=>{await p.setViewport({width:args.width,height:800});await p.evaluate(a=>window.renderDemo(a),args);await frame()}
 const press=async (...chord)=>{for(const k of chord.slice(0,-1))await p.keyboard.down(k);await p.keyboard.press(chord.at(-1));for(const k of chord.slice(0,-1).reverse())await p.keyboard.up(k);await frame()}
 const policy='[data-routing-panel]',input='.git-commit-input'
 const inspect=async (name,scope,lang)=>{
   const data=await p.evaluate(({scope,lang})=>{
     const root=document.querySelector(scope)
     if(!root)return {missing:true,body:document.body.innerText.slice(0,120)}
     const list=[root,...root.querySelectorAll('*')]
     const values=[root.textContent,...list.flatMap(el=>['placeholder','aria-label','title'].map(k=>el.getAttribute(k)||'')),...root.querySelectorAll('input[type=text]')].map(v=>typeof v==='string'?v:v.value)
     const text=values.join(' ')
     const leaks=lang==='en'?text.match(/[\u4e00-\u9fff]+/g)||[]:text.match(/Routing rule|Select a rule|Check the |Choose a provider|permission input|Save rules|[A-Za-z]+ (?:rule|rules|profile|models|fallbacks|requests)/g)||[]
     const missing=text.match(/\brr[A-Z]\w+|\{(?:name|n|target|key|max)\}/g)||[]
     const clipped=list.filter(e=>e.clientWidth>1&&!e.matches('select,input,textarea,option,svg,svg *, .rr-editor-sr-only, .rr-sr-only')&&e.scrollWidth>e.clientWidth+2)
       .map(e=>[e.className||e.localName,e.scrollWidth-e.clientWidth]).slice(0,12)
     const controls=[...root.querySelectorAll('button,input,select,textarea,summary')]
     const unnamed=controls.filter(e=>!e.innerText.trim()&&!e.getAttribute('aria-label')&&!e.title&&!e.labels?.[0]?.textContent).map(e=>e.className)
     return {leaks,missing,clipped,unnamed,total:controls.length,rootOverflow:root.scrollWidth-root.clientWidth,bodyOverflow:document.documentElement.scrollWidth-innerWidth,first:root.innerText.slice(0,150)}
   },{scope,lang})
   report.states.push({name,...data})
   check(name+'/language',!data.missing?.length&&Array.isArray(data.leaks)&&!data.leaks.length,data.leaks?.length?[data.leaks,data.missing]:data.missing||[])
   check(name+'/overflow',data.bodyOverflow<2&&data.rootOverflow<2&&!data.clipped?.length,[data.rootOverflow,data.bodyOverflow,data.clipped])
   check(name+'/accessible-controls',data.total>0&&!data.unnamed.length,data.unnamed||data)
   return data
 }
 const set=async (sel,key)=>{await p.select(sel,key);await frame()}
 const click=async sel=>{await p.click(sel);await frame()}
 const open=async()=>{await p.evaluate(()=>document.querySelectorAll('[data-routing-panel] details').forEach(el=>el.open=true));await frame()}
 for(const width of [360,1280,780,320])for(const lang of ['en','zh']){
   const cfg={width,height:840,lang,theme:lang==='en'?'dark':'light',density:width<780?'compact':'comfortable'}
   const id=width+'-'+lang
   await show({...cfg,tab:'routing'})
   await p.waitForSelector('[data-routing-rule-name]',{timeout:6000});await frame()
   await inspect(id+'-initial',policy,lang)
   if([360,1280].includes(width))await capture(id+'-initial')
   await set('[data-routing-editor-template]','coding')
   const typed=await p.$eval('[data-routing-rule-name]',e=>e.value)
   check(id+'-localized-template',typed===(lang==='en'?'Development':'代码开发'),typed)
   await click('[data-routing-add-keyword]')
   await p.type('[data-routing-keyword]','Demo')
   await set('[data-routing-failure-kind]','retry_allowed_targets')
   await open()
   for(const mode of ['provider_auto','candidate_set','preferred','fixed']){
     await set('[data-routing-rule-selection]',mode)
     if(mode==='candidate_set')await click('[data-routing-candidate-model=whisper]')
     if(mode==='preferred')await click('[data-routing-candidate-model=extra]')
     await open()
     await inspect(id+'-'+mode,policy,lang)
   }
   check(id+'-fixed-warning',!!await p.$('[data-routing-compatibility-error]'),true)
   await set('[data-routing-failure-kind]','pause')
   await click('[data-routing-editor-preview]');await p.waitForSelector('[data-routing-preview-explanation]');await open()
   await inspect(id+'-preview',policy,lang)
   if([360,1280].includes(width)){await p.$eval('[data-routing-preview-explanation]',e=>e.scrollIntoView());await frame();await capture(id+'-preview')}
   await click('[data-routing-editor-save]');await click('[data-routing-editor-review-conflict]');await frame()
   await inspect(id+'-conflict',policy,lang)
   check(id+'-locked-after-conflict',await p.$eval('[data-routing-editor-save]',b=>b.disabled),true)
   await click('[data-routing-comparison-keep]')
   check(id+'-kept-name',await p.$eval('[data-routing-rule-name]',e=>e.value)===typed,typed)
   await p.evaluate(l=>window.setLanguage(l),lang==='zh'?'en':'zh');await frame()
   check(id+'-authored-name-not-translated',await p.$eval('[data-routing-rule-name]',e=>e.value)===typed,typed)
   if([360,1280].includes(width)){
     await render({...cfg,surface:'permission'})
     await inspect(id+'-approval','.permission-bar',lang)
     check(id+'-permission-label',await p.$eval('.permission-detail',(e,lang)=>e.getAttribute('aria-label')===(lang==='zh'?'Read 权限请求参数':'Read permission input'),lang),true)
     for(const [variant,platform,binding,hint,chord] of [
       ['default','Win32',undefined,'Ctrl+Enter',['Control','Enter']],
       ['mac','MacIntel',undefined,'⌘+Enter',['Meta','Enter']],
       ['custom','Win32','Alt+Enter','Alt+Enter',['Alt','Enter']],
       ['disabled','Win32',null,'',[]]
     ]){
       const key=id+'-'+variant
       await render({...cfg,platform,binding,surface:'onboarding'})
       await inspect(key+'-onboarding','.first-launch-onboarding',lang)
       const description=await p.$eval('.first-launch-onboarding-features li:nth-child(2) small',e=>e.textContent)
       check(key+'-send-hint',!hint?!description.includes('Enter'):description.includes(variant==='default'||variant==='mac'?'Enter':hint),description)
       await render({...cfg,platform,binding,surface:'diff'})
       await click('.git-review-toggle')
       const label=lang==='en'?'Commit message':'提交说明'
       const prompt=await p.$eval(input,e=>e.placeholder)
       check(key+'-commit-hint',prompt===label+(hint?' · '+hint:''),prompt)
       await p.type(input,'Demo')
       const prior=await p.evaluate(()=>window.mock.commits.length)
       await press(variant==='default'?'Meta':'Control','Enter')
       check(key+'-wrong-shortcut-ignored',await p.evaluate(()=>window.mock.commits.length)===prior,prior)
       if(chord.length){await press(...chord);check(key+'-bound-shortcut-once',await p.evaluate(()=>window.mock.commits.length)===prior+1,prior)}
       if(variant==='default'){
         await inspect(key+'-diff','.workspace-diff',lang)
         const before=await p.evaluate(()=>{window.allowMockDiscard=false;return window.mock.hunks.length})
         await click('.workspace-diff-hunk-actions button:last-child')
         const state=await p.evaluate(()=>({n:window.mock.hunks.length,confirm:window.mock.confirm.at(-1)}))
         check(key+'-cancel-keeps-hunk',state.n===before&&state.confirm.includes('sample.ts')&&state.confirm.includes(lang==='zh'?'丢弃':'Discard this hunk'),state)
         await p.evaluate(()=>window.allowMockDiscard=true)
         await click('.workspace-diff-hunk-actions button:last-child')
         check(key+'-confirm-only-mock',await p.evaluate(()=>window.mock.hunks.length)===before+1,before)
         if(width===1280)await capture(id+'-diff')
       }
     }
   }
   save();console.log('done',id)
 }
 const translations=await p.evaluate(()=>Object.entries(window.dictionary).filter(([key,{zh,en}])=>{
   const fields=v=>(v.match(/\{\w+\}/g)||[]).sort().join()
   return !zh||!en||fields(zh)!==fields(en)||/[\u4e00-\u9fff]/.test(en)
 }).map(([key])=>key))
 check('translation-slots',!translations.length,translations)
 const logged=await p.evaluate(()=>({disallowed:window.disallowed,previews:window.mock.preview.length,mockSaves:window.mock.saved.length,keys:Object.keys(window.dictionary).length}))
 report.log=logged
 check('isolated-ipc',logged.disallowed.length===0&&logged.previews===8&&logged.mockSaves===8,logged)
 check('no-network',observations.requests.length===0,observations.requests)
 check('no-render-errors',observations.errors.length===0,observations.errors)
 report.summary={checks:report.checks.length,failed:report.checks.filter(item=>!item.pass).length,states:report.states.length}
 save();console.log(report.summary)
 if(report.summary.failed)process.exitCode=1
}).catch(e=>{report.error=String(e?.stack||e).slice(0,1600);save();console.error(report.error);process.exitCode=2})
