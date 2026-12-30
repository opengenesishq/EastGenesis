'use strict'
// Exercise an actual compiled Windows panel against our own two-checkbox
// WinForms target. Only the independent fixture driver acts on that target.
const assert=require('node:assert/strict')
const {createServer}=require('node:http')
const {setTimeout:pause}=require('node:timers/promises')
const fs=require('node:fs')
const os=require('node:os')
const path=require('node:path')
const {desktop,profileEnvironment,listen,withDesktop,click,element}=require('./session-restart-loopback-required.cjs')
const {openFixture}=require('./desktop-assist-fixture.cjs')
const wait={timeout:16000,polling:90}
const audioTest=require('./desktop-practice-media.cjs')
const modes=[...audioTest.audioModes,'practice','hud','cancel','close','revoke','rename','stale','denied','compact','expiry','planner','planner-en']
async function scenario(mode,root) {
  const voice=audioTest.audioModes.includes(mode)
  const dir=path.join(root,mode)
  fs.mkdirSync(dir,{recursive:true})
  const {WindowsAssistBridge}=require('tsx/cjs/api').require('../src/main/desktop-assist/windows-bridge.ts',__filename)
  const r={mode,stage:'launch',exits:[],requests:0,changes:[]}
  const server=createServer((_req,res)=>{r.requests++;res.writeHead(403).end()})
  const port=await listen(server)
  let fixture,bridge
  const start=performance.now()
  try {
    fixture=await openFixture({checklist:true,audit:true})
    bridge=new WindowsAssistBridge()
    const target=(await bridge.list()).find(t=>t.pid===fixture.pid && t.title===fixture.title)
    assert(target)
    const view=await bridge.observe(target,false)
    const pick=label=>view.controls.find(c=>c.label===label)
    const a=pick('Offline copy'), b=pick('Show grid'),edit=pick('Project name'),button=pick('Save draft')
    assert(a&&b&&edit&&button)
    const scopes=[a.scope,b.scope]
    assert.deepEqual(await bridge.checklistStates(target,scopes,view.version),['Off','On'])
    for(const bad of [[],[a.scope,a.scope],[a.scope,edit.scope],[a.scope,button.scope],['fake']]){
      await assert.rejects(bridge.checklistStates(target,bad))
    }
    await assert.rejects(bridge.checklistStates(target,scopes,'incorrect'))
    r.nativeRejected=6
    const env=profileEnvironment(fs.mkdtempSync(path.join(os.tmpdir(),'eg-local-steps-')),port)
    env.EG_DESK_RENDER='1'
    env.EG_SILENT_TEST='1'
    await withDesktop(env,r,async(browser,page,child)=>{
      try{
        const compact=mode==='compact'||mode==='planner-en'
        await page.setViewport({width:compact?525:1260,height:compact?710:880,deviceScaleFactor:1})
        r.stage='open'
        await page.evaluate(async en=>{
          const api=window.agentDesk
          if((await api.listProviders()).length||(await api.listSessions()).length)throw Error('Isolation')
          await api.updateSettings({language:en?'en':'zh',guiAutomationEnabled:false})
        },compact)
        await page.reload({waitUntil:'domcontentloaded'})
        const skip='.first-launch-onboarding-skip'
        await element(page,skip)
        r.stage='onboarding'
        await click(page,skip)
        await page.waitForFunction(()=>!document.querySelector('.first-launch-onboarding'),wait)
        await element(page,'[data-desktop-assist-open]:not(:disabled)')
        r.stage='open-button'
        await click(page,'[data-desktop-assist-open]')
        r.stage='select'
        await page.waitForFunction(title=>Array.from(document.querySelectorAll('[data-desktop-target] strong')).some(n=>n.textContent===title),wait,fixture.title)
        const key=await page.evaluate(title=>Array.from(document.querySelectorAll('[data-desktop-target]')).find(n=>n.querySelector('strong').textContent===title)?.dataset.desktopTarget,fixture.title)
        assert(key)
        await click(page,'[data-desktop-target="'+key+'"]')
        await element(page,'[data-assist-mode=local]')
        r.stage='pick'
        await click(page,'[data-assist-mode=local]')
        await element(page,'[data-checklist-state=choose]')
        assert(!await page.$('[data-assist-model],[data-assist-start],[data-assist-review],[data-assist-instruction],[data-assist-follow]'))
        const options=await page.$$eval('[data-goal-ref]',list=>list.map(n=>({ref:n.dataset.goalRef,text:n.textContent})))
        assert.equal(options.length,2)
        const one=options.find(opt=>opt.text.includes('Offline copy')).ref
        const two=options.find(opt=>opt.text.includes('Show grid')).ref
        assert(!JSON.stringify(options).includes('PRIVATE'))
        const before=await page.$eval('.da-preview img',n=>n.src)
        assert(await page.$eval('[data-checklist-start]',n=>n.disabled))
        r.capability=await page.evaluate(()=>({
          localVoices:window.speechSynthesis?.getVoices()?.filter(v=>v.localService).map(v=>v.lang)??[],
          worklet:typeof AudioWorkletNode==='function',secure:isSecureContext
        }))
        if(mode==='planner'||mode==='planner-en'){
          await click(page,'[data-practice-plan] summary')
          const source='[data-practice-input]'
          const enter=async value=>{
            await page.$eval(source,(node,value)=>{
              const setter=Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set
              setter.call(node,value)
              node.dispatchEvent(new Event('input',{bubbles:true}))
            },value)
            await element(page,'[data-practice-apply]:not(:disabled)')
            await click(page,'[data-practice-apply]')
          }
          await enter(compact?'Turn on Offline copy and send':'打开第一项，发送给其他人')
          assert(await page.$('[data-practice-plan] [role=alert]'))
          assert.equal(await page.$$eval('[data-goal-ref] input:checked',n=>n.length),0)
          await enter(compact?'Turn on Offline copy, turn off Show grid':'打开第一项，关闭第二项')
          await element(page,'[data-practice-plan] [role=status]')
          assert.equal(await page.$$eval('[data-goal-ref] input:checked',n=>n.length),2)
          await enter(compact?'Turn on item 1, turn on item 1':'打开第一项，打开第一项')
          assert(await page.$('[data-practice-plan] [role=alert]'))
          assert.equal(await page.$$eval('[data-goal-ref] input:checked',n=>n.length),2)
          await click(page,'[data-practice-clear]')
          assert.deepEqual(fixture.received,['ready'])
          r.plan={noPartial:true,matched:2,unchanged:true}
        }else{
          await click(page,'[data-goal-ref="'+one+'"] input')
          await click(page,'[data-goal-ref="'+two+'"] input')
        }
        assert(await page.$eval('[data-checklist-start]',n=>n.disabled))
        await click(page,'[data-checklist-enable]')
        await element(page,'[data-checklist-start]:not(:disabled)')
        if(mode==='denied') {
          const denied=await page.evaluate(async()=>{
            const api=window.agentDesk
            // No refresh is permitted to create a model action from a stale reference.
            const rejected=await api.startDesktopChecklist({target:'invented',revision:'invented',steps:[]}).then(()=>false,()=>true)
            return rejected && await api.pollDesktopChecklist('unbound').then(()=>false,()=>true)
          })
          assert(denied)
          r.unboundBlocked=true
          return
        }
        if(mode==='stale')await bridge.act(target,view.version,a.key,'toggle')
        if(mode==='practice'||mode==='planner'||compact)await page.screenshot({path:path.join(dir,'choose.png')})
        if(voice)await audioTest.install(page,mode)
        r.stage='begin'
        await click(page,'[data-checklist-start]')
        await element(page,'[data-checklist-state=watching],[data-checklist-state=unavailable]')
        if(mode==='stale'){
          assert(await page.$('[data-checklist-state=unavailable]'))
          assert.deepEqual(fixture.received,['ready','toggled|True'])
          r.staleBlocked=true
          return
        }
        await element(page,'[data-checklist-state=watching]')
        assert(!await page.$('[data-assist-start],[data-share-ref],[data-assist-point]'))
        assert(await page.$eval('[data-assist-mode=guide]',node=>node.disabled))
        assert(await page.evaluate(async key=>window.agentDesk.observeDesktopTarget(key).then(()=>false,()=>true),key))
        assert.deepEqual(fixture.received,['ready'])
        const indicator=await browser.waitForTarget(t=>t.type()==='page'&&t.url().startsWith('data:')&&decodeURIComponent(t.url()).includes('id="step-progress"'),{timeout:4500})
        const hud=await indicator.page()
        assert(hud)
        await hud.waitForFunction(ref=>document.querySelector('#step-progress')?.textContent.includes(ref),wait,one)
        const floating=await hud.evaluate(()=>({content:document.body.innerText,buttons:[...document.querySelectorAll('button')].map(n=>n.id),
          api:!!window.agentDesk,network:performance.getEntriesByType('resource').length}))
        assert(!floating.api&&!floating.network)
        assert.deepEqual(floating.buttons,['show','stop'])
        assert(!/Offline copy|Show grid|PRIVATE|East test/g.test(floating.content))
        assert.match(floating.content,/0\/2/)
        r.hud={isolated:true,anonymous:true,hasStop:true}
        await hud.waitForFunction(()=>!!document.querySelector('#map [data-active=true]'),wait)
        const grid=await page.$$eval('.da-map i',nodes=>({size:nodes.length,index:nodes.findIndex(n=>n.dataset.here==='true')}))
        assert.equal(grid.size,25)
        assert(grid.index>=0&&grid.index<25)
        assert.equal(await hud.$eval('#map [data-active=true]',node=>node.id),'cell-'+grid.index)
        r.hud.cell=grid.index
        if(!voice)assert.equal(await hud.$eval('#mic',n=>n.textContent),'')
        const clickOwn=async(label,op='toggle',text)=>{
          const fresh=await bridge.observe(target,false)
          const chosen=fresh.controls.find(c=>c.label===label)
          assert(chosen)
          const receipt=await bridge.act(target,fresh.version,chosen.key,op,text)
          assert.equal(receipt.verified,op==='toggle'?'toggle':'value')
        }
        const marked=async(ref,value)=>{
          await page.waitForFunction((ref,mark)=>document.querySelector('[data-step-ref="'+ref+'"]')?.dataset.mark===mark,wait,ref,value)
          r.changes.push({index:one===ref?1:2,value})
        }
        if(voice){
          await audioTest.exercise({mode,page,hud,r,dir,pick,bridge,target,view,fixture,clickOwn,child})
        }else if(mode==='practice'||mode==='planner'||compact){
          r.stage='irrelevant'
          await clickOwn('Project name','set','Fixture local only')
          await pause(2350)
          assert.equal((await page.$$('[data-mark=pending]')).length,2)
          assert(!await page.$eval('.da-local',n=>n.textContent.includes('Fixture local only')))
          r.stage='match'
          await clickOwn('Offline copy')
          await marked(one,'matched')
          await hud.waitForFunction(ref=>document.querySelector('#step-progress')?.textContent.includes(ref),wait,two)
          r.stage='revert'
          await clickOwn('Offline copy')
          await marked(one,'reverted')
          await clickOwn('Show grid')
          await marked(two,'matched')
          assert(await page.$('[data-checklist-state=watching]'))
          assert.equal(await page.$eval('.da-local progress',n=>n.value),1)
          await hud.waitForFunction(ref=>document.querySelector('#step-progress')?.textContent.includes(ref)&&document.querySelector('#step-progress')?.textContent.includes('1/2'),wait,one)
          await hud.waitForFunction(index=>document.getElementById('cell-'+index)?.getAttribute('data-active')==='warn',wait,grid.index)
          r.hud.warning=true
          await hud.screenshot({path:path.join(dir,'progress.png')})
          await page.screenshot({path:path.join(dir,'changed.png')})
          r.stage='finish'
          await clickOwn('Offline copy')
          await element(page,'[data-checklist-state=complete]')
          await marked(one,'matched')
          assert.equal(await page.$eval('.da-local progress',n=>n.value),2)
          assert.deepEqual(await bridge.checklistStates(target,scopes),['On','Off'])
          assert.equal(await page.$eval('.da-preview img',n=>n.src),before)
          assert(!await page.$('[data-checklist-stop]'))
          const layout=await page.$eval('.eg-dialog',n=>({width:n.clientWidth,content:n.scrollWidth}))
          assert(layout.width+1>=layout.content)
          r.layout=layout
          await page.screenshot({path:path.join(dir,'completed.png')})
          assert.deepEqual(fixture.received,['ready','typed|Fixture local only','toggled|True','toggled|False','second|False','toggled|True'])
          r.userSimulated=true
        }else if(mode==='hud'){
          await hud.evaluate(()=>document.getElementById('stop').click())
          await pause(1700)
          assert(await page.$('[data-checklist-state=watching]'))
          r.hud.syntheticClickIgnored=true
          const pos=await hud.$eval('#stop',b=>{const r=b.getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})
          await hud.mouse.click(...pos)
          await element(page,'[data-checklist-state=cancelled]')
          r.hud.realButtonStopped=true
        }else if(mode==='cancel'){
          await click(page,'[data-checklist-stop]')
          await element(page,'[data-checklist-state=cancelled]')
        }else if(mode==='close'){
          await click(page,'[data-assist-cancel]')
          await page.waitForFunction(()=>!document.querySelector('[data-checklist-state]'),wait)
        }else if(mode==='revoke'){
          await page.evaluate(()=>window.agentDesk.updateSettings({guiAutomationEnabled:false}))
          await element(page,'[data-checklist-state=unavailable]')
        }else if(mode==='rename'){
          const move=pick('Change page')
          await assert.rejects(bridge.act(target,view.version,move.key,'invoke'))
          await element(page,'[data-checklist-state=unavailable]')
          assert.deepEqual(fixture.received,['ready','renamed'])
        }else if(mode==='expiry'){
          const at=performance.now()
          await page.waitForFunction(()=>document.querySelector('[data-checklist-state]')?.dataset.checklistState==='timeout',{polling:120,timeout:98000})
          r.watchMs=Math.round(performance.now()-at)
          assert(r.watchMs>87500&&r.watchMs<93000)
        }
        r.stage='released'
        for(let i=0;i<15&&!hud.isClosed();i++)await pause(100)
        assert(hud.isClosed(),'HUD still active')
        assert(await page.evaluate(async key=>window.agentDesk.observeDesktopTarget(key).then(()=>false,()=>true),key))
        assert.equal(await page.evaluate(async()=> (await window.agentDesk.listSessions()).length),0)
        if(!voice&&!['practice','compact','rename','planner','planner-en'].includes(mode))assert.deepEqual(fixture.received,['ready'])
        if(mode==='practice'){
          await click(page,'[data-checklist-reset]')
          await page.waitForFunction(()=>!document.querySelector('[data-checklist-state]'),wait)
          assert(!await page.$('[data-assist-start]'))
          r.cleared=true
        }
      }catch(e){
        if(voice)r.audio=await audioTest.estimate(page).catch(()=>undefined)
        if(!await page.$('[data-desktop-target]') && (['open','onboarding','open-button'].includes(r.stage) || await page.$('.da-local')))await page.screenshot({path:path.join(dir,'problem.png')})
        r.alert=await page.evaluate(()=>document.querySelector('.da-footer-status[role=alert]')?.textContent)
        throw e
      }
    },__filename)
    assert.equal(r.requests,0)
    assert.deepEqual(r.exits,[0])
    r.stage='passed'
  }catch(e){
    r.error=String(e.message).slice(0,220)
    process.exitCode=1
  }finally{
    bridge?.close()
    fixture?.close()
    server.closeAllConnections()
    await new Promise(resolve=>server.close(resolve))
    delete r.windows
    r.ms=Math.round(performance.now()-start)
    fs.writeFileSync(path.join(dir,'result.json'),JSON.stringify(r,null,2)+'\n')
    console.log(JSON.stringify(r))
  }
  return r
}
async function run(){
  const folder=path.resolve(process.argv[2]||path.join('test-results','desktop-checklist',new Date().toISOString().replaceAll(':','-')))
  const results=[]
  for(const mode of process.argv.length>3?process.argv.slice(3):modes){
    assert(modes.includes(mode))
    results.push(await scenario(mode,folder))
    fs.writeFileSync(path.join(folder,'summary.json'),JSON.stringify(results,null,2))
  }
  console.log(JSON.stringify({passed:results.filter(t=>t.stage==='passed').length,total:results.length}))
}
if(process.versions.electron && process.env.EG_DESKTOP_SCRIPT===__filename){
  if(process.env.EG_SILENT_TEST==='1'){
    const {BrowserWindow}=require('electron')
    process.on('message',value=>{
      if(value==='hide-fixture-owner'){
        const owner=BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().startsWith('file:'))
        const wasVisible=owner?.isVisible()
        owner?.hide()
        process.send(wasVisible&&!owner.isVisible()?'fixture-owner-hidden':'unexpected-window-state')
      }
    })
  }
  desktop({showAssistIndicators:true})
}
else if(require.main===module)run().catch(e=>{console.error(e.message);process.exitCode=1})
