const fs=require('fs'), path=require('path'), crypto=require('crypto'), os=require('os'), assert=require('assert').strict
const source=path.resolve(process.argv[2]), out=path.join(__dirname,process.argv[3]),req=require('module').createRequire(path.resolve(source,'package.json'))
const puppeteer=req('puppeteer-core'), esbuild=req('esbuild')
const hash=f=>crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex')
const report={version:1,scope:'Isolated browser with the actual renderer, mocked task plan and goal IPC only. Approvals and dispatches are simulated.',errors:[],warnings:[],network:[],cases:[],checks:[],screens:{},sources:{}}, save=()=>fs.writeFileSync(path.join(out,'report.json'),JSON.stringify(report,null,2))
function verify(id,ok,detail){report.checks.push({id,ok:!!ok,...(detail?{detail}:{})});if(!ok)console.log('FAIL',id,detail)}
async function main(){
 fs.mkdirSync(out)
 const build=await esbuild.build({absWorkingDir:source,write:false,metafile:true,plugins:[{name:'inert',setup(build){build.onResolve({filter:/\?worker$/},args=>({path:args.path,namespace:'worker'}));build.onLoad({filter:/.*/,namespace:'worker'},()=>({contents:"export default class NoWorker { constructor(){throw Error('Worker not expected')} }"}))}}],stdin:{sourcefile:'test.tsx',loader:'tsx',resolveDir:source,contents:fs.readFileSync(path.join(__dirname,'../goal/fixture.tsx'),'utf8')+'\n'+fs.readFileSync(path.join(__dirname,'fixture.tsx'),'utf8')},loader:{'.png':'dataurl','.svg':'dataurl','.webp':'dataurl','.jpg':'dataurl','.woff2':'dataurl','.ttf':'dataurl','.gif':'dataurl'},bundle:true,jsx:'automatic',platform:'browser',define:{'process.env.NODE_ENV':'"production"','import.meta.env':'{}'},outfile:path.join(out,'sample.js')})
 for(const k of Object.keys(build.metafile.inputs).map(k=>k.split("?")[0]).filter(k=>/^(src|resources)\//.test(k)).sort())report.sources[k]=hash(path.join(source,k))
 const chrome=await puppeteer.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,userDataDir:fs.mkdtempSync(path.join(os.tmpdir(),'eg-plan-')),args:['--disable-background-networking','--disable-default-apps','--disable-sync','--no-first-run','--no-default-browser-check']})
 report.browser=await chrome.version()
 try{


 const grid=[
 {id:"edit",width:360,theme:"dark",long:true}, {id:"revoke",approvalStatus:'approved'}, {id:"double"}, {id:"approved-run",approvalStatus:"approved"}, {id:"bad-digest"}, {id:"write-rejected"},
 {id:"stale-write"}, {id:"deferred-read"}, {id:"focus-error"}, {id:"foreign",foreign:true},
 {id:"read-only",strategy:"view"}, {id:"running",status:"running"}, {id:"plain",plain:true,strategy:"execute"},
 {id:"empty",empty:true},{id:"goal-stale",goalStale:true},{id:"terms-stale",termsStale:true},{id:"goal-revise",width:360,task:true,strategy:"execute",approvalStatus:"approved"},
 {id:"wrong-revision",strategy:"execute",approvalStatus:"approved"}, {id:"lost-reply",strategy:"execute",approvalStatus:"approved"},
 {id:"foreign-reply",strategy:"execute",approvalStatus:"approved"}, {id:"cross-window"}, {id:"en-dark",width:360,language:"en",theme:"dark",long:true},
 {id:"requirements",width:600}, {id:"readonly-queue",width:600}, {id:"foreign-queue",width:600},
 {id:"wrong-event",strategy:"execute",approvalStatus:"approved"}, {id:"dispatch-missing",approvalStatus:"approved"}
 ]
 for(const info of grid) {
 const {id,comparison,approvalStatus,home,method,defaultStrategy}=info,width=info.width||1100,height=info.height||780,p=await chrome.newPage()
 report.cases.push(info)
 const check=(key,ok,desc)=>verify(id+'/'+key,ok,desc)
 p.on('pageerror',err=>{console.error('ERROR',String(err.stack||err).slice(0,270));report.errors.push(String(err).slice(0,350))})
 p.on('console',msg=>{if(['error','warn','warning'].includes(msg.type())){console.error('WARN',msg.text().slice(0,220));report.warnings.push(msg.text().slice(0,300))}})
 await p.setRequestInterception(true)
 p.on('request',r=>{if(r.url()==='http://localhost/test-eg')return r.respond({contentType:'text/html',body:'<!doctype html><meta charset=utf-8><div id=root></div>'});if(r.url()==='http://localhost/favicon.ico')return r.respond({status:204,body:''});if(/^(?:data|blob):/i.test(r.url()))return r.continue();report.network.push('blocked');r.abort()})
 await p.setViewport({width,height,deviceScaleFactor:1})
 await p.goto('http://localhost/test-eg')
 await p.addStyleTag({content:build.outputFiles.find(f=>f.path.endsWith('.css')).text})
 await p.addScriptTag({content:build.outputFiles.find(f=>f.path.endsWith('.js')).text})
 const settle=async(frames=4)=>p.evaluate(frames=>new Promise(resolve=>{function step(){if(--frames<=0)resolve();else requestAnimationFrame(step)}requestAnimationFrame(step)}),frames)
 const shot=async(name)=>{const file=id+'-'+name+'.png';await p.screenshot({path:path.join(out,file),captureBeyondViewport:false});report.screens[file]=hash(path.join(out,file))}

 const q={plan:'[data-task-plan-session]',approve:'[data-task-plan-approve]',run:'[data-task-plan-approve-execute]',edit:'[data-task-plan-edit]',expand:'.task-plan-summary .task-plan-toggle',revoke:'[data-task-plan-revoke]',save:'[data-task-plan-save]',objective:'[data-task-plan-objective]',refresh:'.task-plan-error button',goal:'[data-task-goal-edit]',generate:'[data-task-plan-generate]',requirements:'[data-task-requirement-edit]'}
 const find=sel=>q[sel]||sel
 const click=async sel=>{const s=find(sel);await p.waitForSelector(s,{visible:true,timeout:3200});await p.click(s);await settle(4)}
 const exists=async sel=>!!await p.$(find(sel))
 const enabled=async sel=>!!await p.$(find(sel)+':enabled')
 const setReply=async opts=>p.evaluate(data=>Object.assign(window.replies,data),opts)
 const actions=async()=>p.evaluate(()=>window.writes.map(a=>a.k).join(','))
 const reveal=async()=>{await p.evaluate(()=>window.toPlan());await settle(8)}
 const state=async()=>p.evaluate(()=>window.inspectPlan())
 const loaded=()=>p.waitForSelector('.chat-scroll',{visible:true,timeout:4500})
 const geometry=()=>p.evaluate(()=>{
   const panel=document.querySelector('[data-task-plan-session]'),details=panel.querySelector('.task-plan-details'), approve=panel.querySelector('[data-task-plan-approve]'), chat=document.querySelector('.chat-scroll')
   const controls=['.task-plan-summary','.task-plan-details','.task-plan-body','.task-goal-bar','.task-plan-step','.task-plan-actions','.task-requirement-summary','.task-plan-review','.task-plan-grid']
   const overflows=[...panel.querySelectorAll(controls.join(','))].filter(el=>el.checkVisibility()&&el.scrollWidth>el.clientWidth+1).map(el=>[el.className,el.scrollWidth-el.clientWidth])
   const clip=[...panel.querySelectorAll('button:not(.task-goal-summary) .eg-btn__label')].filter(el=>el.checkVisibility()&&el.scrollWidth>el.clientWidth+1).map(el=>el.innerText)
   const rect=approve?.getBoundingClientRect()
   return {doc:document.documentElement.scrollWidth,panel:panel.clientWidth,scrollWidth:panel.scrollWidth,height:panel.clientHeight,chatHeight:chat.clientHeight,scrollable:details.scrollHeight>details.clientHeight,hit:!!rect&&approve.contains(document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2)),focus:!!document.activeElement.closest('[data-task-plan-session]'),overflows,clip}
 })
 try {
  await p.evaluate(opts=>window.testMount(opts),info)
  await loaded();await settle(7)
  info.initial=await state()
  if(id==='edit'||id==='en-dark'){
    check('pending-auto-expanded',await enabled('approve')&&await enabled('run'))
    await click('expand')
    check('collapse-hides-actions',!(await exists('run'))&&!(await exists('approve'))&&await p.$eval(q.expand,e=>e.getAttribute('aria-expanded')==='false'))
    await reveal()
    info.layout=await geometry()
    check('long-chat-keeps-approval-visible',info.layout.hit&&info.layout.focus&&info.layout.chatHeight>90&&info.layout.scrollable,info.layout)
    check('narrow-no-overflow',!info.layout.overflows.length&&!info.layout.clip.length&&info.layout.doc<=width,info.layout)
    await shot('review')
    await click('edit')
    check('draft-no-approval',!(await exists('run'))&&!(await exists('approve'))&&await enabled('save'))
    info.draft=await geometry()
    check('editor-fits',!info.draft.overflows.length&&!info.draft.clip.length&&info.draft.doc<=width,info.draft)
    await shot('draft')
    await p.focus(q.objective);await p.keyboard.press('End');await p.keyboard.sendCharacter(' · 修订')
    await click('expand');await click('expand')
    check('draft-survives-collapse',await p.$eval(q.objective,e=>e.value.includes('修订')))
    await click('save')
    check('change-reason-required',!await actions()&&await p.$eval('[data-task-plan-change-reason]',e=>e===document.activeElement&&!e.validity.valid))
    await p.focus('[data-task-plan-change-reason]');await p.keyboard.sendCharacter('补充核对重复报名。')
    await click('save')
    check('only-save-once',await actions()==='createTaskPlanVersion')
    check('saved-version-needs-review',(await state()).status==='pending'&&await enabled('approve')&&await p.$eval('.task-plan-review-objective',e=>e.innerText.includes('修订')))
  }
  if(id==='double'||id==='stale-write'){
    await setReply({holdWrite:true})
    await p.evaluate(selector=>{const run=document.querySelector(selector);run.click();run.click()},q.run)
    await p.waitForFunction(()=>!!window.pending.write,{timeout:3000})
    check('single-approval-start',await actions()==='approveTaskPlan'&&!await enabled('run'))
    if(id==='stale-write')await p.evaluate(()=>window.dispatchEvent(new CustomEvent('caogen:task-requirements-changed',{detail:{sessionId:'bookclub'}})))
    await p.evaluate(()=>window.pending.write());await settle(8)
    const sent=await actions()
    check('dispatch-count',id==='double'?sent==='approveTaskPlan,dispatchApprovedTaskPlan':sent==='approveTaskPlan',sent)
    if(id==='double')check('dispatch-version-exact',await p.evaluate(()=>window.writes.every(a=>a.sessionId==='bookclub'&&a.version===1&&a.digest===window.plan.currentVersion.digest)))
    if(id==='stale-write')check('revision-blocks-dispatch',await exists('.task-plan-error')&&!await enabled('run'))
  }
  if(['revoke','approved-run'].includes(id)){
    await reveal()
    check('no-duplicate-approve',await enabled('revoke')&&!await exists('approve'))
    if(id==='revoke'){
      await click('revoke')
      check('revoke-only',await actions()==='revokeTaskPlanApproval'&&(await state()).status==='pending')
      await click('approve')
      check('approval-only',await actions()==='revokeTaskPlanApproval,approveTaskPlan'&&(await state()).status==='approved')
    } else {
      await click('run')
      check('execute-without-reapproval',await actions()==='dispatchApprovedTaskPlan'&&!await enabled('run'))
    }
  }
  if(id==='bad-digest'||id==='write-rejected'){
    await setReply(id==='bad-digest'?{wrongDigest:true}:{rejectWrite:true})
    await click('run')
    check('no-dispatch',await actions()==='approveTaskPlan'&&await exists('.task-plan-error')&&!await enabled('run'))
    await setReply({wrongDigest:false,rejectWrite:false})
    await click('refresh')
    check('recovered-by-read',await enabled('approve')&&await actions()==='approveTaskPlan')
  }
  if(id==='dispatch-missing'){
    await reveal()
    await setReply({dispatchMissing:true})
    await click('run')
    check('dispatch-uncertain',await actions()==='dispatchApprovedTaskPlan'&&await exists('.task-plan-error')&&!await enabled('run'))
    check('no-false-success',await p.$eval(q.run,el=>!el.innerText.includes('已提交')))
  }
  if(id==='deferred-read'){
    await setReply({readDelay:true})
    await p.evaluate(()=>{void window.store.getState().refreshTaskPlan('bookclub')})
    await p.waitForFunction(()=>!!window.pending.read,{timeout:3000})
    await p.evaluate(()=>window.store.getState().approveTaskPlan('bookclub',{version:1,digest:window.plan.currentVersion.digest}))
    await p.evaluate(()=>window.pending.read());await settle(6)
    check('stale-read-discarded',(await state()).status==='approved'&&await enabled('revoke')&&!await exists('approve'))
  }
  if(id==='focus-error'){
    await setReply({readError:true})
    await p.evaluate(()=>window.dispatchEvent(new Event('focus')));await settle(6)
    check('no-approval-when-refresh-fails',await exists('.task-plan-error')&&!await enabled('run')&&!await enabled('approve'))
    await setReply({readError:false})
    await click('refresh')
    check('recovered-after-refresh',await enabled('run')&&await enabled('approve'))
  }
  if(['read-only','running','foreign'].includes(id)){
    await reveal()
    check('inert-controls',!await enabled('approve')&&!await enabled('run')&&!await enabled('edit')&&!await enabled('goal'))
    if(id==='foreign')check('no-foreign-render',await exists('.task-plan-error')&&!await exists('[data-task-plan-review]'))
  }
  if(id==='plain'||id==='empty'){
    if(id==='plain'){
      check('ordinary-chat-undisturbed',!await exists('plan')&&await p.evaluate(()=>!window.log.calls.includes('getTaskPlan')))
      await click('.header-more > button');await click('[data-header-action="execution"]')
      check('unbound-explains-goal',await exists('[data-goal-mode-unbound]')&&!await exists('[data-goal-mode-enable]'))
      await click('.header-more > button');await click('[data-header-action="plan"]')
      check('opened-from-menu',await exists('plan')&&await enabled('[data-task-plan-switch]'))
      await click('[data-task-plan-switch]')
    }else await reveal()
    check('new-plan-no-approval',await enabled('generate')&&!await exists('run')&&!await exists('approve'))
    await click('edit')
    check('objective-prefilled',await p.$eval(q.objective,e=>e.value.includes('报名表')))
    await click('[data-task-plan-cancel]');await click('generate')
    check('generate-pending',(await state()).status==='pending'&&await enabled('approve')&&!await actions())
  }
  if(['goal-stale','terms-stale'].includes(id)){
    check('stale-requirements-block-approval',!await enabled('approve')&&!await enabled('run')&&await exists('[data-task-requirement-plan-outdated]'))
    if(id==='goal-stale'){
      await click('[data-task-requirement-plan-outdated] button')
      check('regeneration-clears-old-event',!await exists('[data-task-requirement-plan-outdated]')&&await enabled('approve')&&!await actions())
    }
  }
  if(['goal-revise','wrong-revision','lost-reply','foreign-reply','wrong-event'].includes(id)){
    await click('goal')
    await p.waitForFunction(()=>document.querySelector('[data-goal-objective-text]')?.value.includes('报名表'),{timeout:3200})
    await p.focus('[data-goal-objective-text]');await p.keyboard.down('Control');await p.keyboard.press('a');await p.keyboard.up('Control')
    await p.keyboard.sendCharacter('检查重复报名。')
    await click('[data-goal-objective-save]:enabled')
    await p.waitForSelector('[data-goal-objective-saved]',{visible:true,timeout:3000})
    check('saved-before-replan',!await actions()&&await p.evaluate(()=>window.goal.revision===2&&window.plan.currentVersion.version===1))
    if(id!=='goal-revise') await setReply(id==='wrong-revision'?{oldGeneration:true}:id==='foreign-reply'?{wrongBinding:true}:id==='wrong-event'?{otherAmendment:true}:{generateFailure:true})
    await click('[data-goal-objective-replan]:enabled');await settle(8)
    if(id!=='goal-revise'){
      check('invalid-plan-receipt-blocked',await exists('[data-goal-objective-saved]')&&await exists('[data-goal-objective-revision] [role="alert"]')&&await p.evaluate(()=>window.log.navigation.length===0))
      await setReply({oldGeneration:false,wrongBinding:false,generateFailure:false,otherAmendment:false})
      await click('[data-goal-objective-replan]:enabled');await settle(8)
    }
    check('replan-to-current-task',await enabled('approve')&&!await exists('[data-goal-objective-revision]')&&await p.evaluate(()=>window.log.navigation.length===1&&window.plan.currentVersion.objective===window.goal.objective))
    check('no-auto-execute',!(await actions())&&(await state()).status==='pending')
    if(id==='goal-revise'){info.layout=await geometry();check('narrow-goal-focus',info.layout.hit&&info.layout.focus,info.layout);await shot('revised')}
  }
  if(id==='cross-window'){
    await click('edit')
    await p.evaluate(()=>{
      const currentVersion={...window.plan.currentVersion,version:2,digest:'e'.repeat(64),id:'newer'}
      window.plan={...window.plan,currentVersion,versions:[...window.plan.versions,currentVersion]}
      const channel=new BroadcastChannel('eg.task-review.bookclub')
      channel.postMessage({change:'plan',sender:'simulated-independent-window'});channel.close()
    })
    await p.waitForSelector('[data-task-plan-save]:disabled',{timeout:2400})
    check('external-change-preserves-draft',await exists('[data-task-plan-objective]')&&await exists('.task-plan-details [role="alert"]')&&!await enabled('save'))
    await click('[data-task-plan-cancel]')
    check('newer-version-after-cancel',await enabled('approve')&&await p.$eval('.task-plan-version',e=>e.innerText.includes('v2')))
    await p.evaluate(()=>{
      window.records=[{...window.binding,phase:'goal_revised',goalRevision:{goalRevision:3,sourceEventId:'change-3'}}]
      window.goal={...window.goal,revision:3}
      const channel=new BroadcastChannel('eg.task-review.bookclub')
      channel.postMessage({change:'goal',sender:'simulated-independent-window'});channel.close()
    })
    await p.waitForSelector('[data-task-requirement-plan-outdated]',{timeout:2400})
    check('goal-notification-disables-old-plan',!await enabled('approve')&&!await enabled('run')&&!await actions())
  }
  if(['requirements','foreign-queue','readonly-queue'].includes(id)){
    await click('requirements')
    await p.waitForSelector('[data-task-requirement-revision-text]:enabled',{timeout:2500})
    await p.focus('[data-task-requirement-revision-text]');await p.keyboard.sendCharacter('补充要求：请把结果制作为八页 PPT，每页补充来源。')
    await setReply({wrongQueueOwner:id==='foreign-queue',holdQueue:id==='readonly-queue'})
    await click('[data-task-requirement-revision-confirm]:enabled')
    if(id==='requirements'){
      await p.waitForSelector('[data-task-requirement-revision-notice]',{timeout:3000})
      check('requirements-saved',await p.evaluate(()=>window.records[0].phase==='requirements_applied'&&window.goal.revision===2)&&!await actions())
      await click('.task-requirement-revision-actions .eg-btn--primary:enabled');await settle(6)
      check('requirements-replan',await enabled('approve')&&!await exists('[data-task-requirement-revision]')&&!await actions())
    }else{
      if(id==='readonly-queue'){
        await p.evaluate(()=>{
          const session=window.store.getState().sessions.bookclub
          window.store.setState({sessions:{bookclub:{...session,meta:{...session.meta,taskStrategy:'view'}}}})
          window.pending.queue()
        })
        await settle(6)
        check('view-mode-disables-submit',!await enabled('[data-task-requirement-revision-confirm]'))
      }else check('wrong-queue-receipt',await exists('[data-task-requirement-revision-error]'))
      check('no-apply',await p.evaluate(()=>!window.records.length&&window.goal.revision===1)&&!await actions())
    }
  }
 }catch(e){check('renderer-flow',false,String(e));info.exception=String(e);await shot('exception')}
 info.log=await p.evaluate(()=>({calls:window.log.calls,blocked:window.log.blocked,submissions:window.log.submissions,other:window.log.writes,mutations:window.writes}))
 check('no-unexpected-ipc',!info.log.blocked.length&&!info.log.submissions.length&&!info.log.other.length,info.log.blocked)
 console.log(id,report.checks.filter(c=>c.id.startsWith(id+'/')&&!c.ok).map(c=>c.id))
 save();await p.close()
 }
 }finally{await chrome.close();save()}
 if(report.cases.length!==27||report.checks.some(c=>!c.ok)||report.errors.length||report.warnings.length||report.network.length)process.exitCode=1
 console.log('checks',report.checks.length,'errors',report.errors,'warnings',report.warnings,'network',report.network)
}
main().catch(e=>{save();console.error(e);process.exitCode=1})
