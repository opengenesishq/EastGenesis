'use strict'
// Run at the EastGenesis project root. All reads are local, with a disposable offline browser.
const fs = require('node:fs'), path = require('node:path'), {pathToFileURL} = require('node:url')
const sha = file => require('node:crypto').createHash('sha256').update(fs.readFileSync(file)).digest('hex')
const assert = require('node:assert/strict')
const req = require('node:module').createRequire(path.resolve('package.json'))
const get = file => JSON.parse(fs.readFileSync(path.join(__dirname,file),'utf8'))
const build = get('build.json'), controls = get('controls.json'), changes = get('changes.json')
const panel = get('panels/after/report.json'), desktop = get('desktop/electron.json')
const chat = get('chat/after/summary.json'), more = get('chat/extra/summary.json')
assert.ok(build.input.stableAmongThree && build.input.previousKeyDigestsConfirmed && build.build.workspaceOutUnchanged)
assert.ok(build.build.runs.length===8 && build.build.runs.every(v=>v.exitCode===0))
assert.deepEqual(changes.files.map(r=>r.path).sort(),build.input.newOrChanged.slice().sort())
for(const {path:file,candidate} of changes.files)assert.equal(sha(file),candidate,file)
for(const {file,sha256} of panel.renders)assert.equal(sha(file),sha256,file)
for(const [file,hash] of Object.entries(get('chat/after/source.json').inputs))assert.equal(sha(file),hash,file)
for(const entry of get('panels/manifest.json').files)assert.equal(sha(path.join(__dirname,'panels',entry.path)),entry.sha256)
assert.equal(sha(path.join(__dirname,'panel-toggles.patch.zip')),'7c1d1c4545f4a38f3d43cd0e3ac7dcee00b85325370989c1035a88c3419100c1')
assert.equal(panel.passed,456)
assert.equal(panel.total,456)
assert.equal(get('panels/before/report.json').passed,338)
const alignment = {}
for(const mode of new Set(panel.observations.map(o=>o.m))){
  const row=label=>panel.observations.find(o=>o.label===label && o.m===mode).base
  const points=['side-on','side-close','dock-close'].map(label=>row(label).cx)
  assert.equal(new Set(points).size,1,mode)
  assert.ok(['side-on','dock-on','left-open','left-collapsed','drawer-open'].every(label=>row(label).cy===24),mode)
  for(const edge of ['side','dock'])assert.equal(row(edge+'-on').label,row(edge+'-close').label)
  alignment[mode]=points
}
assert.equal(Object.keys(alignment).length,4)
assert.deepEqual([desktop.finished,desktop.exit,desktop.errors.length,desktop.checks.length,desktop.checks.every(c=>c.pass)],[true,0,0,113,true])
assert.equal(desktop.outMain,build.build.sha256['out/main/index.js'])
assert.deepEqual([chat.directions,chat.behavior,chat.geometry,chat.menu,chat.nativeMarkers,more.ok],[24,24,24,8,0,20])
assert.equal(get('workbench/report.json').checks.length,135)
assert.deepEqual([controls.summaries,controls.panelSites.length],[64,6])
const review=async()=>{
  const browser=await req('puppeteer-core').launch({channel:'chrome',headless:true,args:['--disable-background-networking','--no-first-run','--disable-sync']})
  try{
    const page=await browser.newPage(),errors=[]
    page.on('pageerror',e=>errors.push(e.message))
    page.on('console',e=>{if(e.type()==='error')errors.push(e.text())})
    await page.setOfflineMode(true)
    await page.goto(pathToFileURL(path.join(__dirname,'review.html')).href)
    let samples=0
    for(const width of [1320,360]){
      await page.setViewport({width,height:820})
      for(let i=1;i<=7;i++){
        await page.click('nav button:nth-child('+i+')')
        const choices=await page.$eval('select',e=>e.hidden?['']:['before','after','both'])
        for(const choice of choices){
          if(choice)await page.select('select',choice)
          const seen=await page.evaluate(async()=>{
            const pictures=Array.from(document.images)
            await Promise.all(pictures.map(i=>i.decode()))
            return [pictures.length,document.documentElement.scrollWidth<=innerWidth]
          })
          assert.deepEqual(seen,[choice==='both'?2:1,true])
          samples++
        }
      }
    }
    assert.deepEqual(errors,[])
    console.log(JSON.stringify({files:changes.files.length,desktop:desktop.checks.length,panels:panel.total,alignment,chat:chat.rows,menu:chat.menu,extra:more.ok,workbench:135,review:samples,errors},null,2))
  }finally{await browser.close()}
}
review().catch(err=>{console.error(err);process.exitCode=1})
