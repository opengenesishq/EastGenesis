'use strict'
const p=require('node:path'),fs=require('node:fs'),a=require('node:assert/strict'),url=require('node:url')
const {execFileSync}=require('node:child_process'),chrome=require('puppeteer-core')
const at=name=>p.join(__dirname,name)
const rows=JSON.parse(execFileSync('python',['-S','-c','import csv,json,sys;print(json.dumps(list(csv.DictReader(open(sys.argv[1],encoding="utf-8-sig",newline="")))))',at('current.csv')],{encoding:'utf8'}))
a.equal(rows.length,43)
const expected=rows.map(x=>[x.编号,x.当前状态,x.目标,x.本轮证据,x.下一步,x.原验收条件,x.优先级+'　·　'+x.建议负责方向])
const results={sizes:[],filters:{},external:[],errors:[],missing:[]}
;(async()=>{
 const browser=await chrome.launch({channel:'chrome',headless:true,args:['--disable-background-networking']})
 try{
  const page=await browser.newPage()
  await page.setOfflineMode(true)
  page.on('request',r=>{if(!/^(file|data|blob):/.test(r.url()))results.external.push('unexpected')})
  page.on('pageerror',err=>results.errors.push(err.message))
  await page.goto(url.pathToFileURL(at('board.html')).href)
  const listed=await page.$$eval('details',els=>els.map(e=>[e.id,e.dataset.state,e.querySelector('summary b').textContent,...Array.from(e.querySelectorAll('article p,footer span'),x=>x.textContent.trim())]))
  const mismatches=listed.map((xx,i)=>xx.map((x,j)=>x===expected[i][j]?null:[xx[0],j]).filter(Boolean)).flat()
  a.deepEqual(mismatches,[]);a.equal(listed.length,43)
  const sources=await page.$$eval('details',els=>els.map(e=>Array.from(e.querySelectorAll('a'),x=>x.getAttribute('href'))))
  results.sourcesMissing=rows.filter((r,i)=>!sources[i].includes(r.证据)).map(r=>r.编号)
  const count=()=>page.$$eval('details:not([hidden])',els=>els.length)
  const buttons=await page.$$eval('button[data-filter]',els=>els.map(x=>[x.dataset.filter,Number(x.textContent.split(' ').at(-1))]))
  a.equal(buttons.length,7)
  for(const [key,n] of buttons.reverse()){
   await page.click('[data-filter="'+key+'"]')
   results.filters[key]=await count();a.equal(results.filters[key],n)
   a.equal(n,rows.filter(r=>key==='全部'||r.当前状态===key).length)
  }
  for(const [term,number] of [['goal-01',1],['DS-01 触摸',1],['ZZZ-no-result',0],['',43]]){
    await page.$eval('input',(e,t)=>{e.value=t;e.dispatchEvent(new Event('input'))},term)
    a.equal(await count(),number)
  }
  results.search=4
  await page.click('#updated')
  const updatedRows=rows.filter(r=>!r.本轮证据.startsWith('沿用')).map(r=>r.编号)
  a.equal(updatedRows.length,17)
  a.deepEqual(await page.$$eval('details:not([hidden])',els=>els.map(el=>el.id)), updatedRows)
  results.updated=updatedRows
  await page.click('[data-filter="发布阻断"]')
  a.equal(await count(),1)
  await page.click('.checkline a')
  await page.waitForFunction(()=>document.querySelector('#PACK-02').open && !document.querySelector('#PACK-02').hidden)
  a.equal(await count(),43)
  a.equal(await page.$eval('#updated',el=>el.checked),false)
  await page.keyboard.press('Enter')
  a.equal(await page.$eval('#PACK-02',el=>el.open),false)
  await page.click('.checkline a')
  await page.waitForFunction(()=>document.querySelector('#PACK-02').open)
  results.jump=true
  await page.click('#MODE-01 summary')
  a.equal(await page.$eval('#MODE-01',e=>e.open),true)
  await page.keyboard.press('Enter')
  a.equal(await page.$eval('#MODE-01',e=>e.open),false)
  for(const width of [320,344,360,390,600,760,900,920,1320]){
   await page.setViewport({width,height:720})
   const widths=await page.evaluate(()=>[false,true].map(v=>{document.querySelectorAll('details').forEach(d=>d.open=v);return document.documentElement.scrollWidth}))
   a.deepEqual(widths,[width,width]);results.sizes.push({width,widths})
   if(width===1320)await page.evaluate(()=>{document.querySelectorAll('details').forEach(d=>d.open=false);scrollTo(0,0)})
  }
  await page.evaluate(()=>document.activeElement.blur())
  await page.screenshot({path:at('board-preview.png')})
  await page.emulateMediaFeatures([{name:'prefers-color-scheme',value:'dark'}])
  await page.setViewport({width:360,height:830})
  await page.screenshot({path:at('board-mobile.png')})
  a.equal(await page.evaluate(()=>document.documentElement.scrollWidth),360)
  results.darkMobile=true
  const refs=await page.$$eval('a',els=>els.map(el=>el.getAttribute('href')))
  results.links=refs.length
  for(const link of refs)if(link.startsWith('#')?!await page.$(link):!fs.existsSync(at(decodeURIComponent(link.split('#')[0]))))results.missing.push(link)
  const output=await page.$eval('a.export',e=>[e.getAttribute('href'),e.download])
  a.deepEqual(output,['current.csv','current.csv'])
  results.export=output[0];results.rows=listed.length
  const dir=fs.mkdtempSync(p.join(require('node:os').tmpdir(),'eg-board-export-'))
  const destination=p.join(dir,output[0])
  const driver=await browser.target().createCDPSession()
  await driver.send('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:dir})
  await page.click('a.export')
  const expectedBytes=fs.readFileSync(at(output[0]))
  for(let i=0;i<100;i++){
    if(fs.existsSync(destination)&&fs.statSync(destination).size===expectedBytes.length)break
    await new Promise(resolve=>setTimeout(resolve,100))
  }
  a.deepEqual(fs.readFileSync(destination),expectedBytes)
  results.downloadMatches=true
  results.downloadBytes=expectedBytes.length
  await driver.detach()
  a.deepEqual(results.external,[]);a.deepEqual(results.errors,[])
  console.log(JSON.stringify(results))
  a.deepEqual(results.sourcesMissing,[]);a.deepEqual(results.missing,[])
  fs.writeFileSync(at('board-check.json'),JSON.stringify(results,null,2)+'\n')
 } finally {await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
