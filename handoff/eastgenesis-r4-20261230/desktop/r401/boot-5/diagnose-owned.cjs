'use strict'
// Run only via exercise-live.py against an isolated matrix clone and a dedicated Chrome profile.
// Click only the Chromium pages created by this process. No global input, full-screen capture or live model.
const {createRequire} = require('node:module')
const {once} = require('node:events')
const {pathToFileURL} = require('node:url')
const {setTimeout:pause} = require('node:timers/promises')
const {createHash} = require('node:crypto')
const {createServer} = require('node:http')
const path = require('node:path')
const fs = require('node:fs')
const os = require('node:os')
const assert = require('node:assert/strict')
const root = process.cwd()
const entry = path.join(root,'scripts/desktop-checklist-loopback-required.cjs')
const local = createRequire(entry)
const {WindowsAssistBridge} = local('tsx/cjs/api').require('../src/main/desktop-assist/windows-bridge.ts',entry)
const {profileEnvironment,listen,withDesktop,element,click} = local('./session-restart-loopback-required.cjs')
const [directory,layout,focusMode] = process.argv.slice(2)
const withFocus=focusMode==='focused'
assert(['app','browser'].includes(layout))
const r = {stage:'initialize',layout,requests:0,changes:[],exits:[],focusLosses:0}
const wait = {timeout:15000,polling:90}
const server = createServer((req,res)=>{r.requests++;res.writeHead(403).end()})
async function test(){
  const port = await listen(server)
  const folder = fs.mkdtempSync(path.join(os.tmpdir(),'eg-drill-'))
  const raw = fs.readFileSync(path.join(require('node:path').resolve(__dirname, "../.."),'上手','双开关练习.html'))
  r.exercise = createHash('sha256').update(raw).digest('hex')
  const dest = path.join(folder,'exercise.html')
  fs.writeFileSync(dest,raw,{flag:'wx'})
  const url = pathToFileURL(dest).href
  const options = ['--no-default-browser-check','--disable-background-networking','--disable-component-update','--disable-sync',
    '--no-first-run','--disable-extensions','--disable-features=MediaRouter,OptimizationGuideModelDownloading,Translate,AutofillServerCommunication',
    '--host-resolver-rules=MAP * ~NOTFOUND','--proxy-server=http://127.0.0.1:1','--window-size=760,725','--window-position=55,120']
  if(layout==='app')options.push('--force-renderer-accessibility=complete','--app='+url)
  const chrome = await local('puppeteer-core').launch({
    channel:'chrome',headless:false,pipe:true,defaultViewport:null,userDataDir:path.join(folder,'browser'),
    env:profileEnvironment(path.join(folder,'isolated'),1),args:options
  })
  const bridge = new WindowsAssistBridge()
  try {
    r.stage='locate-exercise'
    const exercise = layout==='app' ? await (await chrome.waitForTarget(t=>t.url()===url,{timeout:15000})).page() : (await chrome.pages())[0]
    if(layout==='browser')await exercise.goto(url,{waitUntil:'load'})
    await exercise.waitForSelector('#copy')
    assert.equal(exercise.url(),url)
    await exercise.evaluate(()=>{window.blurCount=0;window.addEventListener('blur',()=>window.blurCount++)})
    const title = await exercise.title()
    assert.equal(title,'双开关练习 · EastGenesis')
    await pause(1000)
    const all = await bridge.list()
    const candidates = all.filter(w=>w.pid===chrome.process().pid && w.title.startsWith(title))
    assert.equal(candidates.length,1,'The owned exercise window must be unique')
    const target=candidates[0]
    assert.equal(all.filter(w=>w.title===target.title).length,1,'Ambiguous title')
    const labels=['Offline copy','Show grid']
    let scopes
    r.selections=[]
    const env=profileEnvironment(path.join(folder,'app'),port)
    env.EG_DESK_RENDER='1'
    env.EG_SILENT_TEST='1'
    r.stage='launch'
    if(withFocus)env.EG_DRILL_BUILD=root
    await withDesktop(env,r,async(browser,page,child)=>{
      await page.setViewport({width:1260,height:880,deviceScaleFactor:1})
      await page.evaluate(async()=>{
        const api = window.agentDesk
        if((await api.listProviders()).length||(await api.listSessions()).length)throw Error('Unexpected data in test profile')
        await api.updateSettings({language:'zh',guiAutomationEnabled:false})
      })
      await page.reload({waitUntil:'domcontentloaded'})
      await element(page,'.first-launch-onboarding-skip')
      await click(page,'.first-launch-onboarding-skip')
      await page.waitForFunction(()=>!document.querySelector('.first-launch-onboarding'),wait)
      await element(page,'[data-desktop-assist-open]:not(:disabled)')
      await click(page,'[data-desktop-assist-open]')
      const panel=async()=>{
        const n = await page.$('.da-command')
        assert(n)
        return n
      }
      async function begin(turn){
        if(withFocus){
          const notice=once(child,'message',{signal:AbortSignal.timeout(4000)})
          child.send('show-owned-preview')
          const [reply]=await notice
          assert.equal(reply,'preview-focused')
          r.ownerFocused=(r.ownerFocused||0)+1
        }
        let key
        for(let n=1;n<=3;n++){
        r.stage='select-'+turn
        await page.waitForFunction(name=>Array.from(document.querySelectorAll('[data-desktop-target] strong')).some(n=>n.textContent===name),wait,target.title)
        const keys=await page.evaluate(name=>Array.from(document.querySelectorAll('[data-desktop-target]')).filter(n=>n.querySelector('strong').textContent===name).map(n=>n.dataset.desktopTarget),target.title)
        assert.equal(keys.length,1)
        key=keys[0]
        r.stage='read-'+turn
        const started=performance.now()
        const before=true?null:await page.evaluate(()=>({focus:document.hasFocus(),hidden:document.hidden,pending:!!document.querySelector('.da-footer-status[role=alert]')}))
        await click(page,'[data-desktop-target="'+key+'"]')
        await element(page,'[data-assist-mode=local],.da-footer-status[role=alert]')
        const ok=Boolean(await page.$('[data-assist-mode=local]'))
        
        const ms=Math.round(performance.now()-started)
        const after=await page.evaluate(()=>{
          const warning=document.querySelector('.da-footer-status[role=alert]')?.textContent||''
          const states=[
            ['browser-pending','浏览器尚未'],['unsupported','不支持安全'],['cancelled','已停止'],
            ['target','目标窗口已切换'],['changed','内容已变化'],['unavailable','暂时无法读取'],
            ['no-list','不在当前列表'],['busy','正在处理'],['no-auth','授权'],['sensitive','敏感'],
            ['no-control','控件'],['new-read','重新选择'],['permission','许可']
          ]
          return {focus:document.hasFocus(),hidden:document.hidden,
            code:!warning?'':states.find(pair=>warning.includes(pair[1]))?.[0]||'other'}
        })
        r.selections.push({turn,attempt:n,ok,ms,before,after})
        fs.writeFileSync(path.join(directory,'selections.json'),JSON.stringify(r.selections,null,2))
        if(true)return

        if(ok)break
        assert(n<3,'Unable to read owned browser target')
        await pause(1400)
        await click(page,'.da-line button')
        await page.waitForFunction(()=>!document.querySelector('.da-footer-status[role=alert]'),wait)
        }
        r.stage='local-'+turn
        await click(page,'[data-assist-mode=local]')
        await element(page,'[data-checklist-state=choose]')
        const options=await page.$$eval('[data-goal-ref]',nodes=>nodes.map(n=>({ref:n.dataset.goalRef,label:n.textContent})))
        const refs=labels.map(name=>options.find(o=>o.label.includes(name))?.ref)
        assert(refs.every(Boolean))
        for(const ref of refs)await click(page,'[data-goal-ref="'+ref+'"] input')
        assert.equal(await page.$$eval('[data-goal-ref] input:checked',list=>list.length),2)
        assert(!await page.$('[data-assist-start],[data-assist-model]'))
        if(turn===1){
          const view=await bridge.observe(target,false)
          const marks=labels.map(label=>view.controls.find(item=>item.label===label && item.actions.includes('toggle')))
          r.nativeCheckboxes=marks.filter(Boolean).length
          assert.equal(r.nativeCheckboxes,2)
          scopes=marks.map(item=>item.scope)
          assert.deepEqual(await bridge.checklistStates(target,scopes,view.version),['Off','On'])
          await click(page,'[data-checklist-enable]')
          await (await panel()).screenshot({path:path.join(directory,'choose.png')})
        }
        r.stage='prepare-'+turn
        await element(page,'[data-checklist-start]:not(:disabled)')
        r.stage='start-'+turn
        await click(page,'[data-checklist-start]')
        await element(page,'[data-checklist-state=watching]')
        r.stage='indicator-'+turn
        const hud = await (await browser.waitForTarget(t=>t.type()==='page'&&t.url().startsWith('data:')&&decodeURIComponent(t.url()).includes('id="step-progress"'),{timeout:6000})).page()
        await hud.waitForFunction(()=>document.querySelector('#step-progress')?.textContent.includes('0/2'),wait)
        return {key,refs,hud}
      }
      const first=await begin(1);r.stage='diagnosis-only';return
      const move=async(id,ref,mark,count)=>{
        r.stage='move-'+id+'-'+count
        assert.equal(exercise.url(),url)
        await exercise.click('#'+id)
        await page.waitForFunction((ref,mark)=>document.querySelector('[data-step-ref="'+ref+'"]')?.dataset.mark===mark,wait,ref,mark)
        const n = await page.$eval('.da-local progress',p=>p.value)
        assert.equal(n,count)
        assert(await exercise.$eval('output',(node,k)=>node.textContent.includes(k+' / 2'),count))
        r.changes.push({id,mark,count})
      }
      await move('copy',first.refs[0],'matched',1)
      await move('copy',first.refs[0],'reverted',0)
      await move('grid',first.refs[1],'matched',1)
      await move('copy',first.refs[0],'matched',2)
      await element(page,'[data-checklist-state=complete]')
      await (await panel()).screenshot({path:path.join(directory,'complete.png')})
      assert.deepEqual(await bridge.checklistStates(target,scopes),['On','Off'])
      assert(await page.evaluate(async key=>window.agentDesk.observeDesktopTarget(key).then(()=>false,()=>true),first.key))
      r.firstReleased=true
      r.stage='restart'
      await exercise.click('#reset')
      await click(page,'[data-checklist-reset]')
      const next=await begin(2)
      r.stage='stop'
      await next.hud.evaluate(()=>document.querySelector('#stop').click())
      await pause(1700)
      assert(await page.$('[data-checklist-state=watching]'))
      r.untrustedClickIgnored=true
      await click(next.hud,'#stop')
      await element(page,'[data-checklist-state=cancelled]')
      await (await panel()).screenshot({path:path.join(directory,'stopped.png')})
      assert(await page.evaluate(async key=>window.agentDesk.observeDesktopTarget(key).then(()=>false,()=>true),next.key))
      assert.equal(await page.evaluate(async()=> (await window.agentDesk.listSessions()).length),0)
      assert.deepEqual(await bridge.checklistStates(target,scopes),['Off','On'])
      r.secondReleased=true
      r.sessions=0
      r.focusLosses=await exercise.evaluate(()=>window.blurCount)
    },withFocus?path.join(require('node:path').resolve(__dirname, "../.."),'exercise-owner.cjs'):entry)
    assert.deepEqual(r.exits,[0])
    assert.equal(r.requests,0)
    r.stage='passed'
  } finally {bridge.close();await chrome.close()}
}
test().catch(err=>{r.error=err.message.slice(0,150);console.error(err);process.exitCode=1}).finally(()=>{
  server.closeAllConnections()
  server.close()
  delete r.windows
  fs.writeFileSync(path.join(directory,'result.json'),JSON.stringify(r,null,2)+'\n')
  console.log(JSON.stringify(r))
})

