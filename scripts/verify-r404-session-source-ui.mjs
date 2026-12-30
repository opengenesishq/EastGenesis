// Reuse only the unmodified React fixture literal. Never import the original
// script: its runner would launch Electron. No installed-browser fallback.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { basename, join, relative } from 'node:path'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { setPriority, constants } from 'node:os'
import ts from 'typescript'

const root=fileURLToPath(new URL('../',import.meta.url))
const shell=realpathSync(process.env.EG_CHROME || '')
assert.match(basename(shell),/^chrome-headless-shell(?:\.exe)?$/i)
setPriority(0,constants.priority.PRIORITY_BELOW_NORMAL)
const base=join(root,'tmp/r404')
mkdirSync(base,{recursive:true})
const run=mkdtempSync(join(base,'session-source-ui-'))
const home=join(run,'home'),tmp=join(run,'tmp')
mkdirSync(home)
mkdirSync(tmp)
Object.assign(process.env,{ HOME:home, USERPROFILE:home, LOCALAPPDATA:home, APPDATA:home,
  TMP:tmp,TEMP:tmp,TMPDIR:tmp,EG_CHROME:shell,GOMAXPROCS:'1',ELECTRON_OVERRIDE_DIST_PATH:tmp })
const {offlineRenderer}=await import('./fixtures/r404-offline-renderer.mjs')
const source='scripts/command-palette-history-required.mjs'
const bytes=readFileSync(join(root,source))
const tree=ts.createSourceFile(source,bytes.toString('utf8'),ts.ScriptTarget.Latest,true,ts.ScriptKind.JS)
const constantsInScript=tree.statements.filter(ts.isVariableStatement).flatMap(s=>[...s.declarationList.declarations])
const literal=constantsInScript.find(v=>v.name.getText()==='fixture')?.initializer
assert(literal && ts.isNoSubstitutionTemplateLiteral(literal))
const digest=value=>createHash('sha256').update(value).digest('hex')
const drafts=process.argv.includes('--drafts')
const draftScript='scripts/verify-r404-session-source-drafts.jsx'
const report={source:drafts?draftScript:source,script:digest(drafts?readFileSync(join(root,draftScript)):bytes),
  ...(!drafts?{literal:digest(literal.text)}:{}),runner:'chrome-headless-shell / synthetic IPC',checks:[]}
const plugin={
  name:'history-verification-fixture',
  setup(build){
    build.initialOptions.define['process.env.NODE_ENV']='"development"'
    build.onResolve({filter:/^history-fixture$/},()=>({path:'history-fixture',namespace:'history-check'}))
    build.onLoad({filter:/.*/,namespace:'history-check'},()=>({loader:'tsx',contents:literal.text,resolveDir:root}))
  }
}
console.log('Evidence',relative(root,run))
try {
  report.environment=drafts?await verifyDrafts():await offlineRenderer({entry:'history-fixture',plugins:[plugin]}, async ([page])=>{
    await page.setViewport({width:1024,height:760})
    const result=await page.evaluate(()=>window.checkPalette())
    report.checks=result.checks
    assert.deepEqual(result.errors,[])
    assert.equal(result.checks.length,20)
    assert(result.checks.every(check=>!check.sent))
  })
  console.log(JSON.stringify({passed:report.checks.length,...report.environment}))
} catch (error) {
  report.failure=String(error?.message).slice(0,500)
  throw error
} finally {
  writeFileSync(join(run,'result.json'),JSON.stringify(report,null,2),{flag:'wx'})
}

async function verifyDrafts(){
  return offlineRenderer({entry:join(root,draftScript),panes:2,attach:async (page,index)=>{
    await page.evaluateOnNewDocument(index=>{
      window.lang=index?'en':'zh'
      window.oldText='旧分叉 / unverified private draft\n'+('word'.repeat(90)+'\n').repeat(5)
      if(!index) localStorage.setItem('caogen.welcome-draft.v1', JSON.stringify({schemaVersion:5,draft:{
        text:window.oldText,draftVersion:1,projectChoice:'__unassigned__',cwd:'/fiction/legacy',
        driveMode:'core',providerId:'mock',model:'demo',permissionMode:null,routingMode:'provider',
        computeSelectionSource:'user',forkFromSdkSessionId:'sdk-legacy'
      }}))
    },index)
  }},async pages=>{
    const check=(name,ok)=>{report.checks.push({name,ok:!!ok});assert(ok,name)}
    const toggle='[data-welcome-pending-toggle]',text='[data-welcome-pending-text]'
    const press=async (page,key)=>{await page.focus(toggle);await page.keyboard.press(key)}
    const settle=page=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))))
    for(const [index,page] of pages.entries()) {
      const lang=index?'en':'zh'
      await page.setViewport({width:index?460:360,height:620})
      await page.waitForSelector(toggle,{visible:true})
      check(lang+' initial paint protects legacy text',await page.evaluate(()=>window.audit.safe()))
      check(lang+' localized explicit disclosure',await page.$eval(toggle,(b,i)=>b.innerText.includes(i?'View read-only':'只读查看'),index))
      await press(page,'Enter')
      await page.waitForSelector(text,{visible:true})
      check(lang+' preserves newlines and complete text',await page.$eval(text,s=>s.textContent===window.oldText))
      check(lang+' leaves keyboard focus on user action',await page.$eval(toggle,b=>document.activeElement===b))
      check(lang+' read-only long text is reachable',await page.$eval(text,s=>{
        s.scrollTop=s.scrollHeight
        return !s.isContentEditable && s.scrollTop>0 && s.scrollWidth<=s.clientWidth+1 && s.tabIndex===0
      }))
      check(lang+' no editor, copy or model action',await page.evaluate(()=>window.audit.noEffects()))
      await press(page,'Space')
      await settle(page)
      check(lang+' hide removes text from DOM',await page.evaluate(()=>window.audit.safe()))
      for(const reason of ['replacement','archive','missing','unavailable']) {
        await page.evaluate(reason=>window.audit.reason(reason),reason)
        await press(page,'Enter')
        await settle(page)
        check(lang+' refuses fresh '+reason,await page.evaluate(()=>window.audit.safe()))
      }
      await page.evaluate(()=>window.audit.reason('same'))
    }
    const [one,two]=pages
    await press(one,'Enter')
    await one.waitForSelector(text)
    await two.evaluate(()=>window.audit.editHome())
    await one.waitForSelector(text,{hidden:true})
    check('other window edit closes disclosure and preserves both drafts',await one.evaluate(()=>window.audit.safe()&&window.audit.storedBoth()))
    await two.evaluate(()=>window.audit.reason('late'))
    await press(two,'Enter')
    await two.waitForFunction(()=>!!window.audit.resume)
    await one.evaluate(()=>window.audit.removeCandidate())
    await two.evaluate(()=>window.audit.resume())
    await settle(two)
    check('late success cannot reveal a removed candidate',await two.evaluate(()=>window.audit.safe()))
    await one.evaluate(()=>window.audit.reimport())
    await settle(one)
    check('same ids after reimport cannot revive preview',await one.evaluate(()=>window.audit.safe()&&!document.querySelector('[data-welcome-pending-toggle]')))
    for(const [index,page] of pages.entries()) check('window '+index+' leaves both unsent records intact',
      await page.evaluate(()=>window.audit.noEffects()&&window.audit.storedBoth()))
  })
}
