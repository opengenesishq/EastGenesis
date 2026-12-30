const fs = require('node:fs'), path=require('node:path'), assert=require('node:assert/strict')
const req = require('node:module').createRequire(path.join(process.cwd(),'package.json'))
const root=process.cwd(), dir=__dirname
const pp=req('puppeteer-core'), esbuild=req('esbuild')
const log={notes:'Isolated headless Chrome, real WorkbenchRoot, StudioResultPanel and first-task hook. Stubbed chat, state store, external tools and IPC. No Electron, model, command or persistence test.',checks:[],errors:[],frames:[]}
const write=()=>fs.writeFileSync(path.join(dir,'report.json'),JSON.stringify(log,null,2))
const fixture=key=>fs.readFileSync(path.join(dir,key),'utf8')
async function run(){
 const app=await esbuild.build({stdin:{contents:fixture('entry.tsx'),loader:'tsx',resolveDir:root},jsx:'automatic', define:{'process.env.NODE_ENV':'"development"'}, bundle:true,write:false,outdir:dir,plugins:[{
  name:'mock',
  setup(build){
    build.onResolve({filter:/.*/},args=>{
      const p=args.path
      let id=''
      if (p==='../../store'||p==='panelStore')id='store'
      else if(p==='../../i18n')id='i18n'
      else if(p==='../ChatView')id='chat'
      else if(p==='../../store/terminal-actions')id='terminal'
      else if(p==='../WorkflowAcceptanceRow')id='row'
      else if (['../RoutineEditor','./WorkspaceBrowserPanel','./TerminalViewport','../TaskEffectRecoveryPanel','./office-revision/OfficeArtifactRevision','./ResearchSourceDetails'].includes(p))id='stub'
      else if (args.kind==='dynamic-import'&&!['./TerminalPanel','./StudioResultPanel'].includes(p))id='stub'
      if (id)return{path:id,namespace:'test'}
    })
    build.onLoad({filter:/.*/,namespace:'test'},({path:p})=>({loader:'tsx',resolveDir:root,contents: ({
      store:fixture('store.ts'), i18n:'export const useT=()=>k=>({"terminalPanelTitle":"终端","collapseToolPanel":"收起面板","resizeToolPanel":"调整面板"}[k]||k)',
      chat:'export default function ChatView(){return <main className="fixture"><div className="history" style={{overflow:"auto",height:90}}><p style={{height:800}}>文字回答</p></div><textarea id="question" placeholder="继续追问" /><button type="button" id="send">发送</button></main>}',
      terminal:'export const workspaceTerminalContextKey=()=>"test"; export const workspaceTerminalMatches=()=>false',
      row:'export const WorkflowAcceptanceRow=()=>null',stub:'export default ()=>null'
    })[p]}))
  }
 }]})
 const js=app.outputFiles.find(a=>a.path.endsWith('.js')).text,css=app.outputFiles.find(a=>a.path.endsWith('.css')).text
 const browser=await pp.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,userDataDir:path.join(dir,'profile'),args:['--disable-background-networking','--no-first-run','--disable-sync','--host-resolver-rules=MAP * ~NOTFOUND']})
 try{
 const page=await browser.newPage(), sleep=n=>new Promise(ok=>setTimeout(ok,n))
 page.setDefaultTimeout(4000)
 page.on('pageerror',e=>{log.errors.push(e.stack);console.error(e.stack)})
 page.on('console',m=>{if(['error','warning'].includes(m.type())){log.errors.push(m.text());console.error(m.text().slice(0,300))}})
 await page.setRequestInterception(true)
 page.on('request',r=>r.resourceType()==='document'?r.respond({status:200,contentType:'text/html',body:'<!doctype html><html data-theme="light"><head><meta charset="utf-8"><link rel="icon" href="data:,"></head><body><div id="app"></div></body></html>'}):r.abort())
 const size=async(width,height=720)=>{await page.setViewport({width,height});await sleep(90)}
 const frame=async name=>{
  const f=await page.evaluate(name=>{
   const q=s=>document.querySelector(s), b=s=>q(s)?.getBoundingClientRect()
   const primary=q('.workbench-primary'),side=q('.workbench-side'),dock=q('.workbench-bottom-dock'),root=q('.modern-workbench')
   return {name,w:window.innerWidth,h:window.innerHeight,draft:q('#question')?.value,scroll:q('.history')?.scrollTop,
    pane:b('.workbench-primary').width,ph:b('.workbench-primary').height,shown:getComputedStyle(primary).visibility==='visible',
    sw:b('.workbench-side').width,sh:b('.workbench-side').height,dh:b('.workbench-bottom-dock').height,shrink:root.hasAttribute('data-workbench-side-page'),
    active:document.activeElement?.id||document.activeElement?.className||document.activeElement?.getAttribute('aria-label'),
    overflow:(q('.studio-result-panel')?.scrollWidth||0)-(q('.studio-result-panel')?.clientWidth||0),
    panelWidth:q('.workbench-side-content')?.clientWidth,docX:document.documentElement.scrollWidth-window.innerWidth,
    scrollable:(q('.studio-result-panel')?.scrollHeight||0)-(q('.studio-result-panel')?.clientHeight||0),stored:window.state.getState().settings.layout,
    calls:JSON.parse(JSON.stringify(window.calls)),record:window.record()
   }
  },name)
  log.frames.push(f);write()
  console.log(f.name,f.pane,f.ph,f.shown,'side',f.sw,'dock',f.dh,'over',f.overflow,'focus',f.active)
  return f
 }
 const check=(cond,label)=>{assert.ok(cond,label);log.checks.push(label)}
 const shot=name=>page.screenshot({path:path.join(dir,name+'.png')})
 const click=async sel=>{await page.click(sel);await sleep(80)}
 const key=async k=>{await page.keyboard.press(k);await sleep(50)}
 const open="[data-workbench-side-toggle]",close=".workbench-panel-close",result="#workbench-tab-result"
 await size(1092,860)
 await page.goto('http://127.0.0.1/')
 await page.addStyleTag({content:css+'\n#app{height:100vh;width:100vw;display:flex;flex-direction:column}.fixture{padding:18px;display:flex;flex:1;flex-direction:column;gap:12px}.fixture textarea{margin-top:auto}'})
 await page.addScriptTag({content:js})
 await page.waitForSelector(open)
 await page.type('#question','verify follow-up')
 await page.$eval('.history',e=>e.scrollTop=213)
 await sleep(110)
 let f=await frame('plain text')
 check(f.sw===0&&!f.calls.open.length&&!f.record.completedAt&&!f.record.resultOpenedAt,'plain reply never opens the result panel or silently marks acceptance')
 await click(open);await click(result)
 await page.waitForSelector('.studio-result-tabs')
 f=await frame('explicit result');check(f.sw===400&&f.pane>=520&&f.scrollable===0&&!await page.$('[data-studio-result-file-changes]'),'manual result fits without scroll');await shot('wide')
 const tabs=async(sel,n)=>{
  const current=sel+' [role="tab"][aria-selected="true"]'
  await page.focus(current)
  const initial=await page.$eval(sel,e=>[...e.querySelectorAll('[role=tab]')].indexOf(e.querySelector('[aria-selected=true]')))
  for(const [k,expected] of [['ArrowRight',(initial+1)%n],['ArrowLeft',initial],['Home',0],['ArrowLeft',n-1],['ArrowRight',0],['End',n-1]]){
   await key(k)
   const info=await page.$eval(sel,e=>{
    const items=[...e.querySelectorAll('[role=tab]')],item=items.find(i=>i.getAttribute('aria-selected')==='true')
    const panel=document.getElementById(item?.getAttribute('aria-controls'))
    return {count:items.length,named:items.every(i=>i.getAttribute('aria-label')?.trim()),selected:items.indexOf(item),tabIndex:items.filter(i=>i.tabIndex===0).length, focus:document.activeElement===item,linked:panel?.getAttribute('aria-labelledby')===item?.id}
   })
   check(info.count===n&&info.named&&info.selected===expected&&info.tabIndex===1&&info.focus&&info.linked,sel+' '+k+' => '+expected)
  }
 }
 await tabs('.studio-result-tabs',4)
 await tabs('.workbench-panel-tabs',6)
 await click(result)
 await size(870,720);f=await frame('clamp width');check(f.pane===520&&f.sw===349&&!f.calls.updated.length,'clamp preserves 520px body and does not write preferences')
 await size(841,720);f=await frame('threshold');check(f.pane===520&&f.sw===320,'width threshold includes gutter')
 await size(840,720);f=await frame('shrink');check(f.pane===840&&f.sw===0&&f.shown&&f.active?.includes('icon-btn'),'shrinking temporarily folds side panel')
 await size(1092,860);f=await frame('restore');check(f.pane>=520&&f.sw===400&&!f.calls.updated.length,'widen restores selected panel at saved width')
 for(const [w,h,theme,language] of [[800,600,'light','zh'],[600,520,'dark','zh'],[360,520,'light','zh'],[360,520,'dark','en']]){
  await size(w,h)
  await page.evaluate((theme,language)=>{document.documentElement.dataset.theme=theme;window.state.setState(s=>({settings:{...s.settings,language}}))},theme,language)
  await click(open)
  check(await page.evaluate(()=>!!document.activeElement?.matches('.workbench-panel-close')),'compact opening focuses return '+w+' '+language)
  if(!await page.$('.studio-result-tabs [role=tab]')||!(await page.$eval('.studio-result-tabs [role=tab]',e=>!!e.offsetWidth)))await click(result)
  await page.waitForSelector('.studio-result-tabs',{visible:true})
  await page.focus(close);await key('Tab')
  check(await page.evaluate(()=>!!document.activeElement?.matches('.workbench-panel-tabs [role=tab]')),'keyboard return then outer tab '+w+' '+language)
  await click('[data-studio-result-tab=summary]')
  f=await frame('compact '+w+' '+language);await shot('compact-'+w+'-'+language)
  check(f.shrink&&f.sw===w&&f.pane===w&&!f.shown&&!f.overflow&&f.scrollable===0&&f.sh===h-52&&f.docX===0,'compact '+w+' '+language+' separate page and no horizontal overflow')
  const text=await page.$eval('.studio-result-panel',e=>e.innerText)
  check(!/0\/0|running|Goal |medium|PERSONAL/.test(text)&&text.split('写一段读书会通知，仅返回文字。').length===2,'one title only and no zero placeholders '+w+' '+language)
  check(await page.$$eval('.studio-result-header-actions button',els=>els.length===3&&els.every(el=>el.classList.contains('eg-btn')&&el.getAttribute('aria-label'))),'header EG controls named '+w+' '+language)
  const tools='.studio-result-header-actions [aria-expanded]'
  await page.focus(tools);await key('Enter')
  check(await page.$$eval('[data-studio-result-tool]',els=>els.length===6&&els.every(el=>el.offsetWidth&&el.getAttribute('aria-label')&&el.querySelector('.eg-btn__label')?.offsetWidth)),'keyboard tools expanded and all six actions named '+w+' '+language)
  f=await frame('tools '+w+' '+language);check(!f.overflow,'no overflow when tools open '+w+' '+language)
  if(w===360)await shot('tools-'+language)
  await key('Enter')
  check(!await page.$eval('[data-studio-result-tool]',el=>el.offsetWidth),'tools hidden again '+w+' '+language)
  await page.focus('.studio-result-details summary');await key('Enter')
  const detail=await page.$eval('.studio-result-panel',e=>e.innerText)
  check(detail.includes('$0.0001')&&detail.includes(language==='zh'?'进行中':'Running')&&detail.includes(language==='zh'?'目标风险 · 中等':'Goal risk · medium')&&!detail.includes('0/0'),'run details retained '+w+' '+language)
  if(w===360)await shot('details-'+language)
  await key('Enter')
  await tabs('.studio-result-tabs',4)
  await tabs('.workbench-panel-tabs',6)
  await click(result)
  if(language==='en')await click(close);else await key('Escape')
  f=await frame('back '+w+' '+language)
  check(f.shown&&f.sw===0&&f.pane===w&&f.draft==='verify follow-up'&&f.scroll===213&&f.active.includes('icon-btn'),'back '+w+' '+language+' restores conversation, focus, draft and scroll')
 }
 await size(360,520)
 await page.evaluate(()=>window.state.setState(s=>({settings:{...s.settings,language:'zh'}})))
 await click(open);await click(result);await click('[data-studio-result-tab=summary]')
 await page.evaluate(()=>{
  const snap=structuredClone(window.example)
  snap.acceptances=[{id:'a1',deliveryScope:'blocking',status:'failed',criteria:['quality'],coveredCriteria:0}]
  snap.evidence=[{id:'e1',title:'样例证据',origin:'workflow',kind:'test',contentDigest:'abc'}]
  snap.tests=[{id:'t1',title:'测试样例',status:'failed',digest:'abc'}]
  snap.artifacts=[{id:'f1',title:'项目明细.docx',kind:'document',deliveryScope:'current',deliveryStatus:'failed',deliveryCategory:'office',version:1,digest:'abc',locations:[{id:'l1',path:'Example',availability:'available'}],evidenceIds:['e1'],acceptanceIds:['a1']}]
  snap.approvals=[{id:'ap1',kind:'approval',title:'请确认写入',refId:'w',refType:'work_item',severity:'warning',status:'waiting_approval'}]
  snap.risks=[{id:'err',kind:'risk',title:'写入试验失败',refId:'w',refType:'work_item',severity:'critical',status:'failed'}]
  Object.assign(snap.summary,{currentArtifacts:1,artifacts:1,attentionArtifacts:1,evidence:1,acceptances:1,tests:1})
  window.example=snap
 })
 await click('[data-studio-result-refresh]')
 await page.waitForSelector('[data-studio-result-check-files]')
 check(await page.$eval('.studio-result-panel',e=>['请确认写入','写入试验失败','待审批','失败','需处理产物'].every(str=>e.innerText.includes(str))),'non-empty approval, critical risks and counts visible')
 await shot('failed')
 const verdict=async(expected,theme)=>{
  await page.evaluate(theme=>{document.documentElement.dataset.theme=theme},theme)
  const data=await page.$eval('.studio-result-verdict',el=>{
   const lum=c=>c.match(/\d+/g).slice(0,3).map(n=>n/255).map(x=>x<=.04045?x/12.92:Math.pow((x+.055)/1.055,2.4)).reduce((n,v,i)=>n+v*[.2126,.7152,.0722][i],0)
   const cs=getComputedStyle(el),fg=lum(cs.color),bg=lum(cs.backgroundColor)
   return {text:el.innerText,state:el.dataset.studioResultVerdict,contrast:(Math.max(fg,bg)+.05)/(Math.min(fg,bg)+.05)}
  })
  check(data.contrast>=4.5&&data.text.includes(expected),'verdict '+expected+' '+theme+' '+data.contrast.toFixed(2))
 }
 for(const theme of ['light','dark'])await verdict('验收未通过',theme)
 for(const [status,text] of [['passed','可验收'],['pending','尚未验收'],['failed','验收未通过']]){
   await page.evaluate(status=>{window.example=structuredClone(window.example);window.example.acceptances[0].status=status},status)
   await click('[data-studio-result-refresh]')
   for(const theme of ['light','dark'])await verdict(text,theme)
 }

 await click('[data-studio-result-check-files]');await click('[data-studio-result-export]')
 check((await page.$$('[role=alert]')).length>=2,'check error and export failure retained')
 await click('[data-studio-result-tab=artifacts]')
 check(!!await page.$('[data-studio-result-current-artifacts] .studio-result-location .eg-btn'),'artifacts row opens using shared control')
 await page.$eval('[data-studio-result-current-artifacts]',el=>el.scrollIntoView({block:'center'}))
 await shot('artifact')
 await click('[data-artifact-drill]')
 check(!!await page.$('[data-studio-result-evidence="e1"]')&&!!await page.$('[data-studio-result-acceptance="a1"]')&&!!await page.$('[data-studio-result-test="t1"]'),'artifact drill still reaches evidence, review and tests')
 await page.$eval('[data-studio-result-traceability]',el=>el.scrollIntoView({block:'center'}))
 await shot('evidence')
 check(await page.$$eval('[data-studio-result-traceability] button',els=>els.length===3&&els.every(el=>el.classList.contains('eg-btn')&&el.innerText.trim())),'traceability actions use named EG controls')
 await click('[data-studio-result-trace-artifact]')
 check(!!await page.$('[data-studio-result-current-artifacts]'),'traceability opens artifacts')
 for(const id of ['summary','artifacts','evidence','timeline']){
  await click('[data-studio-result-tab='+id+']');f=await frame('real '+id);check(!f.overflow,'realistic data '+id+' no overflow')
 }
 await click(close)
 await page.evaluate(()=>{window.example.artifacts=[];window.example.acceptances=[];window.example.summary.currentArtifacts=0})
 await size(1092,860);f=await frame('wide after close');check(f.sw===0&&!f.calls.updated.length,'explicit close respected after widening')
 await click(open);await click(result);await page.focus('.workbench-side-gutter');await key('ArrowLeft')
 f=await frame('manual resize');check(f.sw===416&&f.stored.workbenchSideWidth===416&&f.calls.updated.length===1,'explicit keyboard resize persists exactly once')
 await click(close)
 const toggle=async()=>{await page.keyboard.down('Control');await key('j');await page.keyboard.up('Control');await sleep(80)}
 await toggle()
 f=await frame('terminal dock');check(f.dh===340&&f.shown,'terminal opens at saved height')
 await size(600,520);f=await frame('short window');check(f.dh===0&&f.shown,'short window temporarily folds terminal')
 await toggle();f=await frame('terminal page');check(!f.shown&&f.dh===468,'terminal page leaves chat state mounted')
 await shot('terminal');await key('Escape');f=await frame('terminal back');check(f.shown&&f.dh===0&&f.draft==='verify follow-up','terminal page returns to draft')
 await size(1092,860)
 const resultCase=async (kind,other=false)=>{
   await page.evaluate(()=>window.setStep('running'));await sleep(50)
   await page.evaluate((kind,other)=>{
    window.example.acceptances=[{id:'check1',deliveryScope:kind,status:'pending',criteria:[]}]
    window.state.setState({activeId:other?'other':'test'})
    window.setStep('idle')
   },kind,other)
   await sleep(160)
   return frame('result '+kind+' '+(other?'inactive':'active'))
 }
 f=await resultCase('historical');check(!f.sw&&!f.record.resultOpenedAt,'historical acceptance does not prompt')
 f=await resultCase('blocking',true);check(!f.sw&&!f.record.resultOpenedAt,'background task does not interrupt another conversation')
 f=await resultCase('blocking');check(f.sw===416&&!!f.record.resultOpenedAt&&!f.record.completedAt,'current acceptance opens once without marking complete')
 await click(close)
 f=await resultCase('blocking');check(f.sw===0&&!f.record.completedAt,'later turns do not reopen dismissed first-task result')
 check(!log.errors.length,'no console warnings or errors')
 console.log('Pass:',log.checks.length)
 }finally{write();await browser.close()}
}
run().catch(e=>{console.error(e.stack);process.exitCode=1})

