'use strict'
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),createRequire=require('node:module').createRequire
const dir=__dirname
const before=path.resolve(process.argv[2]||path.join(process.env.TEMP,'eg-ui-wave3-20261228-1138','rc','baseline'))
const after=path.resolve(process.argv[3]||path.join(process.env.TEMP,'eg-ui-wave3-20261228-1138','release','prod'))
const out=fs.mkdtempSync(path.join(dir,'compare-'))
const read=f=>fs.readFileSync(path.join(dir,f),'utf8')
const digest=data=>crypto.createHash('sha256').update(data).digest('hex'),hash=f=>digest(fs.readFileSync(f))
const entry=read('entry.tsx').trimEnd().replace(/window\.show\('files'\)$/,"window.show('diff')")
if(!entry.endsWith("window.show('diff')"))throw new Error('unexpected harness entry')
const report={scope:'DiffPanel and original styling from both frozen source trees. Shared offline fixture, zh locale, same size, same headless browser. Only DOM layout, keyboard, and local component state. No Electron, native IPC, repository writes or real Git commands.',result:'incomplete',harness:{'entry.tsx':hash(path.join(dir,'entry.tsx')),'state.ts':hash(path.join(dir,'state.ts')),'compare.cjs':hash(__filename),directDiffEntry:digest(entry)},sources:{},screens:{},frames:{},checks:[],errors:[],warnings:[],network:[]}
const save=()=>fs.writeFileSync(path.join(out,'comparison.json'),JSON.stringify(report,null,2)+'\n')
const check=(label,pass,detail)=>{report.checks.push({label,pass:!!pass,detail});save();if(!pass)console.warn('CHECK',label,detail)}
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms))
async function buildUI(name,root){
 const req=createRequire(path.join(root,'package.json')),esbuild=req('esbuild'),workerImplementations={}
 const app=await esbuild.build({absWorkingDir:root,stdin:{contents:entry,loader:'tsx',resolveDir:root},bundle:true,jsx:'automatic',metafile:true,write:false,outdir:out,target:'chrome126',define:{'process.env.NODE_ENV':'"development"'},loader:{'.ttf':'dataurl','.woff':'dataurl','.woff2':'dataurl','.svg':'dataurl','.png':'dataurl'},logLevel:'silent',
  plugins:[{name:'isolated-workbench',setup(build){
   build.onResolve({filter:/^((\.\.?\/)+store|fixtureState)$/},()=>({path:'fixtureState',namespace:'stub'}))
   build.onLoad({filter:/.*/,namespace:'stub'},()=>({contents:read('state.ts'),loader:'tsx',resolveDir:root}))
   build.onResolve({filter:/\?worker$/},a=>({path:a.path.slice(0,-7),namespace:'localworker'}))
   build.onLoad({filter:/.*/,namespace:'localworker'},async a=>{
    const worker=await esbuild.build({absWorkingDir:root,entryPoints:[a.path],bundle:true,write:false,format:'iife',target:'chrome126',minify:true,logLevel:'silent'})
    workerImplementations[a.path]=worker.outputFiles[0].text
    return {loader:'js',contents:'export default class extends Worker { constructor() { super(URL.createObjectURL(new Blob([window.workerCode['+JSON.stringify(a.path)+']],{type:"text/javascript"}))) } }'}
   })
  }}]})
 const inputs=Object.fromEntries(Object.keys(app.metafile.inputs).filter(k=>k.startsWith('src/')).map(k=>[k,hash(path.join(root,k))]))
 const js=app.outputFiles.find(a=>a.path.endsWith('.js')).text,css=app.outputFiles.find(a=>a.path.endsWith('.css')).text
 report.sources[name]={root,inputs,js:digest(js),css:digest(css),esbuild:esbuild.version,react:req('react/package.json').version}
 check(name+' includes frozen DiffPanel and no backend or actual store',!!inputs['src/renderer/src/components/workbench/DiffPanel.tsx']&&!Object.keys(inputs).some(k=>/^src\/(main|preload)\//.test(k)||k==='src/renderer/src/store.ts'),Object.keys(inputs).length)
 return {js,css,workerImplementations}
}
function measure(){
 const q=s=>document.querySelector(s),panel=q('#panel'),area=q('.workspace-diff'),git=q('.git-commit-box')
 const tidy=f=>Math.round(f*10)/10,vis=(el)=>{
  const b=el.getBoundingClientRect(),x=(b.left+b.right)/2,y=(b.top+b.bottom)/2
  let l=0,t=0,r=innerWidth,bottom=innerHeight
  for(let p=el.parentElement;p;p=p.parentElement){
   const s=getComputedStyle(p),g=p.getBoundingClientRect()
   if(s.overflowX!=='visible'||p===panel){l=Math.max(l,g.left+p.clientLeft);r=Math.min(r,g.left+p.clientLeft+p.clientWidth)}
   if(s.overflowY!=='visible'||p===panel){t=Math.max(t,g.top+p.clientTop);bottom=Math.min(bottom,g.top+p.clientTop+p.clientHeight)}
  }
  const laidOut=!!b.width&&!!b.height&&el.checkVisibility({opacityProperty:true,visibilityProperty:true})
  const complete=laidOut&&b.left>=l-.75&&b.right<=r+.75&&b.top>=t-.75&&b.bottom<=bottom+.75
  const center=laidOut&&x>=l&&x<=r&&y>=t&&y<=bottom&&el.contains(document.elementFromPoint(x,y))
  const enabled=!(el.disabled||el.getAttribute('aria-disabled')==='true')
  return {top:tidy(b.top),bottom:tidy(b.bottom),left:tidy(b.left),right:tidy(b.right),laidOut,complete,center,enabled,usable:complete&&center&&enabled}
 }
 const items=[...panel.querySelectorAll('button,input,textarea,select')].map(e=>({tag:e.tagName.toLowerCase(),label:e.getAttribute('aria-label')||e.getAttribute('title')||e.innerText?.trim()||e.closest('label')?.innerText.trim()||e.type,inGit:git.contains(e),...vis(e)}))
 const counts=a=>({dom:a.length,laidOut:a.filter(x=>x.laidOut).length,fullyInView:a.filter(x=>x.complete).length,centerHit:a.filter(x=>x.center).length,fullyInViewAndCenterHit:a.filter(x=>x.complete&&x.center).length,usable:a.filter(x=>x.usable).length})
 const line=sel=>{const e=q(sel);return {...vis(e),text:e.innerText.replace(/\s+/g,' ').trim(),code:vis(e.querySelector('.workspace-diff-code'))}}
 const firstAdded=line('.workspace-diff-line-add'),firstDeleted=line('.workspace-diff-line-del')
 const state=window.state.getState().workbench
 return {viewport:[innerWidth,innerHeight],pane:[panel.clientWidth,panel.clientHeight],theme:document.documentElement.dataset.theme,lang:window.state.getState().settings.language,gitFiles:state.gitStatus.files.length,files:state.diff.files.length,branch:state.gitStatus.branch,sample:state.diff.files[0].hunks[0].lines.map(l=>l.text),scrollTop:[panel.scrollTop,area.scrollTop,q('.workspace-diff-scroll').scrollTop],scrollWidth:[panel.scrollWidth,area.scrollWidth],gitHeight:tidy(git.getBoundingClientRect().height),all:counts(items),git:counts(items.filter(x=>x.inGit)),items,firstDeleted,firstAdded,ariaExpanded:q('.git-review-toggle')?.getAttribute('aria-expanded')??null,hasBridge:typeof window.require!=='undefined'||typeof window.process!=='undefined',offline:!navigator.onLine,events:window.events}
}
async function run(){
 const pp=createRequire(path.join(after,'package.json'))('puppeteer-core')
 const browser=await pp.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,userDataDir:path.join(out,'profile'),args:['--disable-background-networking','--no-first-run','--disable-sync','--disable-extensions','--disable-default-apps','--host-resolver-rules=MAP * ~NOTFOUND']})
 try{
  report.browser=await browser.version()
  const views=[['narrow',360,520,'light',0],['side',1200,720,'dark',320],['wide',900,720,'light',0]]
  for(const [name,root] of [['before',before],['after',after]]){
   const {js,css,workerImplementations}=await buildUI(name,root)
   for(const [key,width,height,theme,pane] of views){
    const page=await browser.newPage()
    try{
     page.setDefaultTimeout(5000)
     page.on('pageerror',e=>report.errors.push(e.stack||e.message))
     page.on('console',m=>{if(['warning','error'].includes(m.type()))report[m.type()==='warning'?'warnings':'errors'].push(m.text().slice(0,340))})
     page.on('dialog',async d=>{report.errors.push('Unexpected dialog');await d.dismiss()})
     await page.setOfflineMode(true)
     await page.setRequestInterception(true)
     page.on('request',r=>{if(/^(blob:|data:|about:)/.test(r.url()))return r.continue();report.network.push({type:r.resourceType(),scheme:r.url().split(':')[0]});r.abort()})
     await page.setViewport({width,height,deviceScaleFactor:1})
     await page.setContent('<!doctype html><html data-theme="light" lang="zh-CN"><head><meta charset="UTF-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; connect-src \'none\'; script-src \'unsafe-inline\' \'unsafe-eval\' blob:; style-src \'unsafe-inline\'; font-src data:; worker-src blob:; frame-src about:; img-src data: blob:"></head><body><div id="mount"></div></body></html>')
     await page.addStyleTag({content:css+'\n#mount{height:100vh;max-width:100vw;}'})
     await page.evaluate(c=>{window.workerCode=c},workerImplementations)
     await page.addScriptTag({content:js})
     if(pane||theme!=='light')await page.evaluate(([theme,pane])=>window.show('diff','zh',theme,pane),[theme,pane])
     await page.waitForSelector('.workspace-diff-line-add')
     await page.waitForSelector('[data-project-review-state="not-required"]')
     await page.evaluate(()=>document.fonts.ready)
     await wait(200)
     async function capture(label){
      const file=label+'.png',frame=await page.evaluate(measure)
      report.frames[label]=frame
      await page.screenshot({path:path.join(out,file),clip:{x:0,y:0,width:pane||width,height}})
      report.screens[file]=hash(path.join(out,file))
      console.log(label,{counts:frame.all,git:frame.git,gitHeight:frame.gitHeight,addedTop:frame.firstAdded.top,visible:frame.firstAdded.complete&&frame.firstAdded.center})
      check(label+' isolated and never invoked Git actions',frame.offline&&!frame.hasBridge&&!frame.events.length,frame.events)
      check(label+' same initial unscrolled pane and file fixture',frame.scrollTop.every(n=>!n)&&frame.gitFiles===3&&frame.files===2&&frame.sample[1].includes('修改后的标题')&&frame.theme===theme&&frame.lang==='zh'&&frame.pane[0]===(pane||width)&&frame.pane[1]===height)
      return frame
     }
     const initial=await capture(key+'-'+name)
     if(name==='after'){
      const old=report.frames[key+'-before']
      check(key+' matched source sample and layout',JSON.stringify([old.pane,old.viewport,old.theme,old.lang,old.branch,old.sample])===JSON.stringify([initial.pane,initial.viewport,initial.theme,initial.lang,initial.branch,initial.sample]))
      check(key+' fewer initial Git controls, complete initial lines',initial.ariaExpanded==='false'&&initial.git.fullyInView<old.git.fullyInView&&initial.git.usable===2&&initial.firstAdded.complete&&initial.firstAdded.center&&initial.firstDeleted.complete&&initial.firstDeleted.center)
      check(key+' keyboard-accessible toggle has associated hidden panel',await page.$eval('.git-review-toggle',b=>!!document.getElementById(b.getAttribute('aria-controls'))?.hidden&&!b.disabled))
      await page.focus('.git-review-toggle')
      await page.keyboard.press('Enter')
      await page.waitForSelector('.git-review-toggle[aria-expanded="true"]')
      await wait(120)
      const expanded=await capture(key+'-expanded')
      check(key+' Enter reveals Git controls, initially gated operations',expanded.git.laidOut===old.git.laidOut+1&&await page.evaluate(()=>document.querySelector('.git-commit-actions button').disabled&&document.querySelector('.git-commit-form button').disabled&&!document.querySelector('.git-file-row-all input').disabled))
      await page.focus('.git-file-row-all input')
      await page.keyboard.press('Space')
      await wait(80)
      check(key+' Space selects all three changed files, enabling stage and unstage',await page.evaluate(()=>document.querySelectorAll('.git-file-list input:checked').length===4&&![...document.querySelectorAll('.git-commit-actions button')].some(b=>b.disabled)))
      await page.focus('.git-commit-form textarea')
      await page.keyboard.type('Local draft')
      await wait(100)
      check(key+' nonempty draft enables commit under fixture conditions, no callback fired',await page.evaluate(()=>!document.querySelector('.git-commit-form button').disabled&&!window.events.length))
      await page.focus('.git-review-toggle')
      await page.keyboard.press('Space')
      await page.waitForSelector('.git-review-toggle[aria-expanded="false"]')
      await page.keyboard.press('Enter')
      await page.waitForSelector('.git-review-toggle[aria-expanded="true"]')
      check(key+' collapse and reopen retain selection and draft without invoking action callbacks',await page.evaluate(()=>document.querySelectorAll('.git-file-list input:checked').length===4&&document.querySelector('.git-commit-form textarea').value==='Local draft'&&!window.events.length))
     }
    }finally{await page.close()}
   }
  }
  check('no errors, warnings or external requests',!report.errors.length&&!report.warnings.length&&!report.network.length)
  for(const {root,inputs} of Object.values(report.sources))check('source contents unchanged during test '+path.basename(path.dirname(root)),Object.entries(inputs).every(([file,h])=>hash(path.join(root,file))===h))
  const replay=process.argv[4]&&JSON.parse(fs.readFileSync(path.join(dir,process.argv[4],'report.json'),'utf8'))
  if(replay)check('after sources equal verification run',Object.entries(report.sources.after.inputs).every(([file,h])=>replay.inputs[file]===h))
  report.result=report.checks.every(c=>c.pass)?'passed':'failed'
  if(report.result!=='passed')process.exitCode=1
 }finally{await browser.close();save()}
 console.log(JSON.stringify({out,checks:report.checks.length,result:report.result,screens:Object.keys(report.screens).length,errors:report.errors,warnings:report.warnings,network:report.network}))
}
run().catch(e=>{report.errors.push(e.stack||e.message);save();console.error(e,e.errors);process.exitCode=1})

