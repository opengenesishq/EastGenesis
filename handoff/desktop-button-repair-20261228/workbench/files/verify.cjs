'use strict'
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict')
const root=process.cwd(),dir=__dirname,req=require('node:module').createRequire(path.join(root,'package.json')),pp=req('puppeteer-core'),esbuild=req('esbuild')
const out=fs.mkdtempSync(path.join(dir,'run-')),hash=f=>crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex')
const read=f=>fs.readFileSync(path.join(dir,f),'utf8')
const report={scope:'Real workbench file tools, Monaco, EG controls, and project translations. Inline esbuild browser bundle with local worker blobs. Stubbed Zustand state, IPC and action callbacks. No app shell, Electron, Git, model, native file or network operations.',result:'incomplete',errors:[],warnings:[],checks:[],frames:[],network:[],screens:[],inputs:{},workers:[]}
const save=()=>fs.writeFileSync(path.join(out,'report.json'),JSON.stringify(report,null,2)+'\n')
const check=(label,pass,detail)=>{report.checks.push({label,pass:!!pass,detail});if(!pass)console.warn('CHECK:',label,detail);save()}
async function run(){
 const workerImplementations={}
 const app=await esbuild.build({stdin:{contents:read('entry.tsx'),loader:'tsx',resolveDir:root},bundle:true,jsx:'automatic',metafile:true,write:false,outdir:out,target:'chrome126',
   define:{'process.env.NODE_ENV':'"development"'},loader:{'.ttf':'dataurl','.woff':'dataurl','.woff2':'dataurl','.svg':'dataurl','.png':'dataurl'},logLevel:'silent',
   plugins:[{name:'isolated-workbench',setup(build){
    build.onResolve({filter:/^((\.\.?\/)+store|fixtureState)$/},()=>({path:'fixtureState',namespace:'stub'}))
    build.onLoad({filter:/.*/,namespace:'stub'},()=>({contents:read('state.ts'),loader:'tsx',resolveDir:root}))
    build.onResolve({filter:/\?worker$/},a=>({path:a.path.slice(0,-7),namespace:'localworker'}))
    build.onLoad({filter:/.*/,namespace:'localworker'},async a=>{
     const worker=await esbuild.build({entryPoints:[a.path],bundle:true,write:false,format:'iife',target:'chrome126',minify:true,logLevel:'silent'})
     const code=worker.outputFiles[0].text
     workerImplementations[a.path]=code
     report.workers.push(a.path)
     return {loader:'js',contents:'export default class extends Worker { constructor() { super(URL.createObjectURL(new Blob([window.workerCode['+JSON.stringify(a.path)+']],{type:"text/javascript"}))) } }'}
    })
   }}]})
 for(const k of Object.keys(app.metafile.inputs))if(k.startsWith('src/'))report.inputs[k]=hash(k)
 for(const f of ['verify.cjs','state.ts','entry.tsx'])report.inputs[f]=hash(path.join(dir,f))
 const sourceFiles=Object.keys(report.inputs)
 check('All 14 workbench components included',sourceFiles.filter(f=>/\/(DiffPanel|FilePanel|file-panel-tree|HtmlFileWorkspace|PreviewPanel|PreviewRenderer|PullRequestWorkspace|RefactorPanel|Worktree[^/]+|OfficeRevisionEditor|OfficeSlideSequenceEditor|OfficeArtifactRevision)\.tsx$/.test(f)).length===14)
 check('Monaco, private styles and real shared controls are included', ['MonacoFileEditor.tsx','file-workspace-controls.css','design-system/components/Button.tsx','design-system/components/Fields.tsx','i18n.ts'].every(x=>sourceFiles.some(f=>f.endsWith(x))))
 check('No product main, preload or real store entry',!sourceFiles.some(f=>f.startsWith('src/main/')||f.startsWith('src/preload/')||f==='src/renderer/src/store.ts'))
 const browser=await pp.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,userDataDir:fs.mkdtempSync(path.join(dir,'../../files-headless-')),args:['--disable-background-networking','--no-first-run','--disable-sync','--disable-extensions','--disable-default-apps','--host-resolver-rules=MAP * ~NOTFOUND']})
 try{
  const page=await browser.newPage(),pause=ms=>new Promise(ok=>setTimeout(ok,ms))
  report.browser=await browser.version()
  page.setDefaultTimeout(5000)
  page.on('pageerror',e=>{report.errors.push(e.stack||e.message);console.log('Page:',e.message.slice(0,360))})
  page.on('console',m=>{if(m.type()==='warning'||m.type()==='error'){const note=m.text().slice(0,320);report[m.type()==='warning'?'warnings':'errors'].push(note);console.log(m.type(),note)}})
  page.on('dialog',async d=>{report.errors.push('Unexpected dialog');await d.dismiss()})
  await page.setOfflineMode(true)
  await page.setRequestInterception(true)
  page.on('request',r=>{
   if(/^(blob:|data:|about:)/.test(r.url()))return r.continue()
   report.network.push({type:r.resourceType(),scheme:r.url().split(':')[0]})
   r.abort()
  })
  await page.setViewport({width:900,height:680})
  await page.setContent('<!doctype html><html data-theme="light" lang="zh-CN"><head><meta charset="UTF-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; connect-src \'none\'; script-src \'unsafe-inline\' \'unsafe-eval\' blob:; style-src \'unsafe-inline\'; font-src data:; worker-src blob:; frame-src about:; img-src data: blob:"></head><body><div id="mount"></div></body></html>')
  await page.addStyleTag({content:app.outputFiles.find(a=>a.path.endsWith('.css')).text+'\n#mount{height:100vh;max-width:100vw;}'})
  await page.evaluate(c=>{window.workerCode=c},workerImplementations)
  await page.addScriptTag({content:app.outputFiles.find(a=>a.path.endsWith('.js')).text})
  const mode=async(view,lang='zh',theme='light',pane=0)=>{
    await page.evaluate(args=>window.show(...args),[view,lang,theme,pane])
    await pause(80)
    if(['files','html'].includes(view)){await page.waitForSelector('.file-editor-monaco .monaco-editor');await pause(165)}
  }
  const focus=sel=>page.focus(sel)
  const press=async key=>{await page.keyboard.press(key);await pause(45)}
  const activate=async sel=>{await focus(sel);await press('Enter')}
  const shot=async name=>{
    const png=name+'.png',width=await page.$eval('#mount',e=>e.clientWidth)
    await page.screenshot({path:path.join(out,png),clip:{x:0,y:0,width,height:page.viewport().height}})
    report.screens.push(png)
  }
  const only=async sel=>!!await page.$(sel)
  async function capture(name,photo=false){
   const frame=await page.evaluate(name=>{
    const q=s=>document.querySelector(s),visible=e=>e.getBoundingClientRect().width>0&&e.getBoundingClientRect().height>0
    const panel=q('#panel'),pane=panel.getBoundingClientRect()
    const controls=[...panel.querySelectorAll('button, input, textarea, select')].filter(e=>!e.closest('.monaco-editor')&&visible(e))
    const unstyled=controls.filter(e=>!e.matches('.eg-btn,.eg-btn-native,.eg-select,.eg-textarea,.eg-check-native,.eg-input-native'))
    const unlabeled=controls.filter(e=>!e.closest('label')&&!e.innerText?.trim()&&!e.getAttribute('aria-label')&&!e.title)
    const out=controls.filter(e=>{
      const b=e.getBoundingClientRect()
      return (b.right>pane.right+1||b.left<pane.left-1)&&!e.closest('.file-editor-tabs')
    })
    const view=el=>el.tagName+'.'+el.className
    const actions=[...panel.querySelectorAll('.file-editor-actions button,.workspace-diff-actions button,.git-commit-actions button,.git-commit-form button')].filter(visible)
    const collides=actions.some((a,i)=>actions.slice(i+1).some(b=>{
        const x=a.getBoundingClientRect(),y=b.getBoundingClientRect()
        return x.left<y.right-1&&x.right>y.left+1&&x.top<y.bottom-1&&x.bottom>y.top+1
    }))
    const dims=sel=>{const d=q(sel)?.getBoundingClientRect();return d?[d.width,d.height]:null}
    return {name,width:pane.width,windowWidth:innerWidth,height:pane.height,theme:document.documentElement.dataset.theme,controls:controls.length,
      unstyled:unstyled.map(view),unlabeled:unlabeled.map(view),outside:out.map(view),overlap:collides,
      editor:dims('.file-editor-monaco'),tree:dims('.file-list-scroll'),overflow:Math.max(...[document.documentElement,panel,panel.firstElementChild].map(e=>e.scrollWidth-e.clientWidth)),offline:!navigator.onLine}
   },name)
   report.frames.push(frame)
   check(name+' remains offline with no outer horizontal overflow',frame.offline&&frame.overflow<=1,frame.overflow)
   check(name+' uses named EG controls',frame.controls>0&&!frame.unstyled.length&&!frame.unlabeled.length,[frame.unstyled,frame.unlabeled])
   check(name+' fits all actions without overlapping',!frame.outside.length&&!frame.overlap,frame.outside)
   if(name==='html-static')check('HTML static tab hides Monaco without unmounting',frame.editor?.[0]===0&&frame.editor?.[1]===0&&await only('.html-file-source[hidden] .monaco-editor'))
   else if(frame.editor)check(name+' usable Monaco and tree widths and heights',frame.editor[0]>=160&&frame.editor[1]>=80&&frame.tree[1]>=48,[frame.editor,frame.tree])
   if(photo)await shot(name)
   return frame
  }
  await page.waitForSelector('.file-editor-monaco .monaco-editor')
  await pause(120)
  check('Simulated IPC only and no Node access',await page.evaluate(()=>typeof window.require==='undefined'&&typeof window.process==='undefined'&&!navigator.onLine))
  for(const [name,w,h,lang,theme,pane] of [['wide',900,720,'zh','light',0],['side',1200,720,'zh','dark',320],['narrow',360,520,'zh','light',0],['en',360,520,'en','dark',0],['medium',600,640,'zh','dark',0]]){
   await page.setViewport({width:w,height:h})
   await mode('files',lang,theme,pane)
   const files=await capture('files-'+name,true)
   check(name+' responsive layout follows actual panel width',files.width>720?files.editor[0]<files.width-200:files.editor[0]>=files.width-2)
   await mode('diff',lang,theme,pane)
   await capture('diff-'+name,true)
   check(name+' opens on readable diff content with the full review controls collapsed',await page.evaluate(()=>{
     const toggle=document.querySelector('.git-review-toggle')
     return toggle.getAttribute('aria-expanded')==='false'&&document.getElementById(toggle.getAttribute('aria-controls')).hidden&&
       document.querySelector('.workspace-diff-line-add').getBoundingClientRect().bottom<=innerHeight
   }))
   await activate('.git-review-toggle')
   await capture('review-'+name,name==='side'||name==='en'||name==='narrow')
   await page.$eval('.workspace-diff',e=>e.scrollTop=e.scrollHeight)
   await pause(80)
   check('Long diff content reachable in '+name,await page.$eval('.workspace-diff-line:last-child',e=>{const p=e.closest('.workspace-diff');return p.scrollTop+p.clientHeight>=p.scrollHeight-1}))
  }
  await page.setViewport({width:360,height:520})
  await mode('files')
  await focus('[data-file-browser-mode=tree]')
  for(const [k,next] of [['ArrowRight','search'],['ArrowRight','problems'],['Home','tree'],['End','problems'],['ArrowLeft','search']]){
    await press(k)
    check('File mode '+k+' -> '+next,await page.evaluate(next=>document.activeElement.dataset.fileBrowserMode===next&&document.activeElement.getAttribute('aria-selected')==='true'&&document.querySelectorAll('[data-file-browser-mode][tabindex="0"]').length===1,next))
  }
  await capture('search',true)
  await page.type('.file-content-search input','greeting')
  await press('Enter')
  check('File search sends one request on Enter',await page.evaluate(()=>window.events.filter(e=>e[0]==='search'&&e[1]==='greeting').length===1))
  await focus('.file-content-search input')
  await page.keyboard.down('Control');await press('a');await page.keyboard.up('Control')
  await page.evaluate(()=>document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',isComposing:true,bubbles:true})))
  check('IME composition does not submit a file search',await page.evaluate(()=>window.events.filter(e=>e[0]==='search').length===1))
  await activate('[data-file-browser-mode=tree]')
  await focus('[data-file-tree-path=src]')
  await press('ArrowRight');await press('ArrowDown')
  check('Directory expands and focuses the next tree item',await page.evaluate(()=>document.querySelector('[data-file-tree-path=src]').getAttribute('aria-expanded')==='true'&&document.activeElement.dataset.fileTreePath?.startsWith('src/')))
  await press('Home');await press('End');await press('Enter')
  check('End and Enter activate the selected file exactly once',await page.evaluate(()=>window.events.filter(e=>e[0]==='open').length===1))
  await activate('[data-file-tab-close="src/main.ts"]')
  check('Cancelling a dirty-tab close preserves the file',await page.evaluate(()=>window.events.some(e=>e[0]==='cancel-confirm')&&!window.events.some(e=>e[0]==='close')&&!!document.querySelector('[data-file-tab="src/main.ts"]')))
  await focus('.file-editor-tab-select')
  await page.keyboard.down('Control');await press('s');await page.keyboard.up('Control')
  check('Ctrl+S reaches exactly one simulated save callback',await page.evaluate(()=>window.events.filter(e=>e[0]==='save').length===1))
  await mode('empty')
  check('Empty editor avoids its inactive toolbar',!await only('.file-editor-head')&&await only('.file-editor .workspace-diff-empty'))
  await capture('files-empty')
  await mode('diff')
  await activate('.git-review-toggle')
  await focus('.git-file-row-all input')
  await press('Space')
  check('Space on select-all selects every Git row',await page.$$eval('.git-file-row input',items=>items.length===4&&items.every(c=>c.checked)))
  await activate('.git-commit-actions button:first-child')
  check('Selected-only staging uses a synthetic callback with the selected paths',await page.evaluate(()=>window.events.some(x=>x[0]==='stage'&&x[1].length===3)))
  await focus('.git-commit-input')
  await page.keyboard.down('Control');await press('a');await page.keyboard.up('Control');await page.keyboard.type('Local edit')
  await focus('.git-review-toggle');await press('Space')
  check('Space hides review controls',await page.$eval('.git-review-toggle',b=>b.getAttribute('aria-expanded')==='false'&&document.getElementById(b.getAttribute('aria-controls')).hidden))
  await press('Enter')
  check('Reopening preserves staged selection and draft',await page.evaluate(()=>document.querySelector('.git-commit-input').value==='Local edit'&&document.querySelector('.git-file-row-all input').checked))
  await focus('.git-commit-input')
  await page.keyboard.down('Control');await press('Enter');await page.keyboard.up('Control')
  check('Ctrl+Enter sends one simulated commit callback with the current message',await page.evaluate(()=>window.events.filter(x=>x[0]==='commit'&&x[1]==='Local edit').length===1))
  await activate('.workspace-diff-hunk-actions button:last-child')
  check('Cancelling discard preserves the hunk and no mutation occurs',await page.evaluate(()=>window.events.filter(x=>x[0]==='cancel-confirm').length===2&&!window.events.some(x=>x[0]==='discard')))
  await page.evaluate(()=>window.testCommands=[{id:'test',name:'Demo',default:true}])
  await mode('diff')
  await activate('.git-review-toggle')
  await page.type('.git-commit-input','No evidence')
  check('Commit stays disabled without required test evidence',await only('.git-commit-form button:disabled'))
  await mode('html')
  await capture('html-source',true)
  await activate('.html-file-tabs button:nth-child(2)')
  check('HTML static preview keeps the source and exposes a native version selector',await only('.html-file-source[hidden]')&&await only('.html-preview-description select.eg-select'))
  await focus('.html-preview-description select')
  await press('ArrowDown')
  check('Preview version can be changed by keyboard',await page.$eval('.html-preview-description select',e=>e.value==='saved'))
  await capture('html-static',true)
  await mode('office')
  await capture('office-preview',true)
  check('Preview note action is visible without scrolling at 360x520',await page.$eval('.browser-annotation-actions button',b=>b.getBoundingClientRect().bottom<=innerHeight&&b.offsetHeight>0))
  await activate('[data-office-unit-action=next]')
  check('Next Office page updates its actual native selector',await page.$eval('[data-office-unit-selector]',e=>e.value==='1'))
  await mode('csv');await page.type('input[aria-label="Filter rows"]','Anna');await capture('csv')
  check('CSV filter removes unrelated rows',await page.$eval('table',e=>e.innerText.includes('Anna')&&!e.innerText.includes('Sam')))
  await mode('text');await page.type('input[aria-label="Search content"]','Preview');await capture('text',true)
  await mode('refactor');await capture('refactor',true)
  check('Rename is a real submit button and stays disabled until valid input',await only('.refactor-form button[type=submit]:disabled'))
  await page.type('.refactor-name-field input','newName');await press('Enter')
  check('Refactor blocks unsaved file before any external read',await only('.refactor-panel-notice[role=alert]'))
  await mode('worktree');await capture('worktree',true)
  check('Merge remains disabled without a successful check',await only('.worktree-merge-actions button:nth-child(2):disabled'))
  await activate('.worktree-actions button:nth-of-type(2)');await capture('pr-workspace')
  await focus('.pr-workspace select');await press('End')
  check('PR status keyboard navigation and unavailable read action',await page.$eval('.pr-workspace select',e=>e.value==='all')&&await only('.pr-workspace-actions button:last-child:disabled'))
  await activate('.worktree-merge-actions button:last-child')
  await page.waitForSelector('[data-pr-draft-title]')
  await page.focus('[data-pr-draft-title]');await capture('pr-draft',true)
  check('Draft native fields and disabled remote submit',await only('[data-pr-draft-base][list]')&&await only('[data-pr-draft-body].eg-textarea')&&await only('.worktree-pr-draft-actions .btn-primary:disabled'))
  await mode('revision')
  const artifact=async id=>{await page.select('[data-office-artifact-select]',id);await activate('[data-office-inspect]')}
  await artifact('d1');await capture('revision-document',true)
  await focus('[data-office-paragraph-select]');await press('ArrowDown')
  check('A read-only Office paragraph disables both modification controls',await only('[data-office-replacement]:disabled')&&await only('[data-office-preview-revision]:disabled'))
  await artifact('s1');await activate('.office-revision-modes button:nth-child(2)')
  await activate('button[aria-label="新增页面"]')
  check('Temporary new slide reveals its fields without submitting',await only('.office-slide-sequence-new input.eg-input-native')&&await only('.office-slide-sequence-new textarea.eg-textarea'))
  await capture('revision-slides',true)
  await artifact('x1');await capture('revision-cells')
  check('Spreadsheet value type is preserved by the native select',await page.$eval('[data-office-cell-type]',e=>e.value==='number'))
  report.events=await page.evaluate(()=>window.events)
  check('No outbound request or page exception',!report.network.length&&!report.errors.length)
  report.result=report.checks.every(v=>v.pass)&&!report.errors.length&&!report.network.length?'passed':'failed'
 }finally{await browser.close();save()}
}
run().catch(e=>{report.errors.push(String(e.message).slice(0,1000));report.result='failed';console.log(String(e.stack).slice(0,1300))}).finally(()=>{
 save();console.log(JSON.stringify({out,result:report.result,checks:report.checks.length,fail:report.checks.filter(x=>!x.pass),screens:report.screens.length,errors:report.errors.length,warnings:report.warnings.length,inputs:Object.keys(report.inputs).length}))
 if(report.result!=='passed')process.exitCode=1
})
