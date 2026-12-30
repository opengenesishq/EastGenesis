'use strict'
// 在项目根目录执行 node test-results/desktop-button-audit-20261228/verify.cjs [同源独立构建的根目录]
const fs=require('node:fs'),p=require('node:path'),{pathToFileURL,fileURLToPath}=require('node:url'),assert=require('node:assert/strict'),crypto=require('node:crypto')
const pp=require('node:module').createRequire(p.resolve('package.json'))('puppeteer-core')
const file=f=>p.join(__dirname,f),read=n=>JSON.parse(fs.readFileSync(file(n),'utf8')),hash=b=>crypto.createHash('sha256').update(b).digest('hex'),sha=f=>hash(fs.readFileSync(f))
const log={source:{},observations:{},html:{},errors:[]}
const history=read('../desktop-panel-toggles-20261228/build.json')
function digest(folder,names){
 const manifest={}
 function visit(s){const path=p.join(folder,s);if(!fs.existsSync(path))return
 if(fs.lstatSync(path).isDirectory())for(const name of fs.readdirSync(path))visit(s+'/'+name)
 else manifest[s]=sha(path)}
 for(const name of names)visit(name)
 return hash(Object.keys(manifest).sort().map(k=>k+'\t'+manifest[k]+'\n').join(''))
}
async function main(){
 const b=history.input.rootDigests.workspace, fields=history.input.files
 log.source.workspace=digest(process.cwd(),fields)
 assert.equal(log.source.workspace,b)
 log.source.previousDigest=b
 if(process.argv[2]){
  log.source.isolatedSource=digest(process.argv[2],fields)
  log.source.isolatedOut=digest(process.argv[2],['out'])
  assert.equal(log.source.isolatedSource,b)
  assert.equal(log.source.isolatedOut,history.build.outDigest)
 }
 log.source.workspaceOut=digest(process.cwd(),['out'])
 const inv=read('inventory.json'),a=read('desktop/electron.json'),r=read('render/electron.json'),s=read('settings/measure.json'),ap=read('approval/measurement.json'),c=read('close/summary.json'),co=read('composer/measurements.json'),mo=read('more/measurements.json'),w=read('workbench/run-YLlCVv/buttons.json')
 assert.equal(inv.buttons.length,682)
 assert.equal(inv.buttons.filter(r=>r.legacy).length,418)
 assert.equal(new Set(inv.buttons.map(b=>b.file+':'+b.line+':'+b.column)).size,682)
 assert.equal(r.outMain,history.build.sha256['out/main/index.js'])
 assert.deepEqual(a.frames.map(f=>f.base),r.frames.map(f=>f.base))
 for(const j of [a,r]){assert.equal(j.frames.length,48);assert.equal(j.errors.length+j.externalRequestsBlocked+j.exit,0);assert(j.finished&&j.checks.every(v=>v.pass))}
 for (const f of r.frames){assert(f.base.hit&&f.hover.hover&&f.focus.focus);for(const name of [f.key+'.png',f.hover.png,f.focus.png])assert(fs.existsSync(file('render/'+name)))}
 assert.equal(s.result.length,56);assert.equal(s.errors.length+s.requests.length,0)
 for(const j of s.result)for(const [key,x] of Object.entries(j.states)){assert(x.hit&&!x.disabled&&x.focus===(key==='focus')&&x.hover===(key==='hover'));assert(fs.existsSync(file('settings/archive/'+x.image)))}
 assert.equal(read('settings/source-identity.json').mismatch.length,0)
 assert.equal(ap.records.length,96);assert.equal(ap.errors.length+ap.blocked.length+ap.forbidden.length,0)
 assert.equal(co.summary.hit,120);assert.equal(mo.summary.hit,20)
 for(const j of [co,mo]){assert.equal(j.summary.errors+j.summary.network,0);assert.equal(j.summary.hover,j.summary.controls);assert.equal(j.summary.tab,j.summary.controls)}
 assert.equal(w.frames.length,36);assert.equal(w.errors.length,0)
 for(const line of fs.readFileSync(file('workbench/sha256.txt'),'utf8').trim().split(/\r?\n/)){
 const [_,expected,n]=line.match(/^([a-f\d]{64})\s+(.+)/);assert.equal(sha(file('workbench/'+n)),expected)}
 const ratios=read('close/verification/report.json').observations.map(r=>Number(r.ratio.toFixed(2)))
 assert.deepEqual(ratios,[1.51,1.95])
 log.observations={scope:'Capture checks only. These do not constitute a release or visual acceptance.',sites:inv.summary.sites,styleCandidates:inv.summary.styleCandidates,electronBothRunsSame48Base:true,settingsStates:s.result.length*3,approvalWithControls:ap.records.length,closeCases:read('close/controls/report.json').observations.length,deleteHoverRatios:ratios,composer:co.summary,more:mo.summary,workbenchFrames:w.frames.length}
 const browser=await pp.launch({executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,args:['--disable-background-networking','--disable-sync','--no-first-run']})
 try {
 const page=await browser.newPage(),url=pathToFileURL(file('review.html')).href
 await page.setRequestInterception(true)
 page.on('request',r=>{if(!/^(file:|data:|about:)/.test(r.url())){log.errors.push('External resource');return r.abort()}return r.continue()})
 page.on('pageerror',e=>log.errors.push(e.message))
 page.on('console',m=>{if(m.type()==='error')log.errors.push(m.text())})
 const visit=async (width,q='')=>{
  await page.setViewport({width,height:900,deviceScaleFactor:1});await page.goto(url+q)
  await page.evaluate(async()=>{await window.drawn;await document.fonts.ready})
  assert.equal(await page.$$eval('#rows .cell',els=>els.length),17)
 }
 await visit(1200,'?print')
 await (await page.$('#hero')).screenshot({path:file('comparison.png')})
 for(const width of [1320,360,768]){
  await visit(width)
  const max=async()=>{const [w,h]=await page.evaluate(()=>[document.documentElement.scrollWidth,window.innerWidth]);assert(w<=h,'Overflow '+w+'/'+h)}
  await max()
  await page.click('#filters button:nth-child(3)')
  assert.equal(await page.$$eval('#moreRows .row:not([hidden])',a=>a.length),4)
  await page.click('#filters button');await page.click('[data-page=desk]')
  for(const theme of ['light','dark'])for(const density of ['comfortable','compact']){
   await page.select('#theme',theme);await page.select('#density',density)
   assert.equal(await page.$$eval('#livecards img',async els=>{await Promise.all(els.map(e=>e.decode()));return els.length}),24)
   await max()
  }
  const hrefs=await page.$$eval('a',a=>a.map(e=>e.href))
  for(const href of hrefs){assert(/^file:/.test(href));if(fileURLToPath(href)!==file('verification.json'))assert(fs.existsSync(fileURLToPath(href)),'Missing '+href)}
  await page.click('[data-page=data]');await max()
  const counts=async()=>page.$eval('#counts',e=>e.textContent)
  assert((await counts()).includes('682 处'));await page.click('#next');assert((await counts()).includes('25–48'))
  await page.click('#prev');await page.select('#kind','legacy');assert((await counts()).includes('418 处'))
  await page.select('#kind','');await page.type('#q','RefreshCw');assert((await counts()).includes('22 处'));await max()
  log.html[width]={cards:await page.$$eval('#moreRows article',a=>a.length),links:hrefs.length,search:'RefreshCw 22',legacy:418,paging:true,desktopModes:4,noPageOverflow:true}
 }
 assert.deepEqual(log.errors,[])
 }finally{await browser.close()}
 const png=fs.readdirSync(__dirname,{recursive:true}).filter(n=>/\.png$/.test(n))
 for(const f of png){let b=fs.readFileSync(file(f));assert.equal(b.readUInt32BE(0),0x89504e47);assert(b.readUInt32BE(16)>0&&b.readUInt32BE(20)>0);assert.equal(b.toString('ascii',b.length-8,b.length-4),'IEND')}
 log.pngFiles=png.length
 assert.equal(log.source.workspace,digest(process.cwd(),fields))
 assert.equal(log.source.workspaceOut,digest(process.cwd(),['out']))
 log.checkedAt=new Date().toISOString()
 fs.writeFileSync(file('verification.json'),JSON.stringify(log,null,2)+'\n')
 assert(fs.existsSync(file('verification.json')))
 console.log(log)
}
main().catch(e=>{console.error(e.message.slice(0,900),e.stack?.split('\n').slice(-3),log.errors);process.exitCode=1})
