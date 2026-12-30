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
await page.type('textarea','再简短一点。')
for(const width of [360,320,480,740]){
 await resize(width);await wait(80)
 const rows=await page.evaluate(()=>Array.from(document.querySelector('.composer-toolbar').children,e=>{const r=e.getBoundingClientRect();return [e.dataset.composerAction||e.className,r.x,r.y,r.right,e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))]}))
 const voice=await page.$eval('.voice-draft-panel',e=>{e.hidden=false;const r=e.getBoundingClientRect();e.hidden=true;return [r.x,r.right]})
 console.log(width,rows,voice);a(voice[0]>=0&&voice[1]<=width)
 a(rows.every(x=>x[4]&&x[3]<=width));a.equal(rows.at(-1)[2],rows.at(-2)[2]);if(width===360){a.equal(rows[0][2],rows.at(-1)[2]);await snapshot('save')}
}
await resize(360);await wait(60)
await page.focus('summary');await key('ArrowDown');await focus('#allowtest');await key('Escape');await focus('summary')
await click('#launch');await focus('.ctx-menu-item');await key('End');await focus('.ctx-menu-danger');await key('Escape');await focus('#launch')
await click('#palette');await focus('input.command-palette-input');await snapshot('palette');await key('ArrowDown');await key('Enter');a.equal(await page.evaluate(()=>window.chosen),'1');await focus('#palette')
await click('#drawer');await wait(240);await focus('.task-recovery-drawer-close');await snapshot('drawer');await key('Escape');await focus('#drawer')
console.log('OK')
}finally{await c.close()}}
run().catch(e=>{console.error(e);process.exitCode=1})

