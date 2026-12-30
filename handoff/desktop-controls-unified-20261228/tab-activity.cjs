'use strict'
// From a temporary copy. Stand-in preview and IPC. No real browser tabs or activity records.
const fs=require('node:fs'),p=require('node:path'),req=require('node:module').createRequire(p.resolve('package.json'))
const r=p.resolve('src/renderer/src'),destination=p.join(__dirname,'controls')
const out={scope:'BrowserTabStrip, HtmlFileWorkspace and ActivityCenter in a shared test fixture',checks:[],errors:[]}
const check=(name,actual,expected)=>out.checks.push({name,actual,expected,pass:JSON.stringify(actual)===JSON.stringify(expected)})
for(const f of ['BrowserTabStrip','FilePanel','HtmlFileWorkspace','PreviewRenderer','WorktreeMergeInspector','office-revision/OfficeRevisionEditor']){
 const code=fs.readFileSync(p.join(r,'components/workbench',f+'.tsx'),'utf8')
 check(f+' keyboard wiring',/onKeyDown=\{moveViewTabFocus\}/.test(code)&&code.includes('tabIndex={'),true)
}
const fixture=fs.readFileSync(p.join(__dirname,'views.tsx'),'utf8')
const mocks={'../../store':"export const useStore=f=>f({settings:{language:document.documentElement.lang}})",'../../store/activity-store':"export const useActivityStore=f=>f(window.activity);export const useActivitySubscription=()=>{}",'./local-site-preview-lifecycle':'export const trackLocalSitePreview=()=>{}','./PreviewRenderer':'export default ()=>null'}
async function run(){
 const built=await req('esbuild').build({stdin:{contents:fixture,resolveDir:r,loader:'tsx'},bundle:true,write:false,jsx:'automatic',outfile:'test.js',define:{'process.env.NODE_ENV':'"development"'},plugins:[{name:'in-memory',setup(b){
 b.onResolve({filter:/.*/},a=>Object.hasOwn(mocks,a.path)?{path:a.path,namespace:'mock'}:undefined)
 b.onLoad({filter:/.*/,namespace:'mock'},a=>({contents:mocks[a.path],loader:'js'}))
 }}]})
 const asset=suffix=>built.outputFiles.find(f=>f.path.endsWith(suffix)).text
 const browser=await req('puppeteer-core').launch({headless:true,executablePath:process.env.EG_CHROME||'C:/Program Files/Google/Chrome/Application/chrome.exe',args:['--disable-background-networking']})
 try{for(const [language,theme,density,width] of [['zh','light','comfortable',620],['en','dark','compact',360],['zh','dark','compact',320],['en','light','comfortable',800]]){
  const k=[language,theme,density,width].join('-')
  const page=await browser.newPage()
  page.on('pageerror',e=>out.errors.push(e.message))
  await page.setViewport({width,height:860})
  await page.setContent('<!doctype html><html data-theme="'+theme+'" data-density="'+density+'" lang="'+language+'"><body><main></main></body></html>')
  await page.addStyleTag({content:asset('.css')})
  await page.addScriptTag({content:asset('.js')})
  const tab='.browser-tabs-list [role=tab]', html='.html-file-tabs [role=tab]'
  await page.waitForSelector(tab);await page.waitForSelector('.activity-row')
  await page.screenshot({path:p.join(destination,'views-'+k+'.png')})
  const press=async key=>{await page.keyboard.press(key);await new Promise(ok=>setTimeout(ok,40))}
  const position=sel=>page.$$eval(sel,els=>els.indexOf(document.activeElement))
  await page.focus(tab)
  for(const [key,i] of [['ArrowLeft',2],['Home',0],['End',2],['ArrowRight',0],['ArrowRight',1]]){
    await press(key);check(k+' '+key,await position(tab),i)
  }
  check(k+' navigation has no IPC',await page.evaluate(()=>window.calls),[])
  await press('Enter');check(k+' select once',await page.evaluate(()=>window.calls),['B'])
  await page.focus('.browser-tab-close');await press('ArrowLeft')
  check(k+' close independent',await page.evaluate(()=>document.activeElement.matches('.browser-tab-close')),true)
  await page.focus(html);await press('ArrowRight')
  check(k+' HTML focus',await position(html),1)
  check(k+' no preview yet',await page.$('.html-file-static')===null,true)
  await press('Space')
  check(k+' preview on Space',!!await page.$('.html-file-static'),true)
  check(k+' tab stop',await page.$$eval(html,els=>els.map(e=>e.tabIndex)),[-1,0])
  check(k+' HTML height',await page.$eval(html,e=>e.offsetHeight),density==='compact'?28:32)
  check(k+' selected',await page.$$eval('.activity-filters [aria-pressed=true]',els=>els.map(e=>e.dataset.activityFilter)),['all'])
  await page.click('[data-activity-filter=waiting]')
  check(k+' filtered',await page.$$eval('.activity-row',els=>els.map(e=>e.dataset.activitySession)),['task1'])
  await page.click('[data-activity-filter=all]');await page.click('.activity-filters input')
  check(k+' include archived',await page.$$eval('.activity-row',els=>els.length),3)
  check(k+' no overflow',await page.$eval('.activity-center',e=>e.scrollWidth<=e.clientWidth),true)
  await page.close()
 }}finally{await browser.close()}
 const failed=out.checks.filter(c=>!c.pass)
 fs.writeFileSync(p.join(destination,'tab-activity.json'),JSON.stringify(out,null,2))
 console.log(out.checks.length,failed,out.errors)
 if(failed.length||out.errors.length)process.exitCode=1
}
run().catch(e=>{console.error(e);process.exitCode=1})
