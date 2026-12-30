'use strict'
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto')
const dir=__dirname,cwd=process.cwd(),root=path.resolve(process.argv[2]||cwd),prior=process.argv[3]==='before'
const req=require('node:module').createRequire(path.resolve(cwd,'package.json')),pp=req('puppeteer-core'),esbuild=req('esbuild')
const hash=f=>crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex')
const out=fs.mkdtempSync(path.join(dir,prior?'before-':'after-'))
const rep={scope:'Isolated renderer-only React views. Local Chrome. Simulated store, debug commands and IPC. Real WorkbenchRoot with inactive registry, conversation and editor replaced by inert stubs.',prior,inputs:{},screens:{},frames:[],checks:[],errors:[],warnings:[],network:[],status:'incomplete'}
const wait=ms=>new Promise(res=>setTimeout(res,ms))
const save=()=>fs.writeFileSync(path.resolve(out,'report.json'),JSON.stringify(rep,null,2)+'\n')
function check(name,value,detail){rep.checks.push({name,pass:!!value,detail});if(!value)console.log('FAIL',name,detail)}
const read=file=>fs.readFileSync(path.resolve(dir,file),'utf8')
async function run(){
 const base=await esbuild.build({absWorkingDir:root,stdin:{contents:read('fixture.tsx'),loader:'tsx',resolveDir:root},bundle:true,jsx:'automatic',metafile:true,write:false,outdir:out,target:'chrome126',
  define:{'process.env.NODE_ENV':'"development"'},loader:{'.ttf':'dataurl','.woff':'dataurl','.woff2':'dataurl','.svg':'dataurl','.png':'dataurl'},logLevel:'silent',
  plugins:[{name:'offline',setup(b){
    b.onResolve({filter:/^((\.\.?\/)+store|fixtureState)$/},()=>({path:'memory',namespace:'mock'}))
    b.onResolve({filter:/^\.\.\/(ChatView|RoutineEditor)$|^\.\/panels$|^\.\.\/experience\/first-task-onboarding$/},args=>args.importer.endsWith('WorkbenchRoot.tsx')?{path:args.path,namespace:'mock'}:null)
    b.onResolve({filter:/\?worker$/},()=>({path:'worker',namespace:'mock'}))
    b.onLoad({filter:/.*/,namespace:'mock'},a=>({loader:'tsx',resolveDir:root,contents:
       a.path==='memory'?read('regression/state.ts')+'\nexport const deriveDeliveryVerdict=()=>null':
       a.path==='worker'?'export default class Worker { constructor(){throw Error("No editor worker expected")} }':
       a.path==='./panels'?'export const PANEL_REGISTRY=[]':
       a.path.endsWith('first-task-onboarding')?'export const useFirstTaskOnboardingRecord=()=>({}),restartFirstTaskOnboardingCandidate=()=>{}':
       'export default ()=>null'}))
  }}]})
 for(const file of Object.keys(base.metafile.inputs))if(file.startsWith('src/'))rep.inputs[file]=hash(path.resolve(root,file))
 for(const file of ['verify.cjs','fixture.tsx','regression/state.ts'])rep.inputs[file]=hash(path.resolve(dir,file))
 check('Renderer-only data path',Object.keys(rep.inputs).every(f=>!/^src\/(main|preload)\//.test(f)&&f!=='src/renderer/src/store.ts'))
 const browser=await pp.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,userDataDir:fs.mkdtempSync(path.resolve(os.tmpdir(),'eg-panels-headless-')),args:['--disable-background-networking','--no-first-run','--disable-sync','--disable-extensions','--disable-default-apps','--host-resolver-rules=MAP * ~NOTFOUND']})
 try{
  const page=await browser.newPage()
  rep.browser=await browser.version();page.setDefaultTimeout(3000)
  page.on('pageerror',e=>{rep.errors.push(e.stack||e.message); console.log('page error',e.message.slice(0,200))})
  page.on('console',m=>{if(m.type()==='warning'||m.type()==='error'){const msg=m.text().slice(0,250);rep[m.type()==='warning'?'warnings':'errors'].push(msg);console.log(m.type(),msg)}})
  page.on('dialog',async d=>{rep.errors.push('Unexpected dialog');await d.dismiss()})
  await page.setOfflineMode(true)
  await page.setRequestInterception(true)
  page.on('request',r=>{if(/^(blob:|data:|about:)/.test(r.url()))return r.continue();rep.network.push(r.resourceType());r.abort()})
  await page.setViewport({width:960,height:640})
  await page.setContent('<!doctype html><html data-theme="light" lang="zh-CN"><head><meta charset="UTF-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; connect-src \'none\'; script-src \'unsafe-inline\' \'unsafe-eval\' blob:; style-src \'unsafe-inline\'; font-src data:; worker-src blob:; frame-src about:; img-src data: blob:"></head><body><div id="mount"></div><div id="workbench-layout-controls-slot"></div></body></html>')
  await page.addStyleTag({content:base.outputFiles.find(a=>a.path.endsWith('.css')).text+'\n#mount{height:100vh;max-width:100vw} #workbench-layout-controls-slot{position:fixed;bottom:4px;right:6px} #workbench-layout-controls-slot:empty{display:none}'})
  await page.addScriptTag({content:base.outputFiles.find(a=>a.path.endsWith('.js')).text})
  async function launch(view,lang='zh',theme='light',density='comfortable',width=360){
   await page.evaluate(p=>window.mount(p),{view,lang,theme,density,width})
   await wait(55)
  }
  const shot=async(name,w,h=200)=>{const file=name+'.png';await page.screenshot({path:path.resolve(out,file),clip:{x:0,y:0,width:w,height:h}});rep.screens[file]=hash(path.resolve(out,file))}
  const press=async(sel,key='Enter')=>{await page.focus(sel);await page.keyboard.press(key);await wait(45)}
  const events=()=>page.evaluate(()=>window.events)
  const clear=()=>page.evaluate(()=>{window.events.length=0})
  const views=['files','diff','preview','worktree','tests','debug','refactor','plugin','routine','subagent','browser','terminal','dock','execution','result','sidechat']
  for(const [lang,theme,density,width] of [['zh','light','comfortable',360],['en','dark','compact',320],['zh','dark','compact',720],['en','light','comfortable',720]]){
    for(const view of views){
      await launch(view,lang,theme,density,width)
      const id=[view,lang,theme,width].join('-')
      const frame=await page.evaluate(({view,id,width})=>{
        const q=s=>document.querySelector(s),h=q('#pane header');if(!h)throw Error('No header '+id)
        const panel=q('#pane'),rect=h.getBoundingClientRect(),css=getComputedStyle(h),title=h.querySelector('.workspace-diff-title,.plugin-registry-title,h2,strong')
        const tc=getComputedStyle(title),titleRect=title.getBoundingClientRect()
        const ctrls=[...h.querySelectorAll('button')].map(el=>{
         const r=el.getBoundingClientRect(),s=getComputedStyle(el),ic=el.querySelector('svg'),i=ic&&ic.getBoundingClientRect()
         return {label:el.getAttribute('aria-label')||el.innerText.trim(),title:el.title,disabled:el.disabled,text:el.innerText.trim(),l:r.left,t:r.top,r:r.right,b:r.bottom,w:r.width,h:r.height,radius:s.borderRadius,
           cursor:s.cursor,icon:ic?{className:ic.getAttribute('class'),w:i.width,h:i.height}:null,hit:el.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)),className:el.className}
        })
        const overlap=ctrls.some((a,i)=>ctrls.slice(i+1).some(b=>a.l<b.r-.5&&b.l<a.r-.5&&a.t<b.b-.5&&b.t<a.b-.5))
        const titleHit=ctrls.some(a=>a.l<titleRect.right-.5&&a.r>titleRect.left+.5&&a.t<titleRect.bottom-.5&&a.b>titleRect.top+.5)
        const over=ctrls.filter(c=>c.l<rect.left-1||c.r>rect.right+1||c.t<rect.top-1||c.b>rect.bottom+1)
        const textParts=[...h.querySelectorAll('.wb-panel-title > span,.wb-panel-sub > span')].map(el=>({clipped:el.clientWidth<el.scrollWidth-1,available:el.clientWidth,preserve:(el.title||el.parentNode.title)===el.innerText.trim(),overflow:getComputedStyle(el).textOverflow}))
        return {id,view,width,title:title.innerText,visibleTitleWidth:titleRect.width,h:rect.height,w:rect.width,left:rect.left,pad:css.paddingInlineStart,inset:titleRect.left,weight:tc.fontWeight,size:tc.fontSize,controls:ctrls,
          overlap,titleHit,over,textParts,previewPathCount:[...document.querySelectorAll('#pane header [title]')].filter(e=>e.title.includes('report.txt')).length,notice:h.querySelector('.wb-panel-sub strong')?.innerText,
          overshoot:h.scrollWidth-h.clientWidth,offline:!navigator.onLine&&typeof window.require==='undefined'}
      },{view,id,width})
      rep.frames.push(frame)
      if(width<721&&(width<400||['terminal','preview','plugin','browser'].includes(view)))await shot(id,width,view==='browser'?285:220)
      if(!prior){
        const compact=density==='compact',min=compact?40:44,standard=frame.controls.length<=2&&!['terminal','dock'].includes(view)||width===720
        check(id+' controls inside header and reachable',frame.offline&&!frame.over.length&&!frame.overlap&&!frame.titleHit&&frame.overshoot<=1&&frame.controls.every(c=>!!c.label&&(c.hit||c.disabled)),frame.over)
        check(id+' title type and height',frame.weight==='600'&&frame.size==='13px'&&frame.h>=min&&(!standard||frame.h===min),[frame.weight,frame.size,frame.h])
        check(id+' title or first action inset',Math.abs((view==='terminal'?frame.controls[0].l:frame.inset)-(compact?10:12))<=.5,frame.inset)
        check(id+' clipped strings retain full tooltip',frame.textParts.every(t=>!t.clipped||(t.preserve&&t.overflow==='ellipsis')))
        if(view==='preview')check(id+' duplicate path removed',frame.previewPathCount===1,frame.previewPathCount)
        if(['diff','files'].includes(view))check(id+' truncation status kept apart',!!frame.notice)
        if(['diff','files','worktree','preview','plugin','browser','subagent','routine'].includes(view)){
          const x=frame.controls.at(-1);check(id+' labeled panel close',x.w===28&&x.h===28&&x.icon?.w===16&&x.icon?.className.includes('lucide-x')&&!!x.title&&x.label===x.title)
        }
      }
      save()
    }
  }
  const interaction={}
  const has=(log,name)=>log.filter(c=>c.name===name).length
  for (const lang of ['zh','en']){
    const ds=lang==='zh'?'comfortable':'compact',theme=lang==='zh'?'light':'dark'
    const show=v=>launch(v,lang,theme,ds,320)
    const test={}
    await show('debug')
    const readDebug=()=>page.$$eval('.debug-target-row button',list=>list.map(el=>({disabled:el.disabled,label:el.getAttribute('aria-label'),title:el.title,cursor:getComputedStyle(el).cursor,opacity:getComputedStyle(el).opacity})))
    const row='.debug-target-copy',play='.debug-target-row button:last-child'
    test.idle=await readDebug()
    await press(row)
    test.pending=await readDebug()
    await shot('debug-'+lang+'-pending',320,250)
    await page.evaluate(()=>{for(const b of document.querySelectorAll('.debug-target-row button'))b.click()})
    test.pendingEvents=await events()
    test.field=await page.$eval('.debug-breakpoint-form input',e=>e.value)
    await page.evaluate(()=>window.finishDebug());await wait(45)
    test.ready=await readDebug()
    await press(play)
    test.iconPending=await readDebug()
    await page.evaluate(()=>window.finishDebug());await wait(45)
    test.finalEvents=await events()
    if(!prior){
      check(lang+' each debugger entry names the action',test.idle.length===2&&test.idle.every(c=>c.label?.includes(lang==='zh'?'启动调试':'Start debugging')&&c.label.includes('Example')&&!c.disabled))
      check(lang+' each debugger entry blocks both actions until the same pending request settles',[...test.pending,...test.iconPending].every(c=>c.disabled&&c.cursor==='not-allowed'&&c.opacity==='0.55'))
      check(lang+' pending debug presses ignored, breakpoint file is filled',has(test.pendingEvents,'launch')===1&&test.field==='src/main.ts')
      check(lang+' launch button becomes available again after settlement',test.ready.every(c=>!c.disabled)&&has(test.finalEvents,'launch')===2)
    }
    await show('terminal')
    await clear()
    await press('.terminal-panel .workbench-panel-close')
    test.terminalBack=await events()
    if(!prior)check(lang+' back leaves terminal running',has(test.terminalBack,'return')===1&&!has(test.terminalBack,'close-terminal'))
    await show('dock')
    await clear()
    await press('.terminal-panel [data-panel-edge=bottom]')
    test.dockCollapse=await events()
    if(!prior)check(lang+' collapsing does not stop a terminal',has(test.dockCollapse,'collapse-terminal')===1&&!has(test.dockCollapse,'close-terminal'))
    await press('.terminal-panel .workspace-diff-actions button:nth-child(2)')
    if(!prior)check(lang+' stopping still uses explicit separate text action',has(await events(),'close-terminal')===1)
    await show('launcher')
    await press('[data-workbench-side-toggle]')
    const menu='.workbench-panel-launcher button'
    await page.waitForSelector(menu,{visible:true})
    const readButtons=()=>page.$$eval('.workbench-panel-tabs .workbench-panel-close,.workbench-panel-launcher button',els=>els.map(b=>({label:b.getAttribute('aria-label')||b.innerText,classes:b.className,h:b.getBoundingClientRect().height,focused:b===document.activeElement,icon:b.querySelector('svg')?.getBoundingClientRect().width})))
    test.launcher=await readButtons()
    test.nav=await page.evaluate(()=>{
      const btn=document.querySelector('.workbench-panel-tabs .workbench-panel-close'),s=getComputedStyle(btn),bar=document.querySelector('.workbench-panel-tabs [role=tablist]')
      return {width:bar.clientWidth,content:bar.scrollWidth,shadow:s.boxShadow,outline:s.outlineStyle}
    })
    if(!prior){
      check(lang+' back shows exactly one focus indicator',test.nav.shadow!=='none'&&test.nav.outline==='none',test.nav)
      check(lang+' all six tabs fit in a 320px panel',test.nav.content<=test.nav.width+1,test.nav)
    }
    await shot('launcher-'+lang+'-320',320,608)
    await press('.workbench-panel-tabs .workbench-panel-close')
    const returned=await page.evaluate(()=>document.activeElement.hasAttribute('data-workbench-side-toggle')&&!document.querySelector('.workbench-panel-launcher button')?.getBoundingClientRect().width)
    if(!prior){
     check(lang+' launcher uses EG buttons with 16px icons',test.launcher.length===3&&test.launcher.every(b=>b.classes.split(' ').includes('eg-btn')&&b.icon===16&&b.label))
     check(lang+' back starts focused, returns focus to the prior side toggle',test.launcher[0].focused&&returned)
    }
    for(const [index,event] of [[1,'open-panel'],[2,'open-terminal']]){
       await clear();await press('[data-workbench-side-toggle]');await page.waitForSelector(menu,{visible:true})
       await press(menu+':nth-child('+index+')')
       const log=await events();test['launch'+index]=log
       if(!prior)check(lang+' launcher dispatches '+event+' once',has(log,event)===1&&(index===2||log.some(c=>c.args[0]==='browser')))
    }
    if(!prior){
     for(const view of ['files','diff','worktree','preview','plugin','routine','browser','subagent']){
       await show(view);await clear()
       await press('.wb-panel-actions button:last-child')
       const log=await events();test['close-'+view]=log
       check(lang+' '+view+' close callback isolated',has(log,'close-'+view)===1&&log.length===1,log)
     }
     for(const view of ['files','diff','worktree','preview','plugin','routine','browser']){
       await show(view);await clear()
       await press('.wb-panel-actions button:has(.lucide-refresh-cw)')
       const log=await events();test['refresh-'+view]=log
       check(lang+' '+view+' refresh still dispatches its own callback',has(log,view==='browser'?'reload':'refresh-'+view)===1&&(view!=='diff'||has(log,'refresh-git')===1),log)
     }
     await show('browser')
     const toggle='.browser-panel .wb-panel-actions [aria-pressed]'
     await clear();await press(toggle);await shot('control-'+lang+'-320',320,300)
     check(lang+' browser activates manual takeover only when pressed',await page.$eval(toggle,b=>b.getAttribute('aria-pressed')==='true')&&await page.$('.browser-manual-takeover')!==null)
     await press(toggle)
     check(lang+' browser returns control without dispatching a navigation',await page.$eval(toggle,b=>b.getAttribute('aria-pressed')==='false')&&(await events()).length===0)
     check(lang+' active tab title appears only once',await page.evaluate(()=>!!document.querySelector('.browser-tab.is-active')&&!document.querySelector('.browser-panel .wb-panel-sub')?.getBoundingClientRect().height))
    }
    interaction[lang]=test
    rep.interactions=interaction
    save()
  }
  check('No unexpected network, errors or warnings',!rep.network.length&&!rep.errors.length&&!rep.warnings.length)
  const drift=Object.entries(rep.inputs).filter(([k,v])=>hash(path.resolve(k.startsWith('src/')?root:dir,k))!==v).map(([k])=>k)
  check('No input drift during run',!drift.length,drift)
  rep.status=rep.checks.every(c=>c.pass)?'passed':'failed'
 }finally{await browser.close();save()}
 if(rep.status!=='passed')process.exitCode=1
}
run().catch(e=>{rep.errors.push(e.stack);save();console.log(e.stack);process.exitCode=1}).finally(()=>console.log({out,status:rep.status,frames:rep.frames.length,checks:rep.checks.length,failed:rep.checks.filter(c=>!c.pass).length,errors:rep.errors.length,warnings:rep.warnings.length,network:rep.network.length,shots:Object.keys(rep.screens).length}))
