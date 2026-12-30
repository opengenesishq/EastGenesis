"""Build a local review from the frozen 43-item source, keeping earlier evidence intact."""
import csv, json, re, html
from pathlib import Path
base=Path(__file__).resolve().parent
old=base.parent/'home-local-20261229'
def write(name, fields, rows):
    with (base/name).open('w',encoding='utf-8-sig',newline='') as out:
        writer=csv.writer(out)
        writer.writerow(fields)
        writer.writerows(rows)
def source(name):
    return json.loads((base/name).read_text(encoding='utf-8-sig'))
inventory=source('validated/inventory.json')
assert not inventory['errors']
names={'legacyButtons':'旧按钮类名','legacyFields':'旧字段类名','legacyStyles':'旧样式','bare':'无基础外观按钮'}
def role(key):
    if key in names:return names[key]
    return '原生控件' if key.startswith('native:') else '自定义交互'
def action(key):
    if key=='bare':return '核对热区、焦点和禁用。复合控件可保留专用外观并说明原因。'
    if key.startswith('native:'):return '保留系统选择与键盘语义，核对标签、焦点与替代操作。'
    if key.startswith('custom:'):return '核对角色、焦点和键盘等价操作。必要时改为语义控件。'
    if key=='legacyStyles':return '结合生效页面核对优先级和最终计算样式，再决定是否移除。'
    return '先测量对应状态，统一到公共组件。固定功能需要专用交互时记录例外。'
write('control-sites.csv',['文件','行','分类','原始标记','处理建议'],[
  ['src/renderer/src/'+i['file'],i['line'],role(i['key']),i['key'],action(i['key'])] for i in inventory['allSites']])
counts=inventory['counts']
byfile=[]
for f,n in counts.items():
    tally=[n.get(k,0) for k in names]+[sum(v for k,v in n.items() if k.startswith(t)) for t in ('native:','custom:')]
    byfile.append(['src/renderer/src/'+f,*tally])
byfile.sort(key=lambda row:(-row[1]-row[2],-row[3],row[0]))
for i,k in enumerate([*names,'native','custom'],1): assert sum(row[i] for row in byfile)==inventory['totals'][k]
write('control-files.csv',['文件',*names.values(),'原生控件','自定义交互'],byfile)
rows=list(csv.DictReader((old/'current.csv').open(encoding='utf-8-sig',newline='')))
assert len(rows)==len({r['编号'] for r in rows})==43

changes={
'PLAN-01':('按下至抬起期间预算变化，18 组原控件命中。计划、审批、模型或目标变化的 13 组旧操作被取消。长按 Enter 仅一次回调。','补安装版双窗、不同屏幕缩放与异步撤权，核对最终批准记录和实际执行次数。','plan/README.md'),
'PACK-01':('同任务两次重启，各保留六项引用。第三次损坏缓存且切大窗口，转录回放含六项。接收方变化不沿用原摘要。','把损坏包与换模型拆开复验。旧长会话回放受单段和总长限制，需核对遗漏提示及真实工具副作用。','loopback/README.md'),
'PACK-02':('新增反例未通过。原六项事实均保留，但故意让摘要漏写时，口语更正只留下“经办人改了”等片段。新姓名、办结、禁发、交期在压缩后与两次重启后均为 0/4。明确字段写法为 4/4。','优先保留有来源的更正和撤销，并测试无关内容、敏感信息和旧摘要迁移。对照两种写法及未参与开发的中英文样本。','comparison.html'),
'PACK-03':('10 份本地超限回执恢复原稿及图文附件。工具可能已执行时提醒先核对，不重发。209,014 字符粘贴仅在当前窗口保留全文。','补用户主动取回无编号远端失败原稿的路径。超长内容关闭前提供另存，测试强制退出与低磁盘空间。','oversize/README.md'),
'CTX-01':('27 组请求检查覆盖 80% 与 90% 临界点、输出预留、摘要拒绝、工具后拒绝、不同窗口和身份。','将界面估算和各协议最终请求逐项对账，验证大小窗口切换、真实用量偏差及不明价格。','validated/electron.json'),
'CTX-02':('预览和发送核对同一份草稿、附件及接收方。撤回、编辑、换模型三类过期预览在桌面回环均无新增消息和请求。','补真实多窗排队时修改同地址账户、切换自动路由、重复撤回与旧回执乱序。','loopback/after/summary.json'),
'CTX-03':('实际组装三类协议的本轮消息，核对同名同大小替换、附件撤回、哈希变化和临发复核。预览范围仍有部分未覆盖。','明确每次故障转移和媒体的真实接收方，展示历史、资源、记忆和系统信息的覆盖界限。','attachments/README.md'),
'CTX-04':('归档与恢复、损坏包、临时文件、同级会话、跨项目和失败重试继续纳入清理回归。','补断电、磁盘写保护、锁定后恢复与旧版安装档案升级，核对其他会话摘要不变。','validated/lifecycle.txt'),
'GOAL-01':('六页汇报稿修订为两页核验清单。旧授权失效，重批后压缩、重开和改模型的后续五次请求均保留当前修订。','覆盖真实工具执行中改目标、两窗同时重批及远端迟到回执，检查旧任务停止点和新版本定位。','loopback/README.md'),
'GOAL-02':('目标与合同副本不一致时阻止新请求。合成双候选费用上界为 12 美元，超过 10 美元目标限额，模型请求未启动。已发请求仍可结算。','实际对账后再判定费用准确性。联合验证媒体、摘要、重试、并行子任务、跨月和统一截止，单列独立会话。','goal-caps/README.md'),
'APR-01':('按下旧版再切新版，鼠标、空格不会误批新版本。长按 Enter 由两次回调降为一次。','双窗口分别发出同意、拒绝或撤权，核对真实文件效果、过期、丢回执和重启后的唯一决定。','plan/README.md'),
'DS-01':('705 处公共按钮调用和 442 处字段，仍有 284 处按钮、235 处字段带旧类名。保留鼠标和模拟触摸热区旧版证据。','按文件对比设置、连接、自动化的收缩按钮和图标。检查描边、焦点与异常状态。','control-files.csv'),
'DS-03':('新增超限通知复用公共按钮。扫描标出 235 处旧字段、7 处原生、5 处自定义交互、98 处旧样式。','验证表单统一迁移，按标记定位，不按数量直接推断缺陷。核对超限提示和费用卡的读屏与键盘操作。','control-sites.csv'),
'E2E-01':('7 种宽度各两种语言的 20 步计划键盘滚动通过。超限恢复覆盖 28 组布局。','独立窗、触屏、输入法候选与屏幕缩放仍需真机核对。窄屏附件应能查看全名和恢复缩略图。','review.html'),
'DS-05':('本次扫描记录 705 处公共按钮调用、442 处字段调用，扫描错误为零。核心回归包含公共控件与折叠行为检查。','保留增量检查。每个新增的专用控件都记录独立语义，验证键盘、触摸和焦点行为。','validated/inventory.json'),
'QA-02':('6 份隔离副本的 2,079 个输入、6 个样例文件和 178 个构建文件一致。348 项发布静态检查通过。尚无同版签名安装及升级验收。','用同一签名候选复验安装、升级、中断恢复、防降级及数据核对。修复新增口语更正反例后重跑回归。','validated/manifest.json'),
'CORE-QA':('原有 16 条命令均退出 0。补测口语更正发现遗漏，独立比较脚本退出 1，详见 PACK-02。','将新增口语反例及无关内容对照纳入自动回归。保留每轮合成输入、摘要、实际请求和失败位置。','validated/commands.csv')
}
assert not source('wording/comparison.json')['allAdditionalFactsKept']
assert source('validated/manifest.json')['complete']
doc=(old/'board.html').read_text(encoding='utf-8').replace('本地规划与公共控件','上下文、审批与费用')
doc=re.sub(r'href="(?!\.\./|#|README\.md"|current\.csv"|validated/(?:commands|changes)\.csv")([^"]+)"',r'href="../home-local-20261229/\1"',doc)
doc=doc.replace('../agent-resilience-20261228/board.html">上次记录','../home-local-20261229/board.html">上次记录')
doc=doc.replace('EastGenesis-桌面本地规划与控件复验及下一步任务书-20261229.md','EastGenesis-上下文压缩与目标修订复验及下一步任务书-20261229.md')
doc=doc.replace('12 项更新，31 项沿用上一轮',f'{len(changes)} 项更新，{43-len(changes)} 项沿用上一轮')
doc=doc.replace('<a href="../home-local-20261229/board.html">上次记录</a>', '<a href="review.html">实测画面</a><a href="../../docs/EastGenesis-上下文压缩与目标修订复验及下一步任务书-20261229.md">任务书</a>')
doc=doc.replace('<a href="validated/commands.csv">本轮命令</a>', '<a href="../home-local-20261229/board.html">上次记录</a><a href="validated/commands.csv">原有 16 条命令</a>')
doc=doc.replace('</style>', '''.highlights>section:first-child .metric,.highlights>section:first-child h2,#PACK-02 .state{color:var(--risk)}
.checkline{display:flex;align-items:center;flex-wrap:wrap;justify-content:space-between;gap:4px 14px;margin-bottom:7px}
.checkline a{font-size:13px;font-weight:600;color:var(--risk)}
.checkline label{font-size:13px;display:flex;align-items:center;gap:6px;min-height:31px;cursor:pointer}
.checkline input{width:16px;min-height:16px;height:16px;margin:0;accent-color:var(--ink)}
details:target{box-shadow:inset 3px 0 var(--risk)}
#PACK-02[open] article p:first-of-type{color:var(--risk)}
</style>''')
doc=doc.replace('<p class="status"', f'<div class="checkline"><a href="#PACK-02">定位本轮未通过的口语更正测试 ↓</a><label><input type="checkbox" id="updated">只看本轮更新的 {len(changes)} 项</label></div>\n<p class="status"')
doc=doc.replace("let state = '全部'", "const updated=document.getElementById('updated')\nlet state = '全部'")
doc=doc.replace("record.hidden = (state", "record.hidden = (updated.checked && !record.hasAttribute('data-updated')) || (state")
doc=doc.replace("search.addEventListener('input', render)\nrender()", """search.addEventListener('input', render)
updated.addEventListener('change',render)
function locate() {
  const target = document.getElementById(location.hash.slice(1))
  if (!target || target.tagName !== 'DETAILS') return
  if (target.hidden) {
    search.value=''
    updated.checked=false
    filters[0].click()
  }
  target.open=true
  target.querySelector('summary').focus({preventScroll:true})
  target.scrollIntoView({block:'start'})
}
addEventListener('hashchange', locate)
document.querySelector('.checkline a').addEventListener('click',()=>requestAnimationFrame(locate))
render()
locate()""")
cards=[
 ('comparison.html','口语更正未通过','0 / 4','项','原六项事实仍在。新增四项更正用口语表达时全部遗漏，明确标注时保留 4 项。查看对照。'),
 ('review.html','审批与布局','31 / 31','组','预算刷新留住点击，换版取消旧决定。点击查看实际画面对照。'),
 ('oversize/README.md','草稿恢复','10 / 10','组','本地拒绝保住原文和附件。另有 3 组远端错误身份不明，不自动回填。'),
 ('goal-caps/README.md','共享费用','12 > 10','美元','模拟两个候选各需 6 美元。超出目标额度，请求在发送前被拦截。')]
blocks=''.join('<section><h2><a href="'+src+'">'+title+'</a></h2><div class="metric">'+metric+' <small>'+unit+'</small></div><p>'+caption+'</p></section>' for src,title,metric,unit,caption in cards)
doc=re.sub(r'(<div class="highlights"[^>]+>).*?(</div>\s*<p class="scope">)',lambda m:m[1]+blocks+m[2],doc,flags=re.S)
for item in rows:
    key=item['编号']
    prior=item['证据']
    if key not in changes:
        if not prior.startswith('../'):item['证据']='../home-local-20261229/'+prior
        item['本轮证据']='沿用前版记录。'+re.sub('^(?:(?:沿用)?(?:前版|上轮)记录。)+','',item['本轮证据'])
    else:
        note,todo,src=changes[key]
        item.update({'本轮证据':note,'下一步':todo,'证据':src})
    match=re.search(r'<details id="'+key+r'"[^>]*>.*?</details>',doc,re.S)
    record=match[0].replace('>本轮证据</a>','>前次证据</a>')
    for label,field in [('已知结果','本轮证据'),('下一步','下一步')]:
        record=re.sub('<h3>'+label+r'</h3><p>.*?</p>',lambda m:'<h3>'+label+'</h3><p>'+html.escape(item[field])+'</p>',record,flags=re.S)
    if key in changes:
        record=record.replace('<details id="'+key+'"','<details id="'+key+'" data-updated')
        record=record.replace('<div class="references">','<div class="references"><a href="'+src+'">本轮证据</a> ')
    links={'PACK-02':[('wording/README.md','失败复现'),('loopback/README.md','原六项事实')], 'GOAL-02':[('validated/npm_test_canonical-request-budget_required.txt','双候选与共享费用')], 'QA-02':[('validated/release-workflow.json','348 项静态检查')], 'DS-05':[('validated/npm_test_agent-core_required-checks.txt','控件回归')], 'CORE-QA':[('wording/comparison.json','新增反例')]}
    if key in links:
        record=record.replace('<div class="references">','<div class="references">'+''.join(f'<a href="{target}">{label}</a> ' for target,label in links[key]))
    doc=doc.replace(match[0],record)
write('current.csv',rows[0].keys(),[r.values() for r in rows])
(base/'board.html').write_text(doc,encoding='utf-8')
print(len(rows),len(changes),len(byfile),len(inventory['allSites']))
