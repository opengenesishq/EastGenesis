const fs=require('node:fs'),p=require('node:path'),url=require('node:url'),req=require('node:module').createRequire(p.resolve('package.json'))
const file=f=>p.join(__dirname,f)
async function main(){
 const b=await req('puppeteer-core').launch({headless:true,executablePath:process.env.EG_CHROME||'C:/Program Files/Google/Chrome/Application/chrome.exe'})
 try{
 const page=await b.newPage()
 await page.goto(url.pathToFileURL(file('review.html')).href)
 const sheet=await b.newPage()
 await sheet.setViewport({width:1016,height:1250})
 await sheet.goto(url.pathToFileURL(file('review.html')).href)
 await sheet.evaluate(async()=>{
  const samples=[
    [0,'工作台标题栏','预览标题与操作合并为一行，原来约 94 px，现在 44 px。',0,125],
    [1,'会话列表','统一 16 px 图标列。在线状态点和历史图标后的文字对齐。',196,224],
    [2,'更多菜单','文件、终端与浏览器各保留一个图标。',0,211],
    [3,'输入与下拉','单行输入恢复 32 px 高。两类下拉框使用同一箭头。',85,284],
    [6,'短窗口弹窗','正文单独滚动。取消、确认都能看到和点击。',0,260]
  ]
  document.body.innerHTML='<style>body{background:white;font-family:"Microsoft YaHei UI",sans-serif}article{padding:26px 36px 20px}h1{line-height:1.25;margin:14px 0 15px;font-size:26px}header{font-size:13px}header b{letter-spacing:.4px}.line{display:grid;grid-template-columns:194px 360px 360px;column-gap:15px;align-items:center;padding:13px 0;border-top:1px solid #e6e6e8}.line h3{font-size:16px;margin:0 0 5px}.line p{font-size:13px;margin:0;max-width:172px;color:#56565f;line-height:1.7}.line figure{position:relative;overflow:hidden;border-radius:6px;outline:1px solid #e5e5e6;background:#fafafa}.line figure img{position:relative;border-radius:0}aside{background:#f5f5f6;padding:7px 0;display:grid;text-align:center;grid-template-columns:194px 360px 360px;gap:15px;font-size:13px;font-weight:600}aside div:first-child{text-align:left;padding-left:12px}footer{margin:0;padding-top:12px;border-top:1px solid #e6e6e8}</style><article><header><b>EastGenesis</b><span>桌面版　/　2026.12.28</span></header><h1>桌面控件前后对照</h1><aside><div>检查位置</div><div>修改前</div><div>修改后</div></aside>'+samples.map(([i,title,desc,top,h])=>'<div class="line"><div><h3>'+title+'</h3><p>'+desc+'</p></div>'+[entries[i][3],entries[i][4]].map(f=>'<figure style="height:'+h+'px"><img style="top:-'+top+'px" src="'+f+'"></figure>').join('')+'</div>').join('')+'<footer>真实组件截图局部 · 离线模拟数据 · 表单使用示例布局　　完整窗口、尺寸和操作记录见离线复验页</footer></article>'
  await Promise.all(Array.from(document.images,i=>i.decode()))
  await document.fonts.ready
 })
 await sheet.screenshot({path:file('comparison.png'),fullPage:true})
 await sheet.close();await page.bringToFront()
 const checks=[],links=new Set()
 for(const width of [320,360,780,1320]){
   await page.setViewport({width,height:780})
   for(const el of await page.$$('nav button')){
    await el.click()
    const result=await page.evaluate(async()=>{
      await Promise.all(Array.from(document.images,i=>i.decode()))
      return {tab:document.querySelector('[aria-pressed=true]').textContent,images:document.images.length,spill:document.documentElement.scrollWidth-innerWidth,links:Array.from(document.links,l=>l.href)}
    })
    result.links.forEach(l=>links.add(l))
    checks.push({width,tab:result.tab,images:result.images,spill:result.spill})
   }
 }
 const missing=[...links].filter(l=>!fs.existsSync(url.fileURLToPath(l)))
 const failures=checks.filter(x=>x.spill>0||x.images!==2)
 const result={checks,links:links.size,missing,failures}
 fs.writeFileSync(file('review-results.json'),JSON.stringify(result,null,2))
 console.log(checks.length,links.size,missing,failures)
 if(missing.length||failures.length)process.exitCode=1
 }finally{await b.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1})
