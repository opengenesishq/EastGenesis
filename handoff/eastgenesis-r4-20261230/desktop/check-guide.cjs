'use strict'
const fs=require('node:fs')
const path=require('node:path')
const {pathToFileURL}=require('node:url')
const {createHash}=require('node:crypto')
const assert=require('node:assert/strict')
const chrome=require('puppeteer-core')
const root=path.join(__dirname,'上手')
const output=path.join(__dirname,'guide-checks')
const source=JSON.parse(fs.readFileSync(path.join(__dirname,'guide-sources.json'),'utf8'))
const bytes=name=>fs.readFileSync(path.join(root,name))
const hash=body=>createHash('sha256').update(body).digest('hex')
const url=name=>pathToFileURL(path.join(root,name)).href
const local=['桌面协作上手.html','双开关练习.html']
const widths=[360,768,1280]
const results={status:'running',widths:[],images:0,networkRequests:0,errors:0,content:source.content}
const errors=[]
const save=()=>fs.writeFileSync(path.join(output,'report.json'),JSON.stringify(results,null,2)+'\n')
async function check(){
  fs.mkdirSync(output,{recursive:true})
  save()
  assert.equal(hash(bytes(local[0])),source.content.html)
  assert.equal(hash(bytes(local[1])),source.content.exercise)
  assert.equal(hash(bytes('桌面协作上手.md')),source.content.markdown)
  const browser=await chrome.launch({channel:'chrome',headless:true,pipe:true,args:[
    '--disable-background-networking','--no-default-browser-check','--disable-extensions','--disable-sync','--no-first-run'
  ]})
  try {
    const p=await browser.newPage()
    p.on('pageerror',e=>errors.push(e.message))
    p.on('console',m=>{if(m.type()==='error')errors.push(m.text())})
    await p.setRequestInterception(true)
    p.on('request',r=>{
      if(local.map(url).includes(r.url().split('#')[0])||r.url().startsWith('data:image/png;base64,'))void r.continue()
      else {results.networkRequests++;void r.abort()}
    })
    const fits=()=>p.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)
    for(const w of widths) {
      await p.setViewport({width:w,height:850,deviceScaleFactor:1})
      await p.goto(url(local[0]),{waitUntil:'load'})
      const review=await p.evaluate(async()=>{
        await Promise.all(Array.from(document.images,i=>i.decode()))
        return {
          images:Array.from(document.images,i=>i.naturalWidth>0&&i.alt.length>0&&i.width<=i.naturalWidth),
          src:Array.from(document.images,i=>i.src.split(',')[1]),
          nav:Array.from(document.querySelectorAll('nav a'),a=>!!document.querySelector(a.hash)),
          drill:document.querySelector('a.exercise').href,
          download:document.querySelector('a[download]').href.split(',')[1],
          text:document.body.innerText
        }
      })
      assert.equal(review.images.length,12)
      assert(review.images.every(Boolean))
      assert.equal(review.nav.length,6)
      assert(review.nav.every(Boolean))
      assert.equal(review.drill,url(local[1]))
      assert.equal(hash(Buffer.from(review.download,'base64')),source.content.exercise)
      assert(!/(127\.0\.0\.1|localhost|[a-z]:\\|[0-9a-f]{8}-[0-9a-f]{4})/i.test(review.text))
      assert(await fits(),'guide overflow')
      results.images=review.images.length
      for(const [index,encoded] of review.src.entries()){
        const image=source.images[index]
        assert.equal(hash(Buffer.from(encoded,'base64')),image.sha256)
        assert.equal(hash(bytes('图片/'+image.id+'.png')),image.sha256)
      }
      if(w!==768)await p.screenshot({path:path.join(output,'guide-'+w+'.png')})
      await p.click('nav a[href="#s3"]')
      assert.equal(await p.evaluate(()=>location.hash),'#s3')
      await p.goto(url(local[1]),{waitUntil:'load'})
      assert(await fits(),'drill overflow')
      const checkState=async(a,b,n)=>{
        const state=await p.evaluate(()=>[document.querySelector('#copy').checked,document.querySelector('#grid').checked,document.querySelector('output').textContent])
        assert.deepEqual(state.slice(0,2),[a,b])
        assert(state[2].includes(n+' / 2'))
      }
      await checkState(false,true,0)
      await p.keyboard.press('Tab')
      assert.equal(await p.evaluate(()=>document.activeElement.id),'copy')
      await p.keyboard.press('Space')
      await checkState(true,true,1)
      await p.click('#grid')
      await checkState(true,false,2)
      if(w!==768)await p.screenshot({path:path.join(output,'exercise-'+w+'.png')})
      await p.click('#copy')
      await checkState(false,false,1)
      await p.click('#reset')
      await checkState(false,true,0)
      results.widths.push(w)
    }
    results.errors=errors.length
    assert.deepEqual(errors,[])
    assert.equal(results.networkRequests,0)
    results.status='passed'
    save()
    console.log(results)
  } finally {await browser.close()}
}
check().catch(e=>{results.status='failed';results.errors=errors.length;save();console.error(e);process.exitCode=1})

