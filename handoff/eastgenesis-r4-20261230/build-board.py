"""Generate R4 local verification board, task brief and a self-contained share copy."""
import sys
sys.dont_write_bytecode = True
import base64
from collections import Counter
from html import escape
from board_data import (COLORS, DEFER, HERE, HISTORY, PRIORITY, RELEASE, ROOT, SCENARIOS,
                        data, read, require, safe_text)
from board_rows import build_rows

current, tasks, refs, report = build_rows()
kept = [r for r in current if r['验收范围'] == '本期']
counts = Counter(r['当前状态'] for r in kept)
prior = Counter(r['原状态'] for r in kept)
linked = sum(bool(r['同版证据']) for r in kept)
lab = sum(bool(r['开发实测']) for r in kept)
development_only = sum(r['首条证据来源'] == '开发实测' for r in kept)
history_only = sum(r['首条证据来源'] == 'R3 基线' for r in kept)
require(linked + development_only + history_only == len(kept), '同版、开发与历史记录分组不完整')
passed = counts['专项通过']
remaining = len(tasks)
golden = data(SCENARIOS)
policy = golden['measurementPolicy']
require(policy['realUsersOnly'] and not policy['syntheticEvidenceAllowed'] and
        policy['captureBeforeTask'] and policy['captureAfterTask'], '真人任务规则变化')
minimum = golden['thresholds']['participantsPerTaskMin']
version = data(ROOT / 'package.json')['version']
for row in current:
    for field in ['目标', '本轮证据', '上轮记录', '下一步', '原验收条件', '退出依据', '建议负责方向']:
        safe_text(row[field])
styles = read(HERE / 'pages.css')
script = read(HERE / 'board.js')
icon = 'data:image/png;base64,' + base64.b64encode((ROOT / 'resources/icon.png').read_bytes()).decode('ascii')
next_by_id = {r['编号']: r for r in tasks}
records = {r['编号']: r for r in current}


def a(target, text, attrs=''):
    return f'<a href="{escape(target)}" {attrs}>{escape(text)}</a>'


def state(value):
    return f'<span class="state {COLORS[value]}">{value}</span>'


def option(text):
    return f'<option>{escape(text)}</option>'


def hero():
    covered = ('尚未关联冻结候选的结果。' if not report['manifest'] else
               f'候选「{escape(report["candidate"])}」已关联 {linked} 项同版记录。')
    split = ''.join(f'<span class="{COLORS[s]}" title="{s} · {counts[s]} 项" style="flex:{counts[s]}"></span>'
                    for s in COLORS if counts[s])
    legend = ''.join(f'<button class="legend {COLORS[s]}" data-jump="{s}">{s} <b>{counts[s]}</b></button>'
                     for s in COLORS if counts[s])
    releases = ''.join(f'<a href="#{key}"><code>{key}</code><span>{title}</span><b aria-hidden="true">↗</b></a>'
                       for key, title in zip(RELEASE, ['安装器与程序验签', '安装、升级与回滚', '性能与完整交付']))
    lab_caption = f'另有 {development_only} 项仅有开发实测，{history_only} 项仅有 R3 基线。'
    return f"""
    <section class="overview">
     <div class="progress">
      <div class="line"><h1>R4 验收进度</h1><span class="stamp">Windows x64　·　2026.12.30</span></div>
      <div class="headline"><strong>{passed}</strong><span> / {len(kept)}</span> 项同版通过</div>
      <p>{covered}{lab_caption}通过数只计本轮同版专项。</p>
      <div class="track" aria-hidden="true">{split}</div>
      <div class="legends">{legend}</div>
     </div>
     <aside><div class="line"><h2>{len(RELEASE)} 项阻断发布</h2><span class="hold">暂缓发布</span></div>
      <div class="release-links">{releases}</div>
     </aside>
    </section>
    <div class="baseline">
      <span><b>R3 基线</b>　{prior['专项通过']}/{len(kept)} 专项通过，{prior['部分验证']} 项部分验证，{prior['待实测']} 项待实测，{prior['发布阻断']} 项发布阻断。</span>
      <a href="#criteria">查看验收口径 ↓</a>
    </div>
    """


def labs():
    items = [
        ('PACK-02', '长文理解', '2 篇 × 3 轮', '原文冲突时本地询问'),
        ('GOAL-02', '目标与额度', '1/8 → 8/8', '本机模拟额度与审批'),
        ('E2E-04', '本机工作台', '3/12 → 12/12', '迁移首测 5/8，修后 8/8'),
        ('NEXT-01', '双文件修复与撤回', '4 → 8 → 6', '共 8 个断言，撤回后旧结论失效')
    ]
    links = ''.join(f'<a href="#{key}"><span>{label}<b aria-hidden="true">↗</b></span>'
                    f'<strong>{value}</strong><small>{help_text}</small></a>' for key, label, value, help_text in items)
    return f'<section class="labs"><div class="line"><h2>开发实测</h2><span>不同版本的独立样例，不计入同版通过</span></div><div class="bench">{links}</div></section>'


def briefing():
    first = tasks[0]
    order = '、'.join(key for key in ['PACK-02', 'CTX-03', 'GOAL-02', 'E2E-04'] if key in next_by_id)
    tip = f'可并行核对 {order}。' if order else ''
    return f"""
    <section class="brief">
     <div class="line"><h1>R4 下一步任务书</h1><span class="hold">暂缓发布</span></div>
     <p>本期尚有 <strong>{remaining}</strong> 项需要完成同版验收。失败项优先，再按 P0、P1、本期、近期排序。同级内先看阻断和证据缺口。</p>
     <p>首项为 {a('#task-' + first['编号'], first['编号'] + ' · ' + first['目标'])}。{tip}签名、安装、真实账号和费用相关操作需单独授权。</p>
     <div class="brief-note">每项留存候选标识、输入与预期、实际结果、命令及退出码。发生失败时，保留原始反例和修复后复跑记录。敏感数据仅保留脱敏摘要。</div>
    </section>"""


def controls(is_task, share):
    source = tasks if is_task else current
    states = Counter(r['当前状态'] for r in source)
    if is_task:
        tabs = [('全部', len(tasks)), *Counter(t['批次'] for t in tasks).items()]
        fields = '批次'
        title = '按优先级执行'
    else:
        tabs = [('全部', len(current)), ('本期', len(kept)), ('本期待补', remaining),
                ('同版已关联', linked), ('仅开发实测', development_only), ('仅 R3 基线', history_only),
                ('发布阻断', counts['发布阻断']), ('后续', states['后续']), ('待定', states['待定'])]
        fields = '分组'
        title = '逐项复验'
    opts = ''.join(option(group) for group in dict.fromkeys(r[fields] for r in source))
    statuses = ''.join(option(s) for s in COLORS if states[s])
    priorities = ''.join(option(s) for s in PRIORITY + list(DEFER) if any(s == r['优先级'] for r in source))
    buttons = ''.join(f'<button data-filter="{name}" aria-pressed="{str(i == 0).lower()}">{name} <b>{n}</b></button>'
                      for i, (name, n) in enumerate(tabs))
    full = '' if share else a('next.csv' if is_task else 'current.csv', '完整 CSV')
    captions = ['编号', '目标', '同版状态', '任务批次' if is_task else 'R3 状态', '建议负责方向', '']
    labels = ''.join(f'<span>{s}</span>' for s in captions)
    return f"""
    <section id="list">
     <div class="line section-title"><h2>{title}</h2>
       <div class="tools">{full}<button id="print">打印筛选结果</button><button id="export">导出筛选结果</button></div>
     </div>
     <div class="filters" role="group" aria-label="快捷筛选">{buttons}</div>
     <div class="fields">
      <input id="q" type="search" aria-label="搜索" placeholder="搜索编号、目标、证据或负责方向">
      <select id="group" aria-label="{fields}"><option value="">全部{fields}</option>{opts}</select>
      <select id="status" aria-label="状态"><option value="">全部状态</option>{statuses}</select>
      <select id="priority" aria-label="优先级"><option value="">全部优先级</option>{priorities}</select>
      <button id="reset">重置</button>
     </div>
     <div class="line count"><span id="count" aria-live="polite">显示 {len(source)} 项</span><button id="expand">展开结果</button></div>
     <div class="matrix"><div class="grid labels" aria-hidden="true">{labels}</div>"""


def detail(row, is_task, share):
    key, status, old = row['编号'], row['当前状态'], row['原状态']
    task = next_by_id.get(key, {})
    batch = task.get('批次', '')
    group = batch if is_task else row['分组']
    evidence = row['开发实测'] or '未列入本轮开发样例。'
    current_reference = ('task-' if is_task else '') + key
    intervention = (a('board.html#' + key, '回看验收项') if is_task else
                    a('tasks.html#task-' + key, '打开对应任务') if key in next_by_id else '')
    paths = ('' if share else ''.join(a(file, label) for label, file in refs[key]) + intervention)
    track = '<span class="mark">同版</span>' if row['同版证据'] else ('<span class="mark lab">开发</span>' if row['开发实测'] else '<span class="mark lab">R3</span>')
    aux = batch if is_task else old
    title = '任务批次' if is_task else 'R3'
    action = '执行内容' if key in next_by_id else '后续建议'
    values = [('本轮证据', '本轮候选', row['本轮证据']), ('开发实测', '开发实测 · 不计入同版通过', evidence),
              ('下一步', action, row['下一步']), ('退出依据', '退出依据', row['退出依据']),
              ('原验收条件', '原验收条件', row['原验收条件']), ('上轮记录', 'R3 记录', row['上轮记录'])]
    if is_task:
        values = values[2:4] + values[:2] + values[4:]
    body = ''.join(f'<section><h3>{heading}</h3><p data-field="{name}">{escape(text)}</p></section>'
                   for name, heading, text in values)
    return f"""
    <details class="issue {COLORS[status]}" id="{current_reference}" data-key="{key}" data-state="{status}"
        data-group="{escape(group)}" data-batch="{batch}" data-priority="{row['优先级']}" data-old="{old}"
        data-scope="{row['验收范围']}" data-dev="{int(bool(row['开发实测']))}" data-linked="{int(bool(row['同版证据']))}">
     <summary class="grid">
      <span class="key"><code>{key}</code><small>{row['优先级']}</small></span>
      <span class="title"><span class="name">{escape(row['目标'])}</span>{track}</span>
      {state(status)}<span class="previous"><span class="mini">{title}　</span>{aux}</span>
      <span class="owner">{escape(row['建议负责方向'])}</span><span class="chev" aria-hidden="true"></span>
     </summary>
     <div class="details"><div class="meta">{escape(row['分组'])}　·　{escape(row['核验主题'])}　·　R3 {old}</div>
      <div class="pairs">{body}</div>
      <div class="links">{paths}{a('#' + current_reference, '定位 ' + key, 'class="position"')}</div>
     </div>
    </details>"""


def criteria(share):
    names = '、'.join(t['scenario'] for t in golden['tasks'])
    n = len(golden['tasks'])
    rels = '' if share else a('../../GOLDEN-USER-TASKS/manifest.json', '真人任务原始要求') + a('board-sources.json', '证据摘要与索引')
    if report['manifest'] and not share:
        rels += a(report['manifest'], '候选清单') + a('frozen-results.json', '同版结果')
    build = escape(report['candidate']) or '尚未关联'
    return f"""
    <section id="criteria"><h2>验收口径</h2>
     <p><b>本期 35 项。</b>后续和待定各 4 项另列。当前候选为「{build}」。同版状态按候选清单与关联记录汇总。未关联保留待复验，开发实测只说明局部行为。相同样例多次复跑不增加样本种类。</p>
     <p><b>证据分组互不重叠。</b>先看同版记录，缺同版时再看开发实测，前两者都缺时保留 R3 基线。同版关联包含部分验证和失败，只有专项通过才计入进度。三项发布阻断单列。</p>
     <p><b>真人使用待验证。</b>{names}，共 {n} 类任务，每类至少 {minimum} 名真实参与者，合计至少 {n * minimum} 人次。记录任务前后情况，仅保留脱敏摘要。自动样例无法替代真人验收。</p>
     <p><b>仍缺横向对照。</b>需以相同任务、预算、工具权限和硬件条件进行独立比较，核对交付正确性、所需时间、用户干预、成本与恢复。当前结果不足以判断行业排名。</p>
     <div class="links">{rels}</div>
    </section>"""


def page(name, is_task=False, share=False):
    title = '下一步任务书' if is_task else '验收看板'
    if share:
        nav = a('#list', '逐项复验') + a('#criteria', '验收口径')
    else:
        nav = ''.join(a(link, label, 'aria-current="page"' if link == name else '') for link, label in [
            ('board.html', '验收看板'), ('tasks.html', '下一步任务书'), ('share.html', '单文件版'),
            ('../' + HISTORY.name + '/board.html', 'R3 基线')])
        if (HERE / 'README.md').is_file():
            nav += a('README.md', '复验报告')
    lead = briefing() if is_task else hero() + labs()
    source = [records[r['编号']] for r in tasks] if is_task else current
    cards = ''.join(detail(row, is_task, share) for row in source)
    summary = '单文件版，含脱敏结论与下一步，不含原始文件。' if share else '离线使用。原始证据链接依赖本地项目目录。'
    image = icon if share else '../../resources/icon.png'
    doc = f"""<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="referrer" content="no-referrer">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src file: data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>EastGenesis · R4 {title}</title>
<style>{styles}</style>
</head>
<body data-mode="{'tasks' if is_task else 'board'}">
<a class="skip" href="#list">跳到列表</a>
<div class="shell">
<header><div class="brand"><img src="{image}" width="34" height="34" alt="">EastGenesis<small>{escape(version)}</small></div>
<nav aria-label="验收资料">{nav}</nav></header>
<main>{lead}{controls(is_task, share)}{cards}</div>
<div id="empty" hidden>没有匹配项，请调整关键词或重置筛选。</div>
</section>{criteria(share)}</main>
<footer class="line"><span>EastGenesis　·　2026 年 12 月 30 日</span><span>{summary}</span><a href="#list">返回列表 ↑</a></footer>
</div>
<script>{script}</script>
</body>
</html>"""
    (HERE / name).write_text(doc + '\n', encoding='utf-8')


page('board.html')
page('tasks.html', is_task=True)
page('share.html', share=True)
print(f"R4: {passed}/{len(kept)} passed, {linked} linked, {lab} with development records, "
      f"{remaining} tasks, {len(current)} rows, {len(report['sha256'])} indexed sources.")
