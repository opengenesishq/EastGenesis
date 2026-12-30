'use strict'
const pp=require('puppeteer-core'),{pathToFileURL}=require('node:url'),fs=require('node:fs'),p=require('node:path'),hash=require('node:crypto')
const [src,dst,inline]=process.argv.slice(2),wait=ms=>new Promise(ok=>setTimeout(ok,ms))
fs.mkdirSync(dst,{recursive:false})
const stat={scope:'Local standalone prototype and inline fragment only. No Electron product claims. widths refer to CSS viewports at scale 1.',hash:hash.createHash('sha256').update(fs.readFileSync(src)).digest('hex'),samples:[],actions:[],errors:[],outbound:0}
const save=()=>fs.writeFileSync(p.join(dst,'check.json'),JSON.stringify(stat,null,2)+'\n')
const ok=(label,yes)=>{stat.actions.push({label,pass:!!yes});if(!yes)console.log('Failed',label)}
async function main(){
const browser=await pp.launch({executablePath:process.env.EG_CHROME||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,args:['--disable-background-networking','--no-first-run','--host-resolver-rules=MAP * ~NOTFOUND']})
try{
 const tab=await browser.newPage()
 stat.browser=await browser.version()
 tab.setDefaultTimeout(5800)
 tab.on('pageerror',e=>stat.errors.push(String(e)))
 await tab.setRequestInterception(true)
 tab.on('request',r=>{if(/^(?:file:|data:|about:)/.test(r.url()))r.continue().catch(()=>{});else{stat.outbound++;r.abort().catch(()=>{})}})
 const size=async(w,h)=>{await tab.setViewport({width:w,height:h,deviceScaleFactor:1});await wait(120)}
 const click=async s=>{await tab.click(s);await wait(55)}
 const key=async(k,m)=>{if(m)await tab.keyboard.down(m);await tab.keyboard.press(k);if(m)await tab.keyboard.up(m);await wait(60)}
 const el=async s=>tab.$(s).then(Boolean)
 const read=async s=>tab.$eval(s,n=>n.innerText)
 const draft=async()=>tab.$eval('textarea',n=>n.value)
 const focus=async()=>tab.evaluate(()=>document.activeElement.dataset.do||document.activeElement.tagName)
 const type=async text=>{await tab.focus('textarea');await tab.keyboard.sendCharacter(text);await wait(70)}
 const load=async()=>{await tab.goto(pathToFileURL(p.resolve(src)).href,{waitUntil:'load'});await tab.waitForSelector('.ep-list button');await wait(100)}
 const view=async(snap,important,photo=false)=>{
   await tab.mouse.move(1,1);await wait(80)
   const data=await tab.evaluate(keys=>{
     const $=q=>document.querySelector(q),round=n=>Math.round(n*10)/10
     const frame=$('.ep-frame'),form=$('.ep-compose'),rail=$('.ep-aside')
     const geo=(selector)=>{
       const b=$(selector)
       if(!b)return null
       const r=b.getBoundingClientRect(),top=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)
       const hit=!!top&&b.contains(top),visible=r.top>=-.2&&r.left>=-.2&&r.bottom<=innerHeight+.2&&r.right<=innerWidth+.2&&r.width>0&&r.height>0
       return {box:[r.x,r.y,r.width,r.height].map(round),hit,visible}
     }
     const test=Object.fromEntries(keys.map(s=>[s,geo(s)]))
     const overflow=Math.max(...[document.documentElement,frame,form,$('.ep-tools'),$('.ep-stage'),$('.ep-stream'),$('.ep-transcript'),...document.querySelectorAll('.ep-panel,.ep-decision')].map(x=>x.scrollWidth-x.clientWidth))
     const fits=Object.values(test).every(r=>r&&r.hit&&r.visible)
     const controls=[...document.querySelectorAll('.ep-tools button')].map(b=>b.getBoundingClientRect())
     const noOverlap=controls.slice(1).every((r,i)=>r.left>=controls[i].right-.5)
     return {view:[innerWidth,innerHeight],theme:getComputedStyle(frame).backgroundColor,overflow,rail:round(rail.getBoundingClientRect().width),text:geo('textarea'),test,noOverlap,pass:fits&&overflow<=1&&noOverlap}
   },important)
   stat.samples.push({name:snap,...data})
   if(!data.pass)console.log('layout',snap,data.view,data.overflow,Object.entries(data.test).filter(([k,v])=>!v?.hit||!v.visible))
   if(photo)await tab.screenshot({path:p.join(dst,snap+'.png')})
 }
 const target=['textarea','.ep-go','.ep-folder','.ep-model','[data-do=more]']
 const pending=[...target,'[data-do=diff]','[data-do=allow]','[data-do=reject]']
 for(const theme of ['light','dark']){
  await tab.emulateMediaFeatures([{name:'prefers-color-scheme',value:theme}])
  await size(1320,860);await load()
  for (const [w,h] of [[1320,860],[1024,720],[800,600],[600,520],[360,520],[320,480]]){
   await size(w,h); const name=theme+'-'+w+'-',photo=[1320,600,360,320].includes(w)
   const recent=async id=>{if(w<780)await click('[data-do=show]');await click('.ep-list [data-id="'+id+'"]')}
   const home=()=>click((w<780?'.ep-head':'.ep-aside')+' [data-do="new"]')
   await view(name+'home',target,photo)
   await recent('r0');await view(name+'pending',pending,photo)
   await click('[data-do=diff]');await view(name+'diff',['.ep-overlay [data-do=back]','.ep-overlay .ep-neutral'],[1320,360].includes(w))
   await key('Escape')
   ok(name+'return',(await focus())==='diff'&&await el('.ep-decision'))
   await home();await recent('r1');await view(name+'response',target,[1320,360].includes(w));await home()
   await click('[data-do="more"]');await click('.ep-overlay [data-do="files"]')
   await view(name+'file-picker',['.ep-overlay:last-child [data-do=attach]','.ep-overlay:last-child [data-do=back]'])
   await key('Escape');ok(name+'close-top',await tab.$$eval('.ep-overlay',els=>els.length===1)&&await focus()==='files')
   await key('Escape');ok(name+'return-more',await focus()==='more')
  }
 }
 await size(1320,860);await tab.emulateMediaFeatures([{name:'prefers-color-scheme',value:'light'}]);await load()
 await type('写一段读书会通知，仅返回文字。');await view('draft-1320',target,true)
 await click('[data-do=fold]');await size(360,520)
 await click('[data-do=show]');await click('[data-do=settings]')
 await tab.select('.ep-panel select','dark');await key('Escape')
 ok('nav with settings returns to drawer',await focus()==='settings'&&await tab.$eval('#eg-workpad',n=>n.dataset.drawer==='open'&&n.dataset.scheme==='dark'))
 await key('Escape');await size(1320,860)
 ok('collapse preference after resize',await tab.$eval('aside',e=>e.hidden)&&await draft()==='写一段读书会通知，仅返回文字。')
 await click('[data-do=show]');await click('[data-do=settings]');await tab.select('.ep-panel select','light');await key('Escape')
 await click('[data-do=model]');await click('.ep-panel [data-do=choose]:last-child')
 ok('model choice',await read('.ep-model')==='固定模型')
 await click('[data-do=place]');await click('.ep-panel [data-do=choose]:last-child')
 ok('project choice',await read('.ep-folder')==='不关联项目')
 await click('[data-do=more]');await click('.ep-overlay [data-do=files]');await click('.ep-panel [data-index="1"]')
 ok('attachment preview',await el('[data-do=remove]'))
 await click('[data-do=remove]');ok('remove',!await el('[data-do=remove]'))
 await click('[data-do=search]');await tab.type('.ep-panel input','首页');await key('Enter')
 ok('search opens session',await el('.ep-decision'))
 await click('[data-do=diff]');await key('Tab');ok('dialog forward',await tab.evaluate(()=>document.activeElement.innerText==='返回会话'))
 await key('Tab');ok('dialog wraps',await tab.evaluate(()=>document.activeElement.getAttribute('aria-label')==='关闭查看差异'))
 await key('Tab','Shift');ok('dialog reverse',await tab.evaluate(()=>document.activeElement.innerText==='返回会话'))
 await key('Enter');await click('[data-do=reject]')
 ok('reject once',!await el('.ep-decision')&&(await read('.ep-transcript')).includes('已拒绝'))
 await click('.ep-aside [data-do=new]');ok('restore unsent draft',await draft()==='写一段读书会通知，仅返回文字。')
 await key('Enter','Shift');ok('multiline', (await draft()).includes('\n')&&!await el('.ep-msg'))
 await tab.$eval('textarea',e=>e.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,isComposing:true})))
 ok('no send during synthetic composition',!await el('.ep-msg'))
 await key('Enter');ok('running',await el('[data-do=send][data-stop=true]'))
 await click('[data-do=send]');ok('stop', (await read('.ep-transcript')).includes('已停止'))
 await click('.ep-aside [data-do=new]');await type('简化首页提示');await key('Enter')
 await tab.waitForSelector('.ep-decision');await click('[data-do=trace]');ok('process',await el('.ep-log'))
 await click('[data-do=allow]');ok('allow once',!await el('.ep-decision')&&(await read('.ep-transcript')).includes('仅演示'))
 await click('.ep-aside [data-do=new]');await type('写一段读书会通知，仅返回文字。');await click('.ep-go');await tab.waitForFunction(()=>document.querySelector('.ep-transcript').innerText.includes('欢迎参加'))
 ok('short task with no approval',!await el('.ep-decision'))
 await view('response-demo',target,true)
 await size(320,480);await type('这是一段较长的草稿'.repeat(46));await view('long-input',target,true)
 for(const w of [360,320]){
   await tab.setViewport({width:w,height:w===320?480:520,hasTouch:true,deviceScaleFactor:1});await load()
   await view('touch-'+w+'-empty',target,true)
   await click('[data-do=show]');await click('.ep-list [data-id=r0]');await view('touch-'+w+'-pending',pending,true)
 }
 await size(1024,760);await load()
 if(inline){
   const raw=fs.readFileSync(inline,'utf8')
   stat.inlineHash=hash.createHash('sha256').update(raw).digest('hex')
   await tab.goto('about:blank')
   await tab.setContent('<!doctype html><meta charset="utf-8"><style>body{margin:0}</style>'+raw,{waitUntil:'load'})
   await tab.waitForSelector('.ep-list button')
   await view('inline-1024',target,true);await click('.ep-list [data-id=r0]');await view('inline-1024-approval',pending,true)
   await size(736,710);await view('inline-736-approval',pending,true)
   await size(320,630);await view('inline-320-approval',pending,true)
   await click('.ep-head [data-do=new]');await view('inline-320',target,true)
   await type('草稿');await key('Enter');ok('inline send',await el('[data-do=send][data-stop=true]'))
 }
 stat.layoutsMet=stat.samples.filter(x=>x.pass).length;stat.interactionsMet=stat.actions.filter(x=>x.pass).length
 stat.pass=stat.layoutsMet===stat.samples.length&&stat.interactionsMet===stat.actions.length&&!stat.errors.length&&stat.outbound===0
 console.log('layout',stat.layoutsMet,stat.samples.length,'actions',stat.interactionsMet,stat.actions.length,'network',stat.outbound,'errors',stat.errors)
 if(!stat.pass)process.exitCode=1
}finally{save();await browser.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1})
