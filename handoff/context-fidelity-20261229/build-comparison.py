"""Render only the synthetic comparison, with all inputs embedded for offline use."""
import hashlib
import json
from pathlib import Path
here=Path(__file__).resolve().parent
load=lambda f:json.loads((here/f).read_text(encoding='utf-8-sig'))
sha=lambda f:hashlib.sha256((here/f).read_bytes()).hexdigest()
datasets=[]
targets=[
 ('secondTurn','发送更正','request-04-chat.json'),
 ('summaryInput','摘要输入','request-05-summary.json'),
 ('persisted','压缩存档','compression-2.json'),
 ('nextTurn','下次请求','request-07-chat.json'),
 ('restart1','重启一次','request-08-chat.json'),
 ('restart2','重启两次','request-09-chat.json'),
 ('wideLedgerReplay','原文回放','request-10-chat.json')]
for root in ['wording','proposal/wording']:
    comparison=load(root+'/comparison.json')
    pack=[]
    for variant in ['plain','explicit']:
        path=root+'/'+variant+'/'
        data=comparison['variants'][variant]
        summary=load(path+'summary.json')
        assert data['summarySha256']==sha(path+'summary.json')
        assert all(sha(path+k)==h for k,h in summary['files'].items())
        assert summary['passed'] and data['baseAssertionsPassed']
        assert len(summary['requests'])==10 and summary['exits']==[0]*4
        for key,label,name in targets:
            body=load(path+name)
            content=body['summary'] if key=='persisted' else body['messages']
            if key=='summaryInput':
                content=''.join(load(path+r['path'])['messages'][-1]['content'] for r in summary['requests']
                                if not r['stream'] and r['turn']==3)
            observed={k:v in json.dumps(content,ensure_ascii=False) for k,v in data['checked'].items()}
            assert data['observed'][key]==observed and data['retained'][key]==sum(observed.values())
        pack.append(dict(path=path, **data))
    datasets.append(pack)
assert datasets[0][0]['retained']['persisted']==0 and datasets[0][1]['retained']['persisted']==4
assert all(x['retained']['restart2']==4 for x in datasets[1])
html="""<!doctype html>
<html lang="zh-CN">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>EastGenesis · 口语更正复验</title>
<style>
:root{color-scheme:light dark;--paper:#f8f8f6;--surface:#fff;--text:#242520;--muted:#60645d;--line:#d9dcd6;--risk:#a0241d;--failbg:#fff1eb;--ok:#136143;--okbg:#eaf6ef;--hover:#ebece8}
@media(prefers-color-scheme:dark){:root{--paper:#171816;--surface:#20211f;--text:#f6f7f4;--muted:#bcc1b8;--line:#40443e;--risk:#ffaca0;--failbg:#422821;--ok:#9ce0bb;--okbg:#19382d;--hover:#30322e}}
*{box-sizing:border-box}body{background:var(--paper);color:var(--text);font:15px/1.6 "Segoe UI","Microsoft YaHei",sans-serif;margin:0;overflow-wrap:anywhere}
main{max-width:1130px;margin:auto;padding:20px clamp(14px,4vw,44px) 32px}
header,nav,.line,.toggle,.refs,.footer{display:flex;align-items:center;flex-wrap:wrap;gap:8px 14px}
header,.line{justify-content:space-between}header{border-bottom:1px solid var(--line);padding-bottom:14px}
header b{font-size:18px}header b:before{content:"";display:inline-block;width:13px;height:13px;border-radius:50%;background:#d60000;box-shadow:inset 0 -4px #ffc700;margin-right:8px}
h1,h2,p{margin:0}h1{font-size:clamp(24px,3.2vw,34px);letter-spacing:-.03em;line-height:1.35}
h2{font-size:17px}a{color:inherit;text-underline-offset:4px}a:hover{color:var(--risk)}
nav,.refs,.footer,.sub,.label{font-size:13px;color:var(--muted)}
.label{color:var(--risk);font-weight:600;margin:20px 0 3px}
#intro{margin:9px 0 18px;max-width:65em}
button{font:inherit;color:var(--text);cursor:pointer;border:1px solid var(--line);border-radius:8px;background:var(--surface);padding:6px 12px;min-height:38px}
button:hover{background:var(--hover)}button:focus-visible,a:focus-visible{outline:3px solid var(--risk);outline-offset:3px}
.toggle{gap:6px}.toggle button{font-size:14px}.toggle button[aria-pressed=true]{background:var(--text);color:var(--paper);border-color:var(--text)}
#stages{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:6px;margin:13px 0}
#stages button{display:grid;justify-items:center;gap:4px;font-size:13px;padding:8px 2px}
#stages button[aria-pressed=true]{border-color:var(--text);box-shadow:inset 0 0 0 1px var(--text)}
#stages span{font-weight:600;font-variant-numeric:tabular-nums;font-size:16px}
.bad{color:var(--risk)}.good{color:var(--ok)}
article{background:var(--surface);border:1px solid var(--line);border-radius:13px;padding:16px 18px;margin:12px 0}
#cards{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px}
#cards article{margin:0}.total{font-size:22px;font-variant-numeric:tabular-nums}
.row{display:grid;grid-template-columns:60px 1fr auto;gap:8px;align-items:center;min-height:51px;padding:8px 0;border-bottom:1px solid var(--line)}
.row span:first-child{color:var(--muted);font-size:13px}
.row b{font-size:13px;border-radius:5px;padding:2px 6px;font-weight:500}
.row .bad{background:var(--failbg)}.row .good{background:var(--okbg)}
.refs{margin-top:13px}.line + .sub{margin:3px 0 8px}
#note{padding:13px 1px 0}
#warning{border-left:4px solid var(--risk);padding-left:13px}#warning p{margin-top:6px}
.footer{justify-content:space-between;margin-top:14px}
@media(max-width:820px){#stages{grid-template-columns:repeat(4,minmax(0,1fr))}#cards{grid-template-columns:1fr;gap:9px}}
h1 span{display:inline-block}#stageTitle{margin:0 0 8px}
@media(max-width:460px){#stages{grid-template-columns:repeat(4,minmax(0,1fr))}.row{grid-template-columns:55px 1fr auto;gap:5px;font-size:14px}article{padding:12px}nav{gap:10px}.toggle button{font-size:13px;padding:5px 9px}.label{margin-top:13px}main{padding-top:13px}}
</style></head>
<body><main>
<header><b>EastGenesis</b><nav><a href="board.html#PACK-02">43 项看板</a><a href="wording/README.md">复现步骤</a><a href="README.md">复验报告</a></nav></header>
<p class="label">PACK-02　·　当前源码未通过　·　2026.12.29</p>
<h1>同样四条更正，<span>哪些留到了下一轮？</span></h1>
<p id="intro">摘要替身故意只写旧目标。对照实际请求发现，日常说法里的四项更正都进入了摘要输入，压缩存档时却全部遗漏。两次重启后仍然缺失。把同样的事写成明确字段，四项都能保留。</p>
<div class="line"><h2>逐步查看原文保留情况</h2><div class="toggle" role="group" aria-label="构建版本"><button type="button">当前源码</button><button type="button">隔离试验 · 未合入</button></div></div>
<div id="stages" role="group" aria-label="核对阶段及日常说法保留项数"></div>
<p class="sub" id="stageTitle" aria-live="polite"></p><div id="cards"></div>
<p id="note"></p>
<article id="warning"><h2>为什么还不能按修复验收</h2>
<p>扩大关键词范围后，这组日常说法在隔离试验里保留了 4 项。另测 16 条中英文表达，仍有 5 条未摘录，4 条无关描述全部被摘录。候选规则只用于验证思路。</p>
<div class="refs"><a href="proposal/selection.json">查看逐句检查</a><a href="wording/comparison.json">当前源码数据</a><a href="proposal/wording/comparison.json">隔离试验数据</a></div></article>
<div class="footer"><span>仅测合成文本是否出现。原文回放同时使用损坏缓存和大窗口。未测试真实模型理解或计费。</span><a href="review.html">桌面实测画面 ↗</a></div>
</main>
<script>
const records=__DATA__, stages=__STAGES__
const labels=['新经办人','办结状态','禁发要求','交期']
const get=id=>document.getElementById(id)
const builds=Array.from(document.querySelectorAll('.toggle button'))
const make=(tag,text,cls)=>{const e=document.createElement(tag);e.textContent=text||'';if(cls)e.className=cls;return e}
const anchor=(path,title)=>{const a=make('a',title);a.href=path;return a}
let build=0,stage=2
function draw(){
  const [key,title,file]=stages[stage], data=records[build]
  builds.forEach((b,i)=>b.setAttribute('aria-pressed',String(i===build)))
  Array.from(get('stages').children).forEach((b,i)=>{
    b.setAttribute('aria-pressed',String(i===stage))
    const n=data[0].retained[stages[i][0]]
    b.replaceChildren(make('span',n+' / 4',n===4?'good':'bad'),document.createTextNode(stages[i][1]))
  })
  get('stageTitle').textContent=(build?'隔离试验':'当前源码')+'　·　'+title+'　·　上方统计日常说法'
  get('cards').replaceChildren()
  for(const [i,r] of data.entries()){
    const card=make('article'), line=make('div','','line'), n=r.retained[key]
    line.append(make('h2',i?'明确标注':'日常说法'),make('b',n+' / 4','total '+(n===4?'good':'bad')))
    card.append(line)
    const s=r.input.split('\\n')
    const sentences=i?s:[s[0]+' '+s[1],s[2],s[3],s[4]+' '+s[5]]
    for(const [j,k] of Object.keys(r.checked).entries()){
      const row=make('div','','row'), ok=r.observed[key][k]
      row.append(make('span',labels[j]),make('span',sentences[j]),make('b',ok?'保留':'遗漏',ok?'good':'bad'))
      card.append(row)
    }
    const refs=make('div','','refs')
    refs.append(anchor(r.path+'inputs.json','合成原文'),anchor(r.path+file,key==='summaryInput'?'第一段请求':'本阶段证据'))
    if(key==='summaryInput')refs.append(anchor(r.path+'request-06-summary.json','第二段请求'))
    card.append(refs);get('cards').append(card)
  }
  get('note').textContent=stage===6?'回放时从会话转录中找回了四项更正。'+(build?'':'当前源码的压缩包仍缺少这些内容。'):
    build?'这是单独构建的试验副本。保留新姓名也可能同时保留旧姓名，文字出现不代表模型选对了人。':
    stage<2?'两套说法均进入了请求。点击“压缩存档”就能看到差异。':'原经办人顾晓棠仍在历史中。日常说法只摘录了“经办人改了”，遗漏了“换成陆遥”。'
}
stages.forEach((s,i)=>{const b=make('button');b.type='button';b.onclick=()=>{stage=i;draw()};get('stages').append(b)})
builds.forEach((b,i)=>b.onclick=()=>{build=i;draw()})
draw()
</script></body></html>
"""
embed=lambda x:json.dumps(x,ensure_ascii=False,separators=(',',':')).replace('<','\\u003c')
(here/'comparison.html').write_text(html.replace('__DATA__',embed(datasets)).replace('__STAGES__',embed(targets)),encoding='utf8')
