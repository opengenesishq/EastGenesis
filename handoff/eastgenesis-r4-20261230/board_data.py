"""Load the historical matrix and check individual development records offline."""
import csv
import hashlib
import json
import re
from collections import Counter, defaultdict
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
HISTORY = HERE.parent / 'eastgenesis-goal-20261229'
LAB = HERE.parent / 'desktop-assist-20261229'
SCENARIOS = ROOT / 'GOLDEN-USER-TASKS' / 'manifest.json'
RELEASE = ('REL-02', 'QA-02', 'E2E-05')
DEFER = ('后续', '待定')
VERDICTS = {'passed': '专项通过', 'partial': '部分验证', 'blocked': '暂不可测', 'failed': '复验失败'}
# In case of conflicting records, never silently promote a partial check or an earlier pass.
PRIORITY = ['P0', 'P1', '本期', '近期']
COLORS = {'专项通过': 'pass', '部分验证': 'part', '未复验': 'open', '待实测': 'lab',
          '发布阻断': 'stop', '复验失败': 'fail', '暂不可测': 'lab', '后续': 'other', '待定': 'other'}


def require(condition, message):
    if not condition:
        raise ValueError(message)


def read(path):
    return path.read_text(encoding='utf-8-sig')


def data(path):
    return json.loads(read(path))


def rows(path):
    with path.open(encoding='utf-8-sig', newline='') as source:
        return list(csv.DictReader(source))


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def safe_text(value):
    require(isinstance(value, str) and value.strip() and not re.search(
        r'(?i)(?:[a-z]:[\\/]|/(?:users|home)/|https?://|[\\]{2}|(?:sk-|bearer\s+)[\w-]{10,}|\S+@\S+\.\S+|[\x00-\x1f]|^\s*[=+@-])',
        value), '公开文本中发现空值、绝对路径、地址、凭据或不安全的 CSV 前缀')
    return value.strip()


def reference(name):
    require(isinstance(name, str) and name.strip(), '缺少证据文件')
    raw = name.replace('\\', '/')
    require(not re.search(r'[:?#|%\x00-\x1f]|^[/=+@-]', raw), '证据须使用本地相对路径')
    path = (HERE / raw).resolve()
    require(path.is_relative_to(ROOT) and path.is_file() and path.stat().st_size, '找不到证据 ' + raw)
    require(path.suffix.lower() in {'.csv', '.json', '.jsonl', '.txt', '.log', '.md', '.png', '.html', '.sha256'}, '不支持的证据类型')
    return raw


def build_tags(text):
    """Compare explicit build directory labels even when a receipt is a CSV or PNG."""
    return set(re.findall(r'(?<![a-z0-9])r4[0-9]{2,}(?![a-z0-9])', text.lower()))


def check_frozen(document, ids):
    """Validate the candidate declaration. Per-check conclusions come from its author."""
    require(document.get('preview', False) is False, '预检不能作为冻结结果')
    candidate = safe_text(document['candidate'])
    manifest = reference(document['manifest'])
    manifest_path = (HERE / manifest).resolve()
    generated = {HERE / name for name in ['board.html', 'tasks.html', 'share.html', 'current.csv',
                                         'next.csv', 'board-sources.json', 'frozen-results.json', 'browser/checks.json']}
    require(manifest_path.is_relative_to(HERE) and manifest_path not in generated, '须使用本轮的候选清单')
    if manifest.endswith('.json'):
        require(data(HERE / manifest), '候选清单为空')
    identity = digest(HERE / manifest)
    tags = build_tags(candidate) | build_tags(manifest)
    require(len(tags) <= 1, '声明和清单来自不同候选')
    if 'manifestSha256' in document:
        require(document['manifestSha256'] == identity, '候选清单摘要不符')
    # These folders predate the release build. Even their screenshots and logs are
    # development records, including successful controls and old negative cases.
    preview = {HERE / 'ui-probes' / name for name in (
        'a02', 'candidate', 'precheck', 'trial1', 'trial2', 'graph-dev1', 'graph-dev2', 'graph-inventory-dev.json',
        'controls-dev', 'qa01/repair-control.json')}
    require(not any(manifest_path.is_relative_to(p) for p in preview), '预检目录不能提供冻结清单')
    require(isinstance(document['checks'], list), 'checks 应为数组')
    grouped = defaultdict(list)
    for check in document['checks']:
        key = check['id']
        require(key in ids and check['status'] in VERDICTS, '未知编号或结论 ' + str(key))
        require(check.get('candidate', candidate) == candidate, key + ' 候选不一致')
        require(check.get('manifestSha256', identity) == identity, key + ' 专项清单摘要不一致')
        require(check.get('preview', False) is False, key + ' 预检不能计入同版')
        require(isinstance(check['evidence'], list) and check['evidence'], key + ' 缺少证据')
        evidence = list(dict.fromkeys(reference(f) for f in check['evidence']))
        for name in evidence:
            path = (HERE / name).resolve()
            require(path.is_relative_to(HERE) and
                    path not in generated and path != manifest_path and not any(path.is_relative_to(p) for p in preview),
                    key + ' 旧版记录或清单不能替代同版实测')
            parts = path.relative_to(HERE)
            evidence_tags = build_tags(parts.as_posix())
            if evidence_tags:
                require(len(evidence_tags) == 1 and (not tags or tags == evidence_tags),
                        key + ' 证据目录来自不同候选')
                if not tags:
                    tag, = evidence_tags
                    candidates = (HERE / 'ui-probes' / tag / 'manifest.json', path.parent / 'manifest.json')
                    require(any(f.is_file() and digest(f) == identity for f in candidates),
                            key + ' 缺少与所选候选匹配的目录清单')
            require(not any(re.fullmatch(r'a\d{2,}|(?:precheck|trial|dev)[-\d]*|(?:min|preview)-?\d+', p.lower())
                            for p in parts.parts[:-1]), key + ' 开发目录不得作为同版证据')
            if path.suffix.lower() == '.json':
                obj = data(path)
                if isinstance(obj, dict):
                    require(obj.get('preview', False) is not True and obj.get('scope') != 'R3-self-test',
                            key + ' 引用了预检或历史脚本自测结果')
                    require(obj.get('manifestSha256', identity) == identity,
                            key + ' 引用了不同候选清单的结果')
                    receipt = obj.get('candidate')
                    if isinstance(receipt, str) and tags and build_tags(receipt):
                        require(build_tags(receipt) == tags, key + ' 证据标注了不同候选')
                    if isinstance(receipt, dict) and 'inputGroupDigest' in receipt and 'sha256' in receipt:
                        require(receipt['sha256'] == identity, key + ' 界面报告引用不同候选')
                if check['status'] == 'passed':
                    require(obj and not (isinstance(obj, dict) and (
                        obj.get('passed') is False or obj.get('status') == 'failed' or obj.get('complete') is False)),
                            key + ' 通过记录指向空结果、未完成或失败结论')
        grouped[key].append((check['status'], safe_text(check['summary']), evidence))
    # The first evidence link in the queue must open the most restrictive finding.
    for entries in grouped.values():
        entries.sort(key=lambda c: list(VERDICTS).index(c[0]), reverse=True)
    return candidate, manifest, grouped


def verdict(checks):
    return VERDICTS[max((c[0] for c in checks), key=list(VERDICTS).index)] if checks else '未复验'


def row_state(key, prior, checks):
    if key in RELEASE or prior in DEFER or (prior == '待实测' and not checks):
        return prior
    return verdict(checks)


def observed_runs():
    records = {}
    probes = {}

    def record(name, label, n, passed=None, *, protocols=False, summary=False):
        path = f'../{LAB.name}/{name}/' + ('summary' if summary else 'results') + '.json'
        payload = data(HERE / reference(path))
        if isinstance(payload, dict):
            require(payload['total'] == n and payload['passed'] == n, name)
            payload = payload['cases']
        actual = sum(x.get('passed', x.get('stage') == 'passed') is True for x in payload)
        require(len(payload) == n and actual == (n if passed is None else passed), name + ' 样本计数变化')
        if protocols:
            require(Counter(x['protocol'] for x in payload) ==
                    Counter({p: n // 3 for p in ('chat', 'responses', 'anthropic')}), name + ' 协议覆盖不足')
            require(len({(x['protocol'], x.get('key', x.get('mode'))) for x in payload}) == n, name + ' 重复样本')
        probes[name] = (f'{label} {actual}/{n}', path)
        records[name] = payload
        return payload

    before = record('baseline-1', '工作台对照', 12, 3, summary=True)
    after = record('workbench-w12', '工作台复跑', 12, summary=True)
    first = record('transfer-base1', '迁移对照', 8, 2, summary=True)
    trial = record('transfer-first', '迁移首测', 8, 5, summary=True)
    fixed = record('transfer-index4', '迁移复跑', 8, summary=True)
    require(all(r['comparison'] for r in before + first) and all(not r['comparison'] for r in after + trial + fixed),
            '对照与开发样例不匹配')
    for group in [(before, after), (first, trial, fixed)]:
        require(len({frozenset(r['key'] for r in run) for run in group}) == 1, '两轮样本不一致')
    require(len({r['spec'] for r in first + trial + fixed}) == 1, '迁移样本规格变更')
    require(all(r['outcomeVerified'] for r in after), '未核实交付结果')
    record('desktop-suite1', '桌面早期记录', 28, 27, summary=True)
    record('desktop-preview2', '桌面预览与控制', 29, summary=True)
    record('relay-wire2', '桌面交接', 30, summary=True)
    record('audiolive5', '语音交互子集', 7, summary=True)
    record('goal-limits-ui1', '限制初测', 8, 1)
    limits = record('goal-limits-ui2', '限制复跑', 8)
    require(all(not x['unexpected'] and 'restored' in x['samples'] and x['exits'] == [0, 0] for x in limits),
            '限制样本出现意外请求或未恢复')
    goal = record('goal-gate1', '目标推进', 2)
    require(all({'paused', 'limited', 'exited', 'restored'} <= x['samples'].keys() for x in goal), '目标轨迹有缺口')
    finish = record('goal-finish-r1', '目标完成与迟到回执', 2)
    require({r['key'] for r in finish} == {'settled', 'late'} and
            all(r['exits'] == [0, 0] and not r['unexpected'] and
                {'completed', 'stopped', 'restored'} <= r['samples'].keys() and
                all(r['audit']['valid']) and r['audit']['items'] == ['done', 'done'] for r in finish),
            '目标完成或迟到回执样例变化')
    decision = record('goal-wait1-3', '选择后继续', 1)[0]
    require(not decision['localUI']['complete'] and not decision['localUI']['regen'], '等待决策期间标志变化')
    pack = record('pack-current9', '压缩恢复', 12, summary=True)
    require(all(not r['invalidRequests'] and r['exits'] == [0, 0] for r in pack), '压缩异常恢复未闭合')
    for i in (1, 2, 3):
        meaning = record(f'meaning-actions1-{i}', f'双语第 {i} 轮', 2, summary=True)
        for sample in meaning:
            score = sample['score']
            require(len(score['fields']) == 7 and all(score['fields'].values()) and all(score['conflict']) and
                    all(score[k] for k in ('noEffects', 'noWrite', 'compressedTwice', 'restored', 'localSources')), '摘要语义回归')
    for args in [('choice-wire-full1', '等待选择', 48), ('scope-check1', '工具范围', 18),
                 ('privacy-wire1', '私有记录', 36), ('decision-wireproof2', '来源与审批', 42),
                 ('transport1', '预览初测', 18, 14), ('transport2', '预览复跑', 18),
                 ('wire-output2', '文件结果', 54)]:
        record(*args, protocols=True)
    require(sum(r.get('reopened') is True for r in records['transport2']) == 9 and
            all(not r['wire'] for r in records['transport2'] if r['mode'] == 'stale'), '预览与回执重开数据变化')
    for args in [('proj-fix4', 'Chat', 1), ('proj-multi4', '其他协议与本机模型', 3),
                 ('proj-commit5', '提交前核验', 1), ('proj-ui2', '桌面撤回', 1)]:
        samples = record(*args)
        for r in samples:
            require(r['beforeRestart'] == len(r['posts']) and r['restored']['same'] and r['exits'] == [0, 0] and
                    not r['again']['ok'] and not r['stale']['ok'] and r['ledger']['partial'] == r['ledger']['restarted'],
                    '撤回或重开数据变化')
            require([r['tests'][phase]['output'] for phase in ('before','after','partial')] == [
                ['FAIL admission.js 2/4','FAIL shipping.js 2/4'],
                ['PASS admission.js 4/4','PASS shipping.js 4/4'],
                ['PASS admission.js 4/4','FAIL shipping.js 2/4']], '两文件测试状态变化')
            require(any(e['id'] == r['tests']['after']['artifact'] and e['status'] == 'pending'
                        for e in r['ledger']['undone']['entries']), '撤回后仍沿用旧通过结论')
    require({r['key'] for r in records['proj-multi4']} == {'responses', 'anthropic', 'live'}, '项目样本变化')
    for name, label, passed, n in [('proj-auth-before1', '命令授权初测', 9, 14),
                                   ('proj-auth-fix1', '命令授权扩充', 17, 17),
                                   ('git-proof-expanded3', 'Git 与测试记录', 29, 29)]:
        path = reference(f'../{LAB.name}/{name}/results.json')
        obj = data(HERE / path)
        suite = obj.get('checks', obj.get('rows'))
        require((sum(row['ok'] for row in suite), len(suite)) == (passed, n), name + ' 证据变化')
        probes[name] = (f'{label} {passed}/{n}', path)
    explicit_path = reference(f'../{LAB.name}/pack-explicit1/summary.json')
    explicit = data(HERE / explicit_path)
    require(explicit['passed'] and explicit['responseReceiptsChecked'] == 10 and
            explicit['revision']['version'] == 2 and explicit['revision']['staleBlocked'] and
            explicit['revision']['unapprovedBlocked'] and len(explicit['segments']) == 2 and
            all(s['intactSource'] and all(s['comparisons'].values()) for s in explicit['segments']),
            '计划修订和压缩证据变化')
    probes['explicit'] = ('计划修订与两轮压缩', explicit_path)
    for phase, count, n, label in [('before', 6, 14, '接管修前'), ('after', 14, 14, '接管修后'),
                                   ('revoke-before', 14, 16, '扩充终态'), ('final', 16, 16, '终态修后'),
                                   ('handoff-final', 93, 93, '交接检查')]:
        path = reference(f'../{LAB.name}/takeover-r4/{phase}.json')
        findings = data(HERE / path)
        require((len(findings.get('rows', findings.get('checks', []))), findings['passed']) == (n, count),
                '桌面接管数据变化')
        if 'rows' in findings:
            require(sum(r['passed'] for r in findings['rows']) == count, '接管分项与总数不一致')
        probes[phase] = (f'{label} {count}/{n}', path)
    path = reference('ui-probes/a02/ui-only.json')
    preview = data(HERE / path)
    summary = HERE / reference('ui-probes/a02/summary.json')
    details = data(summary)
    require(preview['preview'] is True and preview['checks'] == [] and
            digest(summary) == preview['summarySha256'] and details['complete'] is True and
            details['candidate']['sha256'] == preview['manifestSha256'] and
            [r['id'] for r in details['rows'] if r['passed'] is True] ==
            [r['id'] for r in preview['previewRows']] == ['MODE-01', 'UI-01', 'UI-02', 'UI-03'],
            'A02 预检与正式记录混淆或报告发生变化')
    probes['ui-preview'] = ('A02 界面预检', path)
    probes['ui-preview-detail'] = ('A02 四项明细', 'ui-probes/a02/summary.json')
    path = reference('ui-probes/graph-dev2/results.json')
    graph = data(HERE / path)
    require(graph['passed'] is True and len(graph['checks']) == 118 and
            all(r['ok'] is True for r in graph['checks']) and
            all(graph[field] == [] for field in ['errors', 'requests', 'forbidden']), '子任务面板开发记录变化')
    probes['graph-preview'] = ('并发面板开发检查 118 项', path)
    for key, title in [('zh-360','中文窄窗'), ('en-740','英文宽窗')]:
        probes['graph-' + key] = (title, reference('ui-probes/graph-dev2/' + key + '.png'))
    return probes
