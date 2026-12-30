'use strict'
// Run from a temporary project copy, with a fresh npm run build output.
// Results are local only. No external provider or real task is used.
const fs=require('node:fs'),p=require('node:path'),os=require('node:os'),net=require('node:net')
const {spawn}=require('node:child_process'),req=require('node:module').createRequire(p.resolve('package.json')),pp=req('puppeteer-core')
const sleep=ms=>new Promise(ok=>setTimeout(ok,ms))
const log={scope:'Isolated production Electron. Fresh local profile, no accounts, no PTY or provider. Programmatic viewport, theme and density. Trusted keyboard and mouse inputs.', checks:[], errors:[]}
const base=p.resolve(process.argv[2])
fs.mkdirSync(base,{recursive:false})
const report=()=>fs.writeFileSync(p.join(base,'electron.json'),JSON.stringify(log,null,2)+'\n')
const shot=(t,name)=>t.screenshot({path:p.join(base,name+'.png')})
const tmp=fs.mkdtempSync(p.join(os.tmpdir(),'eg-ui-isolated-'))
const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>/^(path|pathext|systemroot|windir|comspec|programfiles(?:\(x86\))?|programw6432|homedrive|systemdrive|number_of_processors|processor_architecture|os|lang|programdata|allusersprofile|public)$/i.test(k)))
for(const key of ['TEMP','TMP','LOCALAPPDATA','APPDATA','USERPROFILE','HOME','CAOGEN_USER_DATA_DIR','CAOGEN_MEMORY_DIR']){
 env[key]=p.join(tmp,key==='HOME'?'USERPROFILE':key)
 fs.mkdirSync(env[key],{recursive:true})
}
for(const name of ['Documents','Desktop','Downloads','Pictures','Videos','Music','AppData/Local','AppData/Roaming']) fs.mkdirSync(p.join(env.USERPROFILE,name),{recursive:true})
Object.assign(env,{CAOGEN_RUN_REAL_PROVIDER:'',CAOGEN_DISABLE_GPU:'1',ELECTRON_NO_ATTACH_CONSOLE:'1'})
async function start() {
  const srv=net.createServer()
  await new Promise((ok,no)=>srv.on('error',no).listen(0,'127.0.0.1',ok))
  const port=srv.address().port
  await new Promise(ok=>srv.close(ok))
  const child=spawn(req('electron'),['--remote-debugging-port='+port,'--remote-debugging-address=127.0.0.1','--disable-background-networking','--user-data-dir='+env.CAOGEN_USER_DATA_DIR,p.resolve('out/main/index.js')],{env,windowsHide:true,stdio:'ignore'})
  let app
  try{
    const browserURL='http://127.0.0.1:'+port
    for(let attempt=0;attempt<140;attempt++){
      if(child.exitCode!==null)throw Error('Failed to open isolated desktop '+child.exitCode)
      try {if((await fetch(browserURL+'/json/version')).ok){app=await pp.connect({browserURL,defaultViewport:null,protocolTimeout:35000});break}}catch{}
      await sleep(180)
    }
    if(!app)throw Error('Desktop did not open')
    let page
    for(let i=0;i<100&&!page;i++){
      page=(await app.pages()).find(t=>t.url().startsWith('file:')&&t.url().includes('/renderer/index.html'))
      if(!page)await sleep(150)
    }
    if(!page)throw Error('No project page')
    log.externalRequestsBlocked=0
    await page.setRequestInterception(true)
    page.on('request',r=>{if(/^(?:file|data|about|blob):/.test(r.url()))r.continue().catch(()=>{});else {log.externalRequestsBlocked++;r.abort().catch(()=>{})}})
    page.on('pageerror',e=>{log.errors.push(e.name)})
    page.setDefaultTimeout(8000)
    log.runtime=await page.evaluate(()=>navigator.userAgent.match(/Electron\/[0-9.]+/)?.[0])
    async function size(w,h){await page.setViewport({width:w,height:h,deviceScaleFactor:1});await sleep(240)}
    const baseline=async()=>{await page.waitForSelector("#root .app",{timeout:16000});await sleep(750)}

    log.frames=[]
    log.outMain=require('node:crypto').createHash('sha256').update(fs.readFileSync('out/main/index.js')).digest('hex')
    await size(1320,860);await baseline()
    await page.bringToFront();await page.emulateFocusedPage(true)
    await page.waitForSelector('.first-launch-onboarding-skip',{visible:true,timeout:24000})
    await page.mouse.move(2,2);await sleep(500)

    const check=(name,pass)=>{log.checks.push({name,pass:!!pass});if(!pass)console.warn('FAIL',name)}
    const left='.sidebar-collapse-toggle', drawer='.desktop-open-sidebar', right='[data-workbench-side-toggle]', close='.workbench-panel-close', dock='[data-workbench-dock-toggle]'
    const wait=async()=>{await page.mouse.move(100,290);await sleep(320)}
    await page.keyboard.press('Escape')
    await page.waitForSelector('.welcome-composer-input',{visible:true})
    await page.click('.welcome-composer-input');await page.keyboard.sendCharacter('保留草稿')
    async function read(sel){
      return await page.$eval(sel,button=>{
        const r=button.getBoundingClientRect(), svg=button.querySelector('svg'), icon=svg.getBoundingClientRect()
        const style=getComputedStyle(button),x=r.x+r.width/2,y=r.y+r.height/2
        const controls=button.getAttribute('aria-controls')
        return {x,y,w:r.width,h:r.height,icon:svg.getAttribute('class'),iw:icon.width,ih:icon.height,stroke:getComputedStyle(svg).strokeWidth,
          color:getComputedStyle(svg).color,bg:style.backgroundColor,border:style.borderWidth,radius:style.borderRadius,
          edge:button.dataset.panelEdge,expanded:button.getAttribute('aria-expanded'),label:button.getAttribute('aria-label'),title:button.title,controls,region:!!document.getElementById(controls),
          hit:button.contains(document.elementFromPoint(x,y)),center:Math.abs(x-icon.x-icon.width/2)<.6&&Math.abs(y-icon.y-icon.height/2)<.6,
          focus:document.activeElement===button,overflow:document.documentElement.scrollWidth-innerWidth}
      })
    }
    const active=sel=>page.$eval(sel,e=>document.activeElement===e)
    async function sample(id,sel,edge,expanded,h){
      const row=await read(sel)
      const icon='lucide-panel-'+edge+(expanded?'-close':'-open')
      log.frames.push({id,...row})
      check(id+' geometry',row.hit&&row.center&&row.w===h&&row.h===h&&row.radius==='8px'&&row.border==='0px'&&row.overflow===0)
      check(id+' icon',row.icon.split(' ').includes(icon)&&row.iw===16&&row.ih===16&&parseFloat(row.stroke)===1.8)
      check(id+' state',row.region&&row.label&&row.title.startsWith(row.label)&&row.edge===edge&&row.expanded===String(expanded))
      return row
    }
    for(const [width,height,theme,density] of [[1320,820,'light','comfortable'],[900,680,'dark','comfortable'],[899,720,'light','compact'],[360,560,'dark','compact']]){
      await size(width,height)
      await page.evaluate((theme,density)=>Object.assign(document.documentElement.dataset,{theme,density})&&true,theme,density)
      await wait()
      const narrow=width<900,h=density==='compact'?28:32,prefix=width+'-'
      const row=await sample(prefix+'left',narrow?drawer:left,'left',!narrow,h)
      const side=await sample(prefix+'side',right,'right',false,h)
      const term=await sample(prefix+'dock',dock,'bottom',false,h)
      check(prefix+'alignment',[row,side,term].every(o=>o.y===24&&o.color===row.color&&o.bg===row.bg))
      await shot(page,prefix+'ready')
      await page.click(narrow?drawer:left);await wait()
      await sample(prefix+'left-flipped',left,'left',narrow,h)
      await shot(page,prefix+'left')
      await page.click(left);await wait()
      if(narrow)check(prefix+'return to drawer trigger',await active(drawer))
      await sample(prefix+'left-restored',narrow?drawer:left,'left',!narrow,h)
      await page.click(right);await page.waitForSelector(close,{visible:true});await wait()
      const opened=await sample(prefix+'side-open',right,'right',true,h)
      const local=await read(close)
      if(local.edge==='right'){
        await sample(prefix+'inside',close,'right',true,h)
        check(prefix+'inside and top match',['color','bg','icon','w','h','label','x'].every(k=>opened[k]===local[k]))
      }else check(prefix+'back',local.icon.includes('arrow-left')&&local.hit)
      await shot(page,prefix+'right')
      await page.click(close);await wait()
      check(prefix+'right focus restored',await active(right))
      await sample(prefix+'right-restored',right,'right',false,h)
      await page.keyboard.press('Enter');await page.waitForSelector(close,{visible:true});await wait()
      await page.focus(close);await page.keyboard.press('Space');await wait()
      check(prefix+'keyboard and focus',await active(right)&&(await read(right)).expanded==='false')
      check(prefix+'draft',await page.$eval('.welcome-composer-input',e=>e.value==='保留草稿'))
      console.log('done',width,theme,density)
      report()
    }
    check('no page errors',log.errors.length===0)
    console.log('passed',log.checks.filter(c=>c.pass).length,'of',log.checks.length)
    if(log.checks.some(c=>!c.pass))process.exitCode=1
    log.finished=true;report()
  }finally{
    if(app){await app.close().catch(()=>{})}
    for(let i=0;i<20&&child.exitCode===null;i++)await sleep(125)
    if(child.exitCode===null){child.kill();log.exit='test-process-stopped'}else log.exit=child.exitCode
    report()
  }
}
start().catch(e=>{console.error(e.stack);process.exitCode=1})
