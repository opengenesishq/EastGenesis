const path = require('node:path')
const fs = require('node:fs')
const assert = require('node:assert/strict')
const { pathToFileURL } = require('node:url')
const { createHash } = require('node:crypto')
const puppeteer = require('puppeteer-core')
const { PNG } = require('pngjs')
const where = path.resolve(__dirname, '..')
const tag = process.argv[2] || 'r402'
assert(['r402','r403'].includes(tag))
const current = tag === 'r403'
const folder = current ? path.join(__dirname,tag) : __dirname
const basename = '桌面协作一页图解' + (current ? '-R403' : '')
fs.mkdirSync(folder,{recursive:true})
const board = path.join(where, '..', 'board.html')
const tasks = path.join(where, '..', 'tasks.html')
const report = {status:'started',images:[],checks:[],network:0}
const sha = body => createHash('sha256').update(body).digest('hex')
const url = path => pathToFileURL(path).href
const read = file => fs.readFileSync(file)
const readJson = file => JSON.parse(read(file).toString())
const handout = path.join(where,basename + '.html')
const longGuide = path.join(where, '上手', '桌面协作上手.html')
const drill = path.join(where, '上手', '双开关练习.html')
const allowed = new Set([board,tasks,handout,longGuide,drill,path.resolve(where,'../../../resources/icon.png')].map(url))

async function createPage(browser) {
  const page = await browser.newPage()
  await page.setRequestInterception(true)
  page.on('request', req => {
    if (allowed.has(req.url().split('#')[0]) || req.url().startsWith('data:')) return void req.continue()
    report.network++
    void req.abort()
  })
  page.on('pageerror', error => { throw error })
  return page
}

async function captureBoard(page) {
  await page.setViewport({width:435, height:850, deviceScaleFactor:1})
  await page.goto(url(board))
  await page.type('#q','DS-04')
  assert.equal(await page.$eval('#DS-04', n => n.hidden),false)
  const rect = await page.$eval('.fields', el => {
    el.scrollIntoView({block:'center'})
    const r=el.getBoundingClientRect()
    return { x:Math.round(r.x+scrollX)-4,y:Math.round(r.y+scrollY)-4,
             width:Math.round(r.width)+8,height:Math.round(r.height)+8 }
  })
  const file = path.join(folder,'board-search.png')
  await page.screenshot({path:file,clip:rect})
  report.board = {input:sha(read(board)), screenshot:sha(read(file)), ...rect}
  assert.equal(await page.$$eval('.issue:not([hidden])', nodes=>nodes.length),1)
  await page.$eval('#DS-04 summary', n=>n.scrollIntoView({block:'center'}))
  await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))))
  await page.click('#DS-04 summary .name')
  await page.waitForFunction(()=>document.querySelector('#DS-04').open, { timeout:3000 })
  await page.click('#reset')
  assert.equal(await page.$eval('#q', n => n.value),'')
  console.log('Board screenshot',report.board)
}

function assemble() {
  const ui = path.join(where,'..','ui-probes',tag)
  const identity = readJson(path.join(where,tag,'candidate.json'))
  report.version = identity
  const proof = readJson(path.join(where,tag,'cold-1','proof.json'))
  const core = readJson(path.join(where,tag,'core','proof.json'))
  assert.equal(proof.source, identity.source)
  assert.equal(proof.build,identity.build)
  assert.equal(proof.exercise,sha(read(drill)))
  assert.equal(core.unchanged,true)
  assert.equal(core.source,identity.source)
  assert.equal(core.compiled,identity.build)
  assert.equal(core.result,sha(read(path.join(where,tag,'core','raw','report.json'))))
  assert.equal(proof.status,'passed')
  assert.equal(proof.record,sha(read(path.join(where,tag,'cold-1','result.json'))))
  report.sources = { core:core.status, individual:[] }
  for (const scenario of ['desktop/midstop','step/chat-assist','lesson/practice']) {
    const file=path.join(where,tag,'core','raw',scenario,'result.json')
    const item=readJson(file)
    assert.equal(item.stage,'passed')
    assert(item.exits.length && item.exits.every(code=>code===0))
    if(scenario==='desktop/midstop') assert(item.historyVerified && item.indicator.unchangedRequest)
    report.sources.individual.push({scenario,result:sha(read(file))})
  }
  if(current) {
    const cold = readJson(path.join(where,tag,'cold-review.json'))
    assert.deepEqual(cold.candidate,identity)
    assert.equal(cold.status,'failed')
    assert.equal(cold.firstReadWithoutRefresh,0)
    assert.equal(cold.practiceCompleted,3)
    assert.equal(cold.trials,3)
    assert.equal(cold.runs[0].proof,sha(read(path.join(where,tag,'cold-1','proof.json'))))
    assert.equal(core.status,'failed')
    report.sources.cold=cold.status
  } else assert.equal(core.status,'passed')
  assert.equal(core.manifest,identity.manifest)
  assert.equal(sha(read(path.join(ui,'manifest.json'))),identity.manifest)
  const source = readJson(path.join(ui,'ui-only.json'))
  assert.equal(source.manifestSha256,identity.manifest)
  assert.equal(source.summarySha256,sha(read(path.join(ui,'summary.json'))))
  const home = 'filters/360-zh-light-comfortable-home.png'
  assert(read(path.join(ui,'summary.json')).toString().includes(sha(read(path.join(ui,home)))))
  const logo = 'resources/eastgenesis/favicon-32.png'
  assert.equal(readJson(path.join(ui,'manifest.json')).files[logo],sha(read(path.resolve(where,'../../..',logo))))
  const clips = [
    ['logo','../../../'+logo,null,''],
    ['entry','../ui-probes/r402/'+home,[0,212,360,119],'新任务输入框下，麦克风左侧是桌面协作图标'],
    ['done','r402/cold-1/complete.png',[11,13,377,200],'自己做页两个目标均已核对，进度 2 / 2'],
    ['help','r402/core/raw/step/chat-assist/practice.png',[752,514,375,165],'教我这一步和帮我这一步位于停止核对上方'],
    ['stop','r402/core/raw/lesson/practice/progress.png',null,'练习浮条右侧是停止'],
    ['takeover','r402/core/raw/desktop/midstop/hud.png',null,'协作浮条左侧返回任务，右侧接管'],
    ['receipt','r402/core/raw/desktop/midstop/receipt-reopened.png',[397,312,383,132],'重开记录，第一步文字回读一致，第二步已取消未执行'],
    ['board','quick/board-search.png',null,'验收看板搜索栏输入 DS-04，下方有重置按钮']
  ]
  let html = read(path.join(__dirname,'guide.html.in')).toString()
  if(current) html=html.replace('R402 隔离测试','R403 隔离测试')
    .replace('选中「双开关练习」。','选中「双开关练习」。</p><p><em>首次读取失败时</em>，核对练习窗口仍在，点「刷新」再选一次。R403 首轮三次都需要刷新。')
  for (const [id,src,bounds,alt] of clips) {
    const rel=current && id==='board'?'quick/r403/board-search.png':src.replace('r402/',tag+'/')
    const bytes = read(path.resolve(where,rel))
    const image = PNG.sync.read(bytes)
    const [x,y,w,h] = bounds || [0,0,image.width,image.height]
    assert(x+w <= image.width && y+h <= image.height)
    const crop = new PNG({width:w,height:h})
    PNG.bitblt(image,crop,x,y,w,h,0,0)
    const png = PNG.sync.write(crop)
    report.images.push({id,file:rel,bounds:[x,y,w,h],original:sha(bytes),sha256:sha(png)})
    html = html.replace('@@'+id+'@@','<img alt="'+alt+'" src="data:image/png;base64,'+png.toString('base64')+'" width="'+w+'" height="'+h+'">')
  }
  assert(!html.includes('@@'))
  fs.writeFileSync(handout,html)
  report.html = sha(read(handout))
}

async function check(page) {
  let links
  for (const width of [360,768,980]) {
    await page.setViewport({width,height:900,deviceScaleFactor:1})
    await page.goto(url(handout))
    await page.evaluate(async()=>Promise.all(Array.from(document.images,i=>i.decode())))
    const view = await page.evaluate(()=>({
      width:document.documentElement.scrollWidth,
      height:document.documentElement.scrollHeight,
      images:Array.from(document.images,i=>({src:i.src.split(',')[1],good:i.complete && i.naturalWidth>0 && i.width<=i.naturalWidth && (!i.closest('figure') || !!i.alt)})),
      links:Array.from(document.links,a=>a.href), sections:document.querySelectorAll('section').length
    }))
    assert.equal(view.width,width)
    assert.equal(view.sections,5)
    assert.equal(view.images.length,report.images.length)
    view.images.forEach((img,i)=>{ assert(img.good);assert.equal(sha(Buffer.from(img.src,'base64')),report.images[i].sha256) })
    links = view.links
    assert.deepEqual(links,[url(drill),url(board)+'#DS-04',url(tasks)+'#task-DS-04',url(longGuide)])
    if (width===980) {
      const output = path.join(where,basename+'.png')
      await page.screenshot({path:output,fullPage:true})
      report.png = sha(read(output))
    } else if(width===360) await page.screenshot({path:path.join(folder,'mobile.png'),fullPage:true})
    for (const href of links) {
      await page.keyboard.press('Tab')
      assert.equal(await page.evaluate(()=>document.activeElement.href),href)
    }
    report.checks.push({width,height:view.height,links:links.length,tabOrder:'passed'})
  }
  await page.setViewport({width:794,height:1123})
  await page.emulateMediaType('print')
  report.print = await page.$eval('main',n=>{const r=n.getBoundingClientRect();return {width:Math.ceil(r.width),height:Math.ceil(r.height)}})
  assert(report.print.width<=725 && report.print.height<=1054,'A4 printable area exceeded')
  await page.emulateMediaType('screen')
  report.destinations=[]
  for(const href of links) {
    await page.goto(href,{waitUntil:'load'})
    if(href.endsWith('DS-04')) {
      const id=href.split('#')[1]
      await page.waitForFunction(id=>document.getElementById(id)?.open,{timeout:3500},id)
      await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))))
      const focus=()=>page.evaluate(()=>document.activeElement.closest('details')?.id)
      const immediate=(await focus())===id
      if(!immediate)await page.keyboard.press('Tab')
      assert.equal(await focus(),id)
      report.destinations.push({id,opened:true,initialFocus:immediate,oneTabRequired:!immediate})
    } else if(href===url(drill)) {
      for(const [id,key,count] of [['copy','Space',1],['grid','Space',2],['reset','Enter',0]]) {
        await page.keyboard.press('Tab')
        assert.equal(await page.evaluate(()=>document.activeElement.id),id)
        await page.keyboard.press(key)
        assert(await page.$eval('output',(n,count)=>n.textContent.includes(count+' / 2'),count))
      }
      await page.click('#copy')
      await page.click('#grid')
      assert(await page.$eval('output',n=>n.textContent.includes('2 / 2')))
      await page.click('#reset')
      assert(await page.$eval('output',n=>n.textContent.includes('0 / 2')))
      report.exercise = { keyboard: 'passed', click: 'passed', reset: 'passed' }
    } else assert.equal(await page.evaluate(()=>document.images.length),12)
  }
  for(const item of [board,tasks]) {
    const id=(item===board?'':'task-')+'E2E-02'
    await page.goto(url(item)+'#'+id)
    await page.waitForFunction(id=>document.getElementById(id)?.open,{timeout:3500},id)
    report.destinations.push({id,opened:true})
  }
  assert.equal(report.network,0)
  report.status='passed'
  fs.writeFileSync(path.join(folder,'proof.json'),JSON.stringify(report,null,2)+'\n')
  console.log(JSON.stringify({checks:report.checks,print:report.print,network:report.network,html:report.html,png:report.png}))
}

;(async()=>{
  const browser=await puppeteer.launch({channel:'chrome',headless:true,pipe:true,args:['--disable-background-networking','--disable-extensions','--disable-sync','--no-first-run']})
  try {
    const page = await createPage(browser)
    await captureBoard(page)
    assemble()
    await check(page)
  } finally {await browser.close()}
})().catch(e=>{ console.error(e, report.print); process.exitCode=1 })
