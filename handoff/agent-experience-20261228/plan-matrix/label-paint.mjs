// Independent offline renderer exercise for general short and ellipsized labels.
import { checkRenderer } from '../../../scripts/fixtures/desktop-renderer.mjs'
import { PNG } from 'pngjs'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'

const fixture=new URL('./label-paint.jsx',import.meta.url)
await checkRenderer(fixture.href,async({page,check,shot,settle,report})=>{
  report.css=createHash('sha256').update(readFileSync('src/renderer/src/design-system/components.css')).digest('hex')
  await page.setViewport({width:980,height:1256,deviceScaleFactor:1})
  await page.mouse.move(970,1252)
  await page.emulateMediaFeatures([{name:'prefers-reduced-motion',value:'reduce'}])
  await page.waitForSelector('[data-long]')
  if(process.argv[3]==='--trial2'){
    report.trialOnly='.eg-btn__label{padding-inline:2px;margin-inline:-2px}'
    await page.addStyleTag({content:report.trialOnly})
  }
  if(process.argv[3]==='--trial-block'){
    report.trialOnly='.eg-btn__label{padding:1px;margin:-1px}'
    await page.addStyleTag({content:report.trialOnly})
  }
  report.groups=[]
  for(const theme of ['light','dark'])for(const density of ['comfortable','compact']){
    const name=theme+'-'+density
    await page.evaluate((theme,density)=>Object.assign(document.documentElement.dataset,{theme,density}),theme,density)
    await settle()
    const data=await page.$$eval('button',els=>els.map(btn=>{
      const r=btn.getBoundingClientRect(), label=btn.querySelector('.eg-btn__label'), s=getComputedStyle(label), b=label.getBoundingClientRect()
      const icon=btn.querySelector('.eg-btn__icon,.eg-btn__spinner')?.getBoundingClientRect()
      return {row:btn.closest('section').dataset.row,long:btn.hasAttribute('data-long'), text:btn.textContent,
        x:r.x,y:r.y,w:r.width,h:r.height, label:[b.left,b.top,b.right,b.bottom],
        contained:b.top>=r.top&&b.bottom<=r.bottom&&b.left>=r.left&&b.right<=r.right&&(!icon||b.left>icon.right),
        labelWidth:label.clientWidth,scrollWidth:label.scrollWidth,line:s.lineHeight,whiteSpace:s.whiteSpace,
        overflow:s.overflow,textOverflow:s.textOverflow, hit:btn.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2))}
    }))
    const normal=PNG.sync.read(await page.screenshot())
    await shot(name)
    const style=await page.addStyleTag({content:'button:not([data-long]) .eg-btn__label{overflow:visible!important}'})
    await settle()
    const unclipped=PNG.sync.read(await page.screenshot())
    await style.evaluate(el=>el.remove())
    const short=data.filter(b=>!b.long),long=data.filter(b=>b.long)
    for(const b of short){
      let pixels=0
      b.pixelPositions=[]
      const [left,top,right,bottom]=b.label
      for(let y=Math.floor(top)-2;y<Math.ceil(bottom)+2;y++)for(let x=Math.floor(left)-2;x<Math.ceil(right)+2;x++){
        const i=4*(y*normal.width+x)
        if([0,1,2].some(k=>Math.abs(normal.data[i+k]-unclipped.data[i+k])>4)){
           pixels++
           b.pixelPositions.push([x,y,normal.data.slice(i,i+3).toString('hex'),unclipped.data.slice(i,i+3).toString('hex')])
        }
      }
      b.differentPixels=pixels
    }
    const group={name,data}
    report.groups.push(group)
    check(short.length===108&&long.length===27,name+' expected variants, sizes, icons, loading and disabled')
    check(data.every(b=>b.contained&&b.hit&&b.w>0&&b.h>=28&&b.x+b.w<=980),name+' targets contain labels and keep icons clear')
    check(short.every(b=>b.labelWidth+1>=b.scrollWidth),name+' short labels fit')
    check(long.every(b=>b.w===144&&b.labelWidth<b.scrollWidth&&b.overflow==='hidden'&&b.textOverflow==='ellipsis'&&b.whiteSpace==='nowrap'),name+' intentional truncation preserves ellipsis')
  }
  for(const {name,data} of report.groups)check(data.filter(b=>!b.long).every(b=>b.differentPixels===0),name+' short labels pixel-for-pixel')
})
