// Based on planux/actions/review.cjs. Run with node --import tsx review.cjs <repo> <fresh-evidence-folder>.
const fs=require('fs'), path=require('path'), crypto=require('crypto'), os=require('os'), assert=require('assert').strict
const source=path.resolve(process.argv[2]), out=path.join(__dirname,process.argv[3]),req=require('module').createRequire(path.resolve(source,'package.json'))
const puppeteer=req('puppeteer-core'), esbuild=req('esbuild')
const {PNG}=req('pngjs')
const hash=f=>crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex')
const archived=path.resolve(__dirname,'../../agent-core-repair-20261228/planux')
const report={version:1,scope:'Isolated Chromium, product renderer, real plan revisions in a temporary store. Simulated Electron bridge including approval and execution IPC. No real execution, accounts or provider requests.',errors:[],warnings:[],network:[],cases:[],checks:[],screens:{},sources:{}}, save=()=>fs.writeFileSync(path.join(out,'report.json'),JSON.stringify(report,null,2))
report.fixtures=Object.fromEntries([__filename,path.resolve(__dirname,'../../agent-experience-20261228/plan-matrix/matrix.tsx'),path.join(archived,'goal/fixture.tsx'),path.join(archived,'actions/fixture.tsx')].map(k=>[path.relative(source,k).split(path.sep).join('/'),hash(k)]))
if(process.argv[4]==='--trial') report.trialOnly='.eg-btn__label{padding-inline:1px;margin-inline:-1px}'
function verify(id,ok,detail){report.checks.push({id,ok:!!ok,...(detail?{detail}:{})});if(!ok)console.log('FAIL',id,detail)}
const grid=[]
for(const language of ['en','zh']) for(const theme of ['dark','light']) for(const density of ['compact','comfortable']) {
  grid.push({id:[language,theme,density].join('-'), language, theme, density, width:360, height:780, long:true})
}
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
  ]}].map(value=>{store.createVersion(binding,value,'agent');return store.get(binding.sessionId)}).filter((_,i)=>i!==1)
  assert.equal(plans[0].currentVersion.digest,plans[1].currentVersion.digest)
  assert.equal(new Set(plans.map(v=>v.expectedExecutionId)).size,3)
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
 if(report.trialOnly)await p.addStyleTag({content:report.trialOnly})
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
  const zh=info.language==='zh', objective=plans[info.language][0].currentVersion.objective
  const other=zh?'只列出报名人数。':'Only count registrations.'
  await p.evaluate((opts,versions)=>window.planInput(opts,versions),info,plans[info.language])
  await loaded();await settle(8)
  const key=async k=>{await p.keyboard.press(k);await settle(3)}
  const targeted=selector=>p.evaluate(s=>document.activeElement.matches(s),find(selector))
  const progress=()=>p.evaluate(()=>document.querySelector('[data-task-plan-progress]')?.dataset.taskPlanProgress)
  const attach=async(a,b,parent,status)=>{await p.evaluate((...args)=>window.attachExecution(...args),a,b,parent,status);await settle(3)}
  const version=async(index,goal)=>{await p.evaluate((...args)=>window.planVersion(...args),index,goal);await settle(6)}
  const measure=async(stage)=>{
    // A failed execution now reopens the panel. Wait for the actual disclosure
    // transition to finish before comparing the two pixel samples.
    await p.evaluate(async()=>{await Promise.allSettled([...document.querySelectorAll('.task-plan-workbench')].flatMap(el=>
      el.getAnimations({subtree:true}).filter(animation=>Number.isFinite(animation.effect.getTiming().iterations)).map(animation=>animation.finished)))})
    const g=await geometry()
    const buttons=await p.$$eval('[data-task-plan-session] .task-plan-summary button, [data-task-plan-session] .task-plan-actions button',els=>els.map(el=>{
      const r=el.getBoundingClientRect(), label=el.querySelector('.eg-btn__label')
      return {label:el.getAttribute('aria-label')||el.innerText,hint:el.getAttribute('aria-description'),x:r.x,y:r.y,w:r.width,h:r.height,
        clipped:!!label&&label.scrollWidth>label.clientWidth+1,
        labelHeight:label?.clientHeight,scrollHeight:label?.scrollHeight,
        labelBox:label?.getBoundingClientRect().toJSON(),
        hit:el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))}
    }))
    // Distinguish browser line-box metrics from actual lost glyphs. Capture the real
    // paint first, then compare the same button rectangles without the clipping layer.
    // The only changed rule exists for this single diagnostic frame.
    await shot(stage)
    const normal=PNG.sync.read(fs.readFileSync(path.join(out,id+'-'+stage+'.png')))
    const diagnostic=await p.addStyleTag({content:'[data-task-plan-session] :is(.task-plan-summary,.task-plan-actions) .eg-btn__label{overflow:visible!important}'})
    await settle(2)
    const original=PNG.sync.read(await p.screenshot({captureBeyondViewport:false}))
    await diagnostic.evaluate(el=>el.remove())
    for(const b of buttons){
      b.differentPixels=0
      b.pixelPositions=[]
      for(let y=Math.ceil(b.y)+1;y<Math.floor(b.y+b.h)-1;y++)for(let x=Math.ceil(b.x)+1;x<Math.floor(b.x+b.w)-1;x++){
        const n=4*(y*normal.width+x)
        if([0,1,2].some(k=>Math.abs(normal.data[n+k]-original.data[n+k])>4)){b.differentPixels++;b.pixelPositions.push([x,y])}
      }
    }
    if(buttons.some(b=>b.differentPixels))fs.writeFileSync(path.join(out,id+'-'+stage+'-unclipped.png'),PNG.sync.write(original))
    info[stage]={...g,buttons}
    check(stage+'-layout',g.doc<=width&&g.panel===g.scrollWidth&&g.chatHeight>90&&!g.clip.length&&!g.overflows.length, g)
    check(stage+'-buttons',buttons.length>=4&&buttons.every(b=>!b.clipped&&b.hit&&b.h>=28&&b.x>=0&&b.x+b.w<=width),buttons)
    check(stage+'-painted-glyphs',buttons.every(b=>!b.differentPixels),buttons.filter(b=>b.differentPixels).map(b=>[b.label,b.differentPixels]))
  }
  check('current-settings',await p.evaluate(opts=>document.documentElement.dataset.theme===opts.theme&&
    document.documentElement.dataset.density===opts.density&&document.documentElement.lang.startsWith(opts.language),info))
  check('pending-auto-expanded',await enabled('approve')&&await enabled('run'))
  await measure('shared')
  const approval=info.shared.buttons.find(b=>b.label===(zh?'仅批准':'Approve only'))
  const run=info.shared.buttons.find(b=>b.label===(zh?'批准并执行':'Approve and run'))
  check('action-names-and-hints',!!approval?.hint&&!!run?.hint&&approval.hint!==run.hint&&
    approval.hint.includes(zh?'稍后':'without starting')&&run.hint.includes(zh?'单独':'separately'))
  check('objective-once',await p.$eval(q.plan,(el,s)=>el.innerText.split(s).length===2&&
    !el.querySelector('[data-task-plan-current-goal]')&&!el.querySelector('[data-task-plan-outputs]')&&
    !el.querySelector('.task-goal-summary').innerText.includes(s)&&
    [...el.querySelectorAll('.task-plan-review ol summary')].every(item=>!item.innerText.includes(s)),objective))
  await click('.task-plan-review ol summary')
  check('step-still-complete',await p.$eval('.task-plan-review ol details[open]',(el,s)=>el.innerText.split(s).length===3,objective))
  await click('.task-plan-review ol summary')
  await click('expand')
  check('collapse-no-actions',!(await exists('approve'))&&!(await exists('run'))&&
      await p.$eval('.task-goal-summary',(el,s)=>el.getAttribute('aria-label').includes(s),objective))
  await key('Enter')
  check('keyboard-expand',await enabled('approve')&&await enabled('run'))
  await p.focus(q.edit); await key('Tab')
  check('tab-to-approve',await targeted('approve'))
  await key('Tab')
  check('tab-to-execute',await targeted('run'))
  await p.keyboard.down('Shift');await key('Tab');await p.keyboard.up('Shift')
  check('shift-tab-to-approve',await targeted('approve'))
  await key('Space')
  check('approve-only',await actions()==='approveTaskPlan'&&(await state()).status==='approved'&&await enabled('run'))
  await measure('approved')
  await p.focus(q.run);await key('Enter')
  check('run-approved-once',await actions()==='approveTaskPlan,dispatchApprovedTaskPlan'&&await progress()==='waiting')
  await attach(0,0,'bookclub','success')
  check('v1-success',await progress()==='success')
  await version(1,other)
  check('same-digest-new-version',!await progress()&&await enabled('run')&&await enabled('approve'))
  check('both-goals',await p.$eval(q.plan,(el,goal,plan)=>el.querySelector('[data-task-plan-current-goal]')?.innerText.includes(goal)
    &&el.querySelector('[data-task-plan-objective-label]')?.innerText.includes(plan)&&el.innerText.split(goal).length===2&&
      el.innerText.split(plan).length===2&&!el.querySelector('[data-task-plan-outputs]'),other,objective))
  await measure('different')
  await attach(1,0,'bookclub','running')
  check('wrong-dag-never-shown',!await progress()&&await enabled('run'))
  await attach(0,1,'bookclub','failed')
  check('wrong-execution-never-shown',!await progress()&&await enabled('run'))
  await attach(1,1,'other','running')
  check('wrong-parent-never-shown',!await progress()&&await enabled('run'))
  await p.focus(q.approve);await key('Tab')
  check('tab-to-combined',await targeted('run'))
  await key('Enter')
  check('approve-and-run-once',await actions()==='approveTaskPlan,dispatchApprovedTaskPlan,approveTaskPlan,dispatchApprovedTaskPlan'&&
    await progress()==='waiting'&&await p.evaluate(()=>window.writes.every((entry,j)=>entry.version===window.plans[Math.floor(j/2)].currentVersion.version&&
      entry.sessionId==='bookclub'&&entry.digest===window.plans[Math.floor(j/2)].currentVersion.digest)))
  await attach(1,1,'bookclub','running')
  check('matching-running',await progress()==='running'&&!await exists('run'))
  await attach(1,1,'bookclub','failed')
  check('matching-failed',await progress()==='failed'&&!await exists('run'))
  await measure('failed')
  await version(2,other)
  check('older-failure-no-leak',!await progress()&&await enabled('run')&&await enabled('approve'))
  check('distinct-output-preserved',await p.$eval(q.plan,el=>el.querySelector('[data-task-plan-outputs]')?.innerText.includes('summary.csv')&&
    el.querySelector('.task-plan-review ol li:last-child summary').innerText.includes('path/'.repeat(75))))
  await measure('custom')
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
