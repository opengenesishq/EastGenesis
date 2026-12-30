'use strict'
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto')
const root=process.cwd(),dir=__dirname,prod=path.resolve(process.argv[2]||root)
const load=require('node:module').createRequire(path.join(prod,'package.json')),esbuild=load('esbuild'),pp=load('puppeteer-core')
const read=f=>fs.readFileSync(f,'utf8'),hash=f=>crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex'),pause=ms=>new Promise(r=>setTimeout(r,ms))
const out=fs.mkdtempSync(path.join(dir,'final-'))
const report={scriptHashes:{'verify-final.cjs':hash(__filename),'fixture.tsx':hash(path.join(dir,'fixture.tsx'))},diagnostic:'Separate -diagnostic.png files temporarily relax text overflow for paired pixel differences. Production CSS is restored before any geometry, hit and keyboard checks.',scope:'Actual DebugPanel, WorkspaceBrowserPanel, BrowserTabStrip and BrowserSiteControls React views and built CSS. Mock store, debugger and browser snapshots in an isolated offline Chrome page, keyboard Tab and focus only. No debugger, navigation, real IPC, model or business operation.',sources:{},css:{},frames:[],errors:[],warnings:[],requests:[],checks:[],images:{}}
const check=(tag,pass,evidence)=>{report.checks.push({tag,pass:!!pass,...(!pass?{evidence}:undefined)});if(!pass)console.error('FAIL',tag,JSON.stringify(evidence)?.slice(0,390))}
const save=()=>fs.writeFileSync(path.join(out,'results.json'),JSON.stringify(report,null,2)+'\n')
async function main(){
 console.log(out)
 const bundle=await esbuild.build({stdin:{contents:read(path.join(dir,'fixture.tsx')),loader:'tsx',resolveDir:prod,sourcefile:'fixture.tsx'},bundle:true,absWorkingDir:prod,metafile:true,write:false,jsx:'automatic',platform:'browser',target:'chrome124',outfile:'offline.js',define:{'process.env.NODE_ENV':'"production"'},plugins:[{name:'static-mocks',setup(b){
 b.onResolve({filter:/\/store$|\/useProjectDebugger$/},a=>({path:a.path,namespace:'mock'}))
 b.onLoad({namespace:'mock',filter:/.*/},()=>({contents:'export const useStore=s=>s(window.uiState); export const useProjectDebugger=()=>window.debugState'}))
 }}]})
 const inputs=Object.keys(bundle.metafile.inputs).filter(f=>f.startsWith('src/'))
 for(const f of inputs)report.sources[f]=hash(path.resolve(prod,f))
 for(const n of ['styles.css','components/codex-desktop-shell.css','components/workbench/modern-workbench.css']){
 const f='src/renderer/src/'+n;report.sources[f]=hash(path.resolve(prod,f))}
 check('real components and icons',['DebugPanel.tsx','WorkspaceBrowserPanel.tsx','BrowserTabStrip.tsx','BrowserSiteControls.tsx','Button.tsx','ActionIcon.tsx'].every(id=>inputs.some(f=>f.endsWith('/'+id))))
 check('runtime excluded',!inputs.some(f=>/^src\/(main|preload)\//.test(f)||/\/(store|useProjectDebugger)\.ts$/.test(f)))
 const mismatches=()=>Object.keys(report.sources).filter(f=>hash(path.join(root,f))!==report.sources[f]||hash(path.join(prod,f))!==report.sources[f])
 check('build inputs match working source',mismatches().length===0,mismatches())
 const assets=path.join(prod,'out/renderer/assets'),files=fs.readdirSync(assets)
 const css=['index','App','WorkbenchRoot','DeveloperPanel'].map(prefix=>{
  const file=files.find(f=>f.startsWith(prefix+'-')&&f.endsWith('.css'));if(!file)throw Error('missing CSS '+prefix)
  const abs=path.join(assets,file);report.css[file]=hash(abs);return read(abs)
 }).join('\n')
 check('production CSS loaded',['.eg-action-icon','.workspace-browser-toolbar','.browser-tab-close','.debug-control-bar','.debug-panel .debug-setup'].every(k=>css.includes(k)))
 const browser=await pp.launch({executablePath:process.env.EG_CHROME||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,args:['--disable-background-networking','--disable-sync','--disable-extensions','--disable-component-update','--no-first-run','--host-resolver-rules=MAP * ~NOTFOUND']})
 try{
 report.browser=await browser.version()
 report.runAt=new Date().toISOString()
 const page=await browser.newPage();page.setDefaultTimeout(3300)
 await page.setOfflineMode(true);await page.setRequestInterception(true)
 page.on('request',r=>{if(/^(about|blob|data):/.test(r.url()))return r.continue();report.requests.push(r.resourceType());r.abort()})
 page.on('pageerror',e=>report.errors.push(e.message));page.on('console',m=>{if(['warning','error'].includes(m.type()))report[m.type()==='warning'?'warnings':'errors'].push(m.text().slice(0,200))})
 await page.setContent('<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; connect-src \'none\'; style-src \'unsafe-inline\'; script-src \'unsafe-inline\'; img-src data: blob:; font-src data:"></head><body><div id="root"></div></body></html>')
 await page.addStyleTag({content:css})
 await page.addScriptTag({content:bundle.outputFiles.find(f=>f.path.endsWith('.js')).text})
 const scenarios=[[320,680,'zh','dark','compact'],[360,680,'en','light','comfortable'],[600,600,'zh','light','comfortable'],[920,660,'en','dark','compact']]
 for(const [width,height,locale,theme,density] of scenarios){
 await page.setViewport({width,height,deviceScaleFactor:1})
 for(const [view,mode] of [['debug','idle'],['debug','paused'],['browser','active'],...(width<400?[['debug','loading'],['browser','blank'],['browser','limit']]:[])]){
 const name=[view,mode,width,theme,locale,density].join('-'), opts={name,view,mode,width,height,locale,theme,density}
 await page.evaluate(o=>window.draw(o),opts)
 if(view==='browser')await page.waitForFunction(n=>document.querySelectorAll('.browser-tab-close').length===n,{},mode==='limit'?20:2)
 await pause(85)
 const frame=await page.evaluate(p=>{
  const b=[...document.querySelectorAll('button')],r=v=>Math.round(v*100)/100
  const controls=b.map((el,index)=>{
    const rect=el.getBoundingClientRect(),s=getComputedStyle(el),svg=el.querySelector('svg'),label=el.querySelector('.eg-btn__label'),i=svg&&getComputedStyle(svg)
    const x=rect.left+rect.width/2,y=rect.top+rect.height/2
    return {index,name:el.getAttribute('aria-label')||el.innerText.trim(),title:el.title,class:el.className,role:el.getAttribute('role'),type:el.type,disabled:el.disabled,onlyIcon:el.matches('.eg-btn--icon'),x:r(rect.x),y:r(rect.y),w:r(rect.width),h:r(rect.height),radius:s.borderRadius,hit:el.contains(document.elementFromPoint(x,y)),inside:rect.left>=-1&&rect.top>=-1&&rect.right<=innerWidth+1&&rect.bottom<=innerHeight+1,labelMetrics:label?{cw:label.clientWidth,sw:label.scrollWidth,ch:label.clientHeight,sh:label.scrollHeight,line:getComputedStyle(label).lineHeight}:null,clipped:label?label.scrollWidth>label.clientWidth+1||label.scrollHeight>label.clientHeight+1:false,
      icon:svg?{cls:svg.getAttribute('class'),w:parseFloat(i.width),h:parseFloat(i.height),stroke:i.strokeWidth,ariaHidden:!!svg.closest('[aria-hidden=true]'),animation:i.animationName}:null}
  })
  const rowOverflow=[...document.querySelectorAll('#root,.debug-panel,.debug-control-bar,.debug-setup,.debug-breakpoint-form,.workspace-browser-panel,.browser-tabs-strip,.workspace-browser-toolbar,.browser-site-controls-bar')].filter(e=>e.scrollWidth>e.clientWidth+1).map(e=>[e.className,e.clientWidth,e.scrollWidth])
  const toolbar=document.querySelector('.workspace-browser-toolbar .input')
  const scroll=document.querySelector('.browser-tabs-list')
  return {...p,controls,rowOverflow,addressWidth:toolbar?.clientWidth,scrollWidth:scroll?.scrollWidth,tabViewport:scroll?.clientWidth}
 },opts)
 const icon=frame.controls.filter(c=>c.onlyIcon),limit=mode==='limit',active=mode==='paused',browserView=view==='browser'
 check(name+' no row overflow',!frame.rowOverflow.length,frame.rowOverflow)
 check(name+' button names and label bounds',frame.controls.every(c=>c.name&&!c.clipped),frame.controls.filter(c=>!c.name||c.clipped))
 if(browserView){
  await pause(125)
  const PNG=load('pngjs').PNG
  const clip={x:0,y:0,width,height:Math.round(await page.$eval('.browser-site-controls',e=>e.getBoundingClientRect().bottom+1))}
  const positions=()=>page.$$eval('.workspace-browser-panel .eg-btn__label',els=>els.map(e=>{const r=e.getBoundingClientRect();return {label:e.textContent,x:r.left,y:r.top,w:r.width,h:r.height}}))
  const before=await positions()
  const pngfile=name+'-labels.png',pngCompare=name+'-labels-diagnostic.png'
  const org=await page.screenshot({clip,path:path.join(out,pngfile)})
  const cssRule=await page.addStyleTag({content:'.workspace-browser-panel .eg-btn__label {overflow:visible !important}'})
  await pause(45)
  const after=await positions()
  const changed=await page.screenshot({clip,path:path.join(out,pngCompare)})
  await cssRule.evaluate(e=>e.remove())
  const a=PNG.sync.read(Buffer.from(org)),b=PNG.sync.read(Buffer.from(changed)),rows={}
  let delta=0
  for(let i=0;i<a.data.length;i+=4){
    if(Math.abs(a.data[i]-b.data[i])+Math.abs(a.data[i+1]-b.data[i+1])+Math.abs(a.data[i+2]-b.data[i+2])>=32){
     delta++
     const y=Math.floor(i/(4*a.width));rows[y]=(rows[y]||0)+1
    }
  }
  report.images[pngfile]=hash(path.join(out,pngfile));report.images[pngCompare]=hash(path.join(out,pngCompare))
  frame.glyphs={before,after,stable:JSON.stringify(before)===JSON.stringify(after),delta,rows,original:pngfile,diagnostic:pngCompare}
  check(name+' identical glyphs when allowing overflow',frame.glyphs.stable&&delta===0,{stable:frame.glyphs.stable,delta,rows})
 }
 check(name+' button count',icon.length===(browserView?(limit?24:6):mode==='loading'?8:9),icon.length)
 check(name+' icon dimensions and names',icon.every(c=>c.w===28&&c.h===28&&c.radius==='8px'&&c.icon?.ariaHidden&&c.icon.w===(c.class.includes('browser-tab-close')?15:14)&&c.icon.w===c.icon.h&&c.icon.stroke==='2px'&&c.name),icon.filter(c=>c.w!==28||c.h!==28||!c.icon?.ariaHidden||!c.name))
 if(!browserView)check(name+' breakpoint form semantics',icon.find(c=>c.icon.cls.includes('lucide-plus'))?.type==='submit'&&icon.filter(c=>!c.icon.cls.includes('lucide-plus')).every(c=>c.type==='button'))
 if(browserView)check(name+' browser form semantics',icon.every(c=>c.type==='button')&&frame.controls.filter(c=>c.type==='submit').length===1)
 const displayed=frame.controls.filter(c=>!limit||(!c.class.includes('browser-tab-close')&&c.role!=='tab')||c.index<=3)
 check(name+' visible center hit tests',displayed.every(c=>c.inside&&c.hit),displayed.filter(c=>!c.inside||!c.hit))
 if(browserView){
   check(name+' label language and navigation states',icon.at(-1).name===(locale==='zh'?'刷新':'Reload')&&icon.slice(-3).every(c=>c.disabled===(mode==='blank'))&&icon.at(-4).disabled===limit&&frame.addressWidth>=75)
   check(name+' tab icons and refresh',icon[0].icon.cls.includes('lucide-x')&&icon.at(-1).icon.cls.includes('lucide-refresh-cw')&&icon.at(-4).icon.cls.includes('lucide-plus'))
   if(limit)check(name+' scroll confined to tab strip',frame.scrollWidth>frame.tabViewport&&frame.rowOverflow.length===0)
 }else{
   check(name+' idle and paused controls',icon[0].name===(locale==='zh'?'刷新调试目标':'Refresh debug targets')&&icon[0].disabled===(mode!=='idle')&&icon.slice(-5).every(c=>c.disabled===!active))
   check(name+' refresh and remove icons',icon[0].icon.cls.includes(mode==='loading'?'lucide-loader-circle':'lucide-refresh-cw')&&icon.at(-6).icon.cls.includes('lucide-trash'))
 }
 frame.focus=[]
 const expected=frame.controls.filter(c=>c.onlyIcon&&!c.disabled)
 {
   const tabCount=await page.evaluate(()=>[...document.querySelectorAll('button:enabled,input:enabled')].length)
   for(let k=0;k<tabCount;k++){
    await page.keyboard.press('Tab')
    const f=await page.evaluate(()=>{const e=document.activeElement;if(!e?.matches('button.eg-btn--icon'))return null; const s=getComputedStyle(e),r=e.getBoundingClientRect();return {index:[...document.querySelectorAll('button')].indexOf(e),name:e.getAttribute('aria-label'),outline:s.outlineStyle,offset:s.outlineOffset,shadow:s.boxShadow,visible:e.matches(':focus-visible')&&(s.outlineStyle!=='none'||s.boxShadow!=='none'),hit:e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))}})
    if(f){frame.focus.push(f);if(limit&&f.index===39){await pause(160);const shot=name+'-final-tab.png';await page.screenshot({path:path.join(out,shot)});report.images[shot]=hash(path.join(out,shot))}}
   }
   check(name+' keyboard focus reaches enabled icons',expected.every(c=>frame.focus.some(f=>f.index===c.index&&f.visible&&f.hit))&&frame.focus.length===expected.length,{expected:expected.map(e=>e.name),actual:frame.focus})
 }
 if(['paused','idle','active'].includes(mode)){
   const target=mode==='paused'?icon.at(-1):mode==='idle'?icon[0]:icon[0]
   await page.evaluate(idx=>document.querySelectorAll('button')[idx].focus({preventScroll:true}),target.index)
   await pause(160)
   const picture=name+'.png'
   await page.screenshot({path:path.join(out,picture)})
   report.images[picture]=hash(path.join(out,picture))
 }
 report.frames.push(frame);save()
 }
 }
 report.forbidden=await page.evaluate(()=>window.denied)
 report.mockCalls=await page.evaluate(()=>window.mockCalls.reduce((a,k)=>(a[k]=(a[k]||0)+1,a),{}))
 check('no business or navigation callbacks',!report.forbidden.length,report.forbidden)
 check('offline and clean console',!report.errors.length&&!report.requests.length&&!report.warnings.length,[report.errors,report.warnings,report.requests])
 check('same input file hashes at exit',!mismatches().length,mismatches())
 }finally{await browser.close()}
}
main().catch(e=>{console.error(e.stack);report.errors.push(e.message);process.exitCode=1}).finally(()=>{
 report.summary={frames:report.frames.length,checks:report.checks.length,failed:report.checks.filter(c=>!c.pass).length,iconButtons:report.frames.flatMap(f=>f.controls).filter(c=>c.onlyIcon).length,focus:report.frames.flatMap(f=>f.focus).length,images:Object.keys(report.images).length,rawOverflow:report.frames.flatMap(f=>f.controls).filter(c=>c.clipped).length,glyphPixels:report.frames.reduce((n,f)=>n+(f.glyphs?.delta||0),0),errors:report.errors.length,warnings:report.warnings.length,requests:report.requests.length}
 console.log(report.summary);save()
 if(report.summary.failed||report.errors.length)process.exitCode=1
})
