const fs=require('fs'),path=require('path'),crypto=require('crypto'),os=require('os')
const source=path.resolve(process.argv[2]||'.'),out=path.join(__dirname,process.argv[3])
const req=require('module').createRequire(path.resolve(source,'package.json'))
const puppeteer=req('puppeteer-core'),esbuild=req('esbuild')
const hash=f=>crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex')
const report={version:1,scope:'Product renderer and event reducer in an isolated browser, two disposable sessions, simulated IPC, no provider, system or workspace file activity.',errors:[],warnings:[],network:[],cases:[],checks:[],screens:{},sources:{},fixtures:{}}
const save=()=>fs.writeFileSync(path.join(out,'report.json'),JSON.stringify(report,null,2))
function verify(id,ok,detail){report.checks.push({id,ok:!!ok,...(detail?{detail}:{})});if(!ok)console.log('FAIL',id,JSON.stringify(detail)?.slice(0,470)||'')}
const permitted={source:'user',finalDecision:'allowed',userDecision:'allow'}
const confirmed={isError:false,effectStatus:'confirmed',content:'Synthetic output',permissionOutcome:permitted}
const success={path:'reports/roster.txt',key:'write-ok',result:confirmed}
const longFile='reports/quarter-01/2026/12/28/'+'longRosterFile'.repeat(13)+'-summary.csv'
async function run(script){
 fs.mkdirSync(out)
 for(const f of [__filename,process.argv[1],path.join(__dirname,'fixture.tsx')])report.fixtures[path.basename(f)]=hash(f)
 const entry=req.resolve('monaco-editor/editor/editor.worker.js')
 const worker=await esbuild.build({absWorkingDir:source,entryPoints:[entry],bundle:true,platform:'browser',format:'iife',write:false,minify:true})
 report.editorWorker={entry:path.relative(source,entry),sha256:hash(entry),bundle:crypto.createHash('sha256').update(worker.outputFiles[0].contents).digest('hex')}
 const workerModule='const script='+JSON.stringify(worker.outputFiles[0].text)+';export default class EditorWorker extends Worker {constructor(){super(URL.createObjectURL(new Blob([script],{type:"application/javascript"})))}}'
 const build=await esbuild.build({absWorkingDir:source,write:false,metafile:true,plugins:[{name:'plain-text-worker',setup(build){build.onResolve({filter:/\?worker$/},args=>({path:args.path,namespace:'worker'}));build.onLoad({filter:/.*/,namespace:'worker'},a=>({contents:a.path.includes('editor/editor.worker.js')?workerModule:"export default class NoWorker { constructor(){throw Error('Unused language worker')} }"}))}}],stdin:{sourcefile:'fixture.tsx',loader:'tsx',resolveDir:source,contents:fs.readFileSync(path.join(__dirname,'fixture.tsx'),'utf8')},loader:{'.png':'dataurl','.svg':'dataurl','.webp':'dataurl','.jpg':'dataurl','.woff2':'dataurl','.ttf':'dataurl','.gif':'dataurl'},bundle:true,jsx:'automatic',platform:'browser',define:{'process.env.NODE_ENV':'"production"','import.meta.env':'{}'},outfile:path.join(out,'sample.js')})
 for(const k of Object.keys(build.metafile.inputs).map(k=>k.split("?")[0]).filter(k=>/^(src|resources)\//.test(k)).sort())report.sources[k]=hash(path.join(source,k))
 const c=await puppeteer.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,userDataDir:fs.mkdtempSync(path.join(os.tmpdir(),'eg-tool-card-')),args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND','--disable-default-apps','--disable-sync','--no-first-run','--no-default-browser-check']})
 report.browser=await c.version()
 const scene=async(opts,cards,exercise)=>{
 const info={...opts}, {id,width=1140,height=725}=opts,p=await c.newPage()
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
 const settle=async(frames=5)=>p.evaluate(frames=>new Promise(resolve=>{function step(){if(--frames<=0)resolve();else requestAnimationFrame(step)}requestAnimationFrame(step)}),frames)
 const shot=async(name)=>{const file=id+'-'+name+'.png';await p.screenshot({path:path.join(out,file),captureBeyondViewport:false});report.screens[file]=hash(path.join(out,file))}
 const inspect=()=>p.evaluate(()=>window.tc.inspect())
 const click=async sel=>{await p.waitForSelector(sel,{visible:true,timeout:3200});await p.click(sel);await settle(5)}
 const loaded=async()=>{await p.waitForSelector('.tool-card',{visible:true,timeout:6000});await settle(8)}
 const replace=async list=>{await p.evaluate(l=>window.tc.setCards(l),list);await settle(5)}
 try{
   await p.evaluate((opts,tools)=>window.tc.start(opts,tools),info,cards)
   await loaded()
   await exercise({p,info,check,shot,settle,inspect,click,replace})
 }catch(e){check('exercise',false,String(e));info.exception=String(e);await shot('exception')}
 info.end=await inspect()
 check('only-expected-ipc',!info.end.log.blocked.length,info.end.log.blocked)
 console.log(id,report.checks.filter(c=>c.id.startsWith(id+'/')&&!c.ok).map(c=>c.id))
 save();await p.close()
 }
 try{await script(scene)}finally{await c.close();save()}
 if(report.checks.some(c=>!c.ok)||report.errors.length||report.warnings.length||report.network.length)process.exitCode=1
 console.log('checks',report.checks.length,'errors',report.errors,'warnings',report.warnings,'network',report.network)
}
module.exports={run,success,longFile,confirmed}
