'use strict'
// Copy this script into the root of an isolated source tree alongside scripts/ and src/.
// Run "node offline-ui.cjs unique-label". Chromium is offline and all IPC and clipboard data are synthetic.
const fs=require('node:fs'), os=require('node:os'), path=require('node:path'), assert=require('node:assert/strict')
const {profileEnvironment}=require('./scripts/session-restart-loopback-required.cjs')
const label=process.argv[2]||'check'
assert(/^[a-z0-9-]+$/.test(label))
const dir=path.join(__dirname,'offline-ui-'+label)
fs.mkdirSync(dir)
const result={stage:'bundle',checks:[],errors:[],warnings:[],requests:[],screens:[],releaseClaim:false}
const pause=ms=>new Promise(done=>setTimeout(done,ms))
const modal='[data-offline-history]',one='[data-session-id="one"] .session-card-open',two='[data-session-id="two"] .session-card-open'
const draft='[data-offline-draft]',summary=draft+' summary',copy='[data-offline-copy]',settings='[data-offline-settings]',retry='[data-offline-retry]',review='[data-offline-review]'
const status='.sidebar-empty[role=status]',alert='.offline-history-alert'
const fixture=String.raw`
import {createRoot} from 'react-dom/client'
import {flushSync} from 'react-dom'
import {useState} from 'react'
import './src/renderer/src/design-system/design-tokens.css'
import './src/renderer/src/styles.css'
import './src/renderer/src/components/codex-desktop-shell.css'
import {useStore} from './src/renderer/src/store'
import Sidebar from './src/renderer/src/components/Sidebar'
import {useFocusTrap} from './src/renderer/src/hooks/use-focus-trap'
import {useProviderRecoverySettings} from './src/renderer/src/components/settings/useProviderRecoverySettings'

const noop=()=>{}, empty=async()=>[], base=useStore.getState()
const savedDraft={...base.welcomeDraft, providerId:'existing-default', text:'keep this note'}
const entry=(id)=>({
  id, sdkSessionId:'sdk-'+id, title:id==='one'?'费用表 · 核对修订':'Other task', updatedAt:1, createdAt:1, status:'idle',
  cwd:'/fixture',engine:'openai',taskStrategy:'execute',permissionMode:'acceptEdits',
  model:'offline',providerId:'original:A',businessLineId:'assistant',costUsd:0,contextTokens:0,
  usage:{input:0,output:0,cacheRead:0,cacheCreation:0}
})
function Editor() {
  const providers=useStore(s=>s.providers)
  const {editing,closeEditor}=useProviderRecoverySettings(providers)
  return <button data-editor={editing?.id||''} onClick={()=>closeEditor({reason:'saved',provider:{...editing,ready:true}})}>Done</button>
}
function Shell({language,narrow}) {
  const show=useStore(s=>s.showSettings)
  const [drawer,setDrawer]=useState(null)
  const dismiss=()=>{window.sim.drawerClose++}
  useFocusTrap(drawer,narrow,dismiss)
  return <div className="caogen-desktop-shell">
    <div ref={setDrawer} className={narrow?'desktop-sidebar-drawer':'desktop-sidebar-docked'}>
      <Sidebar experienceMode="assistant" language={language} onExperienceModeChange={noop} onDrawerClose={narrow?dismiss:undefined} />
    </div>
    {show&&<Editor/>}
  </div>
}
const root=createRoot(document.getElementById('root'))
let count=0
window.setup=(options={})=>{
  const {language='zh',theme='light',narrow=false,search=false}=options, zh=language==='zh'
  const history=[entry('one'),entry('two')]
  const providers=[
    {id:'another',name:'Unrelated',ready:true,models:['other']},
    {id:history[0].providerId,name:'工作连接',ready:false,models:['offline']}
  ]
  document.documentElement.lang=language
  document.documentElement.dataset.theme=theme
  document.documentElement.dataset.density=narrow?'compact':'normal'
  const sim=window.sim={
    ...options,history,providers,reads:[],created:[],sent:0,copies:[],drawerClose:0,
    request:zh?'请校对三月费用表，列出需要核对的项目。':'Review the March expense report.',
    draft:zh?'请保留原件，逐条核对以下两项。\n  1. 差旅费用\n  2. 标题 <b data-example>保持原样</b>  \n':'  Keep the original <b data-example>layout</b>.\nCheck the travel costs.  \n',
    reply:zh?'有两笔差旅费用缺少发票。':'Two travel expenses need receipts.',
    release:noop
  }
  const held=new Promise(done=>{sim.release=done})
  const blocked=async()=>{sim.sent++;throw Error('Write attempted')}
  window.agentDesk={
    onTaskActivityChanged:()=>noop,
    listTaskActivity:async()=>({items:[],unreadCount:0}),
    listSessions:async()=>sim.live||[],
    setBrowserContextVisible:empty,listPendingPermissions:empty,getTranscript:empty,
    listHistory:async()=>sim.history,listProjects:empty,listProjectWorkspaces:empty,listTaskSnapshots:empty,
    listModelAttemptReconciliations:empty,listProjectWorkItems:empty,listSupervisorRuns:empty,
    sendMessage:blocked, sendPrompt:blocked, updateProvider:blocked, resolveModelAttempt:blocked,
    createSession:async opts=>{
      sim.created.push(opts.resumeSdkSessionId)
      if(!sim.fixed) throw Error('Connection unavailable')
      return {...entry('resumed'),sdkSessionId:opts.resumeSdkSessionId}
    },
    listProviders:async()=>{
      sim.refresh=(sim.refresh??0)+1
      if(sim.holdProvider)await held
      if(sim.providerError)throw Error('Provider refresh failed')
      return sim.providers
    },
    readOfflineHistory:async id=>{
      sim.reads.push(id)
      const h=history.find(h=>h.id===id)
      if(sim.hold===id){await held;sim.completedRead=id}
      if(sim.deny) return null
      if(sim.reject) throw Error('Unavailable')
      const messages=[
        {role:'user',text:id==='one'?sim.request:'Other question',revisionDraft:sim.draft},
        {role:'assistant',text:sim.reply}
      ]
      if(sim.long)for(let i=0;i<22;i++)messages.push({role:'assistant',text:(i+1)+'  report/'+ 'abc'.repeat(65)})
      return {
        sessionId:id, sdkSessionId:h.sdkSessionId, providerId:h.providerId, pendingReview:sim.pending!==false,
        title:sim.long?'Quarterly reconciliation '+ 'repository'.repeat(36):h.title,
        providerName:zh?'工作连接':'Work account',truncated:!!sim.long,messages,...sim.patch
      }
    }
  }
  if(sim.legacy)delete window.agentDesk.readOfflineHistory
  Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async text=>{
    const original=sim.draft
    if(sim.holdCopy){sim.copyWaiting=true;await held}
    if(sim.noClipboard)throw Error('Copy refused')
    sim.copies.push({text,original})
  }}})
  flushSync(()=>{
    useStore.setState({
      ...base,history,providers:[],activeId:null,sessions:{},order:[],showNewSession:true,welcomeDraft:savedDraft,
      settings:{...base.settings,language,layout:{...base.settings.layout,sidebarCollapsed:false}},
      sidebarQuery:search?'March':'',
      transcriptSearchResults:search?[{sdkSessionId:history[0].sdkSessionId,cwd:'/fixture',title:'Search hit',hits:[{snippet:'March expenses'}]}]:[]
    },true)
    root.render(<Shell key={++count} language={language} narrow={narrow} />)
  })
}
window.setStore=patch=>flushSync(()=>useStore.setState(patch))
window.inspect=()=>{
  const s=useStore.getState(),d=window.sim
  return {reads:d.reads,created:d.created,sent:d.sent,copied:d.copies.length,exactCopy:d.copies.length?d.copies.every(c=>c.text===c.original):null,
    drawerClose:d.drawerClose,activeId:s.activeId,sessions:s.order,review:s.showTaskRecovery,
    showSettings:s.showSettings,settingsTab:s.settingsTab,context:s.settingsContext,
    retained:s.welcomeDraft===savedDraft,refresh:d.refresh||0}
}
`
async function run() {
  const root=__dirname
  const build=await require('esbuild').build({absWorkingDir:root,bundle:true,write:false,jsx:'automatic',
    platform:'browser',outfile:'fixture.js',stdin:{resolveDir:root,loader:'tsx',contents:fixture},
    define:{'process.env.NODE_ENV':'"development"','import.meta.env':'{}'},
    loader:{'.png':'dataurl','.svg':'dataurl','.webp':'dataurl','.jpg':'dataurl','.woff2':'dataurl','.ttf':'dataurl','.gif':'dataurl'}})
  const profile=fs.mkdtempSync(path.join(os.tmpdir(),'eg-offline-ui-'))
  const env=profileEnvironment(profile,1)
  const executablePath=process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe'
  const browser=await require('puppeteer-core').launch({headless:true,executablePath,userDataDir:path.join(profile,'browser'),env,
    args:['--disable-background-networking','--disable-component-update','--disable-default-apps','--disable-sync','--no-first-run','--host-resolver-rules=MAP * ~NOTFOUND']})
  try {
    result.browser=await browser.version()
    const p=await browser.newPage()
    await p.setOfflineMode(true)
    await p.setRequestInterception(true)
    p.on('request',request=>{
      if (/^(data:|about:|blob:)/.test(request.url())) return request.continue().catch(()=>{})
      result.requests.push(request.resourceType())
      request.abort().catch(()=>{})
    })
    p.setDefaultTimeout(4000)
    p.on('pageerror',e=>{result.errors.push(e.name);console.error(e.name,e.message?.slice(0,150))})
    p.on('console',e=>{if (['warn','warning','error'].includes(e.type())){result.warnings.push(e.type());console.log(e.type(),e.text().slice(0,220))}})
    await p.setContent('<!DOCTYPE html><html><meta charset=utf-8><body><div id=root></div></body></html>')
    await p.evaluate(()=>{
      for (const name of ['localStorage','sessionStorage']) Object.defineProperty(window,name,{value:{getItem:()=>null,setItem:()=>{},removeItem:()=>{},clear:()=>{}}})
    })
    await p.addStyleTag({content:build.outputFiles.find(f=>f.path.endsWith('.css')).text})
    await p.addScriptTag({content:build.outputFiles.find(f=>f.path.endsWith('.js')).text})
    const wait=selector=>p.waitForSelector(selector,{visible:true})
    const absent=async selector=>assert.equal(await p.$(selector),null,'Unexpected '+selector)
    const text=selector=>p.$eval(selector,el=>el.textContent)
    const state=()=>p.evaluate(()=>window.inspect())
    const setup=async (cfg={})=>{
      await p.setViewport(cfg.narrow?{width:360,height:520}:{width:1200,height:768})
      await p.evaluate(options=>window.setup(options),cfg)
      await wait(cfg.search?'.search-hit-card':one)
    }
    const open=async (cfg={})=>{
      await setup(cfg)
      await p.click(cfg.search?'.search-hit-card':one)
      await wait(modal)
      await pause(200)
    }
    const checked=async (name,fn)=>{
      result.stage=name
      await fn()
      const s=await state()
      assert.equal(s.sent,0,'No send or mutation')
      assert.equal(s.retained,true,'Existing composer state was replaced')
      const {created:resumeAttempts,...observed}=s
      result.checks.push({name,passed:true,resumeAttempts,...observed})
      console.log('PASS',name)
    }
    const focusMatches=selector=>p.evaluate(q=>document.activeElement.matches(q),selector)
    const shot=async name=>{
      await pause(200)
      const geometry=await p.evaluate(()=>{
        const el=document.querySelector('.eg-dialog'),box=el.getBoundingClientRect()
        const blocks=['.eg-dialog','.eg-dialog__head','.eg-dialog__body','.eg-dialog__foot','.offline-history-record'].map(selector=>{
          const el=document.querySelector(selector)
          return {selector,width:el.clientWidth,over:el.scrollWidth-el.clientWidth}
        })
        const actions=[...document.querySelectorAll('.eg-dialog__foot button,.eg-dialog__head button')].map(btn=>{
          const r=btn.getBoundingClientRect()
          return {label:btn.textContent||btn.getAttribute('aria-label'),width:r.width,height:r.height,
            hit:btn.contains(document.elementFromPoint((r.left+r.right)/2,(r.top+r.bottom)/2)),
            inside:r.left>=0&&r.right<=innerWidth&&r.top>=0&&r.bottom<=innerHeight}
        })
        return {width:innerWidth,height:innerHeight,dialogWidth:box.width,dialogHeight:box.height,
          scrollable:document.querySelector('.offline-history-record').scrollHeight>document.querySelector('.offline-history-record').clientHeight,
          blocks,actions}
      })
      result.screens.push({name,...geometry})
      await p.screenshot({path:path.join(dir,name+'.png')})
      assert(geometry.blocks.every(b=>b.over<=1),JSON.stringify(geometry.blocks))
      assert(geometry.actions.every(a=>a.hit&&a.inside),JSON.stringify(geometry.actions))
      return geometry
    }
    await checked('zh-read-only-messages-and-frozen-draft',async()=>{
      await open()
      const s=await state()
      assert.deepEqual(s.reads,['one'])
      assert.deepEqual(s.created,['sdk-one'])
      assert.deepEqual(s.sessions,[])
      assert.equal(s.activeId,null)
      assert.equal(s.copied,0)
      assert.equal(await p.$$eval('[data-offline-message]',a=>a.length),2)
      assert(await p.evaluate(()=>document.querySelector('[data-offline-message="user"]>p').textContent===sim.request&&document.querySelector('[data-offline-message="assistant"]>p').textContent===sim.reply))
      assert.match(await text('.offline-history-note'),/费用待核对.+不会自动重发/)
      await absent(modal+' :is(textarea,input,form,[contenteditable=true],[type=submit],[data-example])')
      assert.equal(await p.$eval(draft,d=>d.open),false)
      assert(await focusMatches('.eg-dialog__close'))
      await shot('desktop-closed')
      await p.keyboard.press('Tab')
      assert(await focusMatches('.offline-history-record'))
      await p.keyboard.press('Tab')
      assert(await focusMatches(summary))
      await p.keyboard.press('Enter')
      await wait(draft+'[open]')
      await p.keyboard.press('Tab')
      assert(await focusMatches(copy))
      await p.keyboard.press('Space')
      await p.waitForFunction(()=>sim.copies.length===1)
      assert.equal((await state()).exactCopy,true)
      assert.match(await text(draft+' [role=status]'),/已复制/)
      await shot('desktop-open')
      await p.keyboard.press('Escape')
      await absent(modal)
      assert(await focusMatches(one))
    })
    await checked('en-narrow-drawer-keyboard-scroll-copy-denied',async()=>{
      await open({narrow:true,language:'en',theme:'dark',long:true,noClipboard:true})
      assert.match(await text('.offline-history-hint'),/Only recent/)
      assert.match(await text('.offline-history-note'),/charges need review/)
      assert((await shot('narrow')).scrollable)
      await p.keyboard.down('Shift')
      await p.keyboard.press('Tab')
      await p.keyboard.up('Shift')
      assert(await focusMatches(settings))
      await p.keyboard.press('Tab')
      assert(await focusMatches('.eg-dialog__close'))
      await p.keyboard.press('Tab')
      await p.keyboard.press('PageDown')
      await p.waitForFunction(()=>document.querySelector('.offline-history-record').scrollTop>10)
      await p.keyboard.press('Home')
      await p.waitForFunction(()=>document.querySelector('.offline-history-record').scrollTop===0)
      await p.keyboard.press('Tab')
      assert(await focusMatches(summary))
      await p.keyboard.press('Space')
      await wait(draft+'[open]')
      await p.click(copy)
      await p.waitForFunction(()=>document.querySelector('[data-offline-draft] [role=status]').textContent.includes('manually'))
      assert(await p.$eval('[data-offline-draft] [role=status]',el=>el.getBoundingClientRect().bottom<=el.closest('.offline-history-record').getBoundingClientRect().bottom+1))
      await p.click(retry)
      await wait(alert)
      assert.match(await text(alert),/No message was sent/)
      await shot('narrow-retry')
      await p.keyboard.press('Escape')
      await absent(modal)
      assert.equal((await state()).drawerClose,0)
      assert(await focusMatches(one))
    })

    await checked('search-result-fallback-hides-inapplicable-review',async()=>{
      await open({search:true,pending:false})
      assert.deepEqual((await state()).reads,['one'])
      await absent(review)
      await absent('.offline-history-note p')
      await absent('.offline-history-hint')
      await p.keyboard.press('Escape')
      assert(await focusMatches('.search-hit-card'))
    })
    await checked('pending-review-opens-recovery-no-decisions',async()=>{
      await open({narrow:true})
      await p.click(review)
      await p.waitForFunction(()=>window.inspect().review)
      await absent(modal)
      const s=await state()
      assert.equal(s.drawerClose,1)
      assert.equal(s.showSettings,false)
      assert.equal(s.activeId,null)
    })
    await checked('edit-exact-original-id-never-default',async()=>{
      await open()
      await p.click(settings)
      await wait('[data-editor="original:A"]')
      await absent(modal)
      const s=await state()
      assert.equal(s.refresh,1)
      assert.equal(s.settingsTab,'providers')
      assert.equal(s.context,'offline-history:original:A')
      await p.click('[data-editor]')
      await p.waitForFunction(()=>document.querySelector('[data-editor]').dataset.editor==='')
      assert.equal((await state()).retained,true)
    })
    for(const kind of ['missing','ambiguous','error']){
      await checked('provider-'+kind+'-keeps-read-only',async()=>{
        await open()
        await p.evaluate(kind=>{
          if(kind==='missing')sim.providers.pop()
          if(kind==='ambiguous')sim.providers.push({...sim.providers[1]})
          if(kind==='error')sim.providerError=true
        },kind)
        await p.click(settings)
        await wait(alert)
        assert.match(await text(alert),kind==='error'?/暂时无法读取连接设置/:/找不到原连接/)
        await wait(modal)
        await absent('[data-editor]')
        assert.equal((await state()).showSettings,false)
        await p.keyboard.press('Escape')
        await absent(modal)
      })
    }
    await checked('settings-cancel-delayed-lookup',async()=>{
      await open({holdProvider:true})
      await p.click(settings)
      await p.waitForFunction(()=>sim.refresh===1&&document.querySelector('[data-offline-settings]').disabled)
      await p.keyboard.press('Escape')
      await p.evaluate(()=>sim.release())
      await pause(100)
      await absent(modal)
      await absent('[data-editor]')
      assert.equal((await state()).showSettings,false)
    })
    await checked('retry-once-after-repair',async()=>{
      await open()
      await p.evaluate(()=>{sim.fixed=true})
      await p.click(retry)
      await p.waitForFunction(()=>window.inspect().activeId==='resumed')
      await absent(modal)
      const s=await state()
      assert.deepEqual(s.created,['sdk-one','sdk-one'])
      assert.deepEqual(s.reads,['one'])
      assert.deepEqual(s.sessions,['resumed'])
    })
    await checked('retry-changed-draft-refolds',async()=>{
      await open()
      await p.click(summary)
      await p.click(copy)
      await p.waitForFunction(()=>sim.copies.length===1)
      await p.evaluate(()=>{sim.draft='Changed text'})
      await p.click(retry)
      await wait(alert)
      assert.equal(await p.$eval(draft,d=>d.open),false)
      assert.equal(await text('[data-offline-draft-text]'),'Changed text')
      assert.equal(await text(draft+' [role=status]'),'')
    })
    await checked('one-pending-read-for-duplicate-clicks',async()=>{
      await setup({hold:'one'})
      await p.click(one)
      await p.waitForFunction(()=>sim.reads.length===1)
      await p.click(one)
      await p.evaluate(()=>sim.release())
      await wait(modal)
      const s=await state()
      assert.deepEqual(s.created,['sdk-one'])
      assert.deepEqual(s.reads,['one'])
    })
    await checked('late-first-read-loses-to-second-selection',async()=>{
      await setup({hold:'one'})
      await p.click(one)
      await p.waitForFunction(()=>sim.reads.length===1)
      await p.click(two)
      await wait('[data-offline-history="two"]')
      await p.evaluate(()=>sim.release())
      await pause(90)
      await absent('[data-offline-history="one"]')
      assert.equal(await text('[data-offline-message="user"]>p'),'Other question')
      assert.deepEqual((await state()).reads,['one','two'])
    })
    await checked('removed-record-does-not-reopen-spontaneously',async()=>{
      await open()
      await p.evaluate(()=>window.setStore({history:[]}))
      await absent(modal)
      await p.evaluate(()=>window.setStore({history:sim.history}))
      await wait(one)
      await absent(modal)
    })
    await checked('identity-changed-while-waiting',async()=>{
      await setup({hold:'one'})
      await p.click(one)
      await p.waitForFunction(()=>sim.reads.length===1)
      await p.evaluate(()=>{
        window.setStore({history:[{...sim.history[0],providerId:'another'}]})
        sim.release()
      })
      await wait(status)
      await absent(modal)
    })
    for(const [kind,cfg] of Object.entries({
      deny:{deny:true},unavailable:{reject:true},legacy:{legacy:true},
      id:{patch:{sessionId:'two'}},sdk:{patch:{sdkSessionId:'sdk-two'}},provider:{patch:{providerId:'another'}}
    })){
      await checked('no-record-'+kind,async()=>{
        await setup(cfg)
        await p.click(one)
        await wait(status)
        await absent(modal)
        const s=await state()
        assert.deepEqual(s.reads,cfg.legacy?[]:['one'])
        assert.equal(s.activeId,null)
        assert.deepEqual(s.sessions,[])
      })
    }
    await checked('no-text-message',async()=>{
      await open({patch:{messages:[{role:'user',text:' '}]}})
      assert.match(await text('.offline-history-message p'),/这条消息没有可显示的文字/)
      await absent(draft)
      await p.click('.eg-dialog__close')
      await absent(modal)
    })
    await checked('empty-projection',async()=>{
      await open({patch:{messages:[],title:''}})
      assert.match(await text('.offline-history-record'),/本机没有可显示的问答/)
      await absent(draft)
      assert.equal(await text('.offline-history-title'),'历史会话')
      await p.click('.eg-dialog__close')
      await absent(modal)
    })

    await checked('no-stale-copy-ack-after-refreshed-draft',async()=>{
      await open({holdCopy:true})
      await p.click(summary)
      await p.click(copy)
      await p.waitForFunction(()=>sim.copyWaiting===true)
      await p.evaluate(()=>{sim.draft='Second version'})
      await p.click(retry)
      await wait(alert)
      await p.evaluate(()=>sim.release())
      await p.waitForFunction(()=>sim.copies.length===1)
      await pause(80)
      assert.equal(await p.$eval(draft,d=>d.open),false)
      await p.click(summary)
      assert.equal(await text('[data-offline-draft-text]'),'Second version')
      assert.equal(await text(draft+' [role=status]'),'')
    })
    await checked('duplicate-sdk-invalidates-open-view',async()=>{
      await open()
      await p.evaluate(()=>window.setStore({history:sim.history.concat({...sim.history[0],id:'duplicate'})}))
      await absent(modal)
      await p.evaluate(()=>window.setStore({history:sim.history}))
      await absent(modal)
    })
    await checked('switched-session-before-projection',async()=>{
      await setup({hold:'one'})
      await p.click(one)
      await p.waitForFunction(()=>sim.reads.length===1)
      await p.evaluate(()=>{window.setStore({activeId:'newer-selection'});sim.release()})
      // After navigation the late reply must not post an unrelated failure
      // in the new task. Wait for the held IPC and the next React paints.
      await p.waitForFunction(()=>sim.completedRead==='one')
      await p.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))))
      await absent(status)
      await absent(modal)
      assert.equal((await state()).activeId,'newer-selection')
    })

    assert.deepEqual(result.requests,[])
    assert.deepEqual(result.warnings,[])
    assert.deepEqual(result.errors,[])
    result.stage='passed'
  } finally {await browser.close()}
}
run().catch(err=>{console.error('FAIL',result.stage,err);process.exitCode=1}).finally(()=>{
  result.at=new Date().toISOString()
  fs.writeFileSync(path.join(dir,'result.json'),JSON.stringify(result,null,2)+'\n')
})

