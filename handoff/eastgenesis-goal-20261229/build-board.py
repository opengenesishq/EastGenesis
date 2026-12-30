"""Build the three offline QA pages. All totals are derived from current.csv and evidence."""
from pathlib import Path
import csv,html,json,io,collections,hashlib
N=Path(__file__).resolve().parent
E=N/'evidence'
C=N.parent/'context-fidelity-20261229'
R=N.parents[1]
def read(p):return p.read_text(encoding='utf-8-sig')
def rows(p):return list(csv.DictReader(io.StringIO(read(p))))
def data(p):return json.loads(read(p))
def write(name,s): (N/name).write_text(s.strip()+'\n',encoding='utf8')
e=lambda x:html.escape(str(x),quote=True)
def a(link,label):return f'<a href="{e(link)}">{e(label)}</a>'
DOC='../../docs/EastGenesis-目标整改复验与下一步任务书-20261229.md'
old=rows(C/'current.csv')
notes={x[0]:x[1:] for x in data(N/'findings.json')}
assert len(old)==len(notes)==43
stages=['专项通过','部分验证','待实测','发布阻断','后续','待定']
palette=dict(zip(stages,['pass','part','lab','risk','next','next']))
graduated={'APR-01','SES-01','PACK-03'}
index=[]
for base in old:
 key=base['编号']
 topic,proof,todo,*paths=notes[key]
 links=[(p[1:] if p.startswith('@') else 'evidence/'+p) for p in paths]
 prev='../context-fidelity-20261229/'+base['证据']
 if prev.startswith('../context-fidelity-20261229/../'):prev=prev.replace('../context-fidelity-20261229/../','../')
 assert (N/prev).is_file()
 new=dict(base)
 new['当前状态']='专项通过' if key in graduated else base['当前状态']
 new['本轮证据']=proof
 new['下一步']=todo
 new['证据']=links[0] if links else prev
 new.update({'原状态':base['当前状态'],'状态变化':'新增通过' if key in graduated else '保留','核验主题':topic,'补充证据':'|'.join(links[1:]),'原证据':prev,'上轮记录':base['本轮证据']})
 index.append(new)
with (N/'current.csv').open('w',encoding='utf-8-sig',newline='') as f:
 w=csv.DictWriter(f,fieldnames=index[0].keys());w.writeheader();w.writerows(index)
counts=collections.Counter(row['当前状态'] for row in index)
current=sum(counts[s] for s in stages[:4])
assert [counts[s] for s in stages]==[18,13,1,3,4,4] and current==35
basecss=read(N/'pages.css')
def page(name,title,body,js=''):
 navelements=''.join(f'<a href="{path}"'+(' aria-current="page"' if name==path else '')+f'>{label}</a>' for path,label in [('board.html','验收看板'),('comparison.html','原文对照'),('review.html','桌面复查'),('README.md','复验报告'),('tasks.html','下一步任务书')])
 markup=f"""<!doctype html><html lang="zh-CN"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light dark"><meta name="referrer" content="no-referrer">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self' data: file:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>EastGenesis · {e(title)}</title><style>{basecss}</style></head>
<body><a class="skip" href="#main">跳到内容</a><div class="shell">
<header><div class="brand"><img src="../../resources/icon.png" alt="" width="35" height="35">EastGenesis<span>0.1.9</span></div>
<nav aria-label="验收资料">{navelements}</nav></header><main id="main">{body}</main>
<footer><div>EastGenesis　·　Windows x64　·　2026 年 12 月 29 日</div>
<div>{a('commands.csv','命令与退出码')}　{a('verified/manifest.json','构建清单')}　{a('../context-fidelity-20261229/board.html','上版看板')}</div></footer>
</div><script>{js}</script></body></html>"""
 write(name,markup)
def intro(title,summary):
 return f'<div class="intro"><div class="line"><span class="date">2026.12.29　/　Windows x64　/　R3 内部复验</span><span class="status risk">暂缓发布</span></div><h1>{title}</h1><p>{summary}</p></div>'
def titlebar(title,side=''):return f'<div class="line section"><h2>{title}</h2><div class="links">{side}</div></div>'
def status(s):return f'<span class="status {palette[s]}">{e(s)}</span>'
names={
 'failure.json':'字段式中断','independent-confirm.json':'独立复跑二','final.json':'修后焦点','proposal.json':'原组件对照','provider-simple-ui.json':'连接设置','selector-final.json':'保存字段跟踪','locale-payload.json':'语言载荷','pixels.json':'像素坐标','reproduction.json':'独立复现',
 'language-before.json':'中英文修正前','untuned.json':'中英文修正后',
 'review-windows.json':'双窗原文与回执','review.html':'前后截图','comparison.json':'七阶段复核','independent.json':'独立复跑','source-review.json':'来源与回执','summary.json':'回环记录','compression-2.json':'第二次压缩包','approvals.json':'审批轨迹','approval-early.json':'先同步再核对','approval-wait.json':'直接核对待办','restart.json':'双窗与强退','commands.csv':'命令总表','required.csv':'16 条原入口','subcommands.csv':'子组清单','copies.csv':'隔离副本','receipts.csv':'请求与回执','screens.csv':'截图摘要','launch.csv':'启动明细','report.json':'现场记录','package-result.json':'包内比对','verification.json':'安装器静态核验','existing-pair.json':'旧包比对','control-sites.csv':'代码位置','control-files.csv':'按文件统计','control-inventory.json':'控件清单','settlement.json':'预算核对','context-pack-electron-runtime.json':'31 项请求检查','release-gates.json':'本地发布规则','release-workflow-contract.json':'发布流程检查','office-delivery.json':'Office 交付记录','effect-entry-inventory.json':'入口登记','worktree-original.txt':'完整命令失败','worktree-regular.txt':'普通文件子集','draft-before.txt':'强退反例','native-tool-audit.json':'工具审计','packaged-ui-click.json':'解包版点击','packaged-task-loopback.json':'解包版首问','packaged-failover-loopback.json':'解包版主备切换','plan-confirmation-ui.json':'计划确认','local-plan-session.json':'本地计划','task-execution-authority.json':'任务授权','project-goal-submission.json':'目标提交','outbound-context-policy.json':'外发检查','updater-failure.json':'更新失败','provider-identity-rotation.json':'凭据变更','sidebar-history.json':'历史侧栏'}
def evidence_link(link):
 path=Path(link)
 d={'before':'改前表单','forms':'表单矩阵','preview':'外发预览','overflow':'草稿恢复','press':'按键轨迹','package':'解包版计时'}
 if path.parent.name=='focus' and path.name=='summary.json':label='旧包与语言对照'
 elif path.parent.name=='repeated-r3':label='R3 解包复跑'
 elif path.parent.name=='form-recheck':label='表单复跑'
 elif path.name=='regenerated.json':label='短路径复跑' if path.parent.name=='short' else '长路径复跑'
 elif path.name in ['results.json','report.json']:label=d.get(path.parent.name,'记录')
 elif path.name in names:label=names[path.name]
 elif path.suffix=='.png':label='界面实图'
 else:
  label={'core':'核心回归','full':'完整回归','interaction':'交互回环','continuity':'连续性回归','office':'无 Git 失败记录','original-gates':'原入口记录'}.get(path.parent.name,'检查日志')
  if path.name.startswith('provider-context'):label='连接切换'
  if path.parent.name=='safety':label={'provider-first-save-restart-loopback-required':'首次保存','provider-restart-recheck':'重启复查','side-chat-required':'侧聊','npm_test_canonical-request-budget_required':'共享目标','npm_test_task-effect-recovery_required':'效果恢复','npm_test_completed-tool-handoff_required':'工具交接','npm_test_agent-resilience_required':'恢复回归'}.get(path.stem,'恢复日志')
 return a(link,label)

# Primary board
lead=intro('本期验收还差 <em>17</em> 项','本期 35 项中，18 项已通过专项验证。13 项仍缺部分证据，1 项待实机验证，3 项阻断发布。另有 8 项后续或待定。')
stats='<div class="summary"><div class="line"><h2>本期 35 项</h2><span class="muted">专项通过较上轮增加 3 项</span></div><div class="track" aria-hidden="true">'+''.join(f'<span style="flex:{counts[s]}" class="{palette[s]}"></span>' for s in stages[:4])+'</div><div class="metrics">'+''.join(f'<button class="{palette[s]}" data-jump="{s}"><i></i><span>{s}</span><b>{counts[s]}</b></button>' for s in stages[:4])+'</div></div>'
callouts='<div class="moves"><section><h3><i class="pass"></i>新增专项通过</h3><div class="links">'+''.join(a('#'+k,label) for k,label in [('PACK-03','草稿恢复'),('SES-01','重启续聊'),('APR-01','双窗审批')])+'</div></section><section><h3><i class="risk"></i>发布前仍缺</h3><div class="links">'+''.join(a('#'+k,label) for k,label in [('REL-02','签名与装后核对'),('QA-02','安装与升级'),('E2E-05','性能与交付')])+'</div></section></div>'
spotlight='<aside><strong>口语更正已从 0/4 恢复到 4/4</strong><span>两次重启后仍保留原文。模型理解和冲突时的实际动作仍待验证。</span>'+a('comparison.html','查看七阶段对照 →')+'</aside>'
tabs=[('全部',len(index)),('本期',current),('本期待补',current-counts['专项通过']),('新增通过',len(graduated))]+[(s,counts[s]) for s in stages]
buttons=''.join(f'<button type="button" data-filter="{s}" aria-pressed="{str(s=="全部").lower()}">{s} <b>{n}</b></button>' for s,n in tabs)
groups=''.join(f'<option value="{e(k)}">{e(k)}</option>' for k in dict.fromkeys(x['分组'] for x in index))
controls=f"""<section id="list">{titlebar('逐项复验',a('current.csv','完整 CSV')+a('next.csv','17 项分工')+a('changes.csv','源码变化'))}
<div class="toolbar"><div class="filters" role="group" aria-label="状态筛选">{buttons}</div>
<div class="fields"><input aria-label="搜索条目" type="search" placeholder="输入编号、目标、负责方向或证据" id="q"><select aria-label="原分组" id="group"><option value="">全部原分组</option>{groups}</select>
<button id="reset">重置</button><button id="expand">展开结果</button></div>
<div class="line"><div id="count" aria-live="polite">显示 43 项</div><span class="muted">按原验收表排序　·　选择条目查看条件和证据</span></div></div>
<div class="index"><div class="grid labels"><span>编号与优先级</span><span>目标</span><span>专项状态</span><span>建议负责方向</span><span></span></div>"""
cards=[]
for r in index:
 k=r['编号'];s=r['当前状态'];oldStatus=r['原状态'];new=k in graduated
 links=[p for p in [r['证据']]+r['补充证据'].split('|') if p and p!=r['原证据']]
 evidence=''.join(evidence_link(p) for p in links)+a(r['原证据'],'上轮证据')
 change='<small class="badge">本轮新增</small>' if new else ''
 htmlrow=f"""<details id="{k}" class="issue" data-state="{s}" data-scope="{'本期' if s in stages[:4] else '后备'}" data-group="{e(r['分组'])}" data-changed="{int(new)}">
 <summary class="grid"><span class="key">{k}<small>{r['优先级']}</small></span><span class="name">{e(r['目标'])}{change}</span>{status(s)}<span class="owner">{e(r['建议负责方向'])}</span><span class="chev" aria-hidden="true"></span></summary>
 <div class="detail"><div class="meta">原分组　{e(r['分组'])}　 /　原状态　{oldStatus}　 /　{e(r['核验主题'])}</div>
 <div class="pair"><section><h3>本轮证据</h3><p>{e(r['本轮证据'])}</p></section><section><h3>下一步</h3><p>{e(r['下一步'])}</p></section></div>
 <h3>原验收条件</h3><p>{e(r['原验收条件'])}</p>
 <div class="links">{evidence}<a class="copy" href="#{k}">定位 {k}</a></div></div></details>"""
 cards.append(htmlrow)
bottom='</div><div id="empty" hidden>没有符合条件的条目。请换个关键词或重置筛选。</div></section><p class="fine">专项通过只适用于对应证据范围。历史分组名称沿用原记录，当前结果以逐项状态为准。所有模型调用均为本机模拟，未进行付费调用、安装、签名或发布。</p>'
actions="""
const $=s=>document.querySelector(s),all=s=>Array.from(document.querySelectorAll(s))
const cards=all('.issue'),filters=all('[data-filter]'),q=$('#q'),group=$('#group')
let active='全部'
const visible=()=>cards.filter(r=>!r.hidden)
function syncExpand(){ $('#expand').textContent=visible().length&&visible().every(r=>r.open)?'收起结果':'展开结果';$('#expand').disabled=!visible().length }
function apply(){
 const terms=q.value.toLowerCase().trim().split(/\\s+/)
 filters.forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.filter===active)))
 for(const card of cards){
  const {scope,state,changed}=card.dataset
  const keep=active==='全部'||active===state||active===scope||(active==='新增通过'&&changed==='1')||(active==='本期待补'&&scope==='本期'&&state!=='专项通过')
  card.hidden=!(keep&&(!group.value||group.value===card.dataset.group)&&terms.every(t=>card.textContent.toLowerCase().includes(t)))
 }
 const count=visible().length
 $('#count').textContent='显示 '+count+' / '+cards.length+' 项'
 $('#empty').hidden=count!==0;syncExpand()
}
function reset(){active='全部';q.value='';group.value='';cards.forEach(r=>r.open=false);apply()}
function locate(id){
 const r=document.getElementById(id)
 if(!r?.classList.contains('issue'))return
 reset();r.open=true;r.querySelector('summary').focus({preventScroll:true});r.scrollIntoView({block:'start'})
}
function unhash(){if(location.hash)history.replaceState(null,'',location.href.split('#')[0])}
filters.forEach(b=>b.onclick=()=>{unhash();active=b.dataset.filter;apply()})
all('[data-jump]').forEach(b=>b.onclick=()=>{unhash();reset();active=b.dataset.jump;apply();$('#list').scrollIntoView()})
$('#reset').onclick=()=>{unhash();reset();q.focus()}
$('#expand').onclick=()=>{const open=visible().some(c=>!c.open);visible().forEach(c=>c.open=open);syncExpand()}
cards.forEach(c=>c.addEventListener('toggle',syncExpand))
q.oninput=group.onchange=()=>{unhash();apply()}
document.addEventListener('click',e=>{
 const a=e.target.closest('a[href^="#"]')
 if(a&&a.hash===location.hash&&a.hash.length>1)locate(a.hash.slice(1))
})
window.addEventListener('hashchange',()=>locate(location.hash.slice(1)))
let remembered=[]
window.addEventListener('beforeprint',()=>{remembered=visible().filter(r=>!r.open);remembered.forEach(c=>c.open=true)})
window.addEventListener('afterprint',()=>{remembered.forEach(c=>c.open=false)})
apply();locate(location.hash.slice(1))
"""
page('board.html','43 项验收看板',lead+stats+callouts+spotlight+controls+''.join(cards)+bottom,actions)

# Comparison, from exported content, with hyperlinks to actual captured requests.
cmp=data(E/'context/comparison.json')['variants']
assert cmp['plain']['previous']==data(C/'wording/comparison.json')['variants']['plain']['retained']
op=intro('重启后，四项更正仍可追溯','在本机模拟模型故意漏写更正、错写目标的情况下，比对原始消息、压缩包、后续请求和两次正常重启。计数只反映文字是否出现。')
op+=f'<aside><strong>PACK-02　部分验证</strong><span>经办人、办结事项、禁发要求和交期均已保留。冲突裁决和实际执行仍待验证。</span>{a("board.html#PACK-02","返回验收项 →")}</aside>'
op+=titlebar('七个阶段的文字保留',a('evidence/context/comparison.json','逐项结果')+a('evidence/context/independent.json','旧脚本复跑'))
op+='<div class="table"><table id="retention" aria-label="原六项及新增更正文字命中"><thead><tr><th>核对位置</th><th>原六项<br>本版</th><th>口语<br>上版</th><th>口语<br>本版</th><th>字段式<br>本版</th></tr></thead><tbody>'
routes=[('secondTurn','第二次对话','request-04-chat.json'),('summaryInput','摘要输入','request-05-summary.json'),('persisted','二次压缩','compression-2.json'),('nextTurn','下一次对话','request-07-chat.json'),('restart1','第一次重启','request-08-chat.json'),('restart2','第二次重启','request-09-chat.json'),('wideLedgerReplay','大窗口回放','request-10-chat.json')]
def cell(x,m):return '<td><strong class="'+('pass' if x==m else 'risk')+'">'+str(x)+' / '+str(m)+'</strong></td>'
for key,label,path in routes:
 link=a('evidence/context/plain/'+path,label)
 op+='<tr><td>'+link+'</td>'+cell(cmp['original']['base'][key],6)+cell(cmp['plain']['previous'][key],4)+cell(cmp['plain']['additional'][key],4)+cell(cmp['explicit']['additional'][key],4)+'</tr>'
op+='</tbody></table></div>'
op+='<p class="fine">选择核对位置可查看该阶段的口语样例。摘要输入合并同一轮的两个分段，表中链接指向有更正的分段。原六项在三种写法中均完整保留。字段式的上版七阶段也均为 4/4。</p>'
op+=titlebar('同一更正的两种写法',a('../context-fidelity-20261229/wording/comparison.json','上版原始记录'))
op+='<div class="split compare">'
for variant,title in [('plain','口语与跨句补充'),('explicit','明确字段')]:
 q=cmp[variant]['event']
 where='evidence/context/'+variant+'/'
 quotes='\n'.join(q['quotes'][1:])
 op+=f'<article><h3>{title}　·　用户事件 #{q["seq"]}</h3><blockquote>{e(quotes)}</blockquote><div class="meta">合成消息　{q["messageId"]}</div><div class="links">'+a(where+'inputs.json','原始输入')+a(where+'compression-2.json','压缩包')+a(where+'source-review.json','摘录及回执')+a(where+'summary.json','完整结果')+'</div></article>'
op+='</div>'
op+=titlebar('追加的 28 条中英文样例',a('untuned-cases.json','合成短句')+a('evidence/failures/language-before.json','R1 记录')+a('evidence/untuned.json','R3 记录'))
lex=[data(E/f)['summary'] for f in ('failures/language-before.json','untuned.json')]
op+='<div class="notes" id="language"><h3>修后，20 条相关句均保留原文并标对主题</h3><p>中文从 7/10 提升到 10/10，英文从 6/10 提升到 10/10。8 条无关背景句中，误收从 4 条降至 0 条。例如“这笔对账的明细别往外传”现在保留为禁令，词典里出现“截止日期”不再单独成为交期。</p><p>同一批短句参与了规则修复。另有 12 项边界覆盖旧包核对、跨句、否定与敏感内容。这些固定样例不能证明新材料上的模型理解或执行效果。</p><div class="links">'+a('evidence/logs/original-gates/npm_test_context-pack_required.txt','上下文回归日志')+'</div></div>'
assert [(z['Z']['matched'],z['E']['matched'],z['N']['emitted']) for z in lex]==[(7,6,4),(10,10,0)]
op+='<div class="notes"><h3>一次独立复跑未完成第二次压缩</h3><p>主回环通过。另行使用上版脚本时，字段式样例首次未能生成摘要，历史估算 31,491 超过 16,384 窗口，当轮对话被拦住。随后两次完整复跑均通过。首次失败原因仍待查，原文与语义保持部分验证。</p><div class="links">'+a('evidence/failures/independent-r3/failure.json','失败现场')+a('evidence/context/independent.json','复跑一')+a('evidence/context/independent-confirm.json','复跑二')+'</div></div>'
op+=titlebar('哪些事实能确认')
op+='<div class="notes"><h3>能从用户原文追溯</h3><p>事件 #6 提出金额 38,506.70 元、原日期和经办人、凭证 QJ-731 签收页及第三方禁发要求。事件 #21 新增待办 ZR-108，并更正经办人、签收状态、禁发范围和交期。查看原文时，旧联系人、旧期限与签收待办会显示后续更正标识。</p><p>目标从六页汇报稿改为两页核验清单。两窗实际显示目标 v3 与已批准的计划 v2，旧目标未进入当前目标字段。原摘要仍会出现“六页”字样，作为历史材料保留。</p><div class="links">'+a('evidence/review-windows.json','两窗展开记录')+a('receipts.csv','30 条主样本回执')+a('evidence/contracts/context-pack-electron-runtime.json','有效与损坏包对照')+'</div></div>'
op+='<div class="notes"><h3>仍需验明</h3><p>“下周五”按原句保留。本次未用真实模型解释日期、验证歧义或测试写入与外发冲突时是否始终停止。两个责任主体同名、撤销后恢复和跨句否定已有固定反例，后续仍要以未参与实现的新样本盲测。</p></div>'
page('comparison.html','更正与重启对照',op)

# Form matrix, screenshots and launch timings
rv=intro('桌面操作与界面复查','三张表单、七种视口、中英文、明暗主题及两种密度共 168 组。表单截图取自浏览器。启动检查另用真实 Windows 解包程序，缩放用 Chromium 模拟。')
rv+='<aside><strong>错误关联从 0/8 提升至 8/8</strong><span>18 对截图中 17 对摘要相同，另一对差 1 个像素。两轮结果一致。</span>'+a('screens.csv','查看截图摘要 →')+'</aside>'
rv+=titlebar('快速连接时的输入焦点',a('evidence/focus/proposal.json','受控复现')+a('evidence/focus/final.json','R3 验证'))
rv+='<div class="notes"><h3>把焦点留在用户选择的字段</h3><p>选中自定义预设后，旧版延迟聚焦会把后半段测试标记从密钥框移到地址栏。修正后五种受控场景符合预期。R3 的首问和主备切换复跑 12/12，另做 8 次跟踪、12 次保存，地址与测试密钥均进入对应字段。</p><p>R2 和仅增加语言包的对照版各通过 4/6。R3 同时修正聚焦与 Windows 语言配置。全程只使用合成输入，没有使用真实账号。自动填充和安装后实机操作仍需核验。</p><div class="links">'+a('evidence/focus/summary.json','旧包与语言对照')+a('evidence/focus/repeated-r3/summary.json','12 次解包复跑')+a('evidence/focus/selector-final.json','8 次输入跟踪')+'</div></div>'
rv+=titlebar('表单前后对照',a('evidence/ui/before/results.json','改前记录')+a('evidence/ui/forms/results.json','改后记录')+a('evidence/ui/form-recheck/results.json','独立复跑')+a('evidence/ui/pixels.json','像素与坐标'))
rv+='<p class="muted">选择样例查看原图。截图取 320、760 和 1,320 像素三档，另有 344、360、600 和 900 像素的布局数据。</p>'
rv+='<div class="gallery-controls"><label>页面<select id="form"><option value="routine">计划任务编辑器</option><option value="settings">通用设置</option><option value="advanced">连接高级配置</option></select></label><label>语言<select id="lang"><option value="zh">中文</option><option value="en">English</option></select></label><label>视口宽度<select id="width"><option>320</option><option selected>760</option><option>1320</option></select></label></div>'
rv+='<div id="caption" class="muted" aria-live="polite"></div><div class="two gallery">'
for dir,label in [('before','整改前'),('forms','整改后')]:
 p=f'evidence/ui/{dir}/routine-zh-760.png'
 rv+=f'<figure data-dir="{dir}"><a href="{p}"><img src="{p}" alt="{label}计划任务编辑器"></a><figcaption>{label}</figcaption></figure>'
rv+='</div><div class="notes"><h3>操作验证</h3><p>计划任务的必填或预算校验失败时，界面展开相关区域并聚焦错误字段，读屏能否正确朗读仍需实测。负预算不会直接变成不设限。Esc 关闭时没有新增计划或写入。7 种视口均未检测到控件横向越界。</p><div class="links">'+a('control-files.csv','文件前后统计')+a('control-sites.csv','567 处位置与处理建议')+a('evidence/ui/press/report.json','按键与按压记录')+'</div></div>'
def pic(path,text):
 return f'<figure><a href="{path}"><img src="{path}" alt="{e(text)}" loading="lazy"></a><figcaption>{e(text)}</figcaption></figure>'
rv+=titlebar('草稿保留与手动取回',a('evidence/restart.json','强退与重开')+a('evidence/ui/overflow/results.json','130 项核对'))
rv+='<div class="two">'+pic('evidence/ui/overflow/long-paste-zh-900.png','超长稿仅保留在当前窗口。另存只写文字，图片与文档需单独保留。')+pic('evidence/ui/overflow/review-chat-remote.png','远端失败没有消息编号。原文与两个附件可核对，用户确认后追加，保留当前新稿。')+'</div>'
rv+=titlebar('同一任务的双窗核对',a('evidence/review-windows.json','两窗逐字记录')+a('evidence/approval-early.json','过早同步')+a('evidence/approval-wait.json','等待结果后核对'))
rv+='<div class="notes"><h3>两窗显示同一目标 v3 和已批准计划 v2</h3><p>另开一轮本地回环，真实点击上下文和查看响应入口。两窗读到相同的目标、禁令、样例费用上限及 10 条响应。展开前后新增请求为 0。两窗模拟审批读取失败时，允许、临时允许和拒绝均禁用，核对没有再发决定。</p></div>'
rv+=titlebar('解包版启动观察',a('launch.csv','12 轮数据')+a('evidence/package/report.json','详细记录'))
rv+='<div class="table"><table aria-label="三种配置启动数据"><thead><tr><th>配置</th><th>首启就绪<br>毫秒</th><th>主进程<br>MiB</th><th>独立窗<br>毫秒</th><th>退出<br>毫秒</th></tr></thead><tbody>'
for k,t in [('empty','空配置'),('provider','厂商内'),('global','显式跨厂商')]:
 launched=[r for r in data(E/'package/report.json')['samples'] if r['mode']==k]
 def bounds(metric):
  a=[r[metric] for r in launched if metric in r]
  return f'{min(a)}–{max(a)}' if a else '未打开'
 rv+='<tr><td>'+t+'</td>'+''.join('<td>'+bounds(metric)+'</td>' for metric in ['firstRunReadyMs','mainRssMiB','windowMs','exitMs'])+'</tr>'
rv+='</tbody></table></div><p class="fine">每种配置各 4 轮，模拟设备像素比 1、1.25、1.5 和 2。隔离档案、禁用 GPU、与其他测试并行。只统计主进程常驻内存。不能据此判定系统缩放、安装版性能或版本退化。</p>'
rv+='<div class="two">'+pic('evidence/package/empty-1.png','空配置下的解包程序，允许在本地规划。')+pic('evidence/package/task-provider-1.png','独立任务窗与本机模型的测试会话。')+'</div>'
rv+='<div class="links">'+a('board.html#E2E-01','逐页验收')+a('board.html#E2E-02','实机清单')+a('board.html#E2E-05','性能与交付')+'</div>'
gallery="""const $=s=>document.querySelector(s)
function update(){
 const form=$('#form'),lang=$('#lang'),width=$('#width'),file=form.value+'-'+lang.value+'-'+width.value+'.png'
 const title=form.selectedOptions[0].text+' · '+lang.selectedOptions[0].text+' · '+width.value+' px'
 const diff=changes[file]
 $('#caption').textContent=title+'　/　'+(diff ? '首轮差 1 像素，坐标 ('+diff[0]+', '+diff[1]+')，最大色阶差 '+diff[2]+'。复跑'+(diff[3]?'仍差 1 像素。':'摘要相同。') : '两份截图 SHA-256 相同')
 for (const figure of document.querySelectorAll('[data-dir]')){
  const url='evidence/ui/'+figure.dataset.dir+'/'+file
  figure.querySelector('a').href=url;const img=figure.querySelector('img')
  img.src=url;img.alt=figure.querySelector('figcaption').textContent+' · '+title
 }
}
document.querySelectorAll('select').forEach(x=>x.onchange=update);update()"""
changes={k:[*v['firstDiff'][0][:2],v['firstDiff'][0][-1],len(v['repeatDiff'])] for k,v in data(E/'ui/pixels.json').items() if v['firstDiff']}
page('review.html','桌面复查',rv,'const changes='+json.dumps(changes)+';'+gallery)
print('Board',len(index),counts,'reference links',sum(len(x['补充证据'].split('|')) for x in index))


# The brief is the source of working order. Keep original IDs, conditions and owners.
brief=read(N/DOC)
bundles=[
 ('原文与动作',['PACK-02','CTX-03']),
 ('费用与连接',['GOAL-02','KEY-01','E2E-03']),
 ('页面与实机',['UI-04','DS-01','DS-02','DS-03','DS-04','E2E-01','E2E-02']),
 ('恢复与文件',['QA-01','E2E-04']),
 ('发布前核验',['REL-02','QA-02','E2E-05'])]
keyed={r['编号']:r for r in index if r['当前状态'] in ('部分验证','待实测','发布阻断')}
ids=[k for name,batch in bundles for k in batch]
assert set(ids)==set(keyed) and len(ids)==len(keyed)==17
exitfor={
 'PACK-02':'在新材料中区分现行与历史值，分别记录原文保留、模型理解与实际动作。未解决的冲突须停止写入与外发。',
 'CTX-03':'预览与实际收件方和正文逐项相符。换账号后重核。冲突未解决时请求与写入均为零，获批后只执行一次。',
 'QA-01':'旧用例逐条对应到现有命令和结果，区分通过、失败、跳过、未启动，保留原反例与复跑日志。',
 'E2E-04':'核对同一编号的批准、文件摘要、回执和恢复结果。完整工作树入口通过，未知效果不自动补做。'}
work={}
for line in brief.splitlines():
 if not line.startswith('| '):continue
 parts=[c.strip() for c in line.strip('|').split('|')]
 if len(parts)!=3:continue
 k=parts[0].split(' · ')[-1]
 if k not in keyed:continue
 if k in bundles[-1][1]:
  work[k]=keyed[k]['下一步'];exitfor[k]=parts[2]
 else:work[k],exitfor[k]=parts[1:]
assert set(exitfor)==set(keyed)
orders=[]
for n,(group,keys) in enumerate(bundles,1):
 for key in keys:
  row=keyed[key]
  orders.append({'批次':n,'工作方向':group,'编号':key,'优先级':row['优先级'],'当前状态':row['当前状态'],'建议负责方向':row['建议负责方向'],'目标':row['目标'],'执行内容':work.get(key,row['下一步']),'退出依据':exitfor[key],'原验收条件':row['原验收条件'],'当前证据':row['证据'],'验收看板':'board.html#'+key})
with (N/'next.csv').open('w',encoding='utf-8-sig',newline='') as f:
 w=csv.DictWriter(f,fieldnames=orders[0].keys());w.writeheader();w.writerows(orders)
todo=intro('下一步的 <em>17</em> 项任务','按依赖分成五批。先查一次压缩中断和冲突时的实际动作，再补连接、页面和文件行为。最后三项需在同一签名候选上验证。')
todo+='<aside><strong>先处理 PACK-02 和 CTX-03</strong><span>发生未解决的指令冲突时，写入和外发都应为零。</span>'+a(DOC,'任务书原文 →')+'</aside>'
todo+=titlebar('按批次分工',a('next.csv','下载 17 项 CSV')+a('board.html','看全部 43 项'))
todo+='<div class="toolbar"><div class="filters" role="group" aria-label="按批次筛选"><button type="button" data-batch="0" aria-pressed="true">全部 <b>17</b></button>'
for n,(name,keys) in enumerate(bundles,1):
 todo+=f'<button type="button" data-batch="{n}" aria-pressed="false">{n} · {name} <b>{len(keys)}</b></button>'
todo+='</div><div class="fields"><input type="search" aria-label="搜索任务" placeholder="输入编号、负责方向、操作或条件" id="taskquery"><select id="taskstatus" aria-label="任务状态"><option value="">全部状态</option>'+''.join(f'<option value="{x}">{x}</option>' for x in stages[1:4])+'</select><button id="clear">重置</button><span class="muted" id="taskcount" aria-live="polite">显示 17 / 17 项</span></div></div>'
for f in orders:
 k=f['编号']
 todo+=f"""<article class="assignment" data-phase="{f['批次']}" data-which="{f['当前状态']}" id="task-{k}">
 <div class="line"><span class="meta">第 {f['批次']} 批　·　{e(f['工作方向'])}　/　{e(f['建议负责方向'])}</span>{status(f['当前状态'])}</div>
 <h3>{e(k)}　{e(keyed[k]['核验主题'])}　<small class="muted">{e(f['优先级'])}</small></h3>
 <div class="pair"><div><strong>执行内容</strong><p>{e(f['执行内容'])}</p></div><div><strong>退出依据</strong><p>{e(f['退出依据'])}</p></div></div>
 <details><summary>原验收条件</summary><p>{e(f['原验收条件'])}</p></details>
 <div class="links">{a(f['验收看板'],'查看 '+k+' 复验记录')}{a(f['当前证据'],'当前证据')}</div></article>"""
todo+='<div class="notes" id="nomatch" hidden>没有符合条件的任务。请重置筛选。</div><div class="notes"><h3>交付与授权范围</h3><p>每项保留反例、候选摘要、命令、退出码、复验结果和剩余限制。按原负责方向分工，未指定个人和日期。签名、安装、升级、卸载、凭据操作、真实付费和对外发布均需单独授权。</p><div class="links">'+a(DOC,'完整任务书')+a('README.md','本轮复验报告')+'</div></div>'
taskjs="""const rows=Array.from(document.querySelectorAll('.assignment')), tabs=Array.from(document.querySelectorAll('[data-batch]'))
const q=document.querySelector('#taskquery'),s=document.querySelector('#taskstatus')
let phase='0'
function show(){
 const terms=q.value.toLowerCase().trim().split(/\\s+/)
 for (const t of tabs)t.setAttribute('aria-pressed',String(t.dataset.batch===phase))
 let count=0
 for (const r of rows){
  const yes=(!s.value||r.dataset.which===s.value)&&(phase==='0'||r.dataset.phase===phase)&&terms.every(term=>r.textContent.toLowerCase().includes(term))
  r.hidden=!yes
  if(yes)count++
 }
 document.querySelector('#nomatch').hidden=!!count
 document.querySelector('#taskcount').textContent='显示 '+count+' / 17 项'
}
tabs.forEach(t=>t.onclick=()=>{phase=t.dataset.batch;show()})
q.oninput=show;s.onchange=show
document.querySelector('#clear').onclick=()=>{q.value='';phase='0';s.value='';show()}
show()"""
page('tasks.html','下一步任务书',todo,taskjs)
