"""Read five completed matrix lanes. No app launches, replay, or changes to the build.

python -B -S -X utf8 <this file> <tag> [--write]
Results are a supplemental board input. The coordinator owns the combined freeze.
"""
import argparse
import csv
import io
import json
import sys
from collections import Counter, defaultdict
from itertools import product
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
from collect import Archive, digest, load, require, raw, json_bytes
from board_data import HISTORY, check_frozen, rows, safe_text
from subcommands import inspect_lane
from keyboard import verify as verify_keyboard

PREFIX = 'src/renderer/src/'
SUITES = ('contracts', 'display', 'early', 'wait', 'core')
KINDS = ('bare', 'native', 'custom', 'legacyButtons', 'legacyFields', 'legacyStyles')
WIDTHS = [320, 344, 360, 600, 760, 900, 1320]


class Controls(Archive):
    # Reuse the coordinator's trace, exit, command, file and hash validation
    # without copying logs or modifying its archive.
    def export(self, src, name):
        self.source_digests[name] = digest(src)
        return self.source_digests[name]

    def run(self):
        self.source_digests = {}
        for lane in SUITES:
            self.collect(lane)
        require(self.lanes == set(SUITES) and not self.failed and not self.pending, 'incomplete lanes')
        manifest = HERE / self.tag / 'manifest.json'
        require(digest(manifest) == self.sha, 'incorrect UI candidate')
        report = dict(candidate=self.tag, manifestSha256=self.sha, synthetic=True,
                      scope='同一构建的控件、表单、键盘和双窗审批抽样。未核验实体输入、真人操作及全部页面。',
                      sources=self.source_digests)
        report['inventory'], limits, changed = self.inventory()
        report['core'] = self.core(report['inventory']['current'])
        report['forms'] = self.forms()
        report['display'] = self.display()
        report['approvals'] = {name: self.approval(name) for name in ('early', 'wait')}
        if 'scripts/desktop-assist-keyboard-required.mjs' in self.manifest['files']:
            report['keyboard'] = verify_keyboard(self.tag, self.manifest, self.sha)
            record = HERE / 'keyboard' / self.tag / 'review.json'
            self.source_digests['keyboard/review.json'] = digest(record)
        report['scriptSha256'] = digest(Path(__file__))
        report['sourceHashes'] = {k:digest(HERE.parent / k) for k in
                                  ['collect.py', 'matrix.py', 'ui-probes/subcommands.py']}
        return report, limits, changed

    def source(self, name, file):
        path = self.loc(name) / file
        self.source_digests[name + '/' + file] = digest(path)
        return load(path)

    def inventory(self):
        scan = self.source('contracts', 'control-inventory.json')
        ledger = self.source('contracts', 'scripts/fixtures/desktop-control-exceptions.json')
        baseline = HISTORY / 'evidence/ui/control-inventory.json'
        old = load(baseline)
        require(not scan['errors'] and not old['errors'], 'inventory errors')
        self.source_digests['R3/control-inventory.json'] = digest(baseline)
        counts, lines, categories = defaultdict(Counter), {}, Counter()
        for point in scan['allSites']:
            key, file, line = point['key'], point['file'], point['line']
            kind = key.split(':')[0]
            require(kind in KINDS and PREFIX + file in self.manifest['files'], 'unknown file or site type')
            if file not in lines:
                lines[file] = len(raw(self.loc('contracts') / (PREFIX + file)).splitlines())
            require(type(line) is int and 0 < line <= lines[file], 'invalid line')
            counts[file][key] += 1
            categories[kind] += 1
        require(dict(counts) == scan['counts'] and counts.keys() <= ledger.keys(), 'file counts')
        require(all(categories[k] == scan['totals'][k] for k in KINDS), 'category counts')
        limits, changed = [], []
        for file, specs in sorted(ledger.items()):
            actual = counts.get(file, {})
            before = old['counts'].get(file, {})
            require(actual.keys() <= specs.keys() and PREFIX + file in self.manifest['files'], 'missing approval')
            for key, cap in sorted(specs.items()):
                kind = key.split(':')[0]
                require(kind in KINDS, 'unexpected category')
                limit, reason = cap if isinstance(cap, list) else (cap, '')
                if kind in KINDS[:3]:
                    reason = safe_text(reason)
                n = actual.get(key, 0)
                require(type(limit) is int and 0 <= n <= limit, 'exceeded cap')
                limits.append({'文件': PREFIX+file, '类别':key, 'R3数量':before.get(key, 0), '本轮数量':n,
                               '原上限':limit, '可增加数':limit-n, '原登记场景':reason})
        for file in sorted(counts.keys() | old['counts'].keys()):
            a = counts.get(file, {})
            p = old['counts'].get(file, {})
            for k in sorted(a.keys() | p.keys()):
                if a.get(k, 0) != p.get(k, 0):
                    changed.append({'文件':PREFIX+file,'类别': k,'R3数量':p.get(k,0),'本轮数量':a.get(k,0),
                                    '涉及行号':'、'.join(str(x['line']) for x in scan['allSites']
                                                       if x['file']==file and x['key']==k)})
        slack = [r for r in limits if r['可增加数']]
        require(sum(r['本轮数量'] for r in limits)==len(scan['allSites']), 'reviewed sites')
        stats = dict(current=scan['totals'], previous=old['totals'], sites=len(scan['allSites']),
                     previousSites=len(old['allSites']), files=len(counts), previousFiles=len(old['counts']),
                     changed=changed, scopedSites=sum(categories[k] for k in KINDS[:3]),
                     ledgerRows=len(limits), aboveCurrentRows=len(slack),
                     aboveCurrentFiles=len({r['文件'] for r in slack}), allowance=sum(r['可增加数'] for r in limits),
                     allowanceByCategory={k:sum(r['可增加数'] for r in limits if r['类别'].split(':')[0]==k) for k in KINDS},
                     caution='差额按文件和类别独立计算。减少后原上限不会自动下调，扫描通过仍可能容许旧样式回增。')
        return stats, limits, changed

    def core(self, totals):
        base = self.loc('core')
        _, leaves, starts = inspect_lane(base, 'test:agent-core:required')
        require(starts == 23, 'core starts')
        pkg = load(base / 'package.json')['scripts']
        controls = pkg['test:desktop-controls:required'].split(' && ')
        commands = controls + [pkg['test:desktop-chat-actions:required']]
        require(len(controls) == 9 and all(leaves.count(cmd) == 1 for cmd in commands), 'nested controls')
        log = self.log('core', 'npm_test_agent-core_required').splitlines()
        require([json.loads(line) for line in log if line.startswith('{"buttons":')] == [totals], 'core inventory')
        markers = [
            'desktop-panel-toggle passed 29 checks',
            'PASS 8 theme/density/cascade cases, 15 actions, disabled, focus, forced colors and reduced motion',
            'PASS 40 theme/density/width combinations, control labels, keyboard, typed values and preference pairs',
            'PASS native settings form, refs, labels, disabled options, typed changes, keyboard and submit counts',
            'desktop-settings-sections passed 118 checks', 'desktop-settings-sections passed 29 checks',
            'desktop-view-tabs passed 60 checks', 'desktop-control-lists passed 96 checks',
            'PASS composer-attachments 20 checks', 'PASS chat-ergonomics 46 checks']
        positions = []
        for marker in markers:
            hits = [i for i, line in enumerate(log, 1) if line == marker or line.startswith(marker + ' at ')]
            require(len(hits)==1, marker)
            positions.append(hits[0])
        require(sorted(positions[:-2]) == positions[:-2], 'core control order')
        return dict(commands=commands, markers=dict(zip(markers, positions)))

    def forms(self):
        doc = self.source('contracts', 'forms/results.json')
        require(doc['passed'] is True and all(doc[k] == [] for k in ('errors','requests','forbidden')), 'forms')
        checks = doc['checks']
        require(len(checks)==29 and all(c['ok'] is True for c in checks), 'forms checks')
        names = Counter(c['label'] for c in checks)
        for label in ('Escape dismisses once without scheduling or writing',
                      'negative budget cannot silently remove the limit, even when collapsed',
                      'Tab reaches prompt'):
            require(names[label] == 8, 'form coverage')
        require(doc['errorsLinked']==[True]*8, 'error link')
        samples = doc['probes']
        dimensions = ('scene', 'language', 'theme', 'density', 'width')
        expected = product(('settings', 'advanced', 'routine'), ('zh','en'), ('light','dark'),
                           ('comfortable','compact'), WIDTHS)
        require(Counter(tuple(row[k] for k in dimensions) for row in samples)==Counter(expected), 'probe coverage')
        require(all(not (r['missing'] or r['legacy'] or r['out'] or r['extra']) and r['count']>0
                    for r in samples), 'form geometry')
        return dict(checks=len(checks), byLabel=names, probes=len(samples),
                    perScene=Counter(p['scene'] for p in samples), linked=len(doc['errorsLinked']))

    def display(self):
        p = self.source('display', 'press/report.json')
        require(p['problems']==[] and p['heldEnter']==[['approve',1]] and len(p['presses'])==31 and
                len(p['keyboard'])==14 and all(r['correct'] is True for r in p['presses'] + p['keyboard']), 'press')
        o = self.source('display', 'overflow/results.json')
        require(o['passed'] is True and not any(o[k] for k in ('errors','requests','forbidden')) and
                len(o['checks'])==130 and all(r['ok'] is True for r in o['checks']), 'composer')
        require(o['eventFileSha256']==digest(self.loc('display')/'turn-results.json')
                ==digest(HISTORY/'turn-results.json'), 'event fixture')
        statuses = ['cancelled','exists','failed','saved']
        require([r['label'] for r in o['checks'] if r['label'].startswith('Full text save ')] ==
                ['Full text save · '+s+' · no clipping, draft change or dispatch' for s in statuses], 'save')
        expected = product(('zh','en'), ('comfortable','compact'), WIDTHS)
        require(Counter((r['language'],r['density'],r['width']) for r in o['layout']) == Counter(expected)
                and all(r['fits'] is True and r['buttons'] and all(b['visible'] is True for b in r['buttons'])
                        for r in o['layout']), 'composer layouts')
        return dict(presses=len(p['presses']),keyboard=len(p['keyboard']),heldEnter=p['heldEnter'],
                    overflowChecks=len(o['checks']),layouts=len(o['layout']),saveStatuses=statuses)

    def approval(self, lane):
        s = self.source(lane, 'states/result.json')
        require(s['mainSha256']==self.manifest['outputs']['out/main/index.js'] and s['passed'] is True and
                s['stage']=='complete' and s['exits']==[0,0] and s['unexpected']==0, lane+' exits')
        require(s['files']==[False,False] and s['recoveredCards']==s['emptyCards']==[0,0] and
                s['settled']==[['deny','user-denied']]*2 and s['receipts']==['already-processed','submitted'] and
                s['staleReceipt']=='session-changed' and s['lateReceipt']=='already-processed', lane+' receipts')
        require(s['recheckTrace']==['deny-interrupted-before-dispatch']*2 + ['snapshot-unavailable']*2,
                lane+' recovery')
        phases = ['syncing','syncError'] + (['earlySync'] if lane=='early' else [])
        for phase in phases:
            require(len(s[phase])==2 and all(len(r['buttons'])==3 and all(button[1] is True for button in r['buttons'])
                                             for r in s[phase]), lane+' interlock '+phase)
        return dict(phases=phases, windows=2, disabledPerWindow=3,
                    **{k:s[k] for k in ['settled','staleReceipt','lateReceipt','recheckTrace','files','exits']})


def csv_bytes(entries):
    if not entries:
        return b''
    buf = io.StringIO(newline='')
    writer = csv.DictWriter(buf, fieldnames=entries[0])
    writer.writeheader()
    writer.writerows(entries)
    return buf.getvalue().encode('utf-8-sig')


def publish(tag, files, report):
    prefix = 'ui-probes/controls/'+tag+'/'
    out = HERE / 'controls' / tag
    out.mkdir(parents=True, exist_ok=True)

    def save(name, content):
        path = out / name
        if path.exists():
            require(path.read_bytes() == content, 'existing different evidence '+name)
        else:
            with path.open('xb') as f:
                f.write(content)
        return digest(path)

    report['tables'] = {k:save(k,v) for k,v in files.items() if v}
    save('review.json', json_bytes(report))
    inv = report['inventory']
    t = inv['current']
    cap_review = (f"{inv['aboveCurrentRows']} 条上限高于实际用量，合计仍可回增 {inv['allowance']} 处。"
                  if inv['aboveCurrentRows'] else '文件和类别逐项核对，登记上限均与实际用量一致。')
    lines = [
        ('DS-01','partial',f"R3 的 {inv['previousSites']} 处标记，本轮为 {inv['sites']} 处，涉及 {inv['files']} 个文件。旧按钮、字段和样式分别为 {t['legacyButtons']}、{t['legacyFields']}、{t['legacyStyles']} 处。同名操作的逐处视觉核对与原下拉样本待补。"),
        ('DS-02','partial',f"开合 29、设置 118、页签 60、列表 96 项通过。{t['bare']} 处无基础外观标记已对照登记场景。文件、Office 和冲突页的真实按键路径待补。"),
        ('DS-03','partial',f"三类表单 168 个组合没有越界、缺名或遗留类，8 组错误关联、负额度和取消检查通过。原生控件 {t['native']} 处、自定义交互 {t['custom']} 处，厂商表单、通知和状态统一待评审。"),
        ('DS-04','partial',"两种读取故障顺序中，两窗在核对和失败时都禁用 3 个审批按钮。两次拒绝后无文件写入，过期及迟到回执均被拦截。另存 4 种结果未改变草稿或提交。系统框清单和还焦待补。"),
        ('DS-05','passed',f"核心入口执行 9 条控件命令，主题加载顺序、折叠、附件 20 项与聊天 46 项通过。扫描公共按钮 {t['buttons']}、字段 {t['fields']} 处，无超额，{inv['scopedSites']} 处例外均有登记场景。" + cap_review),
        ('E2E-01','partial',"设置、厂商高级配置和计划任务各 56 个布局组合，超限恢复 28 组布局，计划按压 31 组、键盘 14 组通过。六个设置页的失败、重启与通知定位等路径仍待逐页签收。")
    ]
    checks = []
    for key,status,summary in lines:
        paths = ['review.json']
        extra = []
        if key in ('DS-01','DS-02','DS-03','DS-05'):
            paths.extend(report['tables'].keys())
        if key == 'DS-02' and report.get('keyboard'):
            summary += (' 桌面协作键盘 100 项通过，进入和返回 8 次焦点正确。'
                        '另用窗口标识变化、同名目标和延迟回执复查 9 次焦点，均符合预期。窗口数据为模拟。')
            extra = ['ui-probes/keyboard/'+tag+'/'+name for name in
                     ('review.json', 'standard/results.json', 'rotated/results.json', 'rotated/zh-360.png')]
        checks.append(dict(id=key,status=status,summary=summary,evidence=[prefix+x for x in paths]+extra))
    doc = dict(candidate=tag,manifest='ui-probes/'+tag+'/manifest.json',manifestSha256=report['manifestSha256'],
               synthetic=True,preview=False,checks=checks)
    check_frozen(doc,{row['编号'] for row in rows(HISTORY/'current.csv')})
    print('board',save('board.json',json_bytes(doc)))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('tag')
    parser.add_argument('--write', action='store_true')
    args = parser.parse_args()
    report, limits, changes = Controls(args.tag).run()
    print(json.dumps(report['inventory'],ensure_ascii=False))
    if args.write:
        publish(args.tag, {'limits.csv':csv_bytes(limits), 'changes.csv':csv_bytes(changes)}, report)
