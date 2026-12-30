const fs=require('fs'),p=require('path'),a=require('assert/strict'),r=require('module').createRequire(p.resolve('package.json')),f=n=>p.join(__dirname,n),src=p.resolve('src/renderer/src')
async function run(){
const b=await r('esbuild').build({stdin:{contents:fs.readFileSync(f('fixture.tsx'),'utf8'),loader:'tsx',resolveDir:src},bundle:true,write:false,outfile:f('test.js'),format:'iife',platform:'browser',jsx:'automatic',loader:{'.png':'dataurl'},define:{'process.env.NODE_ENV':'"development"'},plugins:[{name:'host',setup(b){
b.onResolve({filter:/\/(store|i18n|desktop-keyboard|commands|task-palette-items|projectedComposerCommands|ExperienceProjection|ModelAttemptRecoveryPanel|TaskRecoveryItem|projectWorkspaceNavigation)$/},()=>({path:'m',namespace:'m'}))
b.onLoad({filter:/.*/,namespace:'m'},()=>({contents:fs.readFileSync(f('mock.ts'),'utf8'),loader:'ts',resolveDir:src}))
}}]})
const c=await r('puppeteer-core').launch({executablePath:process.env.ProgramFiles+'\\Google\\Chrome\\Application\\chrome.exe',headless:true,args:['--disable-background-networking','--no-first-run']})
try{
const page=await c.newPage(),wait=ms=>new Promise(r=>setTimeout(r,ms)),key=async k=>{await page.keyboard.press(k);await wait(45)},click=async s=>{await page.click(s);await wait(70)},focus=async s=>a(await page.evaluate(s=>document.activeElement.matches(s),s),'focus '+s),snapshot=n=>page.screenshot({path:f(n+'.png')}),resize=w=>page.setViewport({width:w,height:520})
page.on('pageerror',e=>console.error(e.message));page.on('console',m=>console.log(m.text()))
await resize(360)
await page.setContent('<!DOCTYPE html><html data-theme="light"><body><div id="root"></div></body></html>')
for(const type of ['css','js'])await page[type==='css'?'addStyleTag':'addScriptTag']({content:b.outputFiles.find(t=>t.path.endsWith('.'+type)).text})
await wait(200)
await snapshot('empty')
const textarea=await page.$eval('textarea',e=>[e.clientHeight,e.scrollHeight,parseFloat(getComputedStyle(e).lineHeight)])
console.log('placeholder height',textarea)
a(textarea[0]>=Math.floor(textarea[2]*2)&&textarea[1]<=textarea[0]+1)
const rows=[]
for(let i=0;i<90;i++){
 await page.focus('summary')
 await page.keyboard.press(['ArrowDown','Enter','Space'][i%3])
 await page.keyboard.press('Escape')
 await wait(80)
 rows.push(await page.evaluate(()=>({focus:document.activeElement.tagName,open:document.querySelector('details').open})))
 if(rows.at(-1).open){await key('Escape')}
}
const report={attempts:rows.length,success:rows.filter(x=>!x.open&&x.focus==='SUMMARY').length,rows}
console.log(report.success,report.attempts)
fs.writeFileSync(f('rapid.json'),JSON.stringify(report,null,2))
a.equal(report.success,90)
}finally{await c.close()}}
run().catch(e=>{console.error(e);process.exitCode=1})
