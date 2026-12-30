'use strict'
const path=require('node:path'),fs=require('node:fs'),crypto=require('node:crypto'),assert=require('node:assert/strict')
const local=require('node:module').createRequire(path.join(process.cwd(),'package.json'))
const out=path.resolve(process.argv[2]||'dialogs-'+Date.now()),baseline=process.argv.includes('--baseline'),built=process.argv.includes('--built')
fs.mkdirSync(out)
const tmp=fs.mkdtempSync(path.join(path.dirname(out),'dialog-profile-'))
Object.assign(process.env,{TEMP:tmp,TMP:tmp,PUPPETEER_TMP_DIR:tmp})
const report={source:built?'Headless React components with compiled production CSS':'Headless React components and their CSS in an isolated bundle',baseline,built,sha256:{},errors:[],warnings:[],blocked:[],forbidden:[],actions:[],records:[],checks:[],screens:[]}
const write=()=>fs.writeFileSync(path.join(out,'results.json'),JSON.stringify(report,null,2)+'\n')
const hash=p=>crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex')
const read=p=>fs.readFileSync(p,'utf8')
const run=async()=>{
 const source=path.join(__dirname,'view.tsx')
 report.sha256['view.tsx']=hash(source)
 report.sha256['measure.cjs']=hash(__filename)
 const build=await local('esbuild').build({stdin:{contents:read(source),loader:'tsx',resolveDir:process.cwd()},bundle:true,write:false,platform:'browser',jsx:'automatic',metafile:true,outfile:path.join(tmp,'scene.js'),define:{'process.env.NODE_ENV':'"development"'},loader:{'.svg':'empty','.png':'empty','.woff2':'empty'}})
 assert.ok(!Object.keys(build.metafile.inputs).some(x=>x.startsWith('src/main')))
 for(const p of Object.keys(build.metafile.inputs).filter(f=>f.startsWith('src/')))report.sha256[p]=hash(p)
 const css=[]
 if(built){
  const dir='out/renderer/assets/'
  for(const name of ['index','App','WorkbenchRoot','RoutinePanel']){
   const files=fs.readdirSync(dir).filter(f=>f.startsWith(name+'-')&&f.endsWith('.css'))
   assert.equal(files.length,1,name)
   const p=dir+files[0];report.sha256[p]=hash(p);css.push(read(p))
  }
  for(const selector of ['.eg-dialog-frame','.command-palette .command-palette-search','.routine-editor-body'])assert.ok(css.some(s=>s.includes(selector)),selector)
 }else css.push(build.outputFiles.find(f=>f.path.endsWith('.css')).text)
 const browser=await local('puppeteer-core').launch({executablePath:process.env.EG_CHROME||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,userDataDir:path.join(tmp,'browser'),args:['--disable-background-networking','--disable-sync','--no-first-run','--host-resolver-rules=MAP * ~NOTFOUND']})
 try{
  const page=await browser.newPage();report.browser=await browser.version();page.setDefaultTimeout(3500)
  page.on('pageerror',e=>report.errors.push(e.stack))
  page.on('console',e=>{if(['error','warn','warning'].includes(e.type()))report.warnings.push(e.text().slice(0,350))})
  await page.setOfflineMode(true);await page.setRequestInterception(true)
  page.on('request',r=>{if(/^(about:|data:|blob:)/.test(r.url()))r.continue().catch(()=>{});else{report.blocked.push(r.resourceType());r.abort().catch(()=>{})}})
  await page.setContent('<!doctype html><html lang="zh"><meta charset=utf-8><body><div id=root></div></body></html>')
  await page.evaluate(()=>{for(const n of ['localStorage','sessionStorage'])Object.defineProperty(window,n,{value:{getItem:()=>null,setItem(){},removeItem(){}}})})
  for(const s of css)await page.addStyleTag({content:s})
  await page.addScriptTag({content:build.outputFiles.find(f=>f.path.endsWith('.js')).text})
  const settle=()=>page.evaluate(async()=>{for(let pass=0;pass<3;pass++){await new Promise(requestAnimationFrame);for(const a of document.getAnimations())if(a.effect.getTiming().iterations!==Infinity)a.finish()}})
  const configs=[
   [900,680,'light','comfortable','zh',false],[900,680,'dark','compact','zh',false],
   [360,520,'light','comfortable','zh',true],[360,320,'dark','compact','en',true],
   [540,360,'light','compact','en',true],[320,260,'dark','comfortable','zh',true]
  ]
  let key=''
  const check=(name,ok,details)=>report.checks.push({key,name,ok:!!ok,...(!ok&&{details})})
  const has=selector=>page.evaluate(s=>!!document.activeElement?.matches(s),selector)
  const press=key=>page.keyboard.press(key)
  const reverse=async()=>{await page.keyboard.down('Shift');await page.keyboard.press('Tab');await page.keyboard.up('Shift')}
  const snap=async name=>{const file=name+'.png';await page.screenshot({path:path.join(out,file)});report.screens.push(file)}
  const open=async cfg=>{
    await page.mouse.move(1,1)
    await page.evaluate(x=>window.render(x),cfg)
    await page.waitForSelector('[data-view="'+cfg.mode+'"]')
    await page.focus('#launch');await press('Enter')
    await page.waitForSelector('[role=dialog]')
    if(cfg.mode==='rewind'&&!cfg.emptyList)await page.waitForSelector('.rewind-summary')
    await settle()
  }
  const closed=async(name,focus=true)=>{
   await page.waitForSelector('[role=dialog]',{hidden:true});await settle()
   if(!baseline)check(name,(!focus||await has('#launch')),await page.evaluate(()=>document.activeElement.className))
  }
  const measure=()=>page.evaluate(()=>{
    const frame=document.querySelector('[role=dialog]')
    const head=frame.querySelector('.eg-dialog__head,.rewind-panel-head,.task-recovery-drawer-header,.modal-title')
    const close=frame.querySelector('.eg-dialog__close,.task-recovery-drawer-close,.rewind-panel-head button')
    const title=frame.querySelector('.eg-dialog__title,.modal-title')
    const body=frame.querySelector('.eg-dialog__body,.command-palette-list,.task-recovery-drawer-body,.routine-editor-body')||frame
    const foot=frame.querySelector('.eg-dialog__foot,.modal-actions,.task-recovery-drawer-footer')
    const first=document.activeElement
    const rect=e=>{if(!e)return null;const r=e.getBoundingClientRect(),s=getComputedStyle(e)
      return {x:r.x,y:r.y,w:r.width,h:r.height,top:r.top,bottom:r.bottom,right:r.right,padding:s.paddingLeft,font:s.fontSize,clipX:e.scrollWidth>e.clientWidth+1,clipY:e.scrollHeight>e.clientHeight+1,visible:r.top>=-1&&r.left>=-1&&r.right<=innerWidth+1&&r.bottom<=innerHeight+1,hit:e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))}}
    const normal=frame.getAttribute('aria-labelledby')
    return {frame:rect(frame),head:rect(head),title:rect(title),body:rect(body),close:rect(close),foot:rect(foot),
      titleText:title?.innerText,ariaName:normal?document.getElementById(normal)?.innerText:frame.getAttribute('aria-label'),
      label:close?.getAttribute('aria-label'),buttonType:close?.type,icon:!!close?.querySelector('svg.eg-action-icon'),
      footerActions:foot?[...foot.querySelectorAll('button')].map(btn=>({label:btn.innerText,rect:rect(btn),text:rect(btn.querySelector('.eg-btn__label'))})):[],
      focused:first.id||first.className,first:first.tagName,modal:frame.getAttribute('aria-modal'),rootOverflow:document.documentElement.scrollWidth-innerWidth}
  })
  for(const [width,height,theme,density,language,long] of configs){
    await page.setViewport({width,height})
    for(const mode of ['palette','rewind','drawer','routine','dialog']){
     const cfg={width,height,theme,density,language,long,mode}
     key=[width,height,theme,density,language,mode].join('-')
     await open(cfg);const current=await measure()
     const row={key,...cfg,...current};report.records.push(row)
     if(width!==540)await snap(key)
     if(!baseline){
       if(language==='en'&&mode!=='routine'){
          const visibleText=await page.$eval('[role=dialog]',el=>el.innerText)
          check('static English labels remain in English',!/[\u4e00-\u9fff]/.test(visibleText),visibleText.slice(0,450))
       }
       if(mode==='palette'){
          const labels=await page.evaluate(()=>[...document.querySelectorAll('.command-palette-section')].map(e=>({text:e.innerText,x:e.scrollWidth-e.clientWidth})))
          check('category labels fit in each command row',labels.length>0&&labels.every(x=>x.x<=1),labels)
       }
       const {frame,head,title,close,foot,body,footerActions}=row
       check('contained surface',frame.visible&&!frame.clipX&&!frame.clipY&&row.rootOverflow<=1,frame)
       check('shared visible header',head?.visible&&!head.clipX&&head.h===(density==='compact'?40:44)&&head.padding===(density==='compact'?'10px':'12px'),head)
       check('title readable and labelled',title?.visible&&!title.clipX&&!title.clipY&&title.font==='13px'&&row.titleText&&row.ariaName===row.titleText,title)
       check('shared close control',close?.hit&&close.visible&&close.w===28&&close.h===28&&row.icon&&row.buttonType==='button'&&row.label?.includes(language==='zh'?'关闭':'Close'),close)
       check('body horizontal fit',!body.clipX&&body.h>8&&body.visible,body)
       check('correct surface modality',row.modal===(mode==='drawer'?'false':'true'),row.modal)
       check('initial keyboard focus',await has(mode==='palette'?'.command-palette-input':mode==='routine'?'.routine-editor-body select':'.eg-dialog__close'),row.focused)
       if(mode!=='palette')check('footer and visible labels',foot?.visible&&!foot.clipX&&!foot.clipY&&foot.padding===head.padding&&footerActions.length>0&&footerActions.every(x=>x.rect.hit&&x.rect.visible&&!x.rect.clipX&&!x.rect.clipY&&!x.text.clipX&&!x.text.clipY),footerActions)
       if(long){
        const scrolled=await page.evaluate(()=>{const b=document.querySelector('.eg-dialog__body,.command-palette-list');b.scrollTop=b.scrollHeight;return b.scrollTop})
        const next=await measure()
        check('fixed heading, close and footer while scrolling',scrolled>0&&next.head.top===head.top&&next.close.hit&&next.foot?.bottom===foot?.bottom,{scrolled,top:next.head.top})
        await page.evaluate(()=>{document.querySelector('.eg-dialog__body,.command-palette-list').scrollTop=0})
       }
     }
     await press('Escape');await closed('Escape returns focus')
     report.forbidden=await page.evaluate(()=>window.forbidden)
     console.log(key,report.checks.filter(c=>!c.ok&&c.key===key).map(c=>c.name))
     write()
    }
  }
  if(!baseline){
    const count=()=>page.evaluate(()=>document.querySelectorAll('[role=dialog]').length)
    const active=()=>page.evaluate(()=>document.activeElement?.className)
    const activity=()=>page.evaluate(()=>window.actions)
    const current=()=>page.evaluate(()=>document.querySelector('[aria-current=true]')?.dataset.commandId)
    for(const [width,height,theme,density,language] of [configs[0],configs[3]]){
     await page.setViewport({width,height})
     const cfg={width,height,theme,density,language,long:true}
     const show=async(mode,opts={})=>{key='keys-'+language+'-'+mode;await open({...cfg,mode,...opts})}
     await show('palette')
     await reverse()
     check('backward from search reaches labelled close',await has('.command-palette .eg-dialog__close'),await active())
     await reverse()
     check('backward wrap reaches last visible result',await has('[data-command-id]:last-child'),await active())
     await press('Tab')
     check('last result wraps to close',await has('.command-palette .eg-dialog__close'),await active())
     await press('Tab')
     check('close tabs to search',await has('.command-palette-input'),await active())
     await press('ArrowDown');await settle()
     check('arrow wraps from last observed result to first',await has('.command-palette-input')&&await current()==='app:new-session',await current())
     await press('ArrowDown');await settle()
     check('arrow selects second result without moving search focus',await has('.command-palette-input')&&await current()==='app:settings',await current())
     await press('ArrowUp');await press('Tab');await settle()
     check('Tab from search goes to first result',await has('[data-command-id="app:new-session"]'),await active())
     await press('ArrowDown');await settle()
     check('arrow follows focused result',await has('[data-command-id="app:settings"]')&&await current()==='app:settings',await active())
     await press('Enter');await closed('stub command returns focus')
     check('Enter fired one simulated setting action',(await activity()).filter(a=>a[0]==='settings').length===(language==='zh'?1:2),await activity())
     await show('palette')
     await page.keyboard.type('zzzzzzzzz')
     await page.waitForSelector('.command-palette-empty')
     check('empty state has no current selection',!(await current())&&await has('.command-palette-input'),await current())
     await press('Enter');check('Enter on empty result keeps palette open',await count()===1)
     await page.click('.eg-dialog__close');await closed('palette close click')
     await show('palette')
     await page.keyboard.type('GROUP')
     await page.waitForSelector('[data-command-id$=":executions"]')
     await page.click('[data-command-id$=":executions"]')
     await page.waitForSelector('.command-palette-task-scope')
     await settle()
     check('group search remains focused with clear query',await page.evaluate(()=>document.activeElement?.matches('.command-palette-input')&&document.activeElement.value===''&&document.querySelectorAll('[data-command-id]').length===2))
     check('task group action follows display language',await page.$eval('.command-palette-task-scope button',el=>el.innerText)===(language==='zh'?'返回全部任务与命令':'All tasks and commands'))
     await snap('group-'+language)
     await press('Tab')
     check('group back is reachable before results',await has('.command-palette-task-scope button'),await active())
     await press('Enter');await settle()
     check('return to top-level results restores input',await page.evaluate(()=>!document.querySelector('.command-palette-task-scope')&&document.activeElement?.matches('.command-palette-input')))
     await page.mouse.click(2,2);await closed('palette backdrop')
     await show('rewind')
     await reverse()
     check('rewind wraps to enabled action without applying',await has('.modal-actions .eg-btn--danger'),await active())
     await press('Tab');await press('Tab')
     check('Tab reaches first rewind mode after close',await has('.rewind-mode[aria-pressed=true]'),await active())
     await press('Tab');await press('Space');await settle()
     check('mode changes request only a read-only preview',await has('.rewind-mode[aria-pressed=true]')&&(await activity()).at(-1)?.[1]==='chat',await activity())
     await page.click('.rewind-panel .modal-actions .eg-btn--ghost');await closed('rewind cancel')
     await show('rewind',{emptyList:true})
     check('no checkpoint keeps action disabled',await page.$eval('.rewind-panel .eg-btn--danger',b=>b.disabled))
     await reverse()
     check('disabled action is skipped on Shift+Tab',await has('.modal-actions .eg-btn--ghost'),await active())
     await page.click('.rewind-panel .eg-dialog__close');await closed('rewind close click')
     await show('routine')
     await reverse()
     check('first routine field has close directly before it',await has('.routine-editor-modal .eg-dialog__close'),await active())
     await reverse()
     check('backward wrap lands on visible Save without submitting',await has('.routine-editor-modal .eg-btn--primary'),await active())
     await press('Tab');await press('Tab');await press('Tab')
     check('Tab enters routine fields in source order',await has('.routine-editor-body input'),await active())
     await page.click('.routine-editor-modal .modal-actions .eg-btn--ghost');await closed('routine cancel')
     await show('routine')
     await page.click('.routine-editor-modal .eg-dialog__close');await closed('routine close click')
     await show('drawer',{emptyList:true})
     check('recovery empty state is shown',await page.evaluate(()=>!!document.querySelector('[data-task-recovery-empty=true]')))
     await press('Tab')
     check('empty drawer tabs to Review later',await has('.task-recovery-drawer-footer button'),await active())
     await press('Tab')
     check('non-modal drawer permits normal Tab to workspace',await has('#workspace'),await active())
     await press('Escape')
     check('Esc outside drawer leaves it available',await count()===1&&await has('#workspace'),await count())
     await reverse();await press('Escape');await closed('drawer Escape after focus returns')
     await show('drawer',{special:true,long:false})
     const labels=await page.evaluate(()=>[...document.querySelectorAll('.task-recovery-supervisor-controls button')].map(b=>b.getAttribute('aria-label')))
     check('supervisor fixture displays only the expected controls',JSON.stringify(labels)===JSON.stringify(language==='zh'?['暂停运行','取消运行','恢复运行','取消运行','授权重试']:['Pause run','Cancel run','Resume run','Cancel run','Authorize retry']),labels)
     const workspace=await page.evaluate(()=>({text:document.querySelector('.task-recovery-drawer-body').innerText,overflow:[...document.querySelectorAll('.task-recovery-drawer-body,.task-recovery-attention-row')].filter(e=>e.scrollWidth>e.clientWidth+1).length}))
     check('recovery controls fit and match language',!workspace.overflow&&(language==='zh'?workspace.text.includes('打开会话')&&!workspace.text.includes('Open session'):!/[\u4e00-\u9fff]/.test(workspace.text)&&workspace.text.includes('Open session')),workspace)
     await snap('review-'+language)
     await page.click('.task-recovery-drawer-close');await closed('drawer close click')
     await show('dialog')
     await reverse();check('generic modal wraps backward',await has('#confirm'),await active())
     await press('Tab');await press('Tab');check('generic modal tabs into body',await has('#nested'),await active())
     await press('Enter');await page.waitForFunction(()=>document.querySelectorAll('[role=dialog]').length===2);await settle()
     check('nested modal receives focus',await has('.eg-dialog .eg-dialog .eg-dialog__close'),await active())
     await snap('nested-'+language)
     await press('Tab');await reverse()
     check('Tab and Shift+Tab stay in uppermost modal',await has('.eg-dialog .eg-dialog .eg-dialog__close'),await active())
     await page.evaluate(()=>document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',repeat:true,bubbles:true,cancelable:true})))
     check('repeated Escape does not close another modal',await count()===2)
     await press('Escape');await settle()
     check('Escape closes one level and returns to nested trigger',await count()===1&&await has('#nested'),await active())
     await press('Escape');await closed('outer modal returns focus')
     await show('dialog',{staticOverlay:true,long:false})
     await page.mouse.click(1,1);check('protected backdrop stays open',await count()===1)
     await page.click('.eg-dialog__close');await closed('generic modal close')
     await show('dialog',{long:false})
     await page.mouse.click(1,1);await closed('dismissible backdrop closes')
    }
  }
  report.actions=await page.evaluate(()=>window.actions)
  report.forbidden=await page.evaluate(()=>window.forbidden)
  check('isolated browser and mocked actions',!report.errors.length&&!report.warnings.length&&!report.forbidden.length&&!report.blocked.length,{errors:report.errors,warnings:report.warnings})
 }finally{await browser.close()}
 report.summary={passed:report.checks.filter(c=>c.ok).length,total:report.checks.length,failed:report.checks.filter(c=>!c.ok),records:report.records.length,screens:report.screens.length}
 console.log(JSON.stringify(report.summary))
 if(report.summary.failed.length)process.exitCode=1
}
run().catch(e=>{report.errors.push(e.stack);console.error(e);process.exitCode=1}).finally(write)
