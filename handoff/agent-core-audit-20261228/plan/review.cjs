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

 const grid=[]
 for(const surface of ['main','task','comparison'])for(const approvalStatus of ['pending','approved'])grid.push({id:surface+'-'+approvalStatus,surface,approvalStatus,defaultStrategy:'plan',task:surface==='task',comparison:surface==='comparison',home:false})
 for(const defaultStrategy of ['view','plan','execute'])for(const method of ['click','enter'])grid.push({id:'home-'+defaultStrategy+'-'+method,home:true,method,defaultStrategy})
 for(const info of grid) {
 const {id,comparison,approvalStatus,home,method,defaultStrategy}=info,width=1320,height=860,p=await chrome.newPage()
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
 if(!home){
   await p.evaluate(()=>window.toPlan())
   await settle(8)
   info.navigated=await inspect()
   await shot('state')
   check('fixture-present',info.initial.taskStrategy==='plan'&&info.initial.status===approvalStatus)
   check('plan-editor-available',!!info.navigated.controls.plan)
   check('correct-approval-control',approvalStatus==='approved'?!!info.navigated.controls.revoke:!!info.navigated.controls.approve)
   check('goal-available',!!info.navigated.controls.goal)
 } else {
   await p.waitForSelector('[data-composer-action="send"]:enabled',{visible:true,timeout:3000})
   if(method==='enter'){await p.focus('.welcome-composer-input');await p.keyboard.press('Enter')}
   else await p.click('[data-composer-action="send"]')
   await settle(8)
   await p.waitForFunction(()=>window.log.submissions.length>0,{timeout:3000})
 }
 info.log=await p.evaluate(()=>window.log)
 if(home){
   check('captured-once',info.log.submissions.length===1)
   check('submitted-expected-strategy',info.log.submissions[0]?.taskStrategy===defaultStrategy)
 }
 check('no-unexpected-ipc',!info.log.writes.length&&!info.log.blocked.length)
 console.log(info.id,info.initial.configured,JSON.stringify(home?info.log.submissions:info.navigated),info.log.blocked)
 save()
 await p.close()
 }
 }finally{await chrome.close();save()}
 console.log('errors',report.errors,'warnings',report.warnings,'network',report.network)
}
main().catch(e=>{save();console.error(e);process.exitCode=1})
