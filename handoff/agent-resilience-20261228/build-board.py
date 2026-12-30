"""Refresh the local, offline review from the preserved 28 December baseline."""
import csv, html, json, re
from pathlib import Path
base=Path(__file__).resolve().parent
with (base/'backlog.csv').open(encoding='utf-8-sig',newline='') as stream:
    rows=list(csv.DictReader(stream))
assert len(rows)==len({x['编号'] for x in rows})==43
updates={
'MODE-01':('本项通过范围为默认权限。首页 25 个场景和 24 个权限组合已核对。未接模型时选择规划，主按钮和回车仍跳转到连接设置。通过“项目目标”能保留输入并生成本地计划，提交前仍缺少未外发说明。','为规划模式提供明确的本地生成入口，说明不外发、不执行。点击与回车各生成一份，执行模式仍需连接。','home-plan/README.md'),
'PLAN-01':('计划展开、两项审批与 422 字草稿共存，8 组窗口 296 项通过。344 × 481 像素时消息区从 35 增至 72。主窗批准、独立窗撤销已按实际点击复测。','检查加载预算时按钮能否保持位置，真实触摸和高缩放下不应误点。','validated/compact/report.json'),
'PACK-01':('普通与严格两套压缩重启各 3 组。只压缩、已有回复、再多一轮后，重启首问的请求均有摘要、原始目标和当前问题。','与获准长对话逐项比对数字、禁止事项和未完成步骤。','validated/strict-restart.json'),
'CTX-01':('压缩持久化与跨进程读回通过。19 项请求检查与 94 项上下文组装核对均通过。显式输出上限超过窗口时在本地拒绝。',None,'validated/context-pack-electron-runtime.json'),
'GOAL-01':('目标修订后，旧摘要不能替换新版目标。两组目标各在本机回环发送 8 次，检查修订、压缩及重启。另 1 组预算不足被本地拦截，发送 0 次。','补派发时修订目标、两窗定位到新版计划、旧批准失效和跨协议恢复。','validated/revised-context.json'),
'GOAL-02':('10 美元与 24 小时按目标合计。3 个任务、8 个模拟模型标签、128 笔账本记录共用额度。跨月、跨年、迟到和重复回执、到期等 16 项通过。','核对供应商实际账单和时钟来源。测试人工暂停、恢复与退出时多个任务争用最后一笔额度。','validated/month-boundary.json'),
'PACK-02':('两种目标修订回环各压缩两次，重启后保留当前要求、验收条件和禁令。仅用合成内容验证。',None,'validated/revised-context.json'),
'PACK-03':('编辑失败后卡在运行中的问题已修复。三种协议各复跑 3 次服务异常，9 次均能恢复编辑。单条超窗仍不能形成可压缩边界。',None,'race/README.md'),
'CTX-03':('25 个连接切换与重启场景已核对。无连接的系统计划总览、展开步骤均说明接收方未确定。执行前的真实多模态接收端仍待核对。',None,'home-plan/README.md'),
'CORE-QA':('保留 39/41、标题遮挡和计划点击超时的原始记录。新增点击目标检查，6 次独立复验均收到计划查看、批准和撤销的真实鼠标事件。','保留窗口切换、并发刷新与首启强退对照。监控预算加载时的布局移动。','checked/README.md'),
'SES-01':('首次保存重启 4/4，模拟断连 83 项、只读页面 26 项、命令面板 20 项。重开原始未绑定计划保留版本、审批和预算。重启需从侧栏主动打开。',None,'home-plan/README.md'),
'APR-01':('四个基础场景、九个到期与撤权场景均通过。批准与撤销的事件顺序、所属任务、版本和摘要已复核。',None,'validated/approval-continuity.json'),
'ROUTE-01':('25 组本机连接场景通过。压缩重启可继续追问，改稿重开不会复用旧响应标识。',None,'validated/provider-scenarios.json'),
'REL-02':('旧安装器及解包程序摘要不变，均为 NotSigned，均未包含本轮源码改动。',None,'accepted/existing-binaries.json'),
'QA-01':('新增恢复命令 6 组，Windows 上无跳过。覆盖首次保存、离线历史、标题、存储及身份。另验证改稿归档 66 项和三种协议中断。',None,'validated/resilience/runs.json'),
'KEY-01':('首次保存、正常退出和首段后强退等四组用例从 2/4 提升到 4/4。已存但不可读的连接可只读查历史，不能据此认定原密钥已恢复。',None,'restart/README.md'),
'QA-02':('八份隔离副本核对源码输入和构建产物。347 项发布契约属于静态检查，未生成或安装新的签名交付包。',None,'validated/manifest.json'),
'DS-01':('6 处面板开合统一 16 像素图标、1.8 描边。舒适 32、紧凑 28，触摸 44。120 个可见按钮和终端上沿、下沿、中心 30 次模拟触摸通过。','先解决侧栏更多 44 与顶栏更多 28 的触摸差异，核对关闭图标 15 和 16 的用途，再逐页处理旧样式。','controls-review/review.html'),
'DS-03':('预算区 38 项检查覆盖 32 组布局。合成回执核对 41 项通过。费用未知时不显示可用余额。',None,'validated/budget-view.json'),
'DS-04':('首启引导遮挡历史窗口的问题已修。两种尺寸各 5 处命中，取回改稿可操作。主窗和任务窗保留审批与待核对状态。',None,'palette-layer/README.md'),
'DS-05':('公共组件扫描记录 697 个 EGButton、442 个字段调用。6 处开合和 72 个折叠标题共用组件。额外 29 项检查含触摸落点。',None,'validated/controls.json'),
'E2E-01':('339 项标题检查覆盖 288 组组合。触摸 320 宽时标题从 110 恢复至 118，状态和标题总高度 44。独立窗 600 宽时更多按钮不再被遮挡。',None,'touch/README.md'),
'E2E-03':('12 月 28 日真实分镜和海报两次请求按回执估算 3.98506 美元，待对账。测试目标共用 10 美元、24 小时，无模型或次数限制。后续回归仅使用本地模拟。','轮换已在聊天中出现的密钥。取得账单后按请求逐笔对账，未决金额保留。','../agent-experience-20261228/live/README.md'),
'E2E-05':('源码构建、模拟安装状态的存储检查已完成。签名候选的冷启动、升级和长会话性能尚无证据。',None,'packaged-probe/README.md'),
}
doc=(base/'index.html').read_text(encoding='utf-8')
doc=doc.replace('2026.12.28','2026.12.29').replace('会话恢复与窄窗布局','任务恢复与公共控件').replace('backlog.csv" download="backlog.csv','current.csv" download="current.csv')
doc=doc.replace('../agent-continuity-20261228/index.html">前版看板','index.html">上次记录')
doc=doc.replace('以上为独立构建或模拟界面的专项自测。其余结论沿用前版，最终整合结果以','本轮使用隔离档案与模拟连接，未安装新版本。点击条目可查看原验收条件。各轮差异见')
doc=re.sub(r'  <section>\s*<h2><a href="title/title-comparison.png".*?</section>', '''  <section>
    <h2><a href="controls-review/review.html">面板触摸范围</a></h2>
    <div class="metric">44 × 44 <small>px</small></div>
    <p>六处开合统一。终端上沿、下沿及中心 30 次触摸均关闭面板。</p>
  </section>''',doc,flags=re.S)
doc=doc.replace('整合报告</a>为准。','整合报告</a>。')
doc=doc.replace('前版命令','本轮命令').replace('前版文件变更','本轮文件变更').replace('../agent-continuity-20261228/verified/commands.csv','validated/commands.csv').replace('../agent-continuity-20261228/verified/changes.csv','validated/changes.csv').replace('EastGenesis-任务连续性与预算复验及下一步任务书-20261228.md">前版任务书','EastGenesis-首次启动与离线恢复复验及下一步任务书-20261228.md">下批任务书')
doc=doc.replace('<footer>\n  <a href="offline-ui/README.md">只读窗口实测','<footer>\n  <a href="home-plan/README.md">离线规划入口</a>\n  <a href="touch/README.md">窄屏与触摸</a>\n  <a href="race/README.md">故障复盘')
for item in rows:
    key=item['编号']
    if key not in updates:continue
    note,todo,src=updates[key]
    item['本轮证据']=note
    if todo:item['下一步']=todo
    item['证据']=src
    match=re.search(r'<details id="'+key+r'"[^>]*>.*?</details>',doc,re.S)
    row=match[0]
    for label,field in [('已知结果','本轮证据'),('下一步','下一步')]:
        row=re.sub(r'<h3>'+label+r'</h3><p>.*?</p>','<h3>'+label+'</h3><p>'+html.escape(item[field])+'</p>',row,flags=re.S)
    links=re.search(r'<div class="references">(.*?)</div>',row,re.S)[1]
    if ('href="'+src+'"') not in links: links='<a href="'+src+'">本轮证据</a> '+links
    row=re.sub(r'<div class="references">.*?</div>','<div class="references">'+links+'</div>',row,flags=re.S)
    doc=doc.replace(match[0],row)
doc=doc.replace('另有 4 项后续工作','15 项中有 7 项沿用前版证据。另有 4 项后续工作')
doc=doc.replace('终端上沿、下沿及中心 30 次触摸均关闭面板。','终端上沿、下沿及中心 30 次模拟触摸均关闭面板。')
doc=doc.replace('Windows 新档案首次保存连接后立即强退，重启无需重填。','涵盖首次保存后立即强退、正常退出和回复中断。重启无需重填。')
doc=doc.replace('本轮使用隔离档案与模拟连接，未安装新版本。','本轮使用隔离档案与模拟连接，未安装新版本。发布阻断按当前状态统计。')
doc=doc.replace('只读界面 25 项</a>', '前版只读界面 25 项</a> <a href="validated/offline-ui/result.json">本轮只读界面 26 项</a> <a href="validated/palette.json">命令面板 20 项</a>')
doc=doc.replace('live/README.md">本轮证据','live/README.md">12 月 28 日实测')
with (base/'current.csv').open('w',encoding='utf-8-sig',newline='') as stream:
    out=csv.DictWriter(stream,rows[0].keys(),quoting=csv.QUOTE_ALL)
    out.writeheader()
    out.writerows(rows)
(base/'board.html').write_text(doc,encoding='utf-8')
print('board',len(rows),'updated',len(updates))
