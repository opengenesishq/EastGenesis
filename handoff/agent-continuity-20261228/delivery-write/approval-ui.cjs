'use strict'
// Run beside an isolated build and its source tree, with the app's dependencies.
// This harness mounts PermissionBar only, and supplies synthetic request objects.
const assert=require('node:assert/strict')
const path=require('node:path')
const fs=require('node:fs')
const os=require('node:os')
const {profileEnvironment}=require('./scripts/session-restart-loopback-required.cjs')
const fixture=[
"import {createRoot} from 'react-dom/client'",
"import {useStore} from './src/renderer/src/store'",
"import PermissionBar from './src/renderer/src/components/PermissionBar'",
"const app=createRoot(document.querySelector('#root'))",
"window.mount=(cfg)=>{",
" const {language,theme,request,density}=cfg",
" document.documentElement.dataset.theme=theme",
" document.documentElement.dataset.density=density",
" document.documentElement.lang=language",
" useStore.setState(s=>({settings:{...s.settings,language},activeId:'fixture',sessions:{fixture:{pendingPermissions:[request],permissionSync:'pending'}}}))",
" app.render(<article className='modern-workbench'><div className='chat'><PermissionBar sessionId='fixture' requests={[request]}/></div></article>)",
"}"
].join('\n')
const label=process.argv[2]||'checks'
assert(/^[a-z0-9-]+$/.test(label))
const dir=path.join(__dirname,'approval-ui-'+label)
fs.mkdirSync(dir)
const result={stage:'init',samples:[],requests:[],exceptions:[],warnings:[]}
const cases=[
  [360,520,'zh','light','normal','long'],
  [360,520,'en','dark','compact','long'],
  [640,460,'en','light','compact','empty'],
  [800,640,'zh','dark','normal','normal'],
  [1024,760,'zh','light','normal','extra'],
  [1024,760,'en','dark','normal','extra'],
  [1100,720,'zh','light','normal','other'],
  [1100,720,'en','dark','normal','malformed']
]
async function run() {
  result.stage='bundle'
  const root=__dirname
  const build=await require('esbuild').build({absWorkingDir:root,bundle:true,write:false,jsx:'automatic',
    platform:'browser',outfile:'fixture.js',stdin:{resolveDir:root,loader:'tsx',contents:fixture},
    define:{'process.env.NODE_ENV':'"production"','import.meta.env':'{}'},
    loader:{'.png':'dataurl','.svg':'dataurl','.webp':'dataurl','.jpg':'dataurl','.woff2':'dataurl','.ttf':'dataurl','.gif':'dataurl'}})
  const profile=fs.mkdtempSync(path.join(os.tmpdir(),'eg-approval-smoke-'))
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
    p.setDefaultTimeout(5000)
    p.on('pageerror',e=>{result.exceptions.push(e.name);console.error(e.name,e.message?.slice(0,100))})
    p.on('console',e=>{if (['warn','warning','error'].includes(e.type())) result.warnings.push(e.type())})
    await p.setContent('<!DOCTYPE html><html><meta charset=utf-8><body><div id=root></div></body></html>')
    await p.evaluate(()=>{
      for (const name of ['localStorage','sessionStorage']) Object.defineProperty(window,name,{value:{getItem:()=>null,setItem:()=>{},removeItem:()=>{},clear:()=>{}}})
    })
    const assets=path.join(root,'out/renderer/assets')
    for(const prefix of ['index','App','WorkbenchRoot','Markdown']){
      const css=fs.readdirSync(assets).filter(k=>k.startsWith(prefix+'-') && k.endsWith('.css'))
      for(const file of css) await p.addStyleTag({content:fs.readFileSync(path.join(assets,file),'utf8')})
    }
    await p.addScriptTag({content:build.outputFiles.find(f=>f.path.endsWith('.js')).text})
    for(const [width,height,language,theme,density,kind] of cases){
      result.stage='test-'+kind
      await p.setViewport({width,height})
      const long=kind==='long', extra=kind==='extra'||long
      const input={path:long?'docs/'+'a'.repeat(128)+' 报告.txt':'docs/review.txt',content:kind==='empty'?'':'  \t标题 "确认" <b data-example>纯文本</b>\n\nSecond line\\literal  \n'}
      if (extra) Object.assign(input,{mode:'replace',metadata:{description:'nested',apiKey:'MASK_ME'},Authorization:'MASK_ME',notes:'line one\nline two'})
      if (kind==='other') Object.assign(input,{token:'MASK_ME'})
      if (kind==='malformed') Object.assign(input,{content:19,password:'MASK_ME'})
      const request={toolName:kind==='other'?'read_file':'write_file',requestId:'sample-'+result.samples.length,
        riskLevel:extra?'high':undefined,input,decisionReason:'Fixture approval reason',capabilities:['workspaceWrite'],
        effectScope:{targetKind:'file_content',targetDigest:'test',summary:'Frozen review target'}}
      await p.evaluate(cfg=>window.mount(cfg),{request,language,density,theme})
      await p.waitForFunction(id=>document.querySelector('.permission-card') &&
        document.querySelector('.permission-title code')?.textContent===id.toolName &&
        JSON.parse(document.querySelector('.permission-detail')?.textContent||'{}').path===id.input.path,
        {},request)
      await p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true)))))
      const data=await p.evaluate(({request,kind})=>{
        const card=document.querySelector('.permission-card')
        const q=s=>card.querySelector(s)
        const info=q('.permission-info')
        const buttons=[...card.querySelectorAll('.permission-actions button')]
        const raw=q('.permission-detail')
        return {
          hasWrite:!!q('.permission-write'), path:q('.permission-write-path')?.textContent===request.input.path,
          exactText:q('.permission-write-content')?.textContent===request.input.content,
          noMarkup:!q('[data-example]'), empty:!!q('.permission-write-empty'),
          hasExtra:!!q('.permission-write-extra'),
          extraShown:q('.permission-write-extra')?.textContent.includes('replace')&&q('.permission-write-extra')?.textContent.includes('nested')&&q('.permission-write-extra')?.textContent.includes('line one\nline two'),
          hasRisk:!!q('.permission-write-risk'),protected:!card.textContent.includes('MASK_ME'),
          rawRedacted:raw.textContent.includes('[REDACTED]'),
          extraRedacted:q('.permission-write-extra')?.textContent.split('[REDACTED]').length===3,
          rawClosed:!q('.permission-write-raw')?.open,
          reasonKept:card.textContent.includes('Fixture approval reason'),
          scopeKept:card.textContent.includes('Frozen review target'),
          noClip:document.documentElement.scrollWidth<=innerWidth+1 && info.scrollWidth<=info.clientWidth+1,
          buttons:buttons.length,hit:buttons.every(b=>{const r=b.getBoundingClientRect();return b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))})
        }
      },{request,kind})
      result.samples.push({width,height,language,theme,density,kind,...data})
      assert(data.noMarkup && data.protected && data.reasonKept && data.noClip && data.buttons===2 && data.hit)
      if (kind==='malformed'||kind==='other') {
        assert(!data.hasWrite && data.rawRedacted)
        continue
      }
      assert(data.hasWrite && data.path && data.empty===(kind==='empty') && (data.empty||data.exactText))
      assert(data.rawClosed && data.scopeKept && data.hasRisk===extra && data.hasExtra===extra)
      if (extra) assert(data.rawRedacted && data.extraRedacted && data.extraShown)
      await p.focus('.permission-write-raw summary')
      await p.keyboard.press('Enter')
      await p.waitForFunction(()=>document.querySelector('.permission-write-raw')?.open===true)
      assert(await p.evaluate(()=>!document.querySelector('.permission-card').innerText.includes('MASK_ME')))
      await p.keyboard.press('Enter')
      await p.waitForFunction(()=>document.querySelector('.permission-write-raw')?.open===false)
    }
    assert.equal(result.requests.length,0)
    assert.equal(result.exceptions.length,0)
    result.stage='passed'
  } finally {await browser.close()}
}
run().catch(e=>{
  result.failure={name:e.name,line:e.stack.split('\n').map(s=>s.match(/\.cjs:(\d+):/i)?.[1]).filter(Boolean).slice(0,4)}
  console.error(e.name,e.message?.slice(0,100))
  process.exitCode=1
}).finally(()=>{
  fs.writeFileSync(path.join(dir,'result.json'),JSON.stringify(result,null,2))
  console.log(JSON.stringify({stage:result.stage,samples:result.samples.length,requests:result.requests,exceptions:result.exceptions,warnings:result.warnings,failure:result.failure}))
})
