// Real renderer and controls in offline Chromium. Simulated UIA, clock and model.
import { checkRenderer } from './fixtures/desktop-renderer.mjs'
const entry={name:'desktop-expiry',setup(build){
  build.onResolve({filter:/practice-frames\.js\?url&no-inline$/},()=>({path:'unused',namespace:'audio'}))
  build.onLoad({filter:/.*/,namespace:'audio'},()=>({contents:"export default 'about:blank'",loader:'js'}))
  build.onResolve({filter:/^(?:\.\.\/)+store$/},()=>({path:'fixture-store',namespace:'store'}))
  build.onLoad({filter:/.*/,namespace:'store'},()=>({contents:'export const useStore = pick => pick(window.testStore)',loader:'js'}))
}}
await checkRenderer('desktop-expiry.jsx',async ({page,settle,check,shot,report})=>{
  report.scope='Offline real renderer. All windows, timestamps and submission IPC are local fixtures.'
  const target='[data-desktop-target]',review='[data-assist-review]',start='[data-assist-start]'
  const refresh='[data-assist-refresh]', back='[data-assist-back]',expired='[data-assist-expired]'
  const input='[data-assist-instruction]',toggle='[data-assist-ref="1.1"]'
  const has=async s=>!!await page.$(s)
  const click=async s=>{await page.waitForSelector(s); await page.click(s); await settle()}
  const advance=async (ms,event)=>{await page.evaluate((ms,evt)=>window.advance(ms,evt),ms,event);await settle()}
  const open=async(lang='zh',theme='light',age=0)=>{
    await page.evaluate((l,t,a)=>{window.present(l,t);window.age=a},lang,theme,age)
    await settle()
    await click(target)
  }
  const prepare=async()=>{
    await click('[data-assist-restrict]')
    await click(toggle)
    await page.type(input,'keep my draft')
    await click(review)
  }
  const zero=()=>page.evaluate(()=>!window.submitted.length&&window.reads===1)
  const contained=()=>page.evaluate(()=>{
    const card=document.querySelector('[data-assist-expired]')
    const shell=document.querySelector('[role=dialog]')
    return !!card && shell.scrollWidth<=shell.clientWidth+1 && card.scrollWidth<=card.clientWidth+1 &&
      [...card.querySelectorAll('button')].every(el=>{
        const rect=el.getBoundingClientRect()
        return rect.width>0&&rect.left>=0&&rect.right<=innerWidth&&rect.bottom<=innerHeight&&rect.top>=0
      })
  })
  for(const [lang,theme,width,event] of [['en','dark',360,'focus'],['zh','light',1120,'visibilitychange'],
    ['zh','dark',360,'pageshow'],['en','light',1120,'focus']]){
    const name=lang+'-'+theme
    await page.setViewport({width,height:800})
    await open(lang,theme)
    await prepare()
    check(await has(start+':enabled'),name+' current preview ready')
    await advance(119900,event)
    check(await has(start+':enabled'),name+' just before deadline')
    await advance(100,event)
    check(await has(expired)&&!await has(review)&&!await has(start)&&!await has(toggle),name+' old consent and controls gone')
    check(await zero()&&await contained(),name+' no automatic refresh or submission and fits width')
    await shot(name+'-expired')
    await advance(-120000,'focus')
    check(await has(expired),name+' backwards correction does not revive')
    await page.evaluate(()=>{window.waitForUser=true})
    await page.$eval(refresh,el=>{el.click();el.click()})
    await settle()
    check(await page.evaluate(()=>window.reads===2&&!!window.resume)&&!await has(start),name+' one explicit refresh even on double click')
    await page.evaluate(()=>window.resume())
    await settle()
    check(await page.$eval(input,el=>el.value==='keep my draft')&&await has(review+':not(:checked)')&&await has(start+':disabled'),
      name+' keeps draft and clears consent')
    check(await has('[data-assist-restrict]:checked')&&!await has('[data-share-ref]:checked'),name+' no broader sharing on refresh')
    await click(review)
    check(await has(start+':disabled'),name+' no empty checked-controls grant')
    await click(toggle)
    check(await has(review+':not(:checked)'),name+' picking requires new approval')
    await click(review)
    await page.evaluate(()=>{window.slowSend=true})
    await page.$eval(start,el=>{el.click();el.click()})
    await settle()
    check(await page.evaluate(()=>window.submitted.length===1&&window.submitted[0].sharedRefs.join()==='1.1'&&
      window.submitted[0].instruction==='keep my draft'),name+' double activation sends one fresh scoped request to stub')
    await advance(120001,'focus')
    check(await has(refresh+':disabled')&&await has(start+':disabled')&&await has(review+':disabled:not(:checked)'),
      name+' no unverified retry during a pending send')
    await page.evaluate(()=>window.releaseSend())
    await settle()
    check(await has(expired)&&!await has(refresh)&&await has(back),name+' failed handoff requires fresh selection')
    await click(back)
    await page.evaluate(()=>{window.waitForUser=false})
    await click(target)
    check(await page.$eval(input,el=>el.value==='keep my draft')&&await has(review+':not(:checked)'),name+' no draft loss or old consent after reselect')
  }
  for(const lang of ['zh','en']){
    await page.setViewport({width:360,height:780})
    await open(lang,'light')
    await click('[data-assist-mode="local"]')
    await click('[data-goal-ref] input')
    await click('[data-checklist-start]')
    await advance(120000,'focus')
    check(await has('[data-review-step="assist"]')&&!await has(expired),lang+' active local practice uses its own deadline')
    await click('[data-review-step="assist"]')
    await click(review)
    check(await has(start+':enabled')&&!await has(refresh),lang+' one-control grant starts fresh')
    await advance(120000,'visibilitychange')
    check(await has(expired)&&!await has(refresh)&&!await has(review)&&!await has(start)&&await has(back)&&
      await zero()&&await contained(),lang+' expired step cannot turn into a multi-control refresh')
    await shot(lang+'-step')
    await click(back)
    await click(target)
    check(await page.$eval(input,el=>el.value==='')&&await has(review+':not(:checked)')&&await has('[data-assist-mode="guide"][aria-pressed="true"]'),
      lang+' selecting again clears one-step command')
  }
  await open()
  await prepare()
  await page.$eval(start,button=>{window.advance(120000);button.click()})
  await settle()
  check(await zero()&&await has(expired),'late click before timer runs has no IPC side effect')
  await page.evaluate(()=>{window.badRead=true})
  await click(refresh)
  check(await has(back)&&!await has(refresh)&&!await has(start),'failed refresh removes stale controls')
  await open()
  await prepare()
  await advance(-1,'pageshow')
  check(await has(expired)&&await zero(),'future capture rejected')
  await open('en','light',119900)
  await advance(150)
  await page.waitForSelector(expired,{timeout:1600})
  check(await zero(),'normal expiration without focus or input')
},[entry])
