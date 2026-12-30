'use strict'
// Browser QA uses the archived pages as files only. No app login or network.
const p=require('node:path'),fs=require('node:fs'),a=require('node:assert/strict'),url=require('node:url')
const {execFileSync}=require('node:child_process'),chrome=require('puppeteer-core')
const at=name=>p.join(__dirname,name),href=name=>url.pathToFileURL(at(name)).href
const rows=JSON.parse(execFileSync('python',['-X','utf8','-S','-c','import csv,json,sys;print(json.dumps(list(csv.DictReader(open(sys.argv[1],encoding="utf-8-sig",newline="")))))',at('current.csv')],{encoding:'utf8'}))
a.equal(rows.length,43)
const result={mode:'offline, local files only',filters:{},groups:{},views:[],external:[],errors:[],screens:[],links:0,pairs:0,rows:0}
;(async()=>{
 const b=await chrome.launch({channel:'chrome',headless:true,args:['--disable-background-networking','--disable-component-update','--disable-sync','--no-first-run']})
 try{
  const page=await b.newPage()
  await page.setOfflineMode(true)
  page.on('request',r=>{if(!/^(file|data|blob):/.test(r.url()))result.external.push('unexpected')})
  page.on('pageerror',err=>result.errors.push(err.message))
  const jump=async name=>{await page.goto(href(name),{waitUntil:'load'})}
  const pathnames=['board','comparison','review','tasks']
  const count=()=>page.$$eval('.issue:not([hidden])',e=>e.length)
  const checkWidth=async (width,theme,name)=>{
    const data=await page.evaluate(()=>({
     overflow:Math.max(0,document.documentElement.scrollWidth-innerWidth),
     clipped:[...document.querySelectorAll('button,input,select,summary,th,td,.status')].filter(n=>n.clientWidth>0&&n.scrollWidth>n.clientWidth+2).map(n=>n.tagName+' '+n.innerText.slice(0,24)),
     duplicateIDs:Array.from(document.querySelectorAll('[id]')).filter(n=>document.querySelectorAll('[id="'+n.id+'"]').length>1).length
    }))
    result.views.push({width,theme,name,...data});a.equal(data.overflow,0,name+' '+width);a.equal(data.duplicateIDs,0);a.deepEqual(data.clipped,[],name+' '+width+' '+data.clipped)
  }
  fs.mkdirSync(at('browser'),{recursive:true})
  async function shot(name){const path='browser/'+name+'.png';await page.screenshot({path:at(path)});result.screens.push(path)}
  await page.setViewport({width:1320,height:970})
  await jump('board.html')
  const rendered=await page.$$eval('.issue',els=>els.map(r=>[r.id,r.dataset.state,r.dataset.group,r.querySelector('.name').firstChild.textContent,r.querySelector('.owner').textContent,...[...r.querySelectorAll('p')].map(n=>n.textContent)]))
  a.deepEqual(rendered,rows.map(r=>['编号','当前状态','分组','目标','建议负责方向','本轮证据','下一步','原验收条件'].map(k=>r[k])))
  result.rows=rendered.length
  for (const [filter,n] of Object.entries({'全部':43,'本期':35,'本期待补':17,'新增通过':3,'专项通过':18,'部分验证':13,'待实测':1,'发布阻断':3,'后续':4,'待定':4})){
   await page.click('[data-filter="'+filter+'"]');a.equal(await count(),n);result.filters[filter]=n
  }
  await page.click('#reset')
  for (const g of new Set(rows.map(x=>x.分组))){
    await page.select('#group',g);const n=await count();a.equal(n,rows.filter(x=>x.分组===g).length);result.groups[g]=n
  }
  await page.click('#reset')
  for(const [query,n] of [['apr-01',1],['209,014',1],['0.64 费用',1],['NO_MATCH_65537',0]]){
   await page.focus('#q');await page.keyboard.type(query);a.equal(await count(),n,query);await page.click('#reset')
  }
  for(const [name,n] of Object.entries({'专项通过':18,'部分验证':13,'待实测':1,'发布阻断':3})){
    await page.click('[data-jump="'+name+'"]');a.equal(await count(),n)
  }
  await page.click('#reset')
  for (const r of rows){
    const sel='#'+r.编号
    await page.click(sel+' > summary');a(await page.$eval(sel,e=>e.open))
    await page.focus(sel+' > summary');await page.keyboard.press('Enter');a(!(await page.$eval(sel,e=>e.open)))
  }
  await page.click('[data-filter="本期待补"]');await page.click('#expand')
  a.equal((await page.$$('.issue[open]')).length,17)
  await page.click('#expand');a.equal((await page.$$('.issue[open]')).length,0)
  await page.click('.moves [href="#APR-01"]');await page.waitForSelector('#APR-01[open]');a.equal(await count(),43)
  await page.click('#reset')
  await page.click('.moves [href="#REL-02"]');await page.waitForSelector('#REL-02[open]')
  await page.click('#reset')
  result.actions='43 mouse / keyboard pairs, 4 metric jumps, 2 anchors, visible-only expand and collapse, 4 searches'
  for(const name of pathnames){
   await jump(name+'.html')
   const links=await page.$$eval('a[href],img[src]',nodes=>nodes.map(n=>n.href||n.src))
   for(const link of links){
     const u=new URL(link);a.equal(u.protocol,'file:');a(fs.existsSync(url.fileURLToPath(u)),u.pathname);result.links++
   }
   if(name==='tasks'){
    const work=JSON.parse(execFileSync('python',['-X','utf8','-S','-c','import csv,json,sys;print(json.dumps(list(csv.DictReader(open(sys.argv[1],encoding="utf-8-sig",newline="")))))',at('next.csv')],{encoding:'utf8'}))
    const details=await page.$$eval('.assignment',els=>els.map(n=>[n.id,n.dataset.phase,n.dataset.which,...[...n.querySelectorAll('p')].map(x=>x.textContent)]))
    a.deepEqual(details,work.map(r=>['task-'+r.编号,r.批次,r.当前状态,r.执行内容,r.退出依据,r.原验收条件]))
    result.tasks=details.length;a.equal(result.tasks,17)
    const shown=()=>page.$$eval('.assignment:not([hidden])',els=>els.length)
    for(const [id,size] of Object.entries([17,2,3,7,2,3])){
     await page.click('[data-batch="'+id+'"]');a.equal(await shown(),size)
    }
    await page.select('#taskstatus','发布阻断');a.equal(await shown(),3)
    await page.click('#clear')
    await page.type('#taskquery','e2e-05');a.equal(await shown(),1)
    await page.focus('#task-E2E-05 summary');await page.keyboard.press('Enter');a(await page.$eval('#task-E2E-05 details',v=>v.open))
    await page.select('#taskstatus','待实测');a.equal(await shown(),0)
    a(await page.$eval('#nomatch',v=>!v.hidden))
    await page.click('#clear');a.equal(await shown(),17)
    await jump('tasks.html')
   }
   if(name==='review'){
    for(const kind of ['routine','settings','advanced'])for(const lang of ['en','zh'])for(const w of ['320','760','1320']){
     await page.select('#form',kind);await page.select('#lang',lang);await page.select('#width',w)
     const expected=kind+'-'+lang+'-'+w+'.png'
     const pairs=await page.$$eval('[data-dir] img',async imgs=>{await Promise.all(imgs.map(img=>img.decode()));return imgs.map(i=>[i.src,i.naturalWidth,i.parentElement.href])})
     const caption=await page.$eval('#caption',e=>e.innerText)
     if(['advanced-zh-1320.png'].includes(expected)){a(caption.includes('首轮差 1 像素'));result.pixelExceptions=(result.pixelExceptions||0)+1}
     else a(caption.includes('SHA-256 相同'))
     a.equal(pairs.length,2);a(pairs.every(([src,width,link])=>src.endsWith(expected)&&width===+w&&link===src));result.pairs++
    }
    await jump('review.html')
   }
   if(name==='comparison'){
    const language=await page.$eval('#language',n=>n.innerText)
    for(const text of ['7/10','6/10','10/10','从 4 条降至 0 条','12 项边界'])a(language.includes(text))
    result.language=true
    const t=await page.$$eval('#retention tbody tr',arr=>arr.map(tr=>Array.from(tr.querySelectorAll('td strong'),e=>e.innerText)))
    a.equal(t.length,7);a(t.every(row=>row[0]==='6 / 6'&&row[2]==='4 / 4'&&row[3]==='4 / 4'))
    a.deepEqual(t.map(row=>row[1][0]).join(''),'4400004');result.stages=7
   }
   for(const theme of ['light','dark']){
    await page.emulateMediaFeatures([{name:'prefers-color-scheme',value:theme}])
    for(const width of [320,344,360,600,680,681,760,900,1320]){
     await page.setViewport({width,height:width>900?970:840})
     if(name==='board'){await page.click('#reset');await page.click('#expand')}
     await checkWidth(width,theme,name)
     if(name==='tasks')a(await page.$eval('#taskcount',e=>e.offsetWidth>0 && e.innerText.includes('17 / 17')))
     if(name==='board')await page.click('#reset')
     await page.evaluate(()=>scrollTo(0,0))
     if((width===1320&&theme==='light')||(width===360&&theme==='dark'))await shot(name+'-'+width+'-'+theme)
    }
   }
  }
  a.deepEqual(result.external,[]);a.deepEqual(result.errors,[])
  result.passed=true
  console.log(result.rows,'rows',result.links,'links',result.pairs,'pairs',result.views.length,'views',result.passed)
 } finally{
  await b.close();fs.writeFileSync(at('browser/checks.json'),JSON.stringify(result,null,2)+'\n')
 }
})().catch(ex=>{console.error(ex.message,ex.stack?.split('\n').slice(1,3).join(' '));process.exitCode=1})
