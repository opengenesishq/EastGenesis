'use strict'
const fs=require('node:fs'),path=require('node:path')
const {openFixture,withBrowser,outdir}=require('../language/settings-harness.cjs')
const report={checks:[],scope:'Local React + Chrome and explicit memory-only IPC. No credentials, real providers, disk saves, system dialog or Git action.'}
const save=()=>fs.writeFileSync(path.join(outdir,'report.json'),JSON.stringify(report,null,2))
const check=(id,ok,got)=>{report.checks.push({id,pass:!!ok,got});if(!ok)console.log('FAIL',id,JSON.stringify(got)?.slice(0,310))}
withBrowser(async browser=>{
 const {page:p,frame,observations,capture}=await openFixture(browser,'test','../forms/fixture.tsx')
 report.observations=observations
 const click=async selector=>{await p.click(selector);await frame()}
 const key=async k=>{await p.keyboard.press(k);await frame()}
 const set=async (selector,value)=>{await p.focus(selector);await p.keyboard.down('Control');await p.keyboard.press('a');await p.keyboard.up('Control');await p.keyboard.press('Backspace');if(value)await p.keyboard.type(value);await frame()}
 const exists=async s=>!!await p.$(s)
 const read=async s=>await exists(s)?p.$eval(s,e=>e.value):null
 const actions=async()=>p.evaluate(()=>structuredClone(window.ops))
 const state=async()=>p.evaluate(()=>({focus:document.activeElement?.getAttribute('data-provider-field')||document.activeElement?.getAttribute('data-provider-quick-field')||document.activeElement?.className,
   warning:document.querySelector('[role=alert]')?.textContent?.slice(0,120),error:document.activeElement?.getAttribute('aria-invalid'),
   described:document.getElementById(document.activeElement?.getAttribute('aria-describedby'))?.textContent?.slice(0,120)}))
 const prompt=async yes=>p.evaluate(b=>window.yes=b,yes)
 const name='[data-provider-field=name]',models='[data-provider-field=models]',saveEdit='[data-provider-editor-action=save]',cancel='[data-provider-editor-action=cancel]'
 const addEndpoint='[data-provider-endpoint-config] button',addModel='.provider-model-actions button:last-child',advanced='[data-provider-quick-action=advanced]'
 const firstEndpoint='[data-provider-endpoint-config] input',firstModel='.provider-advanced-model input'
 const quick='[data-provider-quick-setup]',connect='[data-provider-quick-action=save]',url='[data-provider-quick-field=base-url]'
 const jsonMode='.provider-advanced-tabs button:last-child',json='[data-provider-field=advanced-config]',body='.provider-advanced-field textarea[rows="4"]',map='textarea[placeholder="key=value"]'
 for (const [lang,width] of [['en',1280],['zh',360]]){
   await p.setViewport({width,height:800})
   const id=width+'-'+lang
   const mount=async surface=>{await p.evaluate(args=>window.render(args),{surface,lang,density:width===360?'compact':'comfortable',theme:lang==='zh'?'light':'dark'});await frame()}
   const on=async()=>{await mount('onboarding');await click('.first-launch-onboarding-cta')}
   const edit=async()=>{await on();await click(advanced);await set(name,'Demo')}
   const scenario=async(s,f)=>{try{await f()}catch(error){check(id+'/'+s+'-error',false,String(error).slice(0,225))}save()}
   await scenario('required',async()=>{
     await on();await click('[data-provider-preset=azure-openai]')
     const prior=(await actions()).writes.length
     for(const [field,next] of [['base-url','http://localhost:8000/v1'],['api-key',null]]){
       await click(connect);const r=await state()
       check(id+'-required-'+field,r.focus===field&&r.error==='true'&&r.described&&r.warning&&await p.$eval('[data-provider-quick-field="'+field+'"]',e=>e.required),r)
       if(next)await set(url,next)
     }
     check(id+'-invalid-not-saved',(await actions()).writes.length===prior,prior)
     const current=(await actions()).prompts.length
     await key('Escape')
     check(id+'-esc-kept-quick',await read(url)==='http://localhost:8000/v1'&&(await actions()).prompts.length===current+1,await state())
     if(await exists(quick)){await prompt(true);await key('Escape');check(id+'-esc-only-setup',await exists('.first-launch-onboarding-cta')&&!await exists(quick),await state())}
   })
   await scenario('focus',async()=>{
     await edit();await click(addEndpoint);await set(firstEndpoint,'localEndpoint')
     check(id+'-endpoint-keystrokes',await read(firstEndpoint)==='localEndpoint',await read(firstEndpoint))
     await click(addModel);await set(firstModel,'demo-model')
     check(id+'-model-keystrokes',await read(firstModel)==='demo-model',await read(firstModel))
     await set(map,'test=a\nanother=b')
     check(id+'-map-keystrokes',await read(map)==='test=a\nanother=b',await read(map))
     await set(body,'{"pending":')
     await set(name,'Edited')
     const prior=(await actions()).writes.length
     await click(saveEdit)
     const r=await state()
     const count=(await actions()).writes.length
     check(id+'-invalid-nested-json-kept',count===prior&&r.error==='true'&&r.described&&await read(body)==='{"pending":',[count-prior,r,await read(body)])
     if(await exists(body)){
       await click(jsonMode)
       check(id+'-invalid-mode-switch-stays',await read(body)==='{"pending":',await state())
       await set(body,'{"valid":1}')
       await set(map,'a=1\na=2')
       await click(saveEdit)
       check(id+'-invalid-duplicates-blocked',(await actions()).writes.length===prior&&await read(map)==='a=1\na=2',await state())
     }
   })
   await scenario('catalog',async()=>{
     await edit();await set(models,'example')
     await click('.provider-model-actions button:nth-child(2)')
     await click(addEndpoint)
     await p.evaluate(()=>window.finishCatalog());await frame()
     const alert=await p.$eval('.provider-model-catalog',e=>e.querySelector('[role=status]')?.textContent)
     check(id+'-catalog-keeps-concurrent-edit',await exists(firstEndpoint)&&!!alert,alert||await read(firstEndpoint))
     await click('.provider-model-probe-actions button:first-child')
     await set(models,'manual-demo')
     await p.evaluate(()=>window.finishModels());await frame()
     check(id+'-late-discovery-keeps-manual',await read(models)==='manual-demo',await read(models))
   })
   await scenario('validation',async()=>{
     await on();await click(advanced)
     const count=(await actions()).writes.length
     await click(saveEdit)
     const r=await state()
     check(id+'-advanced-name-required',r.focus==='name'&&r.error==='true'&&r.described&&r.warning,r)
     await set(name,'Demo')
     await click(jsonMode)
     await set(json,'[]')
     await click(saveEdit)
     check(id+'-advanced-json-error',(await actions()).writes.length===count&&(await state()).error==='true',await state())
     await set(json,'{"schemaVersion":1}')
     const budget='[id$=-budget]'
     await set(budget,'-1')
     await click(saveEdit)
     check(id+'-negative-budget-blocked',(await actions()).writes.length===count&&await read(budget)==='-1',await state())
     if(await exists(budget)){
       await set(budget,'0')
       await p.evaluate(()=>window.writeFails=true);await click(saveEdit)
       check(id+'-save-error-retry',await read(name)==='Demo'&&!!await p.$('[data-provider-editor-error][role=alert]'),await state())
       await p.evaluate(()=>{window.writeFails=false;window.delayWrite=true})
       const pending=(await actions()).writes.length
       await click(saveEdit)
       await key('Escape')
       check(id+'-save-busy-kept',await exists(saveEdit)&&await p.$eval(saveEdit,e=>e.disabled),await state())
       if(await p.evaluate(()=>!!window.finishWrite))await p.evaluate(()=>window.finishWrite())
       await frame()
       check(id+'-zero-budget-valid',(await actions()).writes.length===pending+1&&(await actions()).writes.at(-1)?.budget===0,(await actions()).writes.at(-1))
       const busy=await p.$eval('[data-provider-editor]',e=>e.getAttribute('aria-busy'))
       check(id+'-incomplete-save-editable',busy!=='true'&&await read(name)==='Demo'&&await p.$eval(saveEdit,e=>!e.disabled),{busy,alert:(await state()).warning})
       if(busy!=='true'){
         const count=(await actions()).writes.length
         await p.evaluate(()=>window.delayWrite=false);await click(saveEdit)
         check(id+'-incomplete-resave-same-id',(await actions()).writes.length===count+1&&(await actions()).writes.at(-1)?.updateId==='demo'&&await p.$eval(saveEdit,e=>!e.disabled),(await actions()).writes.at(-1))
       }
       await key('Escape')
       check(id+'-incomplete-save-can-exit',!await exists(saveEdit)&&await exists('.first-launch-onboarding-cta'),await state())
     }
   })
   await scenario('cancel',async()=>{
     await edit();const before=await actions()
     await click(cancel)
     check(id+'-cancel-abort-keeps-advanced',await read(name)==='Demo'&&(await actions()).prompts.length===before.prompts.length+1,await state())
     if(await exists(cancel)){await prompt(true);await click(cancel)}
     check(id+'-cancel-zero-writes',(await actions()).writes.length===before.writes.length&&!await exists(name),await state())
   })
   if(width===1280)await scenario('settings',async()=>{
     await mount('settings');await click(advanced);await set(name,'Draft')
     const before=await actions()
     await click('[data-settings-tab=general]')
     check(id+'-tab-keeps-draft',await read(name)==='Draft',await state())
     if(await exists(name)){
       await click('.settings-page-back')
       check(id+'-main-back-keeps-draft',(await actions()).closes.length===before.closes.length&&await read(name)==='Draft',await state())
       await prompt(true);await click('[data-settings-tab=general]')
       check(id+'-discard-changes-tab',!await exists(name)&&(await actions()).writes.length===before.writes.length,await state())
     }
   })
   await scenario('delete',async()=>{
     await mount('list')
     const remove='.provider-row-actions button:last-child'
     const before=(await actions()).removed.length
     await click(remove)
     const modal='.eg-dialog'
     const msg=await exists(modal)?await p.$eval(modal,e=>e.textContent):'Missing'
     check(id+'-remove-explicit',msg.includes('Demo provider')&&(await actions()).removed.length===before,msg)
     if(await exists(modal)){
       await p.evaluate(()=>Promise.all(document.querySelector('.eg-dialog').getAnimations({subtree:true}).filter(a=>Number.isFinite(a.effect?.getTiming().iterations)).map(a=>a.finished)))
       await capture(id+'-delete')
       await key('Escape')
       check(id+'-remove-esc-restores',!await exists(modal)&&await p.$eval(remove,e=>e===document.activeElement)&&(await actions()).removed.length===before,await state())
       await click(remove)
       await click('.eg-dialog__foot button:first-child')
       check(id+'-remove-cancel-keeps-provider',!await exists(modal)&&await exists(remove)&&(await actions()).removed.length===before,await state())
       await click(remove);await p.evaluate(()=>window.removeFails=true)
       await click('.eg-dialog__foot button:last-child')
       check(id+'-remove-failed-retry',await exists('.eg-dialog [role=alert]')&&await exists(remove),await state())
       const retry=(await actions()).removed.length
       await p.evaluate(()=>{window.removeFails=false;window.delayRemove=true})
       await click('.eg-dialog__foot button:last-child');await key('Escape')
       check(id+'-remove-confirm-once',(await actions()).removed.length===retry+1&&await exists(modal),await state())
       await p.evaluate(()=>window.finishRemove());await frame()
       check(id+'-removed-mock-only',!await exists(remove)&&!await exists(modal),await state())
       check(id+'-remove-fallback-focus',await p.$eval('[data-provider-add]',e=>e===document.activeElement),await state())
       await mount('list');await click(remove);await p.evaluate(()=>window.changeTarget());await frame()
       await click('.eg-dialog__foot button:last-child')
       check(id+'-remove-stale-blocked',(await actions()).removed.length===retry+1&&await exists('.eg-dialog [role=alert]'),await state())
       await key('Escape')
     }
   })
   console.log('done',id)
 }
 const ops=await actions()
 report.ops=ops
 check('no-unexpected-ipc',!ops.unexpected.length,ops.unexpected.slice(0,18))
 check('no-network',!observations.requests.length,observations.requests)
 check('clean-console',!observations.errors.length,observations.errors)
 report.summary={checks:report.checks.length,failed:report.checks.filter(c=>!c.pass).length}
 save();console.log(report.summary);if(report.summary.failed)process.exitCode=1
}).catch(e=>{report.error=String(e?.stack||e).slice(0,1500);save();console.error(report.error);process.exitCode=2})
