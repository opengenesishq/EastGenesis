// Real renderer and store, one disposable offline headless-shell. Never import
// or execute the historical simple-workspace-ui-required Electron harness.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { basename, join, relative } from 'node:path'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { setPriority, constants } from 'node:os'

const root = fileURLToPath(new URL('../', import.meta.url))
const shell = realpathSync(process.env.EG_CHROME || '')
assert.match(basename(shell), /^chrome-headless-shell(?:\.exe)?$/i)
setPriority(0, constants.priority.PRIORITY_BELOW_NORMAL)
const base=join(root,'tmp/r404')
mkdirSync(base,{ recursive:true })
const run=mkdtempSync(join(base,'home-entry-'))
const home=join(run,'home'), tmp=join(run,'tmp')
mkdirSync(home)
mkdirSync(tmp)
Object.assign(process.env,{ HOME:home, USERPROFILE:home, LOCALAPPDATA:home, APPDATA:home,
  TMP:tmp,TEMP:tmp,TMPDIR:tmp,EG_CHROME:shell,GOMAXPROCS:'1',ELECTRON_OVERRIDE_DIST_PATH:tmp })
const {offlineRenderer}=await import('./fixtures/r404-offline-renderer.mjs')
const source='scripts/simple-workspace-ui-required.mjs'
const baseline=process.argv.includes('--baseline')?'9d81fedde6318458808c6ab905aad80f9adc0b84':null
const sources=['src/renderer/src/App.tsx','src/renderer/src/store.ts','src/renderer/src/store/welcome-draft.ts']
const report={ scope:'Real renderer, synthetic store records and IPC. No Electron or system input.',
  historical:{source,sha256:createHash('sha256').update(readFileSync(join(root,source))).digest('hex'),executed:false},
  baseline,sha256:{},rows:[],settings:[],samples:[],issues:[] }
const instances=[
  ['general','profile','migrate','appearance','voice','usage'],
  ['providers','routing','models','permissions','plugins','notifications'],
  ['browser','environment','git','terminal','control'],
  ['archived','data','status','feedback']
]
const plugin={
  name:'unopened-workers',
  setup(build) {
    build.onLoad({filter:/[\\/](App\.tsx|store\.ts|welcome-draft\.ts)$/},args=>{
      const file=relative(root,args.path).replaceAll('\\','/')
      if(!sources.includes(file))return
      const contents=baseline?execFileSync('git',['show',baseline+':'+file],{
        cwd:root,windowsHide:true,env:{...process.env,GIT_NO_LAZY_FETCH:'1',GIT_TERMINAL_PROMPT:'0'}
      }):readFileSync(args.path)
      report.sha256[file]=createHash('sha256').update(contents.toString('utf8').replace(/\r\n/g,'\n')).digest('hex')
      return {contents,loader:file.endsWith('.tsx')?'tsx':'ts'}
    })
    build.onResolve({filter:/\?worker$/},args=>({path:args.path,namespace:'unopened'}))
    build.onLoad({filter:/.*/,namespace:'unopened'},()=>({
      contents:"export default class NoWorker { constructor(){ throw Error('unexpected worker') } }"
    }))
  }
}
console.log('Evidence',relative(root,run))
async function exercise([page]) {
  let scope=''
  const verify=(name,ok,actual)=>report.rows.push({scope,name,ok:!!ok,...(!ok?{actual}: {})})
  const settle=()=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))))
  const visible=selector=>page.waitForSelector(selector,{visible:true})
  const displayed=selector=>page.evaluate(s=>!!document.querySelector(s)?.getClientRects().length,selector)
  const click=async s=>{await visible(s);await page.click(s);await settle()}
  const key=async k=>{await page.keyboard.press(k);await settle()}
  const shortcut=async k=>{
    await page.keyboard.down('Control')
    try { await page.keyboard.press(k) } finally { await page.keyboard.up('Control') }
    await settle()
  }
  const input='.welcome-composer-input'
  const snapshot=()=>page.evaluate(()=>window.home.snapshot())
  const replace=async (selector,value)=>{
    await click(selector)
    await shortcut('a')
    await page.keyboard.sendCharacter(value)
    await settle()
  }
  const back=async()=>{
    for(const selector of ['.provider-editor-back','.settings-directory-back','.settings-page-back']){
      if(await displayed(selector))await click(selector)
    }
    await visible(input)
    await settle()
  }
  const expectDraft=async(name,value,local=false)=>{
    const s=await snapshot()
    verify(name,s.displayed===value && s.draft.text===value && s.stored.text===value &&
      !!s.stored.localPlanOnly===local && !!s.draft.localPlanOnly===local,
      [s.displayed,s.draft.text,s.stored.text,s.draft.localPlanOnly,s.stored.localPlanOnly])
  }
  const mount=async config=>{
    await page.evaluate(c=>window.home.mount(c),config)
    await visible(input)
    await settle()
  }
  const setup=async cfg=>{
    await mount(cfg)
    await visible('.first-launch-onboarding')
    const first=await page.$eval('.first-launch-onboarding',node=>node.textContent)
    verify('first-launch connection copy',cfg.language==='zh'?
      first.includes('先连接一个模型')&&!/项目|视频|机构|数字员工/.test(first):/connect/i.test(first),first)
    await click('.first-launch-onboarding .btn-primary')
    await visible('[data-provider-quick-setup]')
    await click('.first-launch-onboarding-setup .provider-editor-back')
    await page.waitForSelector('.first-launch-onboarding-setup',{hidden:true})
    verify('setup stays inline',!(await snapshot()).settings)
    await click('.first-launch-onboarding button.btn-ghost')
    await page.waitForSelector('.first-launch-onboarding',{hidden:true})
    await visible(input)
    const scene=await page.evaluate(()=>{
      const s=document.querySelector('[data-simple-workspace]')
      const visible=selector=>[...document.querySelectorAll(selector)].some(el=>
        el.getClientRects().length && getComputedStyle(el).visibility!=='hidden')
      const hidden=['[data-experience-mode-option]','[data-business-line-option]','[data-work-os-nav]',
        '[data-sidebar-video-section]','[data-sidebar-project-section]',
        ...['projects','videos','institutions','automations','plugins'].map(id=>'[data-sidebar-action="'+id+'"]')]
      const logo=document.querySelector('[data-brand="eastgenesis"] [data-brand-logo="eastgenesis-app-icon"] img')
      return { conversation:s?.closest('[data-product-surface]')?.getAttribute('data-product-surface'),
        primary:s?.querySelectorAll('.welcome-composer-input').length,
        connect:visible('[data-composer-action="connect"]'),choose:visible('[data-welcome-choose-plan]'),
        send:visible('[data-composer-action="send"]'),goals:visible('[data-open-goals]'),
        fileInputs:document.querySelectorAll('.welcome input[type=file]').length,
        workspacePicker:visible('[data-welcome-recovery-action="choose-workspace"]'),
        buttons:[...document.querySelectorAll('.welcome button')].map(b=>b.getAttribute('aria-label')||b.textContent.trim()),
        forbidden:hidden.filter(visible),brand:document.querySelector('.sidebar-brand .brand-name')?.textContent,
        icon:!!logo?.complete&&logo.naturalWidth>0,sidebar:visible('.sidebar-brand') }
    })
    report.samples.push({scope,scene})
    verify('single conversation surface',scene.conversation==='conversation' && scene.primary===1 &&
      scene.connect && scene.choose && !scene.send,scene)
    verify('only current entry points',scene.goals && !scene.forbidden.length && !scene.fileInputs && !scene.workspacePicker,scene)
    if(!scene.sidebar)await click('.desktop-open-sidebar')
    const marks=await page.evaluate(()=>{
      const title=document.querySelector('[data-brand="eastgenesis"] .brand-name')
      const icons=[document.querySelector('[data-brand-logo="eastgenesis-app-icon"] img'),
        document.querySelector('.sidebar-personal-brand-mark')]
      return title?.textContent==='EastGenesis' && title.getClientRects().length>0 &&
        icons.every(el=>el?.naturalWidth>0 && el.getClientRects().length>0) && icons[0].src===icons[1].src
    })
    verify('sidebar and personal menu use the product mark',marks)
    if(!scene.sidebar)await key('Escape')
    const brand=await snapshot()
    verify('EastGenesis identity',brand.app==='EastGenesis' && !brand.palace &&
      brand.colors.orientalRed==='#D60000' && brand.colors.chineseGold==='#FFC700' &&
      (!scene.sidebar||scene.icon&&scene.brand==='EastGenesis'),scene)
  }
  const openSettings=async()=>{
    if(await displayed('[data-sidebar-action="settings"]'))await click('[data-sidebar-action="settings"]')
    else await shortcut(',')
    await visible('.settings-page')
    await visible('.settings-search-input')
    await settle()
  }
  const directory=async (draft)=>{
    await openSettings()
    const details=await page.evaluate(()=>[...document.querySelectorAll('.settings-tab-group')].map(group=>({
      label:group.querySelector('.settings-tab-group-label').textContent.trim(),
      ids:[...group.querySelectorAll('[data-settings-tab]')].map(b=>b.dataset.settingsTab)
    })))
    verify('21 entries in four current groups',JSON.stringify(details.map(g=>g.ids))===JSON.stringify(instances) &&
      details.every(g=>g.label),details)
    for(const id of instances.flat()){
      const selector='[data-settings-tab="'+id+'"]'
      await visible(selector)
      await page.$eval(selector,b=>b.scrollIntoView({block:'center'}))
      await settle()
      const tab=await page.$eval(selector,b=>{
        const r=b.getBoundingClientRect()
        return {label:b.textContent.trim(),hit:b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))}
      })
      await click(selector)
      await visible('#settings-page-title')
      const detail=await page.evaluate(()=>{
        const widths=['.settings-page','.settings-body','.settings-detail','.settings-pane','.settings-pane-content']
          .map(s=>{const e=document.querySelector(s);return e.scrollWidth-e.clientWidth})
        return {current:[...document.querySelectorAll('[data-settings-tab][aria-current=page]')].map(b=>b.dataset.settingsTab),
          label:document.getElementById('settings-page-title').textContent.trim(),widths,
          content:document.querySelector('.settings-pane-content').innerText.trim().length}
      })
      report.settings.push({scope,id,tab,detail})
      verify(id+' opens one matching detail',tab.hit && detail.current.length===1 && detail.current[0]===id &&
        !!tab.label && detail.label===tab.label && detail.content>tab.label.length,{tab,detail})
      verify(id+' shell overflow at most 1 px',Math.max(...detail.widths)<=1,detail.widths)
      if(await displayed('.settings-directory-back')) {
        await click('.settings-directory-back')
        verify(id+' back restores keyboard focus',await page.$eval(selector,b=>document.activeElement===b))
      }
    }
    await replace('.settings-search-input','Git')
    await key('Enter')
    verify('search enters Git',await page.$eval('#settings-page-title',el=>el.textContent==='Git'))
    await back()
    await expectDraft('all settings preserve text',draft)
    await page.evaluate(()=>window.home.settings('office'))
    await visible('#settings-page-title')
    verify('office redirects to appearance',await page.evaluate(()=>
      !!document.querySelector('[data-settings-tab="appearance"][aria-current=page]')&&
      !document.querySelector('[data-settings-tab="office"]')&&
      document.querySelector('[data-settings-tab="appearance"]').textContent===document.getElementById('settings-page-title').textContent))
    await back()
    await expectDraft('office navigation preserves text',draft)
  }

  const branches=async draft=>{
    const fork=async id=>{
      const row='[data-session-id="'+id+'"]'
      await visible(row)
      await page.hover(row)
      await click(row+' .session-card-more')
      await visible('.ctx-menu-item')
      const caption=await page.evaluate(()=>[...document.querySelectorAll('.ctx-menu-item')].find(b=>
        /切换厂商或模型继续|Continue with another provider/.test(b.textContent))?.title)
      assert(caption)
      await click('.ctx-menu-item[title="'+caption+'"]')
      await visible('.welcome-fork-source')
    }
    await page.evaluate(()=>window.home.history())
    await visible('[data-session-id="a"]')
    await click('.sidebar-header-action[aria-controls="sidebar-search"]')
    await replace('#sidebar-search','Identical')
    await key('Escape')
    await expectDraft('history search keeps home text',draft)
    await click('[data-welcome-choose-plan]')
    await fork('b')
    let s=await snapshot()
    verify('fork uses selected history identity',s.draft.forkFromSdkSessionId==='source-b' &&
      s.draft.cwd==='/fixture/b' && s.displayed==='',s.draft)
    verify('history fork never inherits local planning',!s.draft.localPlanOnly &&
      !await displayed('[data-welcome-local-blocked]'),s.draft)
    await replace(input,'reply B')
    await click('.sidebar-new')
    await expectDraft('new task returns to private home draft',draft,true)
    s=await snapshot()
    verify('new task detached from fork B',!s.draft.cwd && !s.draft.forkFromSdkSessionId,s.draft)
    await fork('a')
    s=await snapshot()
    verify('different same-title branch stays separate',s.displayed==='' && s.draft.forkFromSdkSessionId==='source-a' &&
      s.draft.cwd==='/fixture/a',s.draft)
    await replace(input,'reply A')
    await fork('b')
    s=await snapshot()
    verify('reopening history B restores only its in-memory reply',s.displayed==='reply B' &&
      s.draft.text==='reply B' && !s.draft.localPlanOnly && s.stored.text===draft && s.stored.localPlanOnly,s)
    await page.evaluate(()=>window.home.checkpoint('b','checkpoint text'))
    await settle()
    s=await snapshot()
    verify('checkpoint binds its exact source',s.draft.forkFromSdkSessionId==='source-b' &&
      s.draft.forkCheckpointId==='checkpoint-b' && s.displayed==='checkpoint text'&&!s.draft.localPlanOnly,s.draft)
    await click('.sidebar-new')
    await expectDraft('leaving checkpoint restores home text',draft,true)
    await shortcut(',')
    await visible('.settings-page')
    s=await snapshot()
    verify('keyboard settings preserve home over a background session',s.showNew && s.active==='b',s)
    if(!s.showNew)await page.evaluate(()=>window.home.home())
    else await back()
    const restored=await snapshot()
    verify('settings shortcut returns to original draft',s.showNew && restored.displayed===draft &&
      restored.stored.text===draft && restored.draft.localPlanOnly,restored)
    await page.evaluate(()=>window.home.activate('b'))
    await settle()
    await shortcut(',')
    await visible('.settings-page')
    await click('.settings-page-back')
    s=await snapshot()
    verify('settings shortcut returns to existing task',!s.showNew && s.active==='b' && !s.settings && !s.displayed,s)
    await click('.sidebar-new')
    await expectDraft('background task keeps home draft',draft,true)
  }
  const isolation=async cfg=>{
    await mount(cfg)
    await key('Escape')
    const protectedDraft={text:'home only',cwd:'/fixture/home',projectChoice:'__unassigned__',driveMode:'core',
      providerId:'mock',model:'demo',routingMode:'fixed',computeSelectionSource:'user',taskStrategy:'view',permissionMode:'plan'}
    const prepare=async()=>{
      await page.evaluate(draft=>{
        const h=window.home
        h.history()
        h.configure(true)
        h.home()
        h.edit(draft)
      },protectedDraft)
      await settle()
    }
    const atHome=s=>Object.entries(protectedDraft).every(([k,v])=>s.draft[k]===v && s.stored[k]===v) &&
      !s.draft.forkFromSdkSessionId && !s.draft.forkCheckpointId && !s.draft.localPlanOnly
    await prepare()
    await page.evaluate(()=>window.home.fork('a'))
    await settle()
    let s=await snapshot()
    verify('fork starts with source fields only',s.draft.taskStrategy==='execute' && s.draft.permissionMode===null &&
      s.draft.cwd==='/fixture/a' && s.draft.routingMode==='provider' && !s.draft.localPlanOnly,s.draft)
    await replace(input,'private A')
    await openSettings()
    await back()
    s=await snapshot()
    verify('provider, permission, folder and text stay separate in settings',s.displayed==='private A' &&
      s.draft.forkFromSdkSessionId==='source-a' && s.stored.text===protectedDraft.text && s.stored.cwd===protectedDraft.cwd,s)
    await page.evaluate(()=>window.home.home())
    await settle()
    s=await snapshot()
    verify('home keeps original permission and connection choices',atHome(s),s)
    await page.evaluate(()=>{const h=window.home;h.fork('a');h.clear();h.home()})
    await settle()
    s=await snapshot()
    verify('clearing a sent fork never clears home',atHome(s),s)
    await page.evaluate(()=>window.home.fork('a'))
    await settle()
    s=await snapshot()
    verify('cleared fork stays empty',s.draft.text===''&&s.displayed==='',s)
    await prepare()
    await page.evaluate(()=>{ const h=window.home; h.replace('a',{sdkSessionId:' '}); h.fork('a') })
    await settle()
    s=await snapshot()
    verify('missing SDK identity cannot replace a home draft',atHome(s),s)
    await prepare()
    await page.evaluate(()=>{ const h=window.home; h.replace('a',{cwd:'/changed'}); h.stale('a') })
    await settle()
    s=await snapshot()
    verify('stale menu after source relocation cannot open old folder',atHome(s),s)
    for(const result of ['success','failed','edited','retyped','same-title','checkpoint','reopened']){
      await prepare()
      await page.evaluate(()=>{const h=window.home;h.fork('a');h.prepareSubmit();h.edit({text:'branch request'})})
      await settle()
      await visible('[data-composer-action="send"]:enabled')
      await page.evaluate(()=>{
        const button=document.querySelector('[data-composer-action=send]')
        button.click()
        button.click()
      })
      await page.waitForFunction(()=>window.home.submissions().some(item=>item.text))
      const calls=await page.evaluate(()=>window.home.submissions())
      verify(result+' submits once to the chosen fork',calls.length===1 && calls[0].sdk==='source-a' &&
        calls[0].cwd==='/fixture/a' && calls[0].text==='branch request',calls)
      await page.evaluate(result=>{
        const h=window.home
        if(result==='edited')h.edit({text:'later edit'})
        if(result==='retyped'){
          h.edit({text:'intervening edit'})
          h.edit({text:'branch request'})
        }
        h.home()
        if(result==='same-title'){
          h.fork('b')
          h.edit({text:'branch request'})
        }
        if(result==='checkpoint')h.checkpoint('a','branch request')
        if(result==='reopened')h.fork('a')
        h.finish(result!=='failed')
      },result)
      await settle()
      if(['same-title','checkpoint','reopened'].includes(result)){
        s=await snapshot()
        const expectedId=result==='same-title'?'source-b':'source-a'
        const checkpoint=result==='checkpoint'?'checkpoint-a':undefined
        verify(result+' receipt respects visible source and edit identity',
          s.draft.forkFromSdkSessionId===expectedId && s.draft.forkCheckpointId===checkpoint &&
          s.displayed===(result==='reopened'?'':'branch request'),s)
        await page.evaluate(()=>window.home.home())
        await settle()
      }
      s=await snapshot()
      verify(result+' late receipt cannot clear home',atHome(s),s)
      await page.evaluate(()=>window.home.fork('a'))
      await settle()
      s=await snapshot()
      const wanted=result==='edited'?'later edit':['failed','retyped'].includes(result)?'branch request':''
      verify(result+' branch restored only if unsent or changed',s.displayed===wanted && s.draft.text===wanted,s)
      await page.evaluate(()=>window.home.clear())
    }
    for(const action of ['archive','history-clear','replace','delete']){
      await prepare()
      await page.evaluate(async action=>{
        const h=window.home
        h.fork('a')
        h.edit({text:'private before '+action})
        h.fork('b')
        h.edit({text:'other source'})
        h.fork('a')
        if(action==='archive')await h.archive('a',true)
        if(action==='history-clear')h.clearHistory()
        if(action==='replace')h.replace('a',{sdkSessionId:'replacement'})
        if(action==='delete')await h.remove('a')
        h.stale('a')
      },action)
      await settle()
      s=await snapshot()
      verify(action+' removes current branch and rejects stale selection',atHome(s),s)
      await page.evaluate(()=>{const h=window.home;h.history();h.fork('a')})
      await settle()
      s=await snapshot()
      verify(action+' cannot resurrect dormant private text',!s.draft.text.includes('private before')&&
        !s.stored.text.includes('private before'),s)
      await page.evaluate(()=>window.home.fork('b'))
      await settle()
      s=await snapshot()
      verify(action+' affects only removed sources',s.draft.text===(action==='history-clear'?'':'other source'),s)
    }
  }
  try {
    for(const [language,width,theme,density] of [
      ['zh',1320,'dark','compact'],['en',1320,'light','comfortable'],
      ['zh',360,'dark','compact'],['en',360,'light','comfortable']
    ]) {
      scope=language+' '+width
      const cfg={language,theme,density}
      await page.setViewport({width,height:width>600?860:640})
      await setup(cfg)
      const draft=language==='zh'?'先核对今天的记录\n只保留三条':'Check today’s notes\nKeep just three items'
      await replace(input,draft)
      await expectDraft('multiline home text',draft)
      await click('[data-open-goals]')
      await visible('[data-project-goals]')
      await key('Escape')
      await page.waitForSelector('[data-project-goals]',{hidden:true})
      await expectDraft('project goals opens and closes without creating a task',draft)
      verify('new task still unsent',(await snapshot()).sessions===0)
      await click('[data-welcome-choose-plan]')
      await visible('[data-welcome-local-plan]:enabled')
      verify('local note and no send',await page.evaluate(()=>
        /不发送给模型，也不执行任务|Nothing is sent to a model/.test(document.querySelector('[data-welcome-local-note]').textContent)&&
        !!document.querySelector('[data-welcome-connect]')&&!document.querySelector('[data-composer-action="send"]')))
      await click('[data-welcome-leave-plan]')
      await expectDraft('leave local plan preserves home text',draft)
      await click('.welcome-send')
      await visible('.settings-page')
      verify('connection opens recovery settings', (await snapshot()).context==='welcome-provider-recovery')
      await back()
      await expectDraft('return from provider settings',draft)
      await directory(draft)
      await mount({...cfg,preserve:true})
      await expectDraft('persisted home draft on remount',draft)
      if(width>600)await branches(draft)
      if(width===360 && language==='en')await isolation(cfg)
      const s=await snapshot()
      verify('no unintended IPC or clipboard',s.forbidden.length===0&&!s.copies,s.forbidden)
    }
  } finally {
    report.calls=await page.evaluate(()=>({reads:[...new Set(window.reads)],forbidden:window.forbidden,
      lastTitle:document.querySelector('#settings-page-title')?.textContent,
      dom:document.querySelector('#root')?.innerText?.slice(0,180)}))
  }
}
try {
  report.renderer=await offlineRenderer({
    entry:'scripts/verify-r404-home-entry.jsx',plugins:[plugin],timeout:4500,
    attach:page=>{
      page.on('pageerror',e=>report.issues.push(e.message.slice(0,220)))
      page.on('dialog',dialog=>{report.issues.push('unexpected dialog');void dialog.dismiss()})
    }
  },exercise)
  assert.deepEqual(Object.keys(report.sha256).sort(),sources.slice().sort())
} catch(e) { report.error=e.message;console.error(e.stack);process.exitCode=1 }
const failed=report.rows.filter(row=>!row.ok)
report.passed=report.rows.length-failed.length
report.total=report.rows.length
writeFileSync(join(run,'result.json'),JSON.stringify(report,null,2)+'\n')
console.log(JSON.stringify({passed:report.passed,total:report.total,renderer:report.renderer,issues:report.issues,
  failures:failed.map(r=>r.scope+' '+r.name),forbidden:report.calls?.forbidden}))
if(failed.length || !report.total || report.issues.length || report.calls?.forbidden.length) process.exitCode=1
