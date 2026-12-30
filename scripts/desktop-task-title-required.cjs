/* node scripts/desktop-task-title-required.cjs [new-evidence-directory]
 * Offline AppListView and TaskWindowApp. Only synthetic sessions and a read-only IPC stub.
 */
'use strict'
const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join, resolve } = require('node:path')
const puppeteer = require('puppeteer-core')
const { build } = require('esbuild')

const root = resolve(__dirname, '..')
const output = process.argv[2] ? resolve(process.argv[2]) : mkdtempSync(join(tmpdir(), 'eg-heading-'))
if (process.argv[2]) mkdirSync(output)
const sha = path => createHash('sha256').update(readFileSync(path)).digest('hex')
const report = { scope: 'Offline renderer and synthetic sessions. No model, tool or account.',
  checks: [], cases: [], screenshots: {}, errors: [], unexpected: [], sources: {} }
const verify = (id, value) => { assert.ok(value, id); report.checks.push(id) }
const trigger = '.chat-title'
const sources = '[data-task-sources-launcher]'
const modal = '.eg-dialog[role=dialog]'
const more = '.header-more > button'
const fixture = `
  import { createRoot } from 'react-dom/client'
  import './src/renderer/src/styles.css'
  import { useStore } from './src/renderer/src/store'
  import { useThemeEffect } from './src/renderer/src/theme'
  import AppListView from './src/renderer/src/components/AppListView'
  import TaskWindowApp from './src/renderer/src/TaskWindowApp'
  const id = 'reading'
  const noop = () => {}
  const { language, theme, density, detached } = window.layout
  window.blocked = []
  window.agentDesk = new Proxy({}, { get(_target, key) {
    if (typeof key !== 'string' || key === 'then') return
    if (key === 'taskWindowSessionId') return detached ? id : null
    if (key.startsWith('on')) return () => noop
    return async (...args) => {
      switch (key) {
        case 'getTaskWindowState': return {sessionId:id, available:true, alwaysOnTop:false}
        case 'getTaskPlan': return {sessionId:id, versions:[], approvalEvents:[]}
        case 'getStudioResultSnapshot': return {state:'empty', artifacts:[], acceptances:[], scope:{sessionId:id}}
        case 'listTaskActivity': return {snapshotId:id, unreadCount:0, items:[]}
        case 'listTaskSources': return {items:[], warnings:[], memory:{}}
        case 'getPreparationPermission':
        case 'getTaskExecutionAuthority': return {sessionId:id, status:'revoked', revision:1}
        case 'setBrowserContextVisible': return
        case 'previewOutboundContext': return {sessionId:args[0],outboundPreviewDigest:'sha256:'+'a'.repeat(64),
          receiver:{providerId:'local',model:'tiny',locality:'local'},items:[],dataClasses:[],blocked:false,blockReasons:[]}
      }
      if (key.startsWith('list')) return []
      window.blocked.push(key)
      throw Error('Unexpected bridge call ' + key)
    }
  }})
  const meta = { id, title:'Book club roster', status:'idle', taskStrategy:'execute', cwd:'C:/Synthetic/Club',
    engine:'local', providerId:'local', model:'tiny', routingScope:'provider', costUsd:0, contextTokens:0,
    usage:{input:0,output:0,cacheRead:0,cacheCreation:0}, createdAt:1, updatedAt:1 }
  const sample = { meta, items:[], streamThinking:'', streamText:'', toolResults:{}, runningTools:{}, pendingPermissions:[] }
  const settings = useStore.getState().settings
  useStore.setState({
    settings: { ...settings, language, theme, layout:{...settings.layout, chatDensity:density} },
    history:[meta], sessions:{[id]:sample}, activeId:id, order:[id], showSettings:false, showNewSession:false, hydrated:true,
    providersLoaded:true, providers:[{id:'local',name:'Local',engine:'local',ready:true,models:['tiny'],authMode:'none'}],
    projects:[], projectsLoaded:true, init:async()=>{}, selectSession:noop, updateSettings:async()=>{}
  })
  window.showTitle = (title, phase, key=id) => {
    const pending = phase === 'approval' || phase === 'idleApproval'
    const sync = phase === 'sync' || phase === 'idleSync'
    const status = phase.startsWith('idle') ? 'idle' : pending || sync ? 'running' : phase
    const session = { ...sample, meta:{...meta, title, id:key, status},
      pendingPermissions:pending ? [{requestId:'local',toolName:'readFile',input:{path:'roster.csv'}}] : [],
      permissionSync:sync ? 'error' : undefined }
    useStore.setState({sessions:{[key]:session}, history:[session.meta], order:[key], activeId:key})
  }
  function Main() {
    useThemeEffect()
    const active = useStore(s => s.activeId)
    return <div className="app"><AppListView activeId={active} experienceMode="assistant" hasActive
      language={language} showNewSession={false} onExperienceModeChange={noop}/></div>
  }
  createRoot(document.getElementById('root')).render(detached ? <TaskWindowApp sessionId={id}/> : <Main/>)
`

async function bundle() {
  const result = await build({
    absWorkingDir:root, bundle:true, write:false, metafile:true, outfile:'title.js', jsx:'automatic',
    stdin:{contents:fixture, resolveDir:root, loader:'tsx'}, define:{'process.env.NODE_ENV':'"production"', 'import.meta.env':'{}'},
    loader:Object.fromEntries(['.png','.svg','.jpg','.gif','.webp','.woff2','.ttf'].map(ext=>[ext,'dataurl'])),
    plugins:[{ name:'no-workers', setup(ctx) {
      ctx.onResolve({filter:/\?worker$/}, args=>({path:args.path, namespace:'worker'}))
      ctx.onLoad({filter:/.*/,namespace:'worker'}, ()=>({contents:"export default class { constructor(){throw Error('Unexpected worker')} }"}))
    }}]
  })
  for (const file of Object.keys(result.metafile.inputs).map(f=>f.split('?')[0]).filter(f=>/^(src|resources)\//.test(f)).sort()) {
    report.sources[file] = sha(join(root,file))
  }
  report.test = sha(__filename)
  return result.outputFiles
}

function measure() {
  const q = s => document.querySelector(s)
  const header = q('.chat-header'), title = q('.chat-title'), state = q('.workbench-task-status')
  const sources = q('[data-task-sources-launcher]'), more = q('.header-more > button')
  const box = el => el.getBoundingClientRect()
  const fits = el => el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1
  const hit = el => {
    const r = box(el)
    return r.height >= 24 && r.width >= 24 && el.contains(document.elementFromPoint(r.x + r.width/2, r.y + r.height/2))
  }
  const inside = el => box(el).top >= box(header).top && box(el).bottom <= box(header).bottom &&
    box(el).left >= box(header).left && box(el).right <= box(header).right
  const visible = state.getClientRects().length > 0
  const toggles = [...document.querySelectorAll('.workbench-layout-controls .panel-toggle')]
  const controlsClear = toggles.length === 2 && toggles.every(button =>
    hit(button) && box(button).width === 44 && box(button).height === 44 && box(button).left >= box(more).right)
  const fitsBar = controlsClear && fits(header) && (!visible || (inside(state) && fits(state))) && [title,sources,more].every(el=>hit(el) && inside(el))
  const label = title.querySelector('.eg-btn__label')
  return { titleWidth:title.clientWidth, fullWidth:label?.scrollWidth,
    standardButton:!!label && title.matches('.eg-btn.eg-btn--text.eg-btn--sm:not(.eg-btn-native)'),
    fullAccessibleName:title.getAttribute('aria-label')?.includes(title.title),
    role:state.getAttribute('role'), status:visible ? state.innerText.trim() : '', headerHeight:box(header).height,
    titleSize:getComputedStyle(title).fontSize, statusSize:getComputedStyle(state).fontSize,
    fits:fitsBar, controlsClear, overflow:fitsBar ? undefined : [header,title,state,sources,more,...toggles].map(el=>[el.clientWidth,el.scrollWidth,el.clientHeight,el.scrollHeight,hit(el)]),
    overlap:visible && box(state).left < box(title).right && box(state).top < box(title).bottom,
    sourcesLabel:sources.getAttribute('aria-label'), iconOnly:!!sources.querySelector('svg')?.getClientRects().length,
    buttons:[sources,more].map(el=>[el.clientWidth,el.clientHeight]), spinner:document.querySelectorAll('.working-indicator').length }
}

async function exercise(browser, files, layout) {
  const { language, detached, theme } = layout
  const zh = language === 'zh'
  const key = [detached?'task':'main',language,theme].join('-')
  const check = (part, ok) => verify(key+'/'+part, ok)
  const page = await browser.newPage()
  page.on('pageerror', e => report.errors.push(e.message))
  page.on('console', m => { if (['error','warning'].includes(m.type())) report.errors.push(m.text()) })
  page.setDefaultTimeout(5000)
  const width = detached ? 600 : zh ? 360 : 344
  const resize = width => page.setViewport({width,height:520,hasTouch:true,deviceScaleFactor:1})
  const settle = () => page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(done)))))
  const show = async (name, status, session) => {
    await page.evaluate((...args)=>window.showTitle(...args),name,status,session||'reading')
    await settle()
  }
  const capture = async suffix => {
    const file = key+'-'+suffix+'.png'
    await page.screenshot({path:join(output,file),captureBeyondViewport:false})
    report.screenshots[file] = sha(join(output,file))
  }
  try {
    await resize(width)
    await page.setRequestInterception(true)
    page.on('request', r=>{
      if (r.url()==='http://localhost/eg-title') return r.respond({contentType:'text/html',body:'<!doctype html><meta charset=utf-8><div id="root"></div>'})
      if (r.url()==='http://localhost/favicon.ico') return r.respond({status:204,body:''})
      if (/^(data|blob):/.test(r.url())) return r.continue()
      report.unexpected.push('blocked-request')
      r.abort()
    })
    await page.goto('http://localhost/eg-title')
    await page.evaluate(value=>{window.layout=value},layout)
    await page.addStyleTag({content:files.find(f=>f.path.endsWith('.css')).text})
    await page.addScriptTag({content:files.find(f=>f.path.endsWith('.js')).text})
    await page.waitForSelector(trigger,{visible:true})
    const name = zh ? '核对十二月读书会报名名单及候补席位' : 'Audit December book club reservations and waiting list'
    const labels = { approval:zh?'等待授权':'Awaiting approval',sync:zh?'审批待核对':'Check approvals',
      running:zh?'运行中':'Running',error:zh?'错误':'Error',starting:zh?'启动中':'Starting',idle:'' }
    labels.idleApproval = labels.approval
    labels.idleSync = labels.sync
    for (const w of detached ? [600,760,900,920,1320] : [320,335,336,339,340,344,360,412,475,476,477,480,520,600,680,681,760,900,920,1320]) {
      await resize(w)
      for (const [phase, label] of Object.entries(labels)) {
        await show(name,phase)
        const sample = await page.evaluate(measure)
        report.cases.push({key,width:w,phase,...sample})
        check(w+'/'+phase,sample.fits && !sample.overlap && sample.headerHeight <= 44 && sample.titleWidth >= 112 &&
          sample.standardButton && sample.fullAccessibleName && sample.titleSize==='14px' && sample.statusSize==='12px' &&
          sample.role==='status' && sample.status===label &&
          sample.sourcesLabel===(zh?'任务资料与来源':'Task materials and sources') &&
          sample.buttons[1].every(n=>n===44) &&
          (!sample.iconOnly || sample.buttons[0].every(n=>n>=24)) &&
          (!['approval','sync','idleApproval','idleSync'].includes(phase)||sample.spinner===0))
        if (phase==='approval' && (w===width || w===320)) await capture(String(w))
      }
    }
    await resize(width)
    await show('A','idle')
    check('short-name-target',await page.$eval(trigger,el=>el.clientWidth>=24 && el.clientHeight>=24 && el.title==='A'))
    await show(' ','idle')
    check('untitled',await page.$eval(trigger,(el,zh)=>el.title===(zh?'未命名任务':'Untitled task'),zh))
    // Force a scrollable body even when the dialog reaches its maximum desktop width.
    const longName = name+' · '+'unbroken'.repeat(220)
    await show(longName,'approval')
    await page.focus(sources)
    await page.keyboard.down('Shift')
    await page.keyboard.press('Tab')
    await page.keyboard.up('Shift')
    check('keyboard-focus',await page.$eval(trigger,el=>el===document.activeElement && getComputedStyle(el).outlineStyle!=='none'))
    await page.keyboard.press('Enter')
    await page.waitForSelector(modal,{visible:true})
    await page.keyboard.press('Tab')
    check('full-title',await page.$eval(modal,(el,expected)=>{
      const text=el.querySelector('.chat-full-title')
      const body=el.querySelector('.eg-dialog__body')
      return text===document.activeElement && text.textContent===expected && text.scrollWidth<=text.clientWidth+1 &&
        body.scrollHeight>body.clientHeight &&
        el.scrollWidth<=el.clientWidth+1 && el.getBoundingClientRect().bottom<=innerHeight
    },longName))
    await page.keyboard.press('End')
    await page.waitForFunction(()=>{
      const body=document.querySelector('.eg-dialog__body')
      return body.scrollTop+body.clientHeight>=body.scrollHeight-1
    })
    await page.keyboard.press('Escape')
    await page.waitForSelector(modal,{hidden:true})
    check('focus-return',await page.$eval(trigger,el=>el===document.activeElement))
    await show(name,'approval')
    await page.tap(trigger)
    await page.waitForSelector(modal,{visible:true})
    await page.evaluate(()=>Promise.allSettled(document.querySelector('.eg-dialog').getAnimations().map(a=>a.finished)))
    check('touch-full-title',await page.$eval('.chat-full-title',(el,name)=>el.textContent===name,name))
    if (!detached) await capture('full-title')
    await page.tap('.eg-dialog__close')
    await page.waitForSelector(modal,{hidden:true})
    check('approval-unchanged',await page.$$eval('.permission-actions button',buttons=>buttons.length===2 && buttons.every(b=>!b.disabled)))
    await page.click(more)
    await page.waitForSelector('.header-more-menu',{visible:true})
    check('more-interactive',await page.$eval('.header-more-menu [role="menuitem"]',el=>{
      const r=el.getBoundingClientRect()
      return el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))
    }))
    await page.keyboard.press('Escape')
    check('more-return',await page.$eval(more,el=>el===document.activeElement))
    if (!detached) {
      await page.tap(trigger)
      await page.waitForSelector(modal,{visible:true})
      await show('Next task','idle','other')
      check('session-switch',!await page.$(modal) && await page.$eval(trigger,el=>el.title==='Next task'))
      await resize(320)
      await show(name,'approval')
    }
    await page.tap(sources)
    await page.waitForSelector('[data-task-sources="reading"]',{visible:true})
    check('sources-open',await page.$eval(sources,el=>el.getAttribute('aria-pressed')==='true'))
    // Resizing an open tool panel can move it next to the conversation.
    await resize(1080)
    await page.waitForSelector('.workbench-split',{visible:true})
    await settle()
    const split = await page.evaluate(measure)
    check('split-approval',split.fits && !split.overlap && split.status===labels.approval && split.titleWidth>=112)
    await page.click(sources)
    await page.waitForSelector('[data-task-sources]',{hidden:true})
    check('sources-close',await page.$eval(sources,el=>el.getAttribute('aria-pressed')==='false'))
  } finally {
    report.unexpected.push(...await page.evaluate(()=>window.blocked||[]))
    await page.close()
  }
}

async function main() {
  const files = await bundle()
  const executablePath = process.env.EG_CHROME || process.env.CHROME_PATH ||
    ['C:/Program Files/Google/Chrome/Application/chrome.exe','/usr/bin/google-chrome','/usr/bin/chromium'].find(existsSync)
  const browser = await puppeteer.launch({ ...(executablePath ? {executablePath}:{channel:'chrome'}), headless:true,
    userDataDir:mkdtempSync(join(tmpdir(),'eg-title-browser-')),
    args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND','--disable-sync','--no-first-run'] })
  try {
    report.browser = await browser.version()
    for (const detached of [false,true]) for (const language of ['en','zh']) {
      const dark = (language==='en')!==detached
      await exercise(browser,files,{language,detached,theme:dark?'dark':'light',density:dark?'comfortable':'compact'})
    }
    verify('no warnings, page errors, writes or unexpected requests',!report.errors.length && !report.unexpected.length)
    report.passed = true
    console.log('Task title checks', report.checks.length,'layouts and states',report.cases.length)
  } finally { await browser.close() }
}
main().catch(error=>{
  console.error(error.message,report.cases.at(-1),report.errors,report.unexpected)
  report.failure = error.message
  process.exitCode=1
}).finally(()=>writeFileSync(join(output,'report.json'),JSON.stringify(report,null,2)))
