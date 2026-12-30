'use strict'
// Run from a temporary project copy, with a fresh npm run build output.
// Results are local only. No external provider or real task is used.
const fs=require('node:fs'),p=require('node:path'),os=require('node:os'),net=require('node:net')
const {spawn}=require('node:child_process'),pp=require('puppeteer-core')
const sleep=ms=>new Promise(ok=>setTimeout(ok,ms))
const log={scope:'Windows Electron, fresh user data, own build. Pre-document flag only for the positive control. No live approval or provider.'}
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
  const child=spawn(require('electron'),['--remote-debugging-port='+port,'--remote-debugging-address=127.0.0.1','--disable-background-networking','--user-data-dir='+env.CAOGEN_USER_DATA_DIR,p.resolve('out/main/index.js')],{env,windowsHide:true,stdio:'ignore'})
  let app
  try{
    const browserURL='http://127.0.0.1:'+port
    for(let attempt=0;attempt<140;attempt++){
      if(child.exitCode!==null)throw Error('Failed to open isolated desktop '+child.exitCode)
      try {if((await fetch(browserURL+'/json/version')).ok){app=await pp.connect({browserURL,defaultViewport:null});break}}catch{}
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
    page.on('pageerror',e=>{console.log('errorType',e.name,e.message?.slice(0,82))})
    page.setDefaultTimeout(8000)
    log.runtime=await page.evaluate(()=>navigator.userAgent.match(/Electron\/[0-9.]+/)?.[0])
    async function size(w,h){await page.setViewport({width:w,height:h,deviceScaleFactor:1});await sleep(240)}
    const keys=async()=>{await page.keyboard.down('Control');await page.keyboard.down('Shift');await page.keyboard.press('KeyD');await page.keyboard.up('Shift');await page.keyboard.up('Control');await sleep(330)}
    const baseline=async()=>{await page.waitForSelector("#root .app",{timeout:16000});await sleep(750)}
    const snapshot=async(name)=>{
      const data=await page.evaluate(()=>{
        const root=document.documentElement,st=getComputedStyle(root),eg=document.querySelector('.eg-ds-root')
        return {app:!!document.querySelector('#root .app'),theme:root.dataset.theme||null,oldAccent:st.getPropertyValue('--accent').trim(),oldBg:st.getPropertyValue('--bg').trim(),egAccent:st.getPropertyValue('--eg-accent').trim(),flag:window.egShowcase??null,setter:!!Object.getOwnPropertyDescriptor(window,'egShowcase')?.set,hosts:document.querySelectorAll('#eg-showcase-host').length,showcase:!!eg,loaded:performance.getEntriesByType('resource').filter(r=>r.name.includes('showcase-mount-')).map(r=>r.name.split('/').pop())}
      })
      log.entry??={};log.entry[name]=data;report();console.log(name,data.flag,data.setter,data.hosts,data.showcase)
    }
    await size(1320,860);await baseline()
    await snapshot('defaultStart')
    await keys();await snapshot('defaultShortcut')
    await page.evaluate(()=>{window.egShowcase=true});await sleep(350);await snapshot('flagAfterLoad')
    await page.reload({waitUntil:'load'});await baseline();await snapshot('afterReload')
    await keys();await snapshot('afterReloadShortcut')
    const early=await page.evaluateOnNewDocument(()=>{window.egShowcase=true})
    await page.reload({waitUntil:'load'});await baseline();await snapshot('flagBeforeNewDocument')
    await page.removeScriptToEvaluateOnNewDocument(early.identifier)
    await page.waitForSelector('.eg-ds-root .eg-approval')
    const click=async(sel)=>{await page.click(sel);await sleep(255)}
    const themeButton=(n)=>'.eg-ds-root > div > div:first-child > div:last-child button:nth-child('+n+')'
    async function measure(name){
      const data=await page.evaluate(()=>{
        const main=document.querySelector('.eg-ds-root'),box=main.parentElement,st=getComputedStyle(main),old=getComputedStyle(document.documentElement),q=s=>s==='.eg-ds-root'?main:main.querySelector(s),a=s=>[...main.querySelectorAll(s)],r=s=>q(s).getBoundingClientRect()
        const c=s=>{if(!q(s))throw Error('selector '+s);return getComputedStyle(q(s))},rgb=s=>s.match(/\d+(\.\d+)?/g).slice(0,3).map(Number)
        const lum=xs=>xs.map(x=>x/255).map(t=>t<=0.04045?t/12.92:((t+0.055)/1.055)**2.4).reduce((s,v,i)=>s+v*[.2126,.7152,.0722][i],0)
        const contrast=(fg,bg)=>{const x=lum(rgb(fg)),y=lum(rgb(bg));return Math.round((Math.max(x,y)+.05)/(Math.min(x,y)+.05)*100)/100}
        function pair(s,back){let fg=c(s).color,bg=c(back||s).backgroundColor;return {fg,bg,ratio:contrast(fg,bg)}}
        return {width:innerWidth,height:innerHeight,theme:main.dataset.theme,density:main.dataset.density,appTheme:document.documentElement.dataset.theme,appAccent:old.getPropertyValue('--accent').trim(),egBg:st.getPropertyValue('--eg-bg').trim(),egHeight:st.getPropertyValue('--eg-h-md').trim(),buttonHeights:['.eg-btn--sm','.eg-btn--md','.eg-btn--lg'].map(x=>r(x).height),scrollWidth:box.scrollWidth,clientWidth:box.clientWidth,extraWidth:box.scrollWidth-box.clientWidth,topRight:Math.round(r(':scope > div > div:first-child > div:last-child button:last-child').right),grid:a('.grid').map(t=>getComputedStyle(t).display),contrast:{allow:pair('.eg-approval .eg-btn--gold'),deny:pair('.eg-approval .eg-btn--warn'),primary:pair('section .eg-btn--primary'),object:pair('.eg-approval code'),textButton:pair('.eg-btn--text','.eg-ds-root'),danger:pair('.eg-btn--danger')},prefix:a('.affix').length,noticeCount:a('.eg-notice').length,checkedInputs:a('.eg-check input').map(e=>e.type),radios:a('input[type=radio]').length,btnIcons:a('.eg-btn--icon').map(e=>[e.textContent.trim(),e.clientWidth,e.scrollWidth]),egAttrRequired:a('.eg-req').length,validity:a('.eg-input input').map(e=>({type:e.type,nativeRequired:e.required,nativeLabels:e.labels?.length,ariaLabel:e.hasAttribute('aria-label')||e.hasAttribute('aria-labelledby'),ariaInvalid:e.getAttribute('aria-invalid'),ariaDescribed:e.hasAttribute('aria-describedby')})),neutralSearch:c('.eg-input:has(input[type=search])').borderTopColor,successBorder:st.getPropertyValue('--eg-success').trim()}
      })
      log.frames??={};log.frames[name]=data;report();console.log(name,data.width,data.theme,data.density,data.extraWidth,data.buttonHeights)
    }
    await measure('dark')
    await shot(page,'dark')
    await click(themeButton(2));await measure('light');await shot(page,'light')
    await click(themeButton(4));await measure('light-compact')
    await click(themeButton(1));await measure('dark-compact')
    await click(themeButton(3))
    await page.hover('.eg-ds-root section .eg-btn--primary');await sleep(330)
    log.primaryHover=await page.$eval('.eg-ds-root section .eg-btn--primary',el=>({button:getComputedStyle(el).backgroundColor,label:getComputedStyle(el.firstElementChild).backgroundColor,expected:getComputedStyle(el).getPropertyValue('--eg-accent-hover').trim()}))
    await page.mouse.move(1,1)
    const source=await page.evaluate(()=>{
      const ell=document.querySelector('.eg-input input'),outer=ell.parentElement
      const read=e=>{const b=e.getBoundingClientRect(),s=getComputedStyle(e);return {width:b.width,height:b.height,bg:s.backgroundColor,fg:s.color}}
      const detail=read(ell),parent=read(outer)
      return {detail,parent}
    })
    log.inputBoxes=source
    await page.focus('.eg-input input')
    log.focusedField=await page.$eval('.eg-input input',e=>({parentShadow:getComputedStyle(e.parentElement).boxShadow,outline:getComputedStyle(e).outline,focused:e===document.activeElement,fieldFocusCSS:e.parentElement.matches(':focus')}))
    await page.$eval('.eg-switch',e=>e.scrollIntoView({block:'center'}));await sleep(220)
    await shot(page,'selection')
    await click('.eg-check:nth-child(2) input');await page.keyboard.press('Space')
    log.check=await page.$eval('.eg-check:nth-child(2) input',e=>({checked:e.checked,type:e.type,spaceInserted:e.value===' '}))
    const toggle=async frac=>{
      const point=await page.$eval('.eg-switch',(e,f)=>{
        e.scrollIntoView({block:'center'});const r=e.getBoundingClientRect(),x=r.left+f*r.width,y=r.top+r.height/2
        return {x,y,hit:document.elementFromPoint(x,y)?.tagName,initial:e.firstElementChild.checked}
      },frac)
      await page.mouse.click(point.x,point.y);await sleep(280)
      return {fraction:frac,hit:point.hit,before:point.initial,after:await page.$eval('.eg-switch input',e=>e.checked)}
    }
    log.switchClicks=[await toggle(.74),await toggle(.23)]
    await page.focus('.eg-switch input');await page.keyboard.press('Space');await sleep(200)
    log.switchAfterSpace=await page.$eval('.eg-switch input',e=>e.checked)
    const select='.eg-ds-root select'
    log.select={original:await page.$eval(select,e=>e.value)}
    await page.select(select,'gpt');await sleep(180)
    log.select.afterSelectingGpt=await page.$eval(select,e=>e.value)
    const view='.eg-approval__actions button:nth-child(3)'
    await page.$eval(view,e=>e.scrollIntoView({block:'center'}));await sleep(250)
    await shot(page,'approval')
    await click(view)
    const dialog=()=>page.evaluate(()=>{const d=document.querySelector('.eg-dialog');return {onboarding:!!document.querySelector('.first-launch-onboarding'),onboardingActive:!!document.activeElement?.closest('.first-launch-onboarding'),title:d?.querySelector('h3')?.textContent||null,focusInside:!!d?.contains(document.activeElement),dialogNameAttribute:d?.hasAttribute('aria-labelledby')||d?.hasAttribute('aria-label')||false,activeText:document.activeElement?.tagName==='BUTTON'?document.activeElement.textContent.trim().slice(0,22):document.activeElement?.tagName,buttons:d?[...d.querySelectorAll('button')].map(e=>e.getAttribute('aria-label')||e.textContent.trim()):[]}})
    log.difference={trigger:await page.$eval(view,e=>e.textContent),open:await dialog()}
    await page.mouse.move(1,1);await shot(page,'difference')
    await page.keyboard.press('Tab');log.difference.tab=await dialog()
    await page.keyboard.press('Escape');await sleep(180);log.difference.escape=await dialog()
    await click(view);await page.mouse.click(5,10);await sleep(200);log.difference.backdrop=await dialog()
    await page.mouse.move(1,1)
    await page.$eval('.eg-ds-root',el=>el.parentElement.scrollTo(0,0))
    for(const [w,h] of [[1024,720],[800,600],[600,520],[360,520]]){
      await size(w,h);await measure('w'+w)
      if(w<=600)await shot(page,'narrow-'+w)
    }
    await size(1320,860)
    await keys();await snapshot('firstShortcutAfterForcedMount')
    await keys();await snapshot('secondShortcutAfterForcedMount')
    await page.evaluate(()=>{window.egShowcase=true});await sleep(350);await snapshot('setterAfterForcedMount')
    await page.evaluate(()=>{window.egShowcase=false});await sleep(300);await snapshot('explicitClose')
    log.finished=true;report()
  }finally{
    if(app){await app.close().catch(()=>{})}
    for(let i=0;i<20&&child.exitCode===null;i++)await sleep(125)
    if(child.exitCode===null){child.kill();log.exit='test-process-stopped'}else log.exit=child.exitCode
    report()
  }
}
start().catch(e=>{console.error(e.stack);process.exitCode=1})

