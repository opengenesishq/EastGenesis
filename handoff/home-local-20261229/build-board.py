"""Build a local review from the frozen 43-item source, keeping earlier evidence intact."""
import csv, json, re, html
from pathlib import Path
base=Path(__file__).resolve().parent
old=base.parent/'agent-resilience-20261228'
def write(name, fields, rows):
    with (base/name).open('w',encoding='utf-8-sig',newline='') as out:
        writer=csv.writer(out)
        writer.writerow(fields)
        writer.writerows(rows)
def source(name):
    return json.loads((base/name).read_text(encoding='utf-8-sig'))
inventory=source('controls/final-inventory.json')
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
'MODE-01':('个人文本支持首页本地规划。执行保留连接入口，查看或目录变化禁用生成。离线草稿在连接恢复后仍保持本地。6 组桌面生成场景均得到一份待审 v1。','在实体中文输入法和系统缩放下复验。接入新附件类型前核对范围、接收方和撤回。','desktop/README.md'),
'PLAN-01':('桌面实测展开三步计划、单独批准、重启恢复。未绑定时无执行入口。8 组紧凑布局 296 项检查通过。','检查预算异步刷新时的按钮位移。验证两窗修改同一计划和过期回执。','desktop/run-gR1WTO/summary.json'),
'GOAL-01':('个人本地计划保留换行及两条独立禁令。索引用单行文字。回执迟到不再跳转或清除新草稿。旧版双协议目标修订证据保留。','任务执行过程中修订目标，核对两窗口定位、旧批准失效和压缩后首问。','validated/personal.json'),
'CTX-03':('未绑定状态显示接收方待定，空输入不再误报红色警告。旧路径复测通过 27 项组件和 164 项重开检查。','验证有附件、撤回、切换模型及多模态时，预览与真实请求体是否一致。','egress/summary.json'),
'SES-01':('冷启动后只查询计划回执可恢复 planned。手动重开保留原任务、版本和预算。审批前后均验证侧栏或命令面板重开。','补系统断电、磁盘占用和旧档案升级。验证未决请求只核对不代发。','desktop/README.md'),
'APR-01':('未绑定可仅批准，绑定前需撤销。连续换模型或改连接后，旧窗口不能批准。子任务发送前复核父任务接收方。','增加两窗实际换线、暂停后继续派发和撤权中断的实测。','validated/dispatch.txt'),
'ROUTE-01':('生成时连接恢复不绑定。首次显式锁定后再换模型保留核对要求，派发子任务复核接收方。原冷却续聊证据保留。','在同一候选上核对真实切换、冷却后恢复和跨协议续聊的请求体。','validated/dispatch.txt'),
'DS-01':('更多、普通关闭的鼠标热区 28，模拟触摸 44。全仓 701 处按钮、442 处字段，284 处按钮和 235 处字段仍带旧类名。','先处理设置、连接高级配置和自动化编辑。逐个比较图标、描边、热区、焦点和悬停。','control-files.csv'),
'DS-02':('9 组控件脚本通过，含 29 项开合、60 项页签、118 项设置。另有 68 处无基础外观按钮需按行为分类。','对复合按钮、归档展开、附件移除逐一验证键盘与指针，记录确需保留的差异。','controls/final-summary.json'),
'DS-03':('已标出 235 处旧字段类名、7 处原生控件、5 处自定义交互和 98 处旧样式。标记可能重叠。','设置弹窗和连接编辑先覆盖输入、选择、校验、长文和错误提示。','control-sites.csv'),
'E2E-01':('七个宽度完成 28 组拖拽、224 次坐标激活，终端不再盖住 422 字草稿。标题核验 451 项。','继续核对历史、设置、工作台和独立窗。长计划滚动时检查末行和操作区。','controls/README.md'),
'CORE-QA':('新增 11 组离线回执和草稿场景，16 组个人本地任务用例。重跑首启引导、本地规划、异步导航和超长输入。','增加冷启动时的档案占用、用户切换窗口及审批异步更新反例。','validated/welcome.json')}
doc=(old/'board.html').read_text(encoding='utf-8')
doc=doc.replace('任务恢复与公共控件','本地规划与公共控件')
doc=re.sub(r'href="(?!\.\./|#|README\.md"|current\.csv"|validated/(?:commands|changes)\.csv")([^"]+)"',r'href="../agent-resilience-20261228/\1"',doc)
doc=doc.replace('../agent-resilience-20261228/index.html">上次记录','../agent-resilience-20261228/board.html">上次记录')
doc=doc.replace('EastGenesis-首次启动与离线恢复复验及下一步任务书-20261228.md','EastGenesis-桌面本地规划与控件复验及下一步任务书-20261229.md')
doc=doc.replace('15 项中有 7 项沿用前版证据。','专项通过仅限各条目所列范围，含前版证据。')
doc=doc.replace('本轮使用隔离档案与模拟连接，未安装新版本。','12 项更新，31 项沿用上一轮的核对记录。使用隔离档案与模拟连接，未安装新版本。')
highlights=[
 ('review.html','首页本地规划','3 步','待审核','从一句话生成校对计划。查看 8 张实测截图，核对生成、批准与恢复。'),
 ('desktop/README.md','桌面复验','1,764','项断言','13 个隔离档案、15 次启动。未调用真实模型，未产生费用。'),
 ('controls/README.md','更多与关闭','28 / 44','px','鼠标与模拟触摸分别验证。224 次坐标激活全部命中。'),
 ('control-files.csv','剩余控件','284 / 235','处','按钮和字段仍带旧类名。按文件列出，需逐项判断是否影响外观或行为。')]
blocks=''.join('<section><h2><a href="'+src+'">'+title+'</a></h2><div class="metric">'+metric+' <small>'+unit+'</small></div><p>'+caption+'</p></section>' for src,title,metric,unit,caption in highlights)
doc=re.sub(r'(<div class="highlights"[^>]+>).*?(</div>\s*<p class="scope">)',lambda m:m[1]+blocks+m[2],doc,flags=re.S)
for item in rows:
    key=item['编号']
    oldsrc=item['证据']
    if key not in changes:
        if not oldsrc.startswith('../'):item['证据']='../agent-resilience-20261228/'+oldsrc
        continue
    note,todo,src=changes[key]
    item.update({'本轮证据':note,'下一步':todo,'证据':src})
    match=re.search(r'<details id="'+key+r'"[^>]*>.*?</details>',doc,re.S)
    row=match[0]
    for label,field in [('已知结果','本轮证据'),('下一步','下一步')]:
        row=re.sub(r'<h3>'+label+r'</h3><p>.*?</p>','<h3>'+label+'</h3><p>'+html.escape(item[field])+'</p>',row,flags=re.S)
    row=row.replace('>本轮证据</a>','>上轮证据</a>').replace('<div class="references">','<div class="references"><a href="'+src+'">本轮证据</a> ')
    doc=doc.replace(match[0],row)
write('current.csv',rows[0].keys(),[r.values() for r in rows])
(base/'board.html').write_text(doc,encoding='utf-8')
print(len(rows),len(changes),len(byfile),len(inventory['allSites']))
