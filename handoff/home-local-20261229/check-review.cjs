const puppeteer = require('puppeteer-core')
const assert = require('node:assert/strict')
const fs = require('node:fs'), path = require('node:path')
const { pathToFileURL } = require('node:url')
;(async () => {
  const browser = await puppeteer.launch({channel: 'chrome',headless:true,args:['--disable-background-networking']})
  const result = {widths:[],errors:[],external:[]}
  try {
    const page = await browser.newPage()
    await page.setOfflineMode(true)
    page.on('request', r=>{if(!/^(file|data|blob):/.test(r.url()))result.external.push('unexpected')})
    page.on('pageerror', e => result.errors.push(e.message))
    await page.goto(pathToFileURL(path.join(__dirname,'review.html')).href)
    for (const width of [320,360,760,1024,1390]) {
      await page.setViewport({width,height:810})
      const buttons = await page.$$('button')
      assert.equal(buttons.length,8)
      const files = new Set()
      for(const [idx,button] of buttons.entries()) {
        await button.click()
        const frame = await page.evaluate(async () => {
          const img = document.querySelector('img')
          await img.decode()
          return {src:img.getAttribute('src'),valid:img.naturalWidth>0 && img.src===document.querySelector('#full').href,
            pressed:Array.from(document.querySelectorAll('button')).findIndex(b=>b.getAttribute('aria-pressed')==='true'),
            width:document.documentElement.scrollWidth}
        })
        assert.equal(frame.pressed,idx)
        assert.ok(frame.valid)
        assert.equal(frame.width,width)
        files.add(frame.src)
      }
      assert.equal(files.size,8)
      result.widths.push([width, files.size])
    }
    await page.focus('button:nth-of-type(3)')
    await page.keyboard.press('Enter')
    assert.equal(await page.$eval('button:nth-of-type(3)', b=>b.getAttribute('aria-pressed')),'true')
    await page.evaluate(async()=>{window.scrollTo(0,0);await document.querySelector('img').decode()})
    await page.screenshot({path:path.join(__dirname,'review-preview.png')})
    assert.deepEqual(result.errors,[])
    assert.deepEqual(result.external,[])
    fs.writeFileSync(path.join(__dirname,'review-check.json'),JSON.stringify(result,null,2))
    console.log(result)
  } finally {await browser.close()}
})().catch(error=>{console.error(error);process.exitCode=1})
