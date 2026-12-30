'use strict'
const chrome = require('puppeteer-core')
const fs = require('node:fs')
const path = require('node:path')
const { pathToFileURL, fileURLToPath } = require('node:url')
const assert = require('node:assert/strict')
const at = file => path.resolve(__dirname, file)
async function verify() {
  const browser = await chrome.launch({channel:'chrome',headless:true,args:['--disable-background-networking']})
  const result = {layouts: [], checks: 0, images: [], links: [], keyboard: false, external: [], errors: []}
  const images = new Set(), links = new Set()
  try {
    const page = await browser.newPage()
    await page.setOfflineMode(true)
    page.on('request', request => { if (!/^(file|data|blob):/.test(request.url())) result.external.push('external') })
    page.on('pageerror', error => result.errors.push(error.message))
    await page.goto(pathToFileURL(at('review.html')).href)
    const topics = await page.$$('#topics button'), modes = await page.$$('.actions button')
    assert.equal(topics.length, 7)
    assert.equal(modes.length, 3)
    for (const theme of ['light','dark']) {
      await page.emulateMediaFeatures([{name:'prefers-color-scheme', value:theme}])
      for (const width of [320,344,360,600,760,900,1320]) {
        await page.setViewport({width,height:850})
        let n = 0
        for (const [i,topic] of topics.entries()) {
          await topic.evaluate(el=>el.click())
          let pair
          for (const [mode,btn] of modes.entries()) {
            await btn.evaluate(el=>el.click())
            const state = await page.evaluate(async () => {
              const pictures = Array.from(document.querySelectorAll('#pair img'))
              await Promise.all(pictures.map(img=>img.decode()))
              const check = selector => Array.from(document.querySelectorAll(selector), b=>b.getAttribute('aria-pressed'))
              return {
                size: document.documentElement.scrollWidth,
                selected: check('#topics button'), mode: check('.actions button'),
                imgs: pictures.map(img=>({src:img.getAttribute('src'), ok:img.naturalWidth>0 && img.naturalHeight>0 &&
                  Boolean(img.alt) && img.src===img.closest('a').href && img.getBoundingClientRect().width>0})),
                targets: Array.from(document.links,link=>link.href),
                title: document.querySelector('h2').textContent,
                overflow: Array.from(document.querySelectorAll('button,figcaption,a')).some(el=>el.scrollWidth>el.clientWidth+1 && el.clientWidth>0)
              }
            })
            assert.ok(state.title)
            assert.equal(state.size,width)
            assert.equal(state.overflow,false,JSON.stringify({width,i,mode}))
            assert.deepEqual(state.selected,topics.map((_,j)=>String(j===i)))
            assert.deepEqual(state.mode,modes.map((_,j)=>String(j===mode)))
            assert.equal(state.imgs.length,mode?1:2)
            assert.ok(state.imgs.every(p=>p.ok))
            if (!mode) pair=state.imgs.map(p=>p.src)
            else assert.equal(state.imgs[0].src,pair[mode-1])
            for (const p of state.imgs) images.add(p.src)
            for (const url of state.targets) {
              assert.ok(url.startsWith('file:'))
              const file = fileURLToPath(url)
              assert.ok(fs.statSync(file).isFile())
              links.add(path.relative(__dirname,file).replaceAll('\\','/'))
            }
            n++
          }
        }
        result.layouts.push({width,theme,combinations:n})
        result.checks+=n
      }
    }
    await topics[0].focus()
    await page.keyboard.press('Enter')
    await modes[0].focus()
    await page.keyboard.press('Space')
    assert.equal(await page.$eval('#topics button',e=>e.getAttribute('aria-pressed')),'true')
    assert.equal(await page.$eval('.actions button',e=>e.getAttribute('aria-pressed')),'true')
    result.keyboard=true
    result.images=[...images].sort()
    result.links=[...links].sort()
    const positions = Array.from(fs.readFileSync(at('review.html'),'utf8').matchAll(/'([\w./-]+\.png)'/g),m=>m[1])
    assert.equal(positions.length,14)
    assert.deepEqual(positions.filter((src,i)=>positions.indexOf(src)!==i),['plan/verified/review-held.png'])
    assert.deepEqual(result.images,[...new Set(positions)].sort())
    result.positions=positions.length
    assert.deepEqual(result.external,[])
    assert.deepEqual(result.errors,[])
    await page.emulateMediaFeatures([{name:'prefers-color-scheme', value:'light'}])
    await page.evaluate(async()=>{document.activeElement.blur();scrollTo(0,0);await Promise.all(Array.from(document.images,img=>img.decode()))})
    await page.screenshot({path:at('review-preview.png'),fullPage:true})
    fs.writeFileSync(at('review-check.json'),JSON.stringify(result,null,2)+'\n')
    console.log(JSON.stringify({checks:result.checks,images:images.size,links:links.size,errors:result.errors}))
  } finally { await browser.close() }
}
verify().catch(err=>{console.error(err);process.exitCode=1})
