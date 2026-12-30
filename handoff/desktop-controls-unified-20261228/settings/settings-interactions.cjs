const {withBrowser,openFixture,outdir,sleep}=require('./settings-harness.cjs')
const path=require('path'),fs=require('fs')
const matrix=[{width:1280,theme:'dark',density:'comfortable',lang:'zh'},{width:980,theme:'light',density:'compact',lang:'en'},
 {width:360,theme:'dark',density:'compact',lang:'en'},{width:360,theme:'light',density:'comfortable',lang:'zh'}]
const general={search:'.settings-search-input',clear:'.settings-search-clear',arrow:'[data-settings-tab="appearance"]',first:'.desktop-preference-card select',native:'.desktop-preference-card select.eg-select-native',language:'[data-settings-field="language"]',switch:'.desktop-preference-row [role="switch"]'}
const fields={
 appearance:{scale:'.desktop-preference-row:nth-child(2) select',range:'.desktop-preference-row input[type=range]',font:'[data-desktop-fonts] select',custom:'[data-desktop-fonts] input',capture:'[data-shortcut-capture]'},
 voice:{input:'[data-voice-settings] input[list]'},profile:{name:'#local-profile-name',radio:'.profile-avatar-options input'},
 git:{input:'#git-branch-prefix',textarea:'#git-commitTemplate'},routing:{input:'[data-routing-rule-name]',check:'[data-routing-rule-enabled]',select:'[data-routing-editor-template]'},
 notifications:{...general,channel:'.desktop-preference-card select'},terminal:{...general,scroll:'input[type=range]'},
 browser:{switch:'.browser-management-check input',readonly:'.browser-management-row input[readonly]'},general}
async function run(browser,variant){
 const {page,show,frame,capture,observations}=await openFixture(browser,variant)
 const actions=[],focus=[],errors=[],images=[]
 let scope
 const ok=(test,name,data)=>{actions.push({scope,name,pass:!!test,data});if(!test)errors.push([scope,name,data])}
 const shot=async name=>{if(variant!=='test'||process.env.SMOKE){await sleep(265);await capture(name);images.push(variant+'-'+name+'.png')}}
 const key=async k=>page.keyboard.press(k)
 const shiftTab=async()=>{await page.keyboard.down('Shift');await key('Tab');await page.keyboard.up('Shift')}
 const active=async q=>page.$eval(q,e=>e===document.activeElement)
 const value=async q=>page.$eval(q,e=>e.value)
 const checked=async q=>page.$eval(q,e=>e.checked)
 const dirty=async()=>!!(await page.$('.settings-page-actions'))
 async function focusCheck(selector,name){
  await page.focus(selector);await shiftTab();await key('Tab');await sleep(210)
  const snap=await page.$eval(selector,e=>{
   const s=e.closest('.eg-switch,.eg-input')??e,cs=getComputedStyle(s),native=getComputedStyle(e)
   const toRGB=hex=>'rgb('+hex.trim().slice(1).match(/../g).map(x=>parseInt(x,16)).join(', ')+')'
   const expected=toRGB(cs.getPropertyValue('--eg-focus-ring-color'))
   const rect=s.getBoundingClientRect()
   const at=(x,y)=>s.contains(document.elementFromPoint(x,y))
   return {active:e===document.activeElement,visible:e.matches(':focus-visible'),nativeOpacity:native.opacity,nativeOutline:native.outlineStyle,nativeShadow:native.boxShadow,
    outline:cs.outlineStyle,outlineColor:cs.outlineColor,shadow:cs.boxShadow,expected,
    hit:[at(rect.x+4,rect.y+rect.height/2),at(rect.x+rect.width/2,rect.y+rect.height/2),at(rect.right-4,rect.y+rect.height/2)],
    onlyShell:s===e||(native.boxShadow==='none'&&(native.outlineStyle==='none'||(e.matches('[role=switch]')&&native.opacity==='0'))),
    height:rect.height,width:rect.width,view:[rect.x,rect.y,innerWidth,innerHeight]}
  })
  focus.push({scope,name,selector,...snap})
  ok(snap.active&&snap.visible,name+' Tab focus',snap.active)
  ok(snap.hit.every(Boolean),name+' pointer hit area',snap.hit)
  ok(snap.onlyShell&&((snap.outline==='solid'&&snap.outlineColor===snap.expected&&snap.shadow==='none')||(snap.outline==='none'&&snap.shadow.includes(snap.expected))),name+' single focus indicator',snap.shadow)
 }
 for(const state of process.env.SMOKE?[matrix[0],matrix[2]]:matrix){
  const {width,theme,density,lang}=state,name=[width,lang,theme,density].join('-')
  await page.emulateMediaFeatures([{name:'prefers-reduced-motion',value:width===360?'reduce':'no-preference'}])
  for(const [tab,sel] of Object.entries(fields)){
   scope=name+'-'+tab
   try{
    await show({...state,tab,dir:tab==='general'})
    if(tab==='general'){
     const n=await page.$$eval('[data-settings-tab]',all=>all.length)
     await focusCheck(sel.search,'directory search')
     await page.keyboard.type('theme');await frame()
     ok(await page.$$eval('[data-settings-tab]',xs=>xs.length===1&&xs[0].dataset.settingsTab==='appearance'),'directory filtering')
     await key('Tab');await sleep(210)
     const x=await page.$eval(sel.clear,b=>{const a=b.getBoundingClientRect(),f=b.closest('.settings-search'),r=f.getBoundingClientRect(),c=getComputedStyle(b)
       return {active:b===document.activeElement,focus:b.matches(':focus-visible'),h:a.height,w:a.width,inside:r.x<a.x&&r.right>a.right&&a.top>=r.top-0.1&&a.bottom<=r.bottom+.1,
         ring:c.boxShadow,shell:getComputedStyle(f).boxShadow,hit:b.contains(document.elementFromPoint(a.x+a.width/2,a.y+a.height/2))}})
     ok(x.active&&x.focus&&x.hit&&x.inside&&x.h===x.w&&x.h>=24&&x.shell==='none'&&x.ring!=='none','clear button reachable with one focus indicator',x)
     await shot(scope+'-clear')
     await page.click(sel.clear);await frame()
     ok(await active(sel.search)&&!(await value(sel.search))&&(await page.$$('[data-settings-tab]')).length===n,'clear by pointer restores all tabs and search focus')
     await page.keyboard.type('theme');await key('Escape')
     ok(await active(sel.search)&&!(await value(sel.search)),'Escape clears search only')
     await page.keyboard.type('theme');await key('ArrowDown')
     ok(await active(sel.arrow),'Down arrow focuses result')
     await page.focus(sel.search);await key('Enter');await frame()
     ok(!!(await page.$('[data-desktop-fonts]'))&&await page.$eval('.settings-detail',e=>e.clientWidth>0),'Enter opens first result')
     if(width<780){await page.click('.settings-directory-back');await frame();ok(await active(sel.arrow)&&await value(sel.search)==='theme','narrow return preserves filter and selection')}
     await show({...state,tab})
     await focusCheck(sel.first,'typed select')
     await focusCheck(sel.native,'native select')
     await focusCheck(sel.switch,'switch');await shot(scope+'-switch')
     const before=await checked(sel.switch)
     await key('Space');await frame()
     ok(await checked(sel.switch)!==before&&await dirty(),'Space updates local draft')
     const label=await page.$eval(sel.switch,e=>{const r=e.labels[0].getBoundingClientRect();return {x:r.x+6,y:r.y+r.height/2}})
     await page.mouse.click(label.x,label.y);await frame()
     ok(await checked(sel.switch)===before&&!(await dirty()),'clicking label restores original draft')
     const target=lang==='en'?'zh':'en'
     await page.select(sel.language,target);await frame()
     ok((await value(sel.language))===target&&await dirty(),'language selection updates draft')
     if(width<780){
       await page.click('.settings-directory-back');await page.click('[data-settings-tab="general"]');await frame()
       ok((await value(sel.language))===target&&await dirty(),'draft survives narrow directory round trip')
     }
    }
    if(tab==='appearance'){
     await page.select(sel.scale,'1.1');await frame()
     ok(await value(sel.scale)==='1.1'&&await dirty(),'number select updates chat zoom')
     await focusCheck(sel.range,'width slider')
     const old=Number(await value(sel.range));await key('ArrowRight');await frame()
     ok(Number(await value(sel.range))===old+4,'step=4 via keyboard')
     await page.select(sel.font,'__custom');await frame();await focusCheck(sel.custom,'custom font')
     await page.type(sel.custom,'LocalFont');ok(await value(sel.custom)==='LocalFont','custom font value')
     await page.click(sel.capture);await frame()
     ok(await page.$eval(sel.capture,b=>b.getAttribute('aria-pressed')==='true')&&await page.evaluate(()=>window.capture.at(-1)===true),'shortcut capture starts')
     await page.focus(sel.range);await frame()
     ok(await page.$eval(sel.capture,b=>b.getAttribute('aria-pressed')==='false')&&await page.evaluate(()=>window.capture.at(-1)===false),'blur ends shortcut capture')
    }
    if(tab==='notifications'){
     await page.click(sel.switch);await frame()
     const off=await page.evaluate(()=>Array.from(document.querySelectorAll('.desktop-preference-card input,.desktop-preference-card select')).map(x=>[x.disabled,getComputedStyle(x.closest('.desktop-preference-row')).cursor]))
     ok(off.length===5&&!off[0][0]&&off.slice(1).every(([d,c])=>d&&c==='not-allowed'),'master disables three switches and one select',off)
     await page.focus(sel.switch);await key('Tab');await frame()
     ok(await page.evaluate(()=>!document.activeElement.matches(':disabled')&&document.activeElement.matches('summary')),'disabled inputs skipped by Tab')
     await shot(scope+'-disabled')
     await page.click(sel.switch);await frame()
     ok(!(await dirty())&&await page.$$eval('.desktop-preference-card :disabled',x=>!x.length),'restoring master preserves previous choices')
    }
    if(tab==='terminal'){
     await focusCheck(sel.switch,'terminal blink')
     await key('Space');await frame();ok(!await checked(sel.switch)&&await dirty(),'keyboard toggles blink')
     await page.click(sel.switch);await frame();ok(await checked(sel.switch)&&!await dirty(),'pointer restores blink')
     await page.focus(sel.scroll);await key('ArrowRight');await frame();ok(await value(sel.scroll)==='13','terminal font step=1')
    }
    if(tab==='voice'){
     await focusCheck(sel.input,'datalist input')
     ok(await page.$eval(sel.input,e=>e.list.options.length===1&&e.maxLength===200&&!!e.getAttribute('aria-describedby')),'model suggestions and description')
     await shot(scope+'-input')
    }
    if(tab==='profile'){
     await focusCheck(sel.name,'profile input')
     await focusCheck(sel.radio,'avatar radio');await key('ArrowRight');await frame()
     ok(await page.$$eval(sel.radio,els=>els.length===2&&!els[0].checked&&els[1].checked)&&await dirty(),'arrow keys select another radio')
    }
    if(tab==='git'){
     await focusCheck(sel.input,'Git input')
     await focusCheck(sel.textarea,'Git textarea')
     await page.type(sel.textarea,'demo')
     ok((await value(sel.textarea)).includes('demo')&&!await dirty(),'editing Git template alone does not apply draft')
    }
    if(tab==='routing'){
     await focusCheck(sel.select,'rule template')
     await focusCheck(sel.input,'rule name')
     await focusCheck(sel.check,'rule enabled checkbox');await shot(scope+'-choice')
    }
    if(tab==='browser'){
     await focusCheck(sel.readonly,'read-only download directory')
     const old=await value(sel.readonly);await page.keyboard.type('x');ok(old===await value(sel.readonly),'read-only field unchanged')
     await page.evaluate(()=>{
      window.mockBrowserChanges=[]
      window.agentDesk.saveBrowserPreferences=({preferences,expectedRevision})=>new Promise(resolve=>{
       window.mockBrowserChanges.push({recordHistory:preferences.recordHistory,askDownloadLocation:preferences.askDownloadLocation,expectedRevision})
       window.ackFakeChange=()=>resolve({preferences,revision:expectedRevision+1})
      })
     })
     for(const i of [0,1]){
      const el=(await page.$$(sel.switch))[i]
      await el.click();await frame()
      ok(await page.$$eval(sel.switch,x=>x.every(e=>e.disabled)),'pending browser change blocks duplicates '+i)
      await page.evaluate(()=>window.ackFakeChange());await frame()
      ok(await page.$$eval(sel.switch,x=>x.every(e=>!e.disabled)),'simulated response re-enables browser controls '+i)
     }
     const calls=await page.evaluate(()=>window.mockBrowserChanges)
     ok(calls.length===2&&calls[0].recordHistory&&calls[0].askDownloadLocation&&calls[1].recordHistory&&!calls[1].askDownloadLocation&&calls[1].expectedRevision===2&&!await dirty(),'simulated immediate changes remain distinct from draft',calls)
    }
   }catch(e){errors.push([scope,e.stack]);console.log(scope,e.message)}
  }
 }
 observations.disallowed=await page.evaluate(()=>window.disallowed)
 const summary={checks:actions.length,failed:errors.length,focus:focus.length,errors:observations.errors.length,requests:observations.requests.length,disallowed:observations.disallowed.length}
 fs.writeFileSync(path.join(outdir,'settings-interactions.json'),JSON.stringify({summary,observations,actions,focus,errors,images},null,2))
 console.log(JSON.stringify(summary),JSON.stringify(errors.slice(0,12)),JSON.stringify(observations.errors.slice(0,4)),JSON.stringify(observations.disallowed))
 if(summary.failed||summary.errors||summary.requests||summary.disallowed)process.exitCode=1
}
withBrowser(b=>run(b,process.argv[2]||'after')).catch(e=>{console.error(e);process.exitCode=1})

