'use strict'
// From project root: node path/to/extra-check.cjs [new output folder]
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),{setTimeout:delay}=require('node:timers/promises')
const local=require('node:module').createRequire(path.join(process.cwd(),'package.json'))
const esbuild=local('esbuild'),puppeteer=local('puppeteer-core')
const dst=path.resolve(process.argv[2]||path.join(__dirname,'test-'+Date.now()))
fs.mkdirSync(dst)
const temp=fs.mkdtempSync(path.join(__dirname,'local-'))
Object.assign(process.env,{TEMP:temp,TMP:temp,PUPPETEER_TMP_DIR:temp})
const report={scope:'Headless Chrome, real React renderer with synthetic tasks, simulated read-only agentDesk and local draft callback. No execution or grants.',checks:[],states:[],screens:[],errors:[],blocked:[],warnings:[],hashes:{}}
const save=()=>fs.writeFileSync(path.join(dst,'result.json'),JSON.stringify(report,null,2)+'\n')
function check(name,ok,extra){report.checks.push({name,ok:!!ok,extra});save()}
const hash=p=>crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex')
const source=path.join(__dirname,'extra-fixture.tsx')
const main=async()=>{
 const bundle=await esbuild.build({stdin:{contents:fs.readFileSync(source,'utf8'),loader:'tsx',resolveDir:process.cwd()},bundle:true,write:false,metafile:true,outfile:path.join(temp,'plan.js'),platform:'browser',jsx:'automatic',define:{'process.env.NODE_ENV':'"development"'},loader:{'.png':'empty','.svg':'empty','.woff2':'empty'}})
 for(const name of Object.keys(bundle.metafile.inputs).filter(n=>n.startsWith('src/renderer/src/')&& (n.endsWith('.css') || n.includes('/components/')))){
    report.hashes[name]=hash(name)
 }
 report.hashes['extra-fixture.tsx']=hash(source)
 report.hashes['accessibility-final.cjs']=hash(__filename)
 const browser=await puppeteer.launch({executablePath:process.env.EG_CHROME||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,protocolTimeout:12000,userDataDir:path.join(temp,'profile'),args:['--disable-background-networking','--disable-sync','--no-first-run','--host-resolver-rules=MAP * ~NOTFOUND']})
 try{
  report.browser=await browser.version()
  const page=await browser.newPage()
  page.setDefaultTimeout(2500)
  page.on('pageerror',e=>report.errors.push(e.message))
  page.on('console',msg=>{if(['error','warn','warning'].includes(msg.type()))report.warnings.push(msg.text().slice(0,260))})
  await page.setOfflineMode(true)
  await page.setRequestInterception(true)
  page.on('request',r=>{if(/^(about:|data:|blob:)/.test(r.url()))r.continue().catch(()=>{});else{report.blocked.push(r.resourceType());r.abort().catch(()=>{})}})
  await page.setContent('<!doctype html><html lang="zh-CN"><meta charset=utf-8><body><div id=root style="height:100vh"></div></body></html>')
  await page.evaluate(()=>{const storage={getItem:()=>null,setItem(){},removeItem(){}};for(const id of ['localStorage','sessionStorage'])Object.defineProperty(window,id,{value:storage})})
  await page.addStyleTag({content:bundle.outputFiles.find(f=>f.path.endsWith('.css')).text})
  await page.addScriptTag({content:bundle.outputFiles.find(f=>f.path.endsWith('.js')).text})
  const mount=async(mode,width=360,language='zh',theme='light',height=640)=>{
    await page.setViewport({width,height})
    await page.evaluate(x=>window.mount(x),{mode,language,theme})
    await page.waitForSelector('main[data-case="'+mode+'"]')
    await delay(150)
  }
  const take=async(label,png=true)=>{
    const row=await page.evaluate(()=>{
      const app=document.querySelector('main'),work=app.querySelector('.task-plan-workbench')
      const on=el=>el.getClientRects().length&&el.checkVisibility()
      const controls=[...app.querySelectorAll('input,textarea,select,button')].filter(on)
      const buttons=controls.filter(el=>el.tagName==='BUTTON')
      return {width:innerWidth,rootOverflow:app.scrollWidth-app.clientWidth,planOverflow:work?work.scrollWidth-work.clientWidth:null,
        failures:[...app.querySelectorAll('.task-plan-body,.task-plan-step,.task-plan-actions,.task-plan-grid,.task-requirement-summary,.goal-continuation-panel,.task-goal-bar')].filter(on).filter(el=>el.scrollWidth>el.clientWidth+1).map(el=>[el.className,el.scrollWidth-el.clientWidth]),
        unconverted:controls.filter(el=>!/^eg-/.test(el.className)).map(el=>el.outerHTML.slice(0,80)),
        steps:app.querySelectorAll('.task-plan-step').length,buttons:buttons.map(b=>({name:b.innerText||b.getAttribute('aria-label'),disabled:b.disabled,clipped:b.scrollWidth>b.clientWidth+1||!![...b.querySelectorAll('.eg-btn__label')].find(e=>e.scrollWidth>e.clientWidth+1)})),alerts:[...app.querySelectorAll('[role=alert]')].map(el=>el.innerText)}
    })
    report.states.push({label,...row})
    if(png){const file=label+'.png';await page.screenshot({path:path.join(dst,file)});report.screens.push(file)}
    save()
    return row
  }
  const click=async sel=>{await page.click(sel);await delay(100)}
  const reveal=async sel=>{await page.$eval(sel,e=>e.scrollIntoView({block:'center'}));await delay(60)}
  const valid=r=>r.rootOverflow<=1&&(r.planOverflow??0)<=1&&!r.failures.length&&!r.unconverted.length&&!r.buttons.some(b=>b.clipped)

  const reachable = async sel =>page.$eval(sel,el=>{
    const rect=el.getBoundingClientRect()
    const target=document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2)
    return el.contains(target)&&rect.y>=0&&rect.bottom<=innerHeight&&rect.x>=0&&rect.right<=innerWidth
  })
  for(const lang of ['zh','en']){
    await mount('revision',360,lang,lang==='zh'?'light':'dark',520)
    const example=await page.$eval('[data-task-requirement-revision-text]',el=>el.placeholder.replace(/^(?:For example: |例如：)/,''))
    await page.type('[data-task-requirement-revision-text]',example)
    const proposed=await page.$eval('[data-task-requirement-comparison]:last-of-type',el=>el.innerText)
    check('Real hint produces source and page requirements: '+lang,lang==='zh' ? proposed.includes('第二页补来源')&&proposed.includes('改为八页') : proposed.includes('Include sources')&&proposed.includes('exactly eight pages'))
    const btn='[data-task-requirement-revision-confirm]'
    await page.keyboard.press('Tab')
    await delay(120)
    check('Tab reaches visible save control: '+lang,await reachable(btn)&&await page.$eval(btn,e=>document.activeElement===e&&!e.disabled))
    const r=await take('keyboard-requirement-'+lang)
    check('Unclipped controls at 360 x 520: '+lang,valid(r))
    await page.keyboard.press('Tab')
    await delay(120)
    const next='.task-requirement-revision-actions button:last-child'
    check('Tab reaches visible refresh control: '+lang,await reachable(next)&&await page.$eval(next,e=>document.activeElement===e))

  }
  await mount('unresolved',600,'zh','light',520)
  await reveal('.task-recovery-actions button:last-child')
  const r=await take('recovery-bottom')
  check('Both recovery controls visible after scrolling',await reachable('.task-recovery-actions button:first-child')&&await reachable('.task-recovery-actions button:last-child')&&valid(r))
  report.unexpected=await page.evaluate(()=>window.unexpected)
  check('No unexpected bridge calls, execution or network',!report.unexpected.length&&!report.blocked.length)
  check('No renderer errors or warnings',!report.errors.length&&!report.warnings.length)
 }finally{save();await browser.close()}
}
main().catch(e=>report.errors.push(e.stack)).finally(()=>{
 report.failed=report.checks.filter(c=>!c.ok)
 report.passed=report.checks.filter(c=>c.ok).length
 save()
 console.log(JSON.stringify({tests:report.checks.length,passed:report.passed,failed:report.failed,errors:report.errors,warnings:report.warnings,unexpected:report.unexpected},null,2))
 if(report.errors.length||report.warnings.length||report.failed.length)process.exitCode=1
})
