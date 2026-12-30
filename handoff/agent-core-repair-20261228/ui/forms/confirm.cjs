'use strict'
const fs=require('node:fs'),path=require('node:path')
const {openFixture,withBrowser,outdir}=require('../language/settings-harness.cjs')
const {summarizeProviderUsage}=require(path.resolve('src/main/provider/providerUsageSummary.ts'))
const usage=summarizeProviderUsage([],[],{from:1700000000000,to:1700086400000,bucketCount:4,limit:25},1700086400000,[])
const report={scope:'React and real renderer worktree store with memory-only IPC. Dismiss real headless Chromium confirmation dialogs and inject false/true for race scenarios. No OS dialog, credentials, data changes or Git commands.',checks:[],dialogs:[]}
const save=()=>fs.writeFileSync(path.join(outdir,'report.json'),JSON.stringify(report,null,2))
function check(id,ok,got) {report.checks.push({id,pass:!!ok,got});if(!ok)console.log('FAIL',id,JSON.stringify(got)?.slice(0,300))}
withBrowser(async browser=>{
 const {page:p,frame,observations,capture}=await openFixture(browser,'test','../forms/fixture.tsx')
 p.on('dialog',async dialog=>{report.dialogs.push({type:dialog.type(),text:dialog.message()});await dialog.dismiss()})
 report.observations=observations
 const click=async selector=>{await p.click(selector);await frame()}
 const enter=async s=>{await p.focus(s);await p.keyboard.press('Enter');await frame()}
 const exists=async s=>!!await p.$(s)
 const disabled=async s=>await exists(s)&&p.$eval(s,e=>e.disabled)
 const active=async s=>await exists(s)&&p.$eval(s,e=>e===document.activeElement)
 const ops=async()=>p.evaluate(()=>structuredClone(window.ops))
 const state=async()=>p.evaluate(()=>window.worktreeState())
 const change=async obj=>{await p.evaluate(v=>Object.assign(window,v) && true,obj);await frame()}
 const call=async name=>{await p.evaluate(name=>window.treeCall(name),name);await frame()}
 const switchTo=async id=>{await p.evaluate(id=>window.switchTree(id),id);await frame()}
 const review='.worktree-merge-actions button:nth-child(1)',apply='.worktree-merge-actions button:nth-child(2)',remove='.worktree-panel-body > .worktree-actions button.eg-btn--danger'
 for(const [lang,width] of [['zh',360],['en',1280]]){
   const base=width+'-'+lang+'-'
   await p.setViewport({width,height:830})
   const mount=async surface=>{await p.evaluate(v=>window.render(v),{surface,usage,lang,theme:lang==='en'?'dark':'light',density:width===360?'compact':'comfortable'});await frame()}
   const scenario=async(label,fn)=>{try{await fn()}catch(e){check(base+label+'-error',false,{error:String(e),sample:await p.evaluate(()=>document.body.innerText.slice(0,350))})}save()}
   const cancel=async (name,selector,log,strings)=>{
     const before=(await ops())[log].length
     const n=report.dialogs.length
     await change({browserConfirm:true});await enter(selector);await change({browserConfirm:false})
     const dialog=report.dialogs[n]
     check(base+name+'-target',report.dialogs.length===n+1&&dialog?.type==='confirm'&&strings.every(s=>dialog.text.includes(s)),dialog)
     check(base+name+'-cancel',(await ops())[log].length===before&&await active(selector),{before,after:(await ops())[log].length})
   }
   await scenario('worktree',async()=>{
     await mount('tree');const before=(await ops()).treeActions.length
     check(base+'tree-owner',(await state()).record==='A'&&await disabled(apply),await state())
     await call('applyWorktreePatch')
     check(base+'requires-review',(await ops()).treeActions.length===before,await state())
     await cancel('remove-tree',remove,'treeActions',['test/feature-A','demo-worktree-A'])
     await click(review)
     check(base+'review-enables-apply',!await disabled(apply)&&(await state()).check?.canApply,await state())
     await cancel('apply-tree',apply,'treeActions',['test/feature-A','demo-worktree-A','example-project-A'])
     await capture(base+'tree')
     const content=await p.$eval('.worktree-merge-inspector',e=>e.innerText)
     check(base+'no-mixed-status',lang==='zh'?!/\b(Pending|Failed|Low risk|Files|Clean|Safe|Ready)\b/.test(content):!/[\u4e00-\u9fff]/.test(content),content.slice(0,450))
     await change({yes:true,switchDuringConfirm:true});await click(apply)
     check(base+'changed-session-after-apply-confirm',(await ops()).treeActions.length===before&&(await state()).active==='elsewhere',await state())
     await switchTo('B');await click(remove)
     check(base+'changed-session-after-remove-confirm',(await ops()).treeActions.length===before&&(await state()).active==='elsewhere',await state())
   })
   await scenario('stale',async()=>{
     await mount('tree');const before=(await ops()).treeActions.length
     await change({mismatch:true});await click(review);await call('applyWorktreePatch')
     check(base+'mismatching-commits',await disabled(apply)&&!!(await state()).err&&(await ops()).treeActions.length===before,await state())
     await change({mismatch:false,wrongTarget:true});await click(review)
     check(base+'mismatching-paths',await disabled(apply)&&!!(await state()).err,await state())
     await change({wrongTarget:false,blocked:true});await click(review)
     check(base+'check-blocked',await disabled(apply)&&!(await state()).check?.canApply&&await exists('.worktree-conflict-launch'),await state())
     await change({blocked:false});await click(review);await call('refreshWorktreePanel')
     check(base+'refresh-clears-review',await disabled(apply)&&!(await state()).check,await state())
     await change({holdReview:'A'});await click(review)
     check(base+'review-busy-lock',await disabled(remove)&&await disabled(review)&&await disabled(apply)&&(await state()).inspecting,await state())
     await change({holdTree:'B'});await switchTo('B')
     await call('removeWorktree');await call('applyWorktreePatch')
     check(base+'switch-without-record',!await exists(remove)&&(await state()).loading&&(await ops()).treeActions.length===before,await state())
     await p.evaluate(()=>window.finishTree());await frame();await p.evaluate(()=>window.finishReview());await frame()
     check(base+'late-review-ignored',(await state()).record==='B'&&!(await state()).summary&&await disabled(apply),await state())
     await change({holdTree:null,wrongOwner:true});await call('refreshWorktreePanel')
     check(base+'reject-unowned-record',!(await state()).record&&!!(await state()).err&&!await exists(remove),await state())
   })
   await scenario('accepted',async()=>{
     await mount('tree');await change({yes:true,removeTreeError:true})
     await click(remove)
     check(base+'remove-error-retry',await exists('.worktree-panel [role=alert]')&&!await disabled(remove),await state())
     await switchTo('B')
     check(base+'stale-error-cleared',!await exists('.worktree-panel [role=alert]'),await state())
     await change({removeTreeError:false});await click(remove)
     const last=(await ops()).treeActions.at(-1)
     check(base+'remove-only-confirmed-target',last[0]==='remove'&&last[1]==='B'&&last[2].deleteBranch&&last[2].force,last)
     await mount('tree');await click(review)
     await change({yes:true,holdApply:true});const n=(await ops()).treeActions.length
     await click(apply);await call('applyWorktreePatch')
     check(base+'apply-once',(await ops()).treeActions.length===n+1&&await disabled(apply)&&await disabled(review)&&await disabled(remove),await state())
     await switchTo('B');await p.evaluate(()=>window.finishApply());await frame()
     check(base+'late-apply-ignored',(await state()).record==='B'&&!(await state()).applying&&!await disabled(review)&&await disabled(apply),await state())
     await change({holdApply:false});await click(review);await click(apply)
     const result=(await ops()).treeActions.at(-1)
     check(base+'apply-only-confirmed-target',result[0]==='apply'&&result[1]==='B'&&await disabled(apply),result)
   })
   await scenario('keys',async()=>{
     await mount('edit')
     await p.select('[id$="-auth-mode"]','none');await frame()
     await cancel('remove-keys','[data-provider-editor-action=save]','writes',['Demo provider','3'])
   })
   await scenario('auth',async()=>{
     await mount('auth')
     await cancel('revoke','.provider-authorization-actions button:last-child','revoke',['Demo provider','Demo account'])
   })
   await scenario('backups',async()=>{
     await mount('backups')
     await cancel('native-rollback','.provider-native-backups button','backups',['Demo backup'])
     await cancel('backup-delete','.provider-profile-backups button:last-child','backups',['2023'])
     await click('.provider-profile-backups button:first-of-type')
     await cancel('rollback','.provider-profile-version-preview .provider-profile-preview-footer button','backups',['2023'])
   })
   if(width===1280)await scenario('settings',async()=>{
     await mount('usage')
     const budget='#settings-session-budget'
     await p.$eval(budget,e=>e.closest('details').open=true);await frame();await p.focus(budget)
     await p.keyboard.down('Control');await p.keyboard.press('a');await p.keyboard.up('Control');await p.keyboard.type('7');await frame()
     await cancel('discard-settings','.settings-page-back','closes',['Discard'])
     check(base+'preserve-settings-draft',await p.$eval(budget,e=>e.value==='7'),await p.$eval(budget,e=>e.value))
   })
   console.log('completed',base)
 }
 report.ops=await ops()
 check('no-unexpected-ipc',!report.ops.unexpected.length,report.ops.unexpected.slice(0,12))
 check('network-blocked',!observations.requests.length,observations.requests)
 check('console-clean',!observations.errors.length,observations.errors.slice(0,8))
 report.summary={checks:report.checks.length,failed:report.checks.filter(c=>!c.pass).length,dialogs:report.dialogs.length}
 save();console.log(report.summary);if(report.summary.failed)process.exitCode=1
}).catch(e=>{report.error=String(e?.stack||e).slice(0,1500);save();console.error(report.error);process.exitCode=2})
