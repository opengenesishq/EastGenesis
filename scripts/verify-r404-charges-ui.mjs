// Real React controls and accessibility tree. No session, receipt, dialog,
// operating-system input or window is created by these in-page actions.
import { checkRenderer } from './fixtures/desktop-renderer.mjs'
const plugin = { name:'charge-store', setup(build) {
  build.onResolve({ filter:/^(?:\.\.\/)+store$/ },()=>({path:'store',namespace:'charges'}))
  build.onLoad({ filter:/.*/,namespace:'charges' },()=>({loader:'js',
    contents:'export const useStore={getState:()=>window.chargeStore}'}))
}}
await checkRenderer('pending-charge.jsx',async ({page,settle,check,report,shot})=>{
  report.scope='Isolated browser fixture. Simulated IPC, ledger, task windows and source restoration.'
  const buttons = '[data-pending-charge-links] button'
  const count = () => page.$$eval(buttons,els=>els.length)
  const state = () => page.evaluate(()=>window.caseData)
  const click = async (index=0) => {
    await page.$$eval(buttons,(els,i)=>els[i].click(),index)
    await settle()
  }
  for (const [zh,width] of [[true,320],[false,980]]) {
    await page.setViewport({width,height:740})
    const test = (value,label) => check(value,(zh?'zh ':'en ')+label)
    const mount = async mode => {
      await page.evaluate((mode,zh)=>window.mount(mode,zh),mode,zh)
      await settle()
    }
    for (const mode of ['forged','in-flight']) {
      await mount(mode)
      test((await state()).reads===0 && await count()===0,mode+' never fetches charge links')
    }
    await mount('switch')
    test(await count()===2,'Electron routing error exposes current and historical links')
    const rows=await page.$$eval(buttons,els=>els.map(el=>({text:el.innerText,clipped:el.scrollWidth>el.clientWidth+1})))
    test(rows[0].text.includes('active01')&&rows[1].text.includes('closed01')&&rows[1].text.includes(
      zh?'重开历史任务':'Reopen from history'),'history action clearly distinguished')
    test(!/sdk-|row-token|item-|\p{Bidi_Control}/u.test(JSON.stringify(rows)), 'internal keys and bidi controls hidden')
    test(!rows.some(row=>row.clipped)&&await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'no horizontal overflow')
    const handles = await page.$$(buttons)
    for (const [i,handle] of handles.entries()) {
      const ax = await page.accessibility.snapshot({root:handle,interestingOnly:false})
      test(ax.role==='button' && ax.name.includes(i?'closed01':'active01'),'accessible name '+i)
      await handle.dispose()
    }
    await shot('links-'+width)
    let data = await state()
    test(!data.creates.length&&!data.opens.length&&!data.ownReads,'render has no dispatch or approval side effects')
    await click()
    data=await state()
    test(data.opens.join()==='active01'&&!data.creates.length,'live task opens once')
    await mount('normal')
    await page.$$eval(buttons,els=>{els[1].click();els[1].click()})
    await settle()
    data=await state()
    test(data.creates.length===1 && data.creates[0].ui.activate===false && data.creates[0].options.resumeSdkSessionId==='sdk-closed01',
      'double click restores only the verified source and never activates it in the current window')
    test(data.opens.join()==='closed01','restored identity verified before opening')
    await mount('duplicate')
    test(await count()===1,'ambiguous SDK history omitted')
    await mount('swapped')
    test(await count()===1,'another project omitted')
    await mount('missing')
    test(await count()===0 && !!await page.$('[data-pending-charge-links] [role=alert]'),'missing source explained')
    for (const mode of ['resolved','changed-history','rebound']) {
      await mount(mode)
      await click(1)
      data=await state()
      test(data.opens.length===0 && data.creates.length===(mode==='rebound'?1:0) &&
        !!await page.$('[data-pending-charge-links] [role=alert]'),mode+' blocks stale navigation')
    }
    for (const key of ['sdkSessionId','workItemId','createdAt','workspaceId','goalId']) {
      await mount('normal')
      await page.evaluate(key=>{window.caseData.sessions[1][key]='different'},key)
      await click()
      data=await state()
      test(!data.creates.length&&!data.opens.length,key+' changed before click')
    }
    await mount('normal')
    await page.evaluate(()=>window.caseData.sessions.push(window.caseData.history[0]))
    await click(1)
    data=await state()
    test(!data.creates.length&&!data.opens.length,'history never silently becomes an open action')
    await mount('hold')
    await click(1)
    test(await page.$$eval(buttons,els=>els.every(el=>el.disabled)), 'busy state blocks duplicate actions')
    await page.evaluate(()=>window.unmount())
    await settle()
    await page.evaluate(()=>window.resume())
    await settle()
    data=await state()
    test(!data.creates.length&&!data.opens.length,'selection change cancels outstanding navigation')
    await mount('self')
    await click()
    data=await state()
    test(!data.opens.length && data.ownReads>=2 && !!await page.$('[data-own-pending] details[open]'),
      'own ledger expands in the task without opening a second window')
    test(await page.evaluate(()=>document.activeElement.tagName==='SUMMARY' &&
      document.body.innerText.includes('syn-1234') && !document.body.innerText.includes('not-visible-row-token')),
      'local review exposes request code and focus without exposing a receipt token')
    await shot('local-'+width)
    test(await page.$eval('.task-charge-row',node=>getComputedStyle(node).display==='grid' &&
      node.scrollWidth<=node.clientWidth+1),'standalone task view loads its own layout')
    await mount('late-self')
    test(!await page.$('[data-own-pending]'),'no local panel before a charge appears')
    await click()
    test(!!await page.$('[data-own-pending] details[open]'),'a new hold can be reviewed in the existing window')
    await mount('stale-self')
    await click()
    test(!await page.$('[data-own-pending]') && !!await page.$('.notice[role=status]'),'stale local budget hidden')
  }
},[plugin])
