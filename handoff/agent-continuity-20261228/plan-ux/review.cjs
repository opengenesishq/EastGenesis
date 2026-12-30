// Based on planux/actions/review.cjs. Run with node --import tsx review.cjs <repo> <fresh-evidence-folder>.
const fs=require('fs'), path=require('path'), crypto=require('crypto'), os=require('os'), assert=require('assert').strict
const source=path.resolve(process.argv[2]), out=path.join(__dirname,process.argv[3]),req=require('module').createRequire(path.resolve(source,'package.json'))
const puppeteer=req('puppeteer-core'), esbuild=req('esbuild')

const hash=f=>crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex')
const archived=path.resolve(__dirname,'../../agent-core-repair-20261228/planux')
const report={version:1,scope:'Isolated Chromium, product renderer, real plan revisions in a temporary store. Simulated Electron bridge including approval and execution IPC. No real execution, accounts or provider requests.',errors:[],warnings:[],network:[],cases:[],checks:[],screens:{},sources:{}}, save=()=>fs.writeFileSync(path.join(out,'report.json'),JSON.stringify(report,null,2))
report.fixtures=Object.fromEntries([__filename,path.resolve(__dirname,'../../agent-experience-20261228/plan-matrix/matrix.tsx'),path.join(archived,'goal/fixture.tsx'),path.join(archived,'actions/fixture.tsx')].map(k=>[path.relative(source,k).split(path.sep).join('/'),hash(k)]))

function verify(id,ok,detail){report.checks.push({id,ok:!!ok,...(detail?{detail}:{})});if(!ok)console.log('FAIL',id,detail)}
const grid=[
 [344,481,'en','dark','comfortable'],
 [360,520,'en','light','comfortable'],
 [360,520,'zh','dark','compact'],
 [360,780,'zh','light','comfortable'],
 [520,560,'en','dark','compact'],
 [600,520,'en','light','comfortable'],
 [920,610,'zh','light','comfortable'],
 [1320,860,'zh','dark','comfortable']
].map(([width,height,language,theme,density])=>({id:[language,width,height].join('-'),language,theme,density,width,height,long:true}))
function createPlans(language) {
  const {TaskPlanContractStore}=req('./src/main/task/task-plan-contract-store.ts')
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'eg-plan-sample-'))
  const store=new TaskPlanContractStore(()=>root)
  const zh=language==='zh'
  const objective=zh?'按报名时间核对读书会名单。':'Audit the book club roster by sign-up time.'
  const binding={sessionId:'bookclub',workspaceId:'demo-workspace',goalId:'demo-goal',workItemId:'demo-item'}
  const draft={
    objective,changeReason:'Fixture revision',source:'manual',expectedArtifacts:[objective],dataEgress:[],estimatedCostUsd:null,
    riskLevel:'low',acceptanceCriteria:[zh?'列出重复报名':'Identify duplicate records'],
    steps:Array.from({length:10},(_,index)=>({
      id:'step-'+index, role:'review',title:(index?'Review '+(index+1):zh?'核对员':'Reviewer')+'：'+objective,
      description:(zh?'查找重复记录':'Find duplicates')+'。目标：'+objective,
      dependsOn:index?['step-'+(index-1)]:[],expectedArtifacts:[],dataEgress:[],estimatedCostUsd:null,riskLevel:'low'
    }))
  }
  // A direct duplicate is rejected. Revert an intermediate revision to compare v1 and v3.
  const plans=[draft, {...draft,expectedArtifacts:['temporary.csv']},draft,{...draft,expectedArtifacts:['summary.csv'],steps:[...draft.steps,
    {...draft.steps[0],id:'step-long',title:'Input '+'path/'.repeat(75),description:'Custom title'}
  ]},{...draft,riskLevel:'high',dataEgress:['review.csv'],steps:draft.steps.map((s,i)=>i===5?
     {...s,riskLevel:'critical',dataEgress:['review.csv','changes.csv']}:s)}
  ].map(value=>{store.createVersion(binding,value,'agent');return store.get(binding.sessionId)}).filter((_,i)=>i!==1)
  assert.equal(plans[0].currentVersion.digest,plans[1].currentVersion.digest)
  assert.equal(new Set(plans.map(v=>v.expectedExecutionId)).size,4)
  return plans
}
async function main(){
 fs.mkdirSync(out)
 const build=await esbuild.build({absWorkingDir:source,write:false,metafile:true,plugins:[{name:'inert',setup(build){build.onResolve({filter:/\?worker$/},args=>({path:args.path,namespace:'worker'}));build.onLoad({filter:/.*/,namespace:'worker'},()=>({contents:"export default class NoWorker { constructor(){throw Error('Worker not expected')} }"}))}}],stdin:{sourcefile:'matrix.tsx',loader:'tsx',resolveDir:source,contents:fs.readFileSync(path.join(archived,'goal/fixture.tsx'),'utf8')+'\n'+fs.readFileSync(path.join(archived,'actions/fixture.tsx'),'utf8')+'\n'+fs.readFileSync(path.resolve(__dirname,'../../agent-experience-20261228/plan-matrix/matrix.tsx'),'utf8')},loader:{'.png':'dataurl','.svg':'dataurl','.webp':'dataurl','.jpg':'dataurl','.woff2':'dataurl','.ttf':'dataurl','.gif':'dataurl'},bundle:true,jsx:'automatic',platform:'browser',define:{'process.env.NODE_ENV':'"production"','import.meta.env':'{}'},outfile:path.join(out,'sample.js')})
 for(const k of Object.keys(build.metafile.inputs).map(k=>k.split("?")[0]).filter(k=>/^(src|resources)\//.test(k)).sort())report.sources[k]=hash(path.join(source,k))
 const chrome=await puppeteer.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,userDataDir:fs.mkdtempSync(path.join(os.tmpdir(),'eg-plan-')),args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND','--disable-default-apps','--disable-sync','--no-first-run','--no-default-browser-check']})
 report.browser=await chrome.version()
 try{


 const plans={zh:createPlans('zh'), en:createPlans('en')}
 for (const k of ['src/main/task/task-plan-contract-store.ts','src/main/task/task-plan-dag.ts']) report.sources[k]=hash(path.join(source,k))
 report.versions=Object.fromEntries(Object.entries(plans).map(([k,list])=>[k,list.map(v=>({
   version:v.currentVersion.version,digest:v.currentVersion.digest,expectedExecutionId:v.expectedExecutionId
 }))]))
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
   const item=sel=>document.querySelector(sel)
   const visible=node=>!!node?.getClientRects().length&&node.checkVisibility()
   const box=sel=>item(sel)?.getBoundingClientRect()
   const h=sel=>Math.round(box(sel)?.height||0)
   const hit=el=>{
     if(!visible(el))return false
     const r=el.getBoundingClientRect()
     return el.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2))&&r.bottom<=innerHeight&&r.top>=0
   }
   const panel=item('[data-task-plan-session]'), details=item('.task-plan-details')
   const toggler=item('.task-plan-summary .task-plan-toggle')
   const actions=[...panel.querySelectorAll(':scope>.task-plan-actions>button')].filter(visible)
   const within=el=>el.getBoundingClientRect().bottom<=panel.getBoundingClientRect().bottom+0.5&&el.getBoundingClientRect().top>=panel.getBoundingClientRect().top-0.5
   const lostActions=actions.filter(el=>!hit(el)||!within(el)).map(el=>el.innerText)
   const clip=[...panel.querySelectorAll('button:not(.task-goal-summary) .eg-btn__label')].filter(el=>visible(el)&&el.scrollWidth>el.clientWidth+1).map(el=>el.textContent)
   const topControls=[...panel.querySelectorAll('.task-plan-summary button')].filter(visible)
   const lostTop=topControls.filter(el=>!hit(el)).map(el=>el.innerText||el.getAttribute('aria-label'))
   const horizontal=[...panel.querySelectorAll('.task-plan-summary,.task-plan-details,.task-plan-review,.task-goal-bar,.task-plan-actions,.task-plan-body,.task-plan-step')].filter(el=>visible(el)&&el.scrollWidth>el.clientWidth+1).map(el=>el.className)
   const glyph=toggler.querySelector('svg')
   const composer=item('.composer .composer-input')
   return {panel:h('[data-task-plan-session]'),summary:h('.task-plan-summary'),details:details.clientHeight,
     chat:h('.chat-scroll'),composer:h('.chat .composer'),permission:h('.permission-bar'),width:panel.clientWidth,
     height:innerHeight,expanded:toggler.getAttribute('aria-expanded'),controls:document.getElementById(toggler.getAttribute('aria-controls'))===details,
     progress:panel.querySelector('[data-task-plan-progress]')?.dataset.taskPlanProgress,
     stepCount:panel.querySelectorAll('.task-plan-review>ol>li').length,
     pageOverflow:document.documentElement.scrollWidth-innerWidth,outerScroll:Math.max(0,panel.scrollHeight-panel.clientHeight),
     detailsScroll:details.scrollHeight-details.clientHeight,canType:hit(composer),typed:composer.value.length,
     canToggle:hit(toggler),toggleIcon:glyph&&[glyph.getBoundingClientRect().width,glyph.getBoundingClientRect().height,getComputedStyle(glyph).strokeWidth],
     lostTop,lostActions,clip,horizontal,approvalPresent:actions.some(el=>el.hasAttribute('data-task-plan-approve')),
     permissions:[...document.querySelectorAll('.permission-actions button')].map(hit),
     editorControls:['[data-task-plan-objective]','[data-task-plan-save]','[data-task-plan-cancel]'].map(sel=>hit(item(sel))),
     editing:!!item('[data-task-plan-objective]'),focused:document.activeElement?.getAttribute('data-task-plan-objective')?'objective':document.activeElement?.className,
     countActions:actions.length, summaryText:item('.task-plan-summary').innerText}
 })
 const capture=async name=>{
   await settle(4)
   await p.evaluate(async()=>{await Promise.allSettled([...document.querySelectorAll('.task-plan-workbench')].flatMap(el=>
     el.getAnimations({subtree:true}).filter(animation=>Number.isFinite(animation.effect.getTiming().iterations)).map(animation=>animation.finished)))})
   info[name]=await geometry();await shot(name);return info[name]
 }
 const text=async value=>{
   await p.$eval('.composer-input',(el,txt)=>{
      const set=Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set
      set.call(el,txt);el.dispatchEvent(new Event('input',{bubbles:true}))
   },value)
   await settle(7)
 }
 const permission=async active=>{await p.evaluate(on=>{
    const {store}=window,st=store.getState(),session=st.sessions.bookclub
    store.setState({sessions:{bookclub:{...session,meta:{...session.meta,status:on?'running':'idle'},pendingPermissions:on?[{
      requestId:'test-only',toolName:'readFile',input:{path:'roster.csv',note:'demo '.repeat(70)},decisionReason:'Verify the local roster.'}]:[]}}})
 },active);await settle(8)}
 const key=async k=>{await p.keyboard.press(k);await settle(3)}
 try{
  await p.evaluate((opts,versions)=>window.planInput(opts,versions),info,plans[info.language])
  await loaded();await settle(7)
  const initial=await capture('pending')
  check('pending-expanded',initial.expanded==='true'&&initial.approvalPresent&&initial.controls)
  check('single-scroll-review',initial.outerScroll===0&&initial.detailsScroll>0&&initial.details>=42)
  check('pending-usable',initial.canToggle&&initial.canType&&initial.chat>=96&&!initial.lostActions.length&&!initial.lostTop.length&&!initial.horizontal.length)
  await click('expand')
  const folded=await capture('folded')
  check('folded-return-space',folded.expanded==='false'&&folded.canToggle&&folded.controls&&folded.chat>initial.chat)
  check('one-line-fold',folded.panel<=40&&folded.canToggle&&folded.controls&&!folded.lostTop.length&&!folded.horizontal.length)
  check('pending-summary',await p.$eval('.task-plan-status',(el,language)=>el.scrollWidth<=el.clientWidth+1 &&
    (language==='zh'||(el.title==='Pending approval'&&el.innerText==='Pending')),info.language))
  check('goal-still-available',await p.$eval(q.goal,el=>el.getBoundingClientRect().width>0&&!el.disabled)&&await p.$eval('.task-goal-summary',el=>el.getBoundingClientRect().width>=28))
  await key('Enter')
  check('real-step-count',await p.$eval('.task-plan-summary',el=>el.innerText.includes('10')))
  const multiline=Array.from({length:16},(_,idx)=>'Draft '+(idx+1)+' · Book club notes').join('\n')
  await text(multiline)
  const draft=await capture('draft')
  check('long-draft',draft.canType&&draft.typed===multiline.length&&draft.chat>=90&&draft.canToggle)
  check('draft-no-loss',draft.outerScroll===0&&!draft.clip.length&&!draft.horizontal.length&&!draft.lostActions.length)
  await click('edit')
  const editorDraft=await capture('editorDraft')
  check('compose-and-edit',editorDraft.chat>=60&&editorDraft.canType&&editorDraft.typed===multiline.length&&editorDraft.editorControls.every(Boolean))
  await click('[data-task-plan-cancel]')
  await text('')
  await click('edit')
  const editing=await capture('editing')
  check('edit-open',editing.editing&&editing.canToggle&&editing.canType)
  check('edit-focus',editing.focused==='objective')
  check('editor-immediate-actions',editing.editorControls.every(Boolean))
  await p.focus(q.objective);await key('End');await p.keyboard.sendCharacter(' amended')
  const nextFields=async (label)=>{
    const items=[]
    for(const selector of ['.task-plan-add-step','[data-task-plan-step-id]','[data-task-plan-step-title]','.task-plan-remove-step']){
      await key('Tab')
      const next=await p.evaluate(s=>{
        const el=document.activeElement,r=el.getBoundingClientRect()
        return {expected:s,actual:el.className,matches:el.matches(s),visible:el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))}
      },selector)
      items.push(next)
    }
    check(label,items.every(item=>item.matches&&item.visible),items)
  }
  await nextFields('editor-next-fields')
  await click('expand')
  await key('Enter')
  check('fold-preserves-edit',await p.$eval(q.objective,el=>el.value.includes('amended')))
  await click('[data-task-plan-cancel]')
  await settle(7)
  check('cancel-returns-to-action',await p.$eval(q.edit,el=>el===document.activeElement))
  const approvedOnly=await p.evaluate(()=>window.writes.length)
  check('edit-no-write',!approvedOnly)
  if(!await enabled('run')){await p.evaluate(()=>document.querySelector('.task-plan-body button[type=button]:last-child')?.focus());throw Error('missing cancel')}
  await click('run')
  const queued=await capture('queued')
  check('single-submit',await actions()==='approveTaskPlan,dispatchApprovedTaskPlan'&&queued.progress==='waiting')
  check('queued-in-one-line',queued.panel<=40&&queued.expanded==='false'&&queued.progress==='waiting')
  await p.evaluate(()=>window.attachExecution(0,0,'bookclub','running'))
  await permission(true)
  await text(multiline)
  const busy=await capture('approval')
  check('permission-visible',busy.permissions.length===2&&busy.permissions.every(Boolean)&&busy.canToggle&&busy.canType)
  check('visible-messages',busy.chat>=60)
  check('busy-in-one-line',busy.panel<=40&&busy.expanded==='false'&&busy.progress==='running')
  if(busy.expanded==='false')await click('expand')
  const inspect=await capture('inspect')
  check('reopen-during-run',inspect.expanded==='true'&&inspect.canToggle&&inspect.details>=30&&inspect.permissions.every(Boolean)&&inspect.chat>=20&&!inspect.outerScroll)
  if(inspect.expanded==='true')await click('expand')
  await permission(false)
  await text('')
  await p.evaluate(()=>window.attachExecution(0,0,'bookclub','success'))
  const completed=await capture('success')
  check('execution-progress',completed.progress==='success')
  check('finished-in-one-line',completed.expanded==='false'&&completed.panel<=40&&completed.progress==='success')
  await reveal()
  check('navigate-back-to-plan',await p.$eval(q.plan,el=>el===document.activeElement)&&await enabled('edit'))
  await click('edit')
  await p.focus(q.objective);await key('End');await p.keyboard.sendCharacter(' retained')
  await p.evaluate(()=>window.planVersion(1,window.plan.currentVersion.objective));await settle(8)
  const stale=await capture('stale')
  check('same-digest-version-stale',!!await exists('.task-plan-details [role=alert]')&&!await enabled('save')
    &&await p.$eval(q.objective,el=>el.value.includes('retained'))&&stale.editing)
  await click('[data-task-plan-cancel]')
  check('latest-after-cancel',await enabled('approve')&&await enabled('run')&&await p.$eval('.task-plan-version',el=>el.innerText.includes('v3')))
  check('no-extra-mutations',await actions()==='approveTaskPlan,dispatchApprovedTaskPlan')
  await click('approve')
  const approved=await capture('approvedOnly')
  check('approved-only-stays-open',approved.expanded==='true'&&await enabled('run')&&await enabled('revoke')&&
     !approved.outerScroll&&!approved.clip.length&&approved.details>=42&&!approved.lostActions.length&&
     await actions()==='approveTaskPlan,dispatchApprovedTaskPlan,approveTaskPlan')
  await p.evaluate(()=>window.planVersion(3,window.plan.currentVersion.objective));await settle(8)
  const risk=await capture('risk')
  const inspection=await p.evaluate(()=>{
    const node=sel=>document.querySelector(sel), notice=node('[data-task-plan-notices]'),
     details=node('.task-plan-details'), egress=node('[data-task-plan-egress]'), objective=node('.task-plan-review-objective')
    const step=node('.task-plan-review li:nth-child(6) .task-step-risk')
    return {summary:notice?.innerText,egress:egress?.innerText,step:step?.innerText, before:!!notice&&!!egress&&
      notice.offsetTop<=egress.offsetTop&&egress.offsetTop<objective.offsetTop,top:notice?.getBoundingClientRect().top-details.getBoundingClientRect().top,
      viewport:details.clientHeight,stepMark:step?.getBoundingClientRect().height>0}
  })
  info.inspection=inspection
  const zh=info.language==='zh', severe=zh?'严重':'Critical'
  check('risk-before-objective',risk.expanded==='true'&&inspection.before&&inspection.top>=0&&inspection.top<inspection.viewport&&
    inspection.summary.includes(severe)&&inspection.summary.includes(zh?'高':'High')&&inspection.summary.includes(zh?'步骤风险':'Step risk'),inspection)
  check('explicit-data-egress',inspection.egress.includes(zh?'数据外发':'Data egress')&&inspection.egress.split('review.csv').length===2&&inspection.egress.split('changes.csv').length===2)
  check('critical-step-label',inspection.stepMark&&inspection.step?.includes(severe))
  check('no-auto-approval',risk.approvalPresent&&await enabled('run')&&await actions()==='approveTaskPlan,dispatchApprovedTaskPlan,approveTaskPlan')
  check('collapse-icon-at-rest',[initial,folded,queued,editing,busy,inspect,approved,risk].every(sample=>
       sample.toggleIcon[0]===14&&sample.toggleIcon[1]===14&&sample.toggleIcon[2]==='1.9px'))
  console.log(id,[initial,folded,draft,editing,queued,busy,completed].map(g=>[g.panel,g.chat,g.summary,g.details,g.outerScroll].join('/')))
 }catch(e){check('renderer-flow',false,String(e));info.exception=String(e);await shot('exception')}
 info.log=await p.evaluate(()=>({calls:window.log.calls,blocked:window.log.blocked,submissions:window.log.submissions,other:window.log.writes,mutations:window.writes}))
 check('no-unexpected-ipc',!info.log.blocked.length&&!info.log.submissions.length&&!info.log.other.length,info.log.blocked)
 console.log(id,report.checks.filter(c=>c.id.startsWith(id+'/')&&!c.ok).map(c=>c.id))
 save();await p.close()
 }
 }finally{await chrome.close();save()}
 if(report.cases.length!==grid.length||report.checks.some(c=>!c.ok)||report.errors.length||report.warnings.length||report.network.length)process.exitCode=1
 console.log('checks',report.checks.length,'errors',report.errors,'warnings',report.warnings,'network',report.network)
}
main().catch(e=>{save();console.error(e);process.exitCode=1})
