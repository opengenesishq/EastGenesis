'use strict'
// node check.cjs <prior-project> <candidate-project> <empty-output>
const fs=require('fs'),path=require('path'),url=require('url'),{createRequire}=require('module')
const [before,after,out]=process.argv.slice(2).map(x=>path.resolve(x)),req=createRequire(path.join(after,'package.json')),pp=req('puppeteer-core'),es=req('esbuild')
const log={scope:'Isolated Chrome, real React controls, mock store and in-memory IPC. Only local files. The two screenshots for each variant compare the same initial state.',checks:[],frames:[],errors:[],network:[]}
fs.mkdirSync(out)
const add=(id,pass,detail)=>log.checks.push({id,pass:!!pass,detail}), sleep=ms=>new Promise(r=>setTimeout(r,ms))
const run=async()=>{
 const b=await pp.launch({headless:true,executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',args:['--no-first-run','--disable-sync','--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND']})
 try{
  log.browser=await b.version()
  for(const [id,root] of Object.entries({before,after})){
   const old=id==='before'
   const app=await es.build({stdin:{contents:fs.readFileSync(path.join(__dirname,'fixture.tsx'),'utf8'),resolveDir:root,loader:'tsx'},jsx:'automatic',bundle:true,write:false,loader:{'.woff2':'dataurl','.png':'dataurl','.svg':'dataurl'},outfile:path.join(out,id+'.js'),define:{'process.env.NODE_ENV':'"development"'},plugins:[{name:'local',setup(ctx){
    ctx.onResolve({filter:/^\.\.\/\.\.\/store$/},()=>({path:'store',namespace:'local'}))
    ctx.onLoad({filter:/.*/,namespace:'local'},()=>({contents:'const data={settings:{language:new URL(location.href).searchParams.get("lang")},sessions:{s:{meta:{status:"idle"}}},activeId:"s"};export const useStore=Object.assign(read=>read(data),{getState:()=>data})'}))
   }}]})
   for(const f of app.outputFiles) fs.writeFileSync(f.path,f.contents)
   fs.writeFileSync(path.join(out,id+'.html'),'<html><meta charset="utf-8"><link rel=stylesheet href="'+id+'.css"><style>body,#root{height:100%;margin:0;min-width:0;background:var(--bg);color:var(--text)}</style><div id="root"></div><script src="'+id+'.js"></script></html>')
   const page=await b.newPage()
   page.setDefaultTimeout(3500)
   await page.setRequestInterception(true)
   page.on('request',r=>{if(/^(file|data|about|blob):/.test(r.url()))r.continue();else{log.network.push(r.resourceType());r.abort()}})
   page.on('pageerror',e=>log.errors.push([id,e.message]))
   page.on('console',m=>{if(m.type()==='error')log.errors.push([id,m.text().slice(0,140)])})
   const click=async sel=>{await page.click(sel);await sleep(85)}
   const obs=()=>page.evaluate(()=>window.observation)
   const visit=async(part,lang='zh',width=360)=>{
    await page.setViewport({width,height:600,deviceScaleFactor:1})
    await page.goto(url.pathToFileURL(path.join(out,id+'.html')).href+'?part='+part+'&lang='+lang)
    await page.evaluate(l=>document.documentElement.dataset.theme=l==='zh'?'light':'dark',lang)
    await page.waitForSelector('#root > *')
    await sleep(130)
   }
   const capture=async key=>{
    const frame=await page.evaluate(()=>{
     const body=document.querySelector('#root > *')
     const bad=[...document.querySelectorAll('button,input,textarea,select')].filter(x=>x.offsetWidth&&(!x.labels?.length&&!x.getAttribute('aria-label')&&!x.title&&!x.innerText.trim())).map(x=>x.tagName)
     const over=Math.max(0,...[body,...body.querySelectorAll('header,.side-chat-compose,.subagent-panel-body,.side-chat-messages')].filter(x=>x.clientWidth).map(x=>x.scrollWidth-x.clientWidth))
     return {bad,over,buttons:document.querySelectorAll('button').length,main:document.querySelectorAll('.eg-btn--primary').length}
    })
    log.frames.push({id,key,...frame})
    if(!old)add(key+'-fit',frame.over<=1&&!frame.bad.length&&frame.main<=1,frame)
    await page.screenshot({path:path.join(out,id+'-'+key+'.png')})
   }
   for(const [lang,width] of [['zh',360],['en',320],['en',600],['zh',1320]]){
    for(const part of ['tasks','empty','chat','research']){
     if(old&&(part==='research'||width!==360))continue
     await visit(part,lang,width);await capture(part+'-'+width)
    }
   }
   if(old){
    await visit('chat');await click('.side-chat-head-actions button:last-child')
    log.beforePicker=!!(await page.$('.side-chat-panel select'))
    await page.close();continue
   }
   await visit('empty')
   add('one-create',await page.$$eval('button',xs=>xs.length===1&&xs[0].innerText.includes('新建')))
   await click('.side-chat-empty button')
   add('one-created',(await obs()).create===1&&!!(await page.$('textarea')))
   await visit('chat')
   await page.type('textarea','draft A')
   await page.select('select','B');await sleep(80)
   add('separate-draft-empty',await page.$eval('textarea',e=>!e.value))
   await page.type('textarea','draft B')
   await page.select('select','A');await sleep(80)
   add('restore-first-draft',await page.$eval('textarea',e=>e.value==='draft A'))
   await click('.side-chat-head-actions button:last-child')
   add('last-remaining-chat-selectable',(await obs()).close===1&&!!(await page.$('select option[value=B]')))
   await page.select('select','B');await page.waitForSelector('textarea')
   add('restore-last-draft',await page.$eval('textarea',e=>e.value==='draft B'))
   await page.focus('textarea');await page.keyboard.down('Control');await page.keyboard.press('a');await page.keyboard.up('Control');await page.keyboard.press('Backspace')
   await click('.side-chat-message.is-assistant button')
   add('adoption-message',(await obs()).adopt===1&&await page.$eval('[role=status]',e=>e.innerText.includes('草稿')))
   await page.focus('textarea');await page.keyboard.type('Keep draft')
   await page.$eval('textarea',el=>el.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',ctrlKey:true,isComposing:true,bubbles:true})))
   add('ime-enter-ignored',(await obs()).posts.length===0)
   await page.keyboard.down('Control');await page.keyboard.press('Enter');await page.keyboard.up('Control')
   await page.waitForSelector('[role=alert]')
   add('retry-restores-text',await page.$eval('textarea',e=>e.value==='Keep draft'))
   await click('.side-chat-compose button');const o=await obs()
   add('same-receipt',o.posts.length===2&&o.posts[0].requestId===o.posts[1].requestId&&o.posts[1].sideChatId==='B')
   add('single-stop',await page.$$eval('.side-chat-compose button',xs=>xs.length===1&&xs[0].classList.contains('side-chat-interrupt')))
   await click('.side-chat-interrupt');add('stop-once',(await obs()).stop===1)
   await visit('tasks')
   add('empty-dag-no-automerge',await page.evaluate(()=>!document.querySelector('textarea').value&&!document.querySelector('[type=checkbox]').checked&&!document.querySelector('.subagent-verify')&&document.querySelector('.eg-btn--primary').disabled))
   await page.type('textarea','Do A');await click('label.eg-check')
   add('command-conditional',!!(await page.$('.subagent-verify input')))
   await page.select('select','manual')
   add('manual-blank-disabled',await page.evaluate(()=>!document.querySelector('textarea').value&&document.querySelector('.eg-btn--primary').disabled))
   await page.type('textarea','Do B');await click('.eg-btn--primary')
   await page.select('select','auto')
   add('separate-mode-drafts',await page.$eval('textarea',e=>e.value==='Do A')&&await page.$eval('[type=checkbox]',e=>e.checked))
   await click('label.eg-check');await click('.eg-btn--primary')
   const t=await obs()
   add('one-dispatch-each',t.assign.length===1&&t.assign[0]==='Do B'&&t.decompose.length===1&&t.decompose[0][0]==='Do A'&&!t.decompose[0][1].autoMerge)
   await visit('research');await page.type('input','sample')
   await page.keyboard.press('Enter');await sleep(150);await click('button[type=submit]')
   add('form-enter-click-once',(await obs()).research===2)
   await visit('tabs');await page.focus('[role=tab]')
   for(const [key,id] of [['ArrowLeft','c'],['ArrowRight','a'],['End','c'],['Home','a']]){
     await page.keyboard.press(key);await sleep(60)
     add(key,await page.evaluate(id=>document.activeElement.id==='demo-tab-'+id&&document.activeElement.ariaSelected==='true'&&document.querySelectorAll('[role=tab][tabindex="0"]').length===1,id))
   }
   await click('#wrap');await page.$$eval('button:disabled',xs=>xs.forEach(x=>x.click()))
   const k=await obs();add('bare-children-ref-disable',k.ref&&k.bare===1&&!k.submit&&await page.evaluate(()=>!!document.querySelector('#wrap > em + span')&&document.querySelectorAll('button:disabled').length===2))
   await page.close()
  }
 }finally{await b.close()}
}
run().catch(e=>{console.error(e);log.errors.push(e.message)}).finally(()=>{
 add('offline-no-runtime-error',!log.network.length&&!log.errors.length)
 log.failed=log.checks.filter(x=>!x.pass);log.total=log.checks.length
 fs.writeFileSync(path.join(out,'report.json'),JSON.stringify(log,null,2))
 console.log(log.total,log.failed,log.errors)
 if(log.failed.length)process.exitCode=1
})
