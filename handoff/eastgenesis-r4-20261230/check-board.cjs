'use strict'
// Exercise the archived HTML as offline local files in Chrome's disposable profile.
const a = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const url = require('node:url')
const {createHash} = require('node:crypto')
const {execFileSync} = require('node:child_process')
const chrome = require('puppeteer-core')
const at = file => path.resolve(__dirname, file)
const href = file => url.pathToFileURL(at(file)).href
const csv = file => JSON.parse(execFileSync('python', ['-S','-X','utf8','-c',
  'import csv,json,sys;print(json.dumps(list(csv.DictReader(open(sys.argv[1],encoding="utf-8-sig",newline="")))))',
  at(file)],{encoding:'utf8',windowsHide:true}))
const sha = filename => createHash('sha256').update(fs.readFileSync(at(filename))).digest('hex')
const history = csv('../eastgenesis-goal-20261229/current.csv')
const current = csv('current.csv')
const tasks = csv('next.csv')
const report = JSON.parse(fs.readFileSync(at('board-sources.json'), 'utf8'))
const board = new Map(current.map(item => [item.编号,item]))
const taskById = new Map(tasks.map(item => [item.编号,item]))
const result = {passed:false,mode:'Offline Chrome, local files',rows:current.length,tasks:tasks.length,
  sources:0,links:0,filters:{},selects:{},views:[],screens:[],exports:[],errors:[],external:0,hashes:{}}
const priorities = ['P0','P1','本期','近期']
const privacy = /(?:[a-z]:[\\\/]|\\\\[\w]+\\|\/(?:Users|home)\/|https?:\/\/|bearer\s+[\w-]{10,}|sk-[\w-]{12,}|[\w.-]+@[\w.-]+\.[a-z]{2,})/i
function files() {
  result.inputAssertions=Number(execFileSync('python',['-B','-S','-X','utf8',at('check-board-inputs.py')],{encoding:'utf8',windowsHide:true}).trim())
  a(result.inputAssertions>=60)
  a.equal(current.length,43)
  a.equal(board.size,current.length)
  a.equal(taskById.size,tasks.length)
  const same = ['编号','目标','原验收条件','建议负责方向','分组','优先级']
  for(const [i, row] of current.entries()) {
    for(const key of same) a.equal(row[key],history[i][key])
    a.equal(row.原状态,history[i].当前状态)
    a.equal(row.上轮记录,history[i].本轮证据)
    a.equal(taskById.has(row.编号),row.验收范围==='本期' && row.当前状态!=='专项通过')
    if(row.当前状态==='专项通过') a(row.同版证据 && row.候选 && row.同版结论==='专项通过')
    if(row.验收范围!=='本期') a.equal(row.当前状态,row.原状态)
    for(const item of [row.证据,row.原证据,...row.补充证据.split('|')].filter(Boolean)) a(fs.statSync(at(item)).isFile(),item)
  }
  a.deepEqual(current.filter(r=>r.当前状态==='发布阻断').map(r=>r.编号),['REL-02','QA-02','E2E-05'])
  a.equal(current.filter(r=>r.当前状态==='专项通过').length + tasks.length,35)
  const coverage = {}
  for (const row of current.filter(r=>r.验收范围==='本期')) {
    const source = row.同版证据 ? '同版记录' : row.开发实测 ? '开发实测' : 'R3 基线'
    a.equal(row.首条证据来源, source)
    a.equal(row.候选, row.同版证据 ? report.candidate : '')
    coverage[source] = (coverage[source] || 0) + 1
  }
  a.deepEqual(coverage, report.inScopeEvidence)
  result.inScopeEvidence=coverage
  const records = report.manifest ? JSON.parse(fs.readFileSync(at('frozen-results.json'),'utf8').replace(/^\uFEFF/,'')) : null
  const labels = {passed:'专项通过', partial:'部分验证', blocked:'暂不可测', failed:'复验失败'}
  if (records) {
    a.equal(records.candidate, report.candidate)
    a.equal(records.manifest.replaceAll('\\','/'), report.manifest)
    if (records.manifestSha256) a.equal(records.manifestSha256, sha(report.manifest))
  }
  for (const row of current) {
    const checks=(records?.checks||[]).filter(c=>c.id===row.编号)
    const worst=Object.keys(labels).reverse().find(status=>checks.some(c=>c.status===status))
    a.equal(row.同版结论, worst ? labels[worst] : '未复验')
    if (worst) {
      const authoritative=checks.find(c=>c.status===worst)
      a.equal(row.证据,authoritative.evidence[0].replaceAll('\\','/'))
      a(row.本轮证据.startsWith(authoritative.summary.trim()))
    } else a.equal(row.同版证据,'')
  }
  for(const [i,row] of tasks.entries()) {
    const original = board.get(row.编号)
    a.equal(row.目标,original.目标)
    a.equal(row.原验收条件,original.原验收条件)
    a.equal(row.执行内容,original.下一步)
    a.equal(row.当前证据,original.证据)
    if(i) {
      const prior=tasks[i-1]
      if((prior.批次==='修复失败')===(row.批次==='修复失败')) a(priorities.indexOf(prior.优先级)<=priorities.indexOf(row.优先级))
      else a.equal(prior.批次,'修复失败')
    }
  }
  for(const [file,digest] of Object.entries(report.sha256)) {
    a.equal(sha(file),digest,file+' digest changed')
    result.sources++
  }
  for(const file of ['board.html','tasks.html','share.html','current.csv','next.csv','board-sources.json']) {
    let body = fs.readFileSync(at(file),'utf8').replace(/data:image\/png;base64,[^"]+/g,'')
    a(!privacy.test(body),file + ' private path, URL or token detected')
    result.hashes[file] = sha(file)
  }
  result.privacy = true
}
async function run() {
  files()
  const b = await chrome.launch({channel:'chrome',headless:true,args:[
    '--disable-background-networking','--disable-component-update','--disable-sync','--no-first-run'
  ]})
  try {
    const page=await b.newPage()
    await page.setOfflineMode(true)
    page.setDefaultTimeout(6000)
    page.on('pageerror',e=>result.errors.push(e.name))
    page.on('request',r=>{if(!/^(?:file|blob|data):/.test(r.url())) result.external++})
    const open=async name=>{await page.goto(href(name+'.html'),{waitUntil:'load'})}
    const count=()=>page.$$eval('.issue:not([hidden])',els=>els.length)
    const visibleKeys=()=>page.$$eval('.issue:not([hidden])',els=>els.map(el=>el.dataset.key))
    const reset=()=>page.click('#reset')
    const snap=async name=>{
      const filename='browser/'+name+'.png'
      await page.screenshot({path:at(filename)})
      result.screens.push(filename)
    }
    const q=async text=>{
      await page.focus('#q')
      await page.keyboard.type(text)
    }
    async function links(name) {
      const items = await page.$$eval('a[href],img[src]',nodes=>nodes.map(n=>n.getAttribute('href')||n.getAttribute('src')))
      for(const link of items) {
        if(link.startsWith('data:image/png;base64,')) {a.equal(name,'share');continue}
        if(name==='share') a(link.startsWith('#'),'share copy depends on an external file')
        const u = new URL(link,href(name+'.html'))
        a.equal(u.protocol,'file:')
        const file = url.fileURLToPath(u)
        a(!path.relative(at('../..'),file).startsWith('..'))
        a(fs.statSync(file).isFile(),link)
        if(u.hash) a(fs.readFileSync(file,'utf8').includes('id="'+u.hash.slice(1)+'"'),link)
        result.links++
      }
      a(await page.$eval('.brand img',img=>img.complete && img.naturalWidth>0))
    }
    async function inspect(name, source) {
      const shown = await page.$$eval('.issue',items=>items.map(card=>{
        const d=card.dataset
        const value=sel=>card.querySelector(sel).textContent
        return [d.key,d.state,d.priority,d.old,value('.name'),value('.owner'),
          ...['本轮证据','下一步','开发实测','原验收条件','上轮记录','退出依据'].map(key=>value('[data-field="'+key+'"]'))]
      }))
      a.deepEqual(shown,source.map(x=>[x.编号,x.当前状态,x.优先级,x.原状态,x.目标,x.建议负责方向,
        x.本轮证据,x.下一步,x.开发实测||'未列入本轮开发样例。',x.原验收条件,x.上轮记录,x.退出依据]))
      const tabs=await page.$$eval('[data-filter]',nodes=>nodes.map(btn=>[btn.dataset.filter,Number(btn.querySelector('b').innerText)]))
      result.filters[name]={}
      for(const [label,n] of tabs) {
        await page.click('[data-filter="'+label+'"]')
        const expected=source.filter(row=>{
          if(label==='全部')return true
          if(name==='tasks') return taskById.get(row.编号).批次===label
          if(label==='本期')return row.验收范围===label
          if(label==='本期待补')return taskById.has(row.编号)
          if(label==='同版已关联')return row.验收范围==='本期' && row.同版证据
          if(label==='仅开发实测')return row.验收范围==='本期' && !row.同版证据 && row.开发实测
          if(label==='仅 R3 基线')return row.验收范围==='本期' && !row.同版证据 && !row.开发实测
          return row.当前状态===label
        }).map(row=>row.编号)
        a.deepEqual(await visibleKeys(),expected)
        a.equal(n,expected.length)
        result.filters[name][label]=n
      }
      await reset()
      for(const [select,key] of [['group',name==='tasks'?'批次':'分组'],['priority','优先级'],['status','当前状态']]){
        const value=x=>key==='批次'?taskById.get(x.编号).批次:x[key]
        const choices=[...new Set(source.map(value))]
        for(const choice of choices) {
          await page.select('#'+select,choice)
          a.equal(await count(),source.filter(x=>value(x)===choice).length,select+' '+choice)
        }
        result.selects[name+'/'+select]=choices.length
        await reset()
      }
      await q('REL-02 发布工程')
      a.deepEqual(await visibleKeys(),['REL-02'])
      await page.select('#priority','P1')
      a.equal(await count(),0)
      a(await page.$eval('#empty',el=>!el.hidden))
      a(await page.$eval('#export',el=>el.disabled))
      await reset()
      await q('测试记录__999NOTFOUND')
      a.equal(await count(),0)
      await reset()
      if(name!=='tasks') {
        for(const label of await page.$$eval('[data-jump]',nodes=>nodes.map(n=>n.dataset.jump))){
          await page.click('[data-jump="'+label+'"]')
          a.equal(await count(),current.filter(row=>row.当前状态===label).length)
        }
        await reset()
        await page.click('.bench a[href="#NEXT-01"]')
        await page.waitForSelector('#NEXT-01[open]')
        await page.keyboard.press('Escape')
        a(await page.$eval('#NEXT-01',el=>!el.open&&document.activeElement===el.querySelector('summary')))
        await reset()
      }
      if(name!=='share') {
        for (const row of source) {
          const selector='[data-key="'+row.编号+'"]'
          await page.click(selector+' > summary')
          a(await page.$eval(selector,el=>el.open))
          await page.focus(selector+' > summary')
          await page.keyboard.press('Enter')
          a(await page.$eval(selector,el=>!el.open))
        }
        result[name+'KeyPairs']=source.length
      }
      await page.select('#status','发布阻断')
      await page.click('#expand')
      a.equal((await page.$$('.issue[open]')).length,3)
      await page.click('#expand')
      a.equal((await page.$$('.issue[open]')).length,0)
      const download=await page.evaluate(async()=>{
        let blob
        const original=URL.createObjectURL
        URL.createObjectURL=function(data){blob=data;return original.call(this,data)}
        const click=HTMLAnchorElement.prototype.click
        HTMLAnchorElement.prototype.click=function(){ if(!this.download)click.call(this) }
        try { document.querySelector('#export').click();return await blob.text() }
        finally { URL.createObjectURL=original;HTMLAnchorElement.prototype.click=click }
      })
      const lines=download.trim().split(/\r?\n/)
      a.equal(lines.length,4)
      a.deepEqual(lines.slice(1).map(row=>row.split(',')[0].replace(/"/g,'')),await visibleKeys())
      result.exports.push(name)
      await page.evaluate(()=>window.dispatchEvent(new Event('beforeprint')))
      a.equal((await page.$$('.issue[open]')).length,3)
      await page.evaluate(()=>window.dispatchEvent(new Event('afterprint')))
      a.equal((await page.$$('.issue[open]')).length,0)
      await reset()
    }
    async function view(name,width,theme) {
      await page.setViewport({width,height:width>1000?960:840})
      const data=await page.evaluate(()=>({
        overflow:Math.max(0,document.documentElement.scrollWidth-innerWidth),
        clipped:[...document.querySelectorAll('button,input,select,summary,.state,code,.bench a,.details,.fields')].filter(n=>n.clientWidth>0&&n.scrollWidth>n.clientWidth+2).map(n=>n.tagName+' '+n.innerText.slice(0,16)),
        duplicateIDs:document.querySelectorAll('[id]').length-new Set([...document.querySelectorAll('[id]')].map(n=>n.id)).size
      }))
      result.views.push({name,theme,width,...data})
      a.equal(data.overflow,0,name+' '+width)
      a.equal(data.duplicateIDs,0)
      a.deepEqual(data.clipped,[],name+' '+width+' '+data.clipped)
      if((width===1366&&theme==='light')||(width===360&&theme==='dark')||(name==='board'&&width===360&&theme==='light')){
        await page.evaluate(()=>scrollTo(0,0))
        await snap(name+'-'+width+'-'+theme)
      }
    }
    result.directLinks=[]
    for(const name of ['board','tasks','share']) {
      const key=name==='tasks'?'task-'+tasks[0].编号:'DS-04'
      await page.goto(href(name+'.html')+'#'+key,{waitUntil:'load'})
      const focused=await page.evaluate(async id=>{
        for(let i=0;i<3;i++) await new Promise(requestAnimationFrame)
        const card=document.getElementById(id)
        return card.open && !card.hidden && document.activeElement===card.querySelector('summary')
      },key)
      a(focused,name+' direct link must leave keyboard focus on '+key)
      await page.keyboard.press('Escape')
      a(await page.$eval('#'+key,node=>!node.open&&!location.hash&&document.activeElement===node.querySelector('summary')))
      result.directLinks.push({name,key,focused,escape:true})
    }
    for(const name of ['board','tasks','share']) {
      await page.setViewport({width:1366,height:960})
      await open(name)
      await links(name)
      const source=name==='tasks'?tasks.map(r=>board.get(r.编号)):current
      await inspect(name,source)
      await page.click('#expand')
      for(const theme of ['light','dark']) {
        await page.emulateMediaFeatures([{name:'prefers-color-scheme',value:theme}])
        for(const width of [320,344,360,390,550,551,680,790,791,980,981,1024,1366]){
          await view(name,width,theme)
        }
      }
      await page.setViewport({width:360,height:840})
      await reset()
      if(name==='tasks'){
        const first=tasks[0]
        await page.click('.brief a')
        const sel='#task-'+first.编号
        await page.waitForSelector(sel+'[open]')
        await snap('task-priority-360-dark')
        await page.click(sel+' a[href="board.html#'+first.编号+'"]')
        await page.waitForSelector('#'+first.编号+'[open]')
        const target='#'+first.编号+' .links a:first-child'
        a.equal(await page.$eval(target,n=>n.getAttribute('href')),first.当前证据)
        const evidence=first.当前证据
        if (/\.(?:csv|jsonl|sha256|md|log)$/i.test(evidence)) {
          // A browser can download these types instead of rendering a document.
          a.equal(sha(evidence),report.sha256[evidence])
          result.firstTask={id:first.编号,evidence,checked:'file digest'}
        } else {
          const [reply]=await Promise.all([page.waitForNavigation(),page.click(target)])
          a(reply && reply.ok())
          a.equal(url.fileURLToPath(page.url()),at(evidence))
          result.firstTask={id:first.编号,evidence,status:reply.status()}
        }
      } else {
        await page.click('.bench a[href="#GOAL-02"]')
        await page.waitForSelector('#GOAL-02[open]')
        a(await page.$eval('#GOAL-02',node=>node.querySelector('summary')===document.activeElement))
        if(name==='board') await snap('board-goal-360-dark')
      }
    }
    a.deepEqual(result.errors,[])
    a.equal(result.external,0)
    result.passed=true
    console.log('PASS:',result.rows,'rows,',result.tasks,'tasks,',result.sources,'sources,',result.links,'links,',result.views.length,'views, first task',result.firstTask.id)
  } finally {
    await b.close()
  }
}
fs.mkdirSync(at('browser'),{recursive:true})
run().catch(err=>{console.error(err.message,err.stack?.split('\n')[1]);process.exitCode=1})
  .finally(()=>fs.writeFileSync(at('browser/checks.json'),JSON.stringify(result,null,2)+'\n'))
