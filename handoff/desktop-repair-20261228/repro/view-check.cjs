// Run from the project root with project dependencies present.
'use strict'
const fs = require('node:fs')
const path = require('node:path')
const url = require('node:url')
const assert = require('node:assert/strict')
const local = require('node:module').createRequire(path.resolve('package.json'))
const pp = local('puppeteer-core')
const root = path.resolve(__dirname,'..')
const output = path.resolve(process.argv[2])
async function run(){
  fs.mkdirSync(output,{recursive:false})
  const browser=await pp.launch({executablePath:process.env.EG_CHROME||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,args:['--disable-background-networking','--no-first-run','--disable-sync','--host-resolver-rules=MAP * ~NOTFOUND']})
  try{
    const page=await browser.newPage(),failures=[],views=[]
    page.on('pageerror',e=>failures.push(e.message))
    page.on('requestfailed',r=>failures.push(r.url().split('/').at(-1)))
    page.on('console',m=>{if(m.type()==='error')failures.push(m.text().slice(0,180))})
    await page.setOfflineMode(true)
    await page.setViewport({width:1240,height:940,deviceScaleFactor:1})
    await page.goto(url.pathToFileURL(path.join(root,'review.html')).href)
    for(const width of [1240,360]){
      await page.setViewport({width,height:940,deviceScaleFactor:1})
      for (let i=0;i<7;i++){
        await page.click('[data-p="'+i+'"]')
        const fixed=await page.$eval('#width',e=>e.hidden)
        for(const size of fixed?[360]:[360,1320]){
          if(!fixed)await page.click('[data-w="'+size+'"]')
          for(const theme of fixed?['light']:['light','dark']){
            if(!fixed)await page.click('[data-t="'+theme+'"]')
            const state=await page.evaluate(async()=>{
              const imgs=[...document.images]
              await Promise.all(imgs.map(x=>x.decode()))
              return {tab:document.querySelector('nav button[aria-pressed=true]').textContent,
                images:imgs.map(img=>[img.naturalWidth,img.naturalHeight,img.src===img.parentNode.href,img.alt]),
                overflow:document.documentElement.scrollWidth-innerWidth}
            })
            assert(state.images.length===2&&state.images.every(v=>v[0]===size&&v[1]>0&&v[2]&&v[3]))
            assert.equal(state.overflow,0)
            views.push({width,size,theme,...state})
            if(width===1240&&i===0&&theme==='light'&&size===360)await page.screenshot({path:path.join(output,'compare.png'),fullPage:true})
            if(width===360&&i===6)await page.screenshot({path:path.join(output,'narrow.png'),fullPage:true})
          }
        }
      }
    }
    const targets=await page.$$eval('footer a',els=>els.map(e=>e.getAttribute('href')))
    assert.equal(views.length,44)
    assert.deepStrictEqual(failures,[])
    const info={views:views.length,failures,targets,tested:views}
    fs.writeFileSync(path.join(output,'visual.json'),JSON.stringify(info,null,2))
    console.log(views.length,'offline views, all images decoded, no horizontal overflow.',targets)
  }finally{await browser.close()}
}
run().catch(e=>{console.error(e.message);process.exitCode=1})
