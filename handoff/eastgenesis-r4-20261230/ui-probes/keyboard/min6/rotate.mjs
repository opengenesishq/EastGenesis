// Offline browser check of the two reviewed bare controls and the clickable image.
// Uses the real DesktopAssistPanel, design system and CSS. Only data/desktop IPC are simulated.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { checkRenderer } from '../scripts/fixtures/desktop-renderer.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const source = `
  import { createRoot } from 'react-dom/client'
  import './src/renderer/src/design-system/design-tokens.css'
  import './src/renderer/src/styles.css'
  import './src/renderer/src/components/codex-desktop-shell.css'
  import './src/renderer/src/components/desktop-assist/desktop-assist.css'
  import Panel from './src/renderer/src/components/desktop-assist/DesktopAssistPanel'
  if (!crypto.randomUUID) crypto.randomUUID = () => 'offline-draft'
  const root = createRoot(document.getElementById('root'))
  window.forbidden = []
  window.observed = []
  const targets = [{key:'a',title:'North',app:'Alpha'}, {key:'b',title:'South',app:'Beta'}]
  // Rotated handles intentionally collide on visible title and app when returning.
  const preview = document.createElement('canvas')
  preview.width = 400
  preview.height = 200
  const ctx = preview.getContext('2d')
  ctx.fillStyle = '#f3f6fa'
  ctx.fillRect(0,0,400,200)
  ctx.fillStyle = '#bdd3fd'
  ctx.fillRect(135,55,130,90)
  ctx.fillStyle = '#0a2e64'
  ctx.font = '16px sans-serif'
  ctx.fillText('Save copy',160,105)
  const actions = []
  const controls = [
    {ref:'A1', role:'Group', label:'Outer', rect:{x:0,y:0,width:400,height:180}, actions},
    {ref:'B2', role:'Button', label:'Save copy', rect:{x:135,y:55,width:130,height:90}, actions},
    {ref:'C3', role:'Edit', label:'Subject', rect:{x:10,y:20,width:100,height:24}, actions}
  ]
  window.agentDesk = new Proxy({
    listDesktopTargets:async () => window.listed++
      ? [{key:'r1',title:'South',app:'Beta'},{key:'r2',title:'South',app:'Beta'}]
      : targets,
    releaseDesktopTarget:async () => {},
    observeDesktopTarget:async key => {
      window.observed.push(key)
      if(window.delay) await new Promise(resolve=>{window.release=resolve})
      return {controls,target:targets.find(t=>t.key===key),revision:'1',preview:preview.toDataURL(),
              width:400,height:200,capturedAt:Date.now(),truncated:false}
    }
  }, {get:(service,key) => key in service ? service[key] : async () => { window.forbidden.push(String(key)) }})
  window.present = (language,theme) => {
    document.documentElement.lang = language
    Object.assign(document.documentElement.dataset,{theme,density:theme==='dark'?'compact':'comfortable'})
    window.listed = 0
    window.state = {settings:{language,guiAutomationEnabled:true},providers:[]}
    root.render(<Panel key={language+theme} seed="" close={()=>window.forbidden.push('close')} />)
  }
`
const entry = {
  name: 'assist-keyboard-snapshot',
  setup(build) {
    build.onResolve({filter:/practice-frames\.js\?url&no-inline$/}, () => ({path:'practice-frames.js',namespace:'audio-url'}))
    build.onLoad({filter:/.*/,namespace:'audio-url'}, () => ({contents:"export default 'about:blank'",loader:'js'}))
    build.onResolve({filter:/assist-keyboard\.jsx$/}, () => ({path:'assist-keyboard.jsx',namespace:'snapshot'}))
    build.onResolve({filter:/^(?:\.\.\/)+store$/}, () => ({path:'store.jsx',namespace:'snapshot'}))
    build.onLoad({filter:/.*/,namespace:'snapshot'}, ({path}) => ({
      contents: path === 'store.jsx' ? 'export const useStore = pick => pick(window.state)' : source,
      loader:'jsx',resolveDir:root
    }))
  }
}

await checkRenderer('assist-keyboard.jsx', async ({page,settle,check,report,shot}) => {
  report.scope = 'Real keyboard input in offline Chromium, simulated application windows. No access to desktop, audio or providers.'
  report.inputs = Object.fromEntries(['scripts/desktop-assist-keyboard-required.mjs','scripts/fixtures/desktop-renderer.mjs',
    'src/renderer/src/components/desktop-assist/DesktopAssistPanel.tsx','src/renderer/src/components/desktop-assist/desktop-assist.css',
    'src/renderer/src/design-system/components/Button.tsx','src/renderer/src/design-system/components.css',
    'src/renderer/src/styles.css','src/renderer/src/design-system/design-tokens.css'].map(path =>
      [path,createHash('sha256').update(readFileSync(new URL('../'+path,import.meta.url))).digest('hex')]))
  const tasks = [
    ['zh','light',360,'Enter'],['en','dark',1080,'Space'],
    ['zh','dark',1080,'Space'],['en','light',360,'Enter']
  ]
  const press = async key => { await page.keyboard.press(key); await settle() }
  const tabTo = async selector => {
    for (let n=0;n<24;n++) {
      if (await page.evaluate(s => document.activeElement?.matches(s),selector)) return true
      await page.keyboard.press('Tab')
    }
    return false
  }
  const visible = selector => page.$eval(selector, el => {
    const style = getComputedStyle(el)
    const r = el.getBoundingClientRect()
    const hit = document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)
    return document.activeElement===el && el.matches(':focus-visible') && style.outlineStyle !== 'none'
      && parseFloat(style.outlineWidth)>=2 && style.outlineColor!=='rgba(0, 0, 0, 0)' && r.width>0
      && r.left>=0 && r.right<=innerWidth && el.contains(hit)
  })
  report.transitions = []
  const record = async (label,selector) => {
    const item = await page.evaluate(s => {
      const el = document.activeElement
      return {actual:el.tagName, ok:el.matches(s) && !!el.closest('[role=dialog]') && el.matches(':focus-visible')}
    },selector)
    report.transitions.push({label, ...item})
  }
  const accessible = async (selector, tokens) => {
    const handle = await page.$(selector)
    const node = await page.accessibility.snapshot({root:handle,interestingOnly:false})
    return node?.role==='button' && tokens.every(t=>node.name.includes(t))
  }
  const target = '[data-desktop-target="b"]'
  const control = '[data-assist-ref="B2"]'
  const state = () => page.evaluate(() => [
    [...document.querySelectorAll('[data-assist-ref][aria-pressed="true"]')].map(x=>x.dataset.assistRef).join(','),
    document.querySelector('.da-outline span')?.textContent || '',
    document.querySelector('[data-assist-start]')?.disabled
  ].join('/'))
  const cleanButtons = selector => page.$$eval(selector, nodes => nodes.length>0 && nodes.every(n =>
    n.tagName==='BUTTON' && n.type==='button' && n.tabIndex===0 && n.textContent.trim()
    && !n.querySelector('input,button,select,textarea,a[href],[role=button],[tabindex]')
    && !n.parentElement.closest('button,label,a[href]')))
  for (const [lang,theme,width,key] of tasks) {
    const label = lang+' '+theme+' '+width+' '
    await page.setViewport({width,height:810})
    await page.evaluate((...args) => window.present(...args),lang,theme)
    await page.waitForSelector(target)
    await settle()
    const n = await page.evaluate(() => window.observed.length)
    check(await cleanButtons('.da-window'),label+'window semantics, accessible name and no nested actions')
    check(await tabTo(target),label+'window reachable using Tab')
    await settle()
    check(await visible(target),label+'window focus visible')
    check(await accessible(target,['Beta','South']),label+'named window action')
    await press(key)
    await page.waitForSelector(control)
    await settle()
    check(await page.evaluate(n=>window.observed.length===n+1 && window.observed.at(-1)==='b',n),label+'open once')
    await record(label+'filter after entering preview','.da-review input[type=search]')
    check(await accessible(control,['B2','Save copy']),label+'named control action')
    check(await cleanButtons('.da-control'),label+'control semantics, accessible name and no nested actions')
    check(await page.$eval('.da-picture img',img=>img.alt.trim() && img.tabIndex<0),label+'preview describes list alternative')
    check(await state()==='//true',label+'no preselection or start')
    check(await tabTo(control),label+'inner control reachable using Tab')
    await settle()
    check(await visible(control),label+'control focus visible')
    await press(key)
    check(await state()==='B2/B2/true' && await visible(control),label+'keyboard selects once, remains focused')
    await shot(lang+'-'+width)
    await press(key==='Enter'?'Space':'Enter')
    check(await state()==='//true',label+'other key deselects once')
    await page.click('.da-picture img')
    await settle()
    check(await state()==='B2/B2/true',label+'nested image hit picks smallest, same as keyboard')
    await page.click('[data-assist-restrict]')
    await settle()
    check(await cleanButtons('.da-control') && await page.$eval('[data-share-ref="B2"]',x=>
      x.checked && x.parentElement.querySelector('button') && !x.closest('button')),label+'independent sharing checkbox')
    await page.click('[data-share-ref="B2"]')
    await settle()
    check(await state()==='//true',label+'unsharing clears pointer without action')
    const field = '.da-review input[type=search]'
    await page.type(field,'save')
    await settle()
    check(await page.$$eval('.da-control',els=>els.length===1 && els[0].dataset.assistRef==='B2'),label+'filter match')
    check(await tabTo(control),label+'filtered control reachable')
    await press(key)
    check(await state()==='B2/B2/true' && await page.$eval('[data-share-ref="B2"]',x=>x.checked),
      label+'keyboard reselects and checks the matching control')
    await page.click('[data-assist-follow]')
    await settle()
    check(await page.$eval('[data-assist-ref="B2"]',el=>el.disabled),label+'disabled during local monitoring')
    await page.click('.da-picture img',{offset:{x:16,y:64}})
    await settle()
    check(await state()==='B2/B2/true',label+'disabled preview cannot switch selection')
    await page.click('[data-assist-follow]')
    await settle()
    check(await tabTo('[data-assist-back]'),label+'return with Tab')
    await press('Enter')
    await page.waitForSelector('[data-desktop-target="r2"]')
    await settle()
    await record(label+'focus search after key rotation','.da-choose input[type=search]')
    check(await page.evaluate(n=>window.observed.length===n+1,n),label+'no implicit selection')
    check(await page.evaluate(()=>window.forbidden.length===0),label+'no dispatch or desktop action')
  }
  await page.evaluate(()=>{window.delay=true; window.present('zh','light')})
  await page.waitForSelector(target)
  await settle()
  check(await tabTo(target),'delayed target reachable')
  await press('Enter')
  check(await tabTo('[data-assist-cancel]'),'pending read leaves cancel reachable')
  await page.evaluate(()=>window.release())
  await page.waitForSelector(control)
  await settle()
  await record('delayed reply respects explicit keyboard focus','[data-assist-cancel]')
  check(await page.evaluate(()=>window.forbidden.length===0),'delayed request no IPC side effects')
  for (const step of report.transitions) check(step.ok,step.label)
}, [entry])
