// Rebuild only from the inspected A02 views. All crops exclude live desktop surfaces.
'use strict'
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const { PNG } = require('pngjs')
const { marked } = require('marked')
const root = path.join(__dirname, '上手')
const shots = path.join(root, '图片')
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const read = name => fs.readFileSync(path.join(root, name))
const adapter = [
  ['01-entry', '../ui-probes/a02/filters/360-zh-light-comfortable-home', [0,174,360,157]],
  ['02-choose', 'lesson/planner/choose', [150,67,960,746], [[291,137,346,22],[236,192,268,16]]],
  ['03-complete','exercise-a02-04/complete',[10,63,377,152]],
  ['04-step','step/chat-assist/practice',[749,470,380,212]],
  ['05-review','step/chat-assist/review',[193,331,534,252]],
  ['06-approval','desktop/midstop/approval',[390,659,768,215],[[500,701,347,20]]],
  ['07-stop','lesson/practice/progress'],
  ['08-takeover','desktop/midstop/hud'],
  ['09-reopen','desktop/midstop/receipt-reopened',[377,295,773,165]],
  ['10-uncertain','desktop/uncertain/receipt-reopened',[377,242,773,130]],
  ['11-mic','lesson/voice/listening'],
  ['12-voice','lesson/voice/heard',[720,340,380,137]]
]
const audit = JSON.parse(fs.readFileSync(path.join(__dirname,'a02-core/share/audit.json')))
assert.equal(audit.status,'passed')
assert.equal(audit.source,'cca85045445bdbb9cb60ceff321b21d003cbdb8cbc13dc4cf54607cc732dc421')
const live = JSON.parse(fs.readFileSync(path.join(__dirname,'exercise-a02-04/proof.json')))
assert.equal(live.status,'passed')
assert.equal(live.source,audit.source)
assert.equal(live.build,audit.compiled)
assert.equal(live.exercise,hash(read('双开关练习.html')))
fs.mkdirSync(shots,{recursive:true})
const items = [], pictures = {}
for (const [id,source,bounds,masks=[]] of adapter) {
  const file = source.startsWith('../') || source.startsWith('exercise-') ? source+'.png' : 'a02-core/raw/'+source+'.png'
  const input = fs.readFileSync(path.join(__dirname,file))
  const src = PNG.sync.read(input)
  const [x,y,width,height] = bounds || [0,0,src.width,src.height]
  assert(x+width<=src.width && y+height<=src.height)
  for (const [sx,sy,w,h] of masks) {
    for (let j=sy;j<sy+h;j++) for(let i=sx;i<sx+w;i++){
      const pos = (j*src.width+i)*4
      src.data.set([195,200,206,255],pos)
    }
  }
  const out = new PNG({width,height})
  PNG.bitblt(src,out,x,y,width,height,0,0)
  const image = PNG.sync.write(out)
  fs.writeFileSync(path.join(shots,id+'.png'),image)
  pictures[id] = {width,height,uri:'data:image/png;base64,'+image.toString('base64')}
  items.push({id,file,input:hash(input),width,height,x,y,masks,sha256:hash(image)})
}
const md = read('桌面协作上手.md').toString('utf8')
const page = read('双开关练习.html')
const [intro,...sections] = md.trim().split(/^## /m)
const titles = ['找到入口','自己做','单步协作','接管与重开','语音','验证说明']
assert.equal(sections.length,titles.length)
const converted = new Set()
function render(text) {
  return marked.parse(text)
    .replace(/<p><img src="[^"]+\/([0-9]+-[a-z]+)\.png" alt="([^"]+)"><\/p>/g,(_,id,alt)=>{
      const {width,height,uri} = pictures[id]
      converted.add(id)
      return '<figure class="s-'+id+'"><img width="'+width+'" height="'+height+'" alt="'+alt+'" src="'+uri+'"><figcaption>'+alt+'</figcaption></figure>'
    }).replace(/<a href="[^"]+">打开双开关练习页<\/a>/,
      '<a class="exercise" target="_blank" rel="noopener" href="双开关练习.html">打开双开关练习页 ↗</a>')
    .replace('Ctrl + Alt + .','<kbd>Ctrl</kbd> + <kbd>Alt</kbd> + <kbd>.</kbd>')
}
const nav = titles.map((s,i)=>'<a href="#s'+i+'">'+s+'</a>').join('')
const content = sections.map((part,i)=>{
  const [title,...body] = part.split('\n')
  let text=render(body.join('\n'))
  const pics=[...text.matchAll(/<figure .*?<\/figure>/g)].map(m=>m[0])
  text = text.replace(/<figure .*?<\/figure>/g,'')
  if(i===0)text+='<p class="note">单独收到这份指南时，也可<a download="双开关练习.html" href="data:text/html;base64,'+page.toString('base64')+'">另存练习页</a>，用 Windows 浏览器打开。</p>'
  return '<section id="s'+i+'"><h2><span>0'+(i+1)+'</span>'+title+'</h2><div class="grid"><div>'+text+'</div>'+
    (pics.length?'<aside>'+pics.join('')+'</aside>':'')+'</div></section>'
}).join('')
assert.equal(converted.size,adapter.length)
const html = '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'+
  '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data:; style-src \'unsafe-inline\'; form-action \'none\'; base-uri \'none\'">'+
  '<title>桌面协作上手 · EastGenesis</title><style>'+fs.readFileSync(path.join(__dirname,'guide.css'),'utf8')+
  '</style><body id="top"><header><div><b>EastGenesis</b>　Windows 桌面指南</div><span>0.1.9　/　A02</span></header>'+
  '<main><article>'+render(intro)+'</article><nav aria-label="使用步骤">'+nav+'</nav>'+content+
  '</main><footer><span>EastGenesis　·　2026 年 12 月 30 日</span><a href="#top">回到顶部 ↑</a></footer></body></html>'
fs.writeFileSync(path.join(root,'桌面协作上手.html'),html)
const stamps = {scope:'A02 guide and manual practice',version:audit.source,images:items,
    content:{markdown:hash(md),html:hash(html),exercise:hash(page)}}
fs.writeFileSync(path.join(__dirname,'guide-sources.json'),JSON.stringify(stamps,null,2)+'\n')
console.log(stamps.content)

