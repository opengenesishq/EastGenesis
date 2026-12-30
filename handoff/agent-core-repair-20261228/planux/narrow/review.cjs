const fs=require('fs'), path=require('path'), crypto=require('crypto'), os=require('os'), assert=require('assert').strict
const source=path.resolve(process.argv[2]), out=path.join(__dirname,process.argv[3]),req=require('module').createRequire(path.resolve(source,'package.json'))
const puppeteer=req('puppeteer-core'), esbuild=req('esbuild')
const hash=f=>crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex')
const report={version:1,scope:'isolated browser, synthetic IPC, intercepted submissions, current AppListView vs TaskWindowApp vs studio-only component harness',errors:[],warnings:[],network:[],cases:[],checks:[],screens:{},sources:{}}, save=()=>fs.writeFileSync(path.join(out,'report.json'),JSON.stringify(report,null,2))
function verify(id,ok,detail){report.checks.push({id,ok:!!ok,...(detail?{detail}:{})});if(!ok)console.log('FAIL',id,detail)}
async function main(){
 fs.mkdirSync(out)
 const build=await esbuild.build({absWorkingDir:source,write:false,metafile:true,plugins:[{name:'inert',setup(build){build.onResolve({filter:/\?worker$/},args=>({path:args.path,namespace:'worker'}));build.onLoad({filter:/.*/,namespace:'worker'},()=>({contents:"export default class NoWorker { constructor(){throw Error('Worker not expected')} }"}))}}],stdin:{sourcefile:'test.tsx',loader:'tsx',resolveDir:source,contents:fs.readFileSync(path.join(__dirname,'fixture.tsx'),'utf8')},loader:{'.png':'dataurl','.svg':'dataurl','.webp':'dataurl','.jpg':'dataurl','.woff2':'dataurl','.ttf':'dataurl','.gif':'dataurl'},bundle:true,jsx:'automatic',platform:'browser',define:{'process.env.NODE_ENV':'"production"','import.meta.env':'{}'},outfile:path.join(out,'sample.js')})
 for(const k of Object.keys(build.metafile.inputs).map(k=>k.split("?")[0]).filter(k=>/^(src|resources)\//.test(k)).sort())report.sources[k]=hash(path.join(source,k))
 const chrome=await puppeteer.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,userDataDir:fs.mkdtempSync(path.join(os.tmpdir(),'eg-plan-')),args:['--disable-background-networking','--disable-default-apps','--disable-sync','--no-first-run','--no-default-browser-check']})
 report.browser=await chrome.version()
 try{


 const grid=['main','task','comparison'].map(surface=>({surface,id:surface+'-edit-goal',home:false,comparison:surface==='comparison',task:surface==='task',approvalStatus:'approved',defaultStrategy:'execute'}))
 for(const info of grid) {
 const {id,comparison,approvalStatus,home,method,defaultStrategy}=info,width=360,height=760,p=await chrome.newPage()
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

 const inspect=async()=>p.evaluate(()=>{
  const keys={plan:'[data-task-plan-session]',approve:'[data-task-plan-approve]',dispatch:'[data-task-plan-approve-execute]',revoke:'[data-task-plan-revoke]',goal:'[data-task-goal-bar]',requirements:'[data-task-requirement-session]',edit:'[data-task-plan-edit]'}
  return {...window.inspectPlan(),controls:Object.fromEntries(Object.entries(keys).map(([key,selector])=>[key,document.querySelectorAll(selector).length])),reads:window.log.calls.filter(k=>k==='getTaskPlan').length}
 })
 await p.evaluate(x=>window.mount(x),info)
 await p.waitForSelector(home?'.welcome-composer-input':'.chat-scroll .markdown',{visible:true,timeout:4500})
 await settle(8)
 info.initial=await inspect()

 const click=async selector=>{await p.waitForSelector(selector,{visible:true,timeout:3000});await p.click(selector);await settle(3)}
 try{
 await click('.header-more > button')
 info.executionLabel=await p.$eval('[data-header-action="execution"]',el=>el.innerText)
 await click('[data-header-action="execution"]')
 await p.waitForSelector('[data-goal-mode-summary]',{visible:true,timeout:3500})
 info.initialCollapsed=await p.$eval('.goal-continuation-panel',e=>!e.open)
 if(info.initialCollapsed) await click('[data-goal-mode-summary]')
 await click('[data-goal-mode-edit]:enabled')
 await p.waitForFunction(()=>document.querySelector('[data-goal-objective-text]')?.value.includes('报名表'),{timeout:2500})
 await p.focus('[data-goal-objective-text]');await p.keyboard.down('Control');await p.keyboard.press('a');await p.keyboard.up('Control')
 await p.keyboard.sendCharacter('请核对报名表的重复报名，并按场次汇总人数。')
 await click('[data-goal-objective-save]:enabled')
 await p.waitForSelector('[data-goal-objective-saved]',{visible:true,timeout:2500})
 info.receipt=await p.$eval('[data-goal-objective-saved]',e=>e.innerText)
 await shot('saved')
 await click('[data-goal-objective-replan]:enabled')
 await settle(20)
 info.navigated=await inspect()
 info.after=await p.evaluate(()=>({goalVersion:window.goal.revision,planVersion:window.plan.currentVersion.version,planTextMatches:window.goal.objective===window.plan.currentVersion.objective,approval:window.plan.approvalStatus,editorCount:document.querySelectorAll('[data-goal-objective-revision]').length,executionPanelCount:document.querySelectorAll('[data-task-execution-session]').length,errors:[...document.querySelectorAll('[role=alert]')].map(e=>e.innerText)}))
 info.layout=await p.evaluate(()=>{
 const panel=document.querySelector('[data-task-plan-session]'), approve=document.querySelector('[data-task-plan-approve]'),composer=document.querySelector('[data-composer-action="send"]')||document.querySelector('.composer'), scroller=document.querySelector('.chat-scroll')
 const rect=el=>{ const {x,y,width,height,bottom,right}=el.getBoundingClientRect();return {x,y,width,height,bottom,right,scrollWidth:el.scrollWidth,clientWidth:el.clientWidth} }
 const center=approve.getBoundingClientRect()
 return {width:window.innerWidth,doc:document.documentElement.scrollWidth,panel:rect(panel),approve:rect(approve),composer:composer&&rect(composer),chat:rect(scroller),accessible:!approve.closest('[inert]')&&!approve.disabled,focused:!!document.activeElement?.closest('[data-task-plan-session]'),hit:approve.contains(document.elementFromPoint(center.x+center.width/2,center.y+center.height/2))}
 })
 const {layout:g}=info
 check('plan-focus',g.focused)
 check('approval-accessible',g.accessible&&g.hit)
 check('composer-visible',!!g.composer&&g.composer.bottom<=height&&g.composer.y>g.panel.bottom)
 check('narrow-layout',g.doc<=width&&g.panel.right<=width&&g.panel.scrollWidth<=g.panel.clientWidth+1&&g.chat.height>60)
 await shot('replan')
 info.log=await p.evaluate(()=>window.log)
 check('goal-revised',info.after.goalVersion===2&&info.after.planTextMatches)
 check('plan-regenerated',info.after.planVersion===2&&info.after.approval==='pending'&&info.navigated.taskStrategy==='plan')
 check('navigation-requested',info.log.navigation.length===1&&info.log.navigation[0].sessionId==='bookclub')
 check('plan-present',!!info.navigated.controls.plan)
 check('approve-control-present',!!info.navigated.controls.approve)
 check('no-unexpected-ipc',!info.log.writes.length&&!info.log.blocked.length)
 console.log(id,JSON.stringify({receipt:info.receipt,controls:info.navigated.controls,after:info.after,nav:info.log.navigation,blocked:info.log.blocked}))
 } catch(e) {check("renderer-flow",false,String(e));info.exception=String(e);info.log=await p.evaluate(()=>window.log); console.log(e,info.log);await shot('exception')}
 save()
 await p.close()
 }
 }finally{await chrome.close();save()}
 if(report.checks.length!==30||report.checks.some(c=>!c.ok)||report.errors.length||report.warnings.length||report.network.length)process.exitCode=1
 console.log('errors',report.errors,'warnings',report.warnings,'network',report.network)
}
main().catch(e=>{save();console.error(e);process.exitCode=1})
