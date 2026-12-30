'use strict'
const fs=require('node:fs'), path=require('node:path'), assert=require('node:assert/strict')
const {pathToFileURL,fileURLToPath}=require('node:url')
const chrome=require('puppeteer-core')
const at=p=>path.resolve(__dirname,p)
const proofs=['wording','proposal/wording'].map(dir=>JSON.parse(fs.readFileSync(at(dir+'/comparison.json'),'utf8')).variants)
const stages=['secondTurn','summaryInput','persisted','nextTurn','restart1','restart2','wideLedgerReplay']
const links=new Set()
const result={checks:0,layouts:[],keyboard:false,errors:[],external:[]}
;(async()=>{
  const browser=await chrome.launch({channel:'chrome',headless:true,args:['--disable-background-networking']})
  try {
    const page=await browser.newPage()
    await page.setOfflineMode(true)
    page.on('request',r=>{if(!/^(file|data|blob):/.test(r.url()))result.external.push('external')})
    page.on('pageerror',e=>result.errors.push(e.message))
    await page.goto(pathToFileURL(at('comparison.html')).href)
    const releases=await page.$$('.toggle button'),tabs=await page.$$('#stages button')
    assert.equal(releases.length,2);assert.equal(tabs.length,7)
    for (const scheme of ['light','dark']){
      await page.emulateMediaFeatures([{name:'prefers-color-scheme',value:scheme}])
      for (const width of [320,344,360,600,760,900,1320]){
        await page.setViewport({width,height:820})
        for (const [b,button] of releases.entries()){
          await button.evaluate(el=>el.click())
          for (const [j,tab] of tabs.entries()){
            await tab.evaluate(el=>el.click())
            const observed=await page.evaluate(()=>{
              const all=selector=>Array.from(document.querySelectorAll(selector))
              const active=selector=>all(selector).map(x=>x.getAttribute('aria-pressed')==='true')
              return {width:document.documentElement.scrollWidth,tabs:active('#stages button'),builds:active('.toggle button'),
                totals:all('#stages span').map(e=>e.textContent),cards:all('#cards article').map(card=>({
                  score:card.querySelector('.total').textContent,flags:Array.from(card.querySelectorAll('.row b'),e=>e.textContent),
                  sentences:Array.from(card.querySelectorAll('.row span:nth-child(2)'),e=>e.textContent)
                })),refs:Array.from(document.links,e=>e.href)}
            })
            assert.equal(observed.width,width)
            assert.deepEqual(observed.tabs,stages.map((_,i)=>i===j))
            assert.deepEqual(observed.builds,releases.map((_,i)=>i===b))
            assert.deepEqual(observed.totals,stages.map(k=>proofs[b].plain.retained[k]+' / 4'))
            assert.equal(observed.cards.length,2)
            for (const [i,key] of ['plain','explicit'].entries()){
              const item=proofs[b][key],card=observed.cards[i]
              assert.equal(card.score,item.retained[stages[j]]+' / 4')
              assert.deepEqual(card.flags,Object.values(item.observed[stages[j]]).map(ok=>ok?'保留':'遗漏'))
              assert.equal(card.sentences.join('').replace(/\s+/g,''),item.input.replace(/\s+/g,''))
            }
            for (const link of observed.refs){
              const file=fileURLToPath(link)
              assert.ok(fs.statSync(file).isFile())
              links.add(path.relative(__dirname,file).replaceAll('\\','/')+new URL(link).hash)
            }
            result.checks++
          }
        }
        result.layouts.push({width,scheme})
      }
    }
    await releases[0].focus()
    await page.keyboard.press('Enter')
    await tabs[2].focus()
    await page.keyboard.press('Space')
    assert.equal(await page.$eval('#cards .total',x=>x.textContent),'0 / 4')
    assert.deepEqual(result.errors,[]);assert.deepEqual(result.external,[])
    result.keyboard=true;result.links=[...links].sort()
    await page.evaluate(()=>{document.activeElement.blur();scrollTo(0,0)})
    await page.setViewport({width:360,height:800})
    await page.screenshot({path:at('comparison-mobile.png'),fullPage:true})
    await page.emulateMediaFeatures([{name:'prefers-color-scheme',value:'light'}])
    await page.setViewport({width:1320,height:900})
    await page.screenshot({path:at('comparison-preview.png'),fullPage:true})
    fs.writeFileSync(at('comparison-check.json'),JSON.stringify(result,null,2)+'\n')
    console.log(result.checks,'combinations,',links.size,'links, keyboard OK')
  } finally {await browser.close()}
})().catch(error=>{console.error(error);process.exitCode=1})
