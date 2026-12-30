"""Recompute desktop case counts, retaining failed first attempts. Never substitutes reruns."""
import argparse
import json
from itertools import product

from audit import ensure, check_mode
from frozen import HERE, digest, load, verify
from matrix import checked, destination


LABEL = {
    'desktop': {
        'approve': '按次审批输入、切换和保存，重启查回执',
        'stop': '在首个审批时接管',
        'midstop': '第一步已回读，第二步接管并重启查记录',
        'revoke': '审批中撤销桌面权限',
        'guide-revoke': '教学转练习时撤权',
        'uncertain': '写入结果未确认，阻止后续操作并保留记录',
        'guide-practice': '指示位置后转入自己练习',
        'media': '语音命令和听写先预览再插入',
        'consent': '快速修改目标、模式、模型或文字后重审',
        'reject': '拒绝当前操作',
        'scope': '只分享一个输入框，拒绝范围外动作',
        'guide': '只标记保存位置',
        'deny-tool': '开始前禁止目标动作',
        'deny-read': '禁止读取时阻止开始',
        'deny-live': '等待期间增加禁止规则',
        'provider-live': '审批中更换接收方后再改回',
        'provider-before': '开始前更换接收方后再改回',
        'escape': '拒绝桌面协作之外的文件写入',
        'invalid': '拒绝带额外坐标的点击请求',
        'stale': '控件变化后拒绝旧引用',
        'guide-write': '教学模式拒绝点击',
        'follow': '本地跟随所选窗口，检查变化提示与重新确认',
        'moved': '跟随期间切换页面，清空旧预览',
        'layout': '中英界面、深浅主题、多种宽度与键盘操作',
        'guide-cancel': '取消教学后的练习',
        'guide-closed': '教学后的练习中关闭窗口',
        'guide-timeout': '教学后的练习超时',
        'responses': '按次批准输入、切换和保存，Responses 回环',
        'anthropic': '按次批准输入、切换和保存，Anthropic 回环',
    },
    'step': {
        'assist': '单步切换，核对变更',
        'guide': '只指示位置',
        'reject': '拒绝此次操作',
        'other': '拒绝其他控件',
        'type': '拒绝输入文字',
        'blockguide': '拒绝教学模式中的点击',
        'batch': '拒绝批量请求',
        'repeat': '拒绝重复动作',
        'before': '发起前控件发生变化',
        'during': '审批中控件发生变化',
        'review': '返回选择页后取消',
        'cancel': '在确认页取消',
    },
    'lesson': {
        'practice': '改变开关，再撤销并完成两个目标',
        'hud': '浮条忽略脚本点击，接受鼠标输入',
        'planner': '中文动作预选，拒绝额外发送与重复项',
        'planner-en': '英文动作预选，拒绝额外发送与重复项',
        'voice': '识别四个合成口令，关闭语音后继续练习',
        'voice-denied': '拒绝听音授权后保留手动练习',
        'voice-stop': '合成口令停止练习',
        'voice-speak': '只朗读，可重复和静音',
        'voice-late': '停止后收到迟到的听音授权',
        'voice-revoke': '语音练习中撤权',
        'voice-rename': '语音练习中切换页面',
        'voice-hud': '浮条停止语音练习',
        'voice-hidden': '模拟页面隐藏',
        'voice-native-hide': '真正隐藏自建的练习主窗口',
        'voice-lost': '模拟音轨结束',
        'voice-error': '音频初始化异常',
        'voice-rate': '采样率不匹配',
        'voice-expiry': '听音和练习自然超时',
        'voice-language': '练习中切换语言',
        'voice-complete': '听音期间自己完成两项目标',
        'cancel': '手动停止练习',
        'close': '关闭练习面板',
        'revoke': '练习时撤权',
        'rename': '练习时切换页面',
        'stale': '开始前开关状态变化',
        'denied': '拒绝无绑定的练习或轮询',
        'compact': '窄窗口练习与状态回退',
        'expiry': '练习自然超时',
    },
}
HEADINGS = {'desktop': '协作、接管与回执', 'step': '单步交接', 'lesson': '教学与语音'}


def group_rows(folder, lane, name, modes):
    kind = name.removesuffix('-extra')
    path = folder / lane / 'raw' / name
    summary = load(path / 'summary.json')
    ensure([s.get('key', s.get('mode')) for s in summary] == modes[name], name + ' inventory')
    out = []
    for key, item in zip(modes[name], summary):
        file = path / key / 'result.json'
        data = load(file)
        check_mode(kind, key, data)
        ensure(data['stage'] == item['stage'] and data['ms'] == item['ms'], 'Mismatch ' + key)
        passed = data['stage'] == 'passed'
        if passed:
            ensure(data['exits'] and all(code == 0 for code in data['exits']), key + ' application exit')
        if kind == 'lesson':
            ensure(item['requests'] == data['requests'], key + ' lesson request count')
            posts, approvals = data['requests'], 0
            if passed and key.startswith('voice'):
                audio = data['audio']
                ensure(data['closedRejected'] is True and audio['contexts'] == ['closed']
                       and audio.get('track') in (None, 'ended') and audio['attempts'] == 0, key + ' release')
            if passed and key == 'voice-expiry':
                ensure(76000 < data['liveMs'] <= 91000 and audio['practice'] == 'timeout', 'Voice timeout')
            if passed and key == 'expiry':
                ensure(87500 < data['watchMs'] < 93000, 'Practice timeout')
        else:
            posts, approvals = len(data['posts']), len(data['approvals'])
            ensure(item['approvals'] == approvals and item['requests' if kind == 'step' else 'posts'] == posts,
                   key + ' post or approval count')
            ensure(not data['unexpected'] and all(p['auth'] is False and p['privateData'] is False for p in data['posts']),
                   key + ' unexpected requests or post metadata')
        if kind == 'desktop':
            ensure(item['passed'] == passed == (item['status'] == 0), key + ' script exit')
            if passed and key == 'layout':
                layouts = data['layouts']
                expected = set(product(('zh', 'en'), ('light', 'dark'), (1320, 960, 760, 480, 344)))
                ensure(data['previewKeyboard'] and len(layouts) == len(expected) and
                       {(r['language'], r['theme'], r['width']) for r in layouts} == expected and
                       all(not r['overflow'] and not r['clipped'] for r in layouts), 'Window layouts')
            if passed and key == 'follow':
                ensure(not posts and not approvals and data['observation']['reviewCleared'] and
                       data['observation']['pinsCleared'] and data['changes']['previousValueNotInText'] and
                       data['changes']['toggle'] == 'Off → On', 'Follow behavior')
        desc = LABEL[kind][data['mode'] if kind == 'step' else key]
        out.append(dict(id=key, group=kind, lane=lane, title=desc, stage=data['stage'], passed=passed,
                        requests=posts, approvals=approvals, ms=data['ms'],
                        record=file.relative_to(folder).as_posix(), sha256=digest(file)))
    return out


def review(tag):
    folder = HERE / tag
    front = destination(tag, 'desktop')
    meta = load(front / 'manifest.json')
    verify(front, meta)
    modes = load(HERE / 'modes.json')['groups']
    identity = load(folder / 'candidate.json')
    ensure(identity == dict(source=meta['inputGroupDigest'], build=meta['outputGroupDigest'],
                            support=meta['supportDigest'], manifest=digest(front / 'manifest.json')), 'Candidate')
    results, states, evidence = [], {}, {}
    for lane in ('core', 'extra'):
        base = folder / lane
        proof, run = load(base / 'proof.json'), load(base / 'raw' / 'report.json')
        keys = [k + ('-extra' if lane == 'extra' else '') for k in HEADINGS]
        expected = keys if lane == 'extra' else ['native', *keys]
        ensure(proof['groups'] == run['selected'] == expected and proof['manifest'] == identity['manifest'] and
               proof['source'] == identity['source'] and proof['compiled'] == identity['build'] and
               proof['support'] == identity['support'] and proof['unchanged'] is True and
               run['entriesUnchanged'] is True and proof['driver'] == run['driverDigest'] == digest(HERE / 'run.cjs')
               and proof['wrapper'] == digest(HERE / 'frozen.py') and
               proof['result'] == digest(base / 'raw' / 'report.json'), 'Untrusted run ' + lane)
        evidence[lane] = {'proof': digest(base / 'proof.json'), 'summaries': {}}
        rows = run['results']
        if lane == 'core':
            ensure([r['name'] for r in rows[:2]] == ['desktop-assist-native', 'desktop-assist-preview'] and
                   all(r['passed'] and r['exitCode'] == 0 for r in rows[:2]), 'Native prerequisites')
            rows = rows[2:]
        ensure([row['name'] for row in rows] == keys, lane + ' records')
        for name, row in zip(keys, rows):
            items = group_rows(folder, lane, name, modes)
            n = sum(item['passed'] for item in items)
            ensure(row['args'][2:] == modes[name] and row['completed'] == row['expected'] == len(items) and
                   row['passedCases'] == n and (n == len(items)) == row['passed'] == (row['exitCode'] == 0), name)
            evidence[lane]['summaries'][name] = digest(base / 'raw' / name / 'summary.json')
            results.extend(items)
        states[lane] = 'passed' if all(row['passed'] for row in rows) else 'failed'
        ensure(proof['status'] == run['status'] == states[lane], lane + ' status')
    together = (folder / 'front-run.json').exists()
    jobs = ['cold-1', 'cold-2', 'cold-3', 'cold-check', 'core']
    # A full practice can follow an unsuccessful first selection. Preserve this
    # separate failed gate, and still inspect the original 87 scene results.
    if (folder / 'cold-review.json').exists():
        from first_cold import review as review_cold
        cold = review_cold(tag)
        ensure(cold == load(folder / 'cold-review.json'), 'Cold review changed')
        states['cold-check'] = cold['status']
        evidence['coldReview'] = digest(folder / 'cold-review.json')
    plans = {'front': jobs + ['extra']} if together else {'core': jobs, 'extra': ['extra']}
    for lane, names in plans.items():
        path = folder / (lane + '-run.json')
        record = load(path)
        ensure([item['job'] for item in record['results']] == names and all(
            (item['exitCode'] == 0) == (states.get(item['job'], 'passed') == 'passed')
            for item in record['results']), lane + ' exit codes')
        ensure(record['status'] == ('passed' if all(r['exitCode'] == 0 for r in record['results']) else 'failed'),
               lane + ' journal')
        evidence[lane + 'Journal'] = digest(path)
    ensure(len(results) == len({(r['group'], r['id']) for r in results}) == 87, 'Case coverage')
    counts = {}
    for key in (*HEADINGS, 'core', 'extra', 'all'):
        rows = [item for item in results if key in ('all', item['lane'], item['group'])]
        counts[key] = dict(passed=sum(r['passed'] for r in rows), total=len(rows),
                           requests=sum(r['requests'] for r in rows), approvals=sum(r['approvals'] for r in rows))
    ensure(counts['lesson']['requests'] == 0, 'Model use during practice')
    failed = [r['record'] for r in results if not r['passed']]
    return dict(status='failed' if failed else 'passed', scope='desktop-first-runs-only', candidate=identity,
                evidence=evidence, counts=counts, failures=failed, cases=results)


def markdown(data, tag):
    c = data['counts']
    n, t = c['all']['passed'], c['all']['total']
    status = '未通过' if data['failures'] else '通过'
    rows = [f'# {tag.upper()} 桌面场景明细', '',
            f'**首轮共 {n}/{t}，整组{status}。** 核心 {c["core"]["passed"]}/{c["core"]["total"]}，'
            f'补充 {c["extra"]["passed"]}/{c["extra"]["total"]}。只统计同一构建的第一次完整运行。单项复现实验单列。', '',
            '[核心原始报告](core/raw/report.json) · [补充原始报告](extra/raw/report.json) · [逐项摘要和文件指纹](scenario-review.json) · [验收入口](../验收入口.md)', '',
            '使用自建原生窗口、隔离应用档案、合成语音和脚本回环服务。通过表示命中了预设行为，包括正确拒绝、接管或超时。'
            '“请求”是发往本机脚本回环服务的次数，“审批”是脚本观察的审批项数，含拒绝。计时覆盖场景进程的测试步骤，包含等待时间。'
            '这个表不计入 Chrome 冷启动、两个原生脚本、后台脚本或真人验收。', '']
    if data['failures']:
        rows.extend(['## 需要复核', ''])
        for item in data['cases']:
            if not item['passed']:
                rows.append(f'- [{item["id"]}]({item["record"]})　{item["title"]}。停止阶段为 `{item["stage"]}`。')
        rows.append('')
    if 'coldReview' in data['evidence']:
        rows.extend(['[Chrome 首读及重开单独核对](cold-review.json)。原始冷启动门禁和场景结果均保留，刷新后完成练习不计入首次读取成功。', ''])
    for key, title in HEADINGS.items():
        rows.extend([f'## {title}　{c[key]["passed"]}/{c[key]["total"]}', '',
                     '| 结果 | 组别 | 场景与原始记录 | 检查内容 | 请求 | 审批 | 用时（秒） |',
                     '| --- | --- | --- | --- | ---: | ---: | ---: |'])
        for item in data['cases']:
            if item['group'] != key:
                continue
            label = '核心' if item['lane'] == 'core' else '补充'
            mark = '通过' if item['passed'] else '**未通过**'
            rows.append(f'| {mark} | {label} | [{item["id"]}]({item["record"]}) | {item["title"]} | '
                        f'{item["requests"]} | {item["approvals"]} | {item["ms"]/1000:.1f} |')
        rows.append('')
    rows.extend([f'源码摘要 `{data["candidate"]["source"][:16]}`，构建摘要 `{data["candidate"]["build"][:16]}`。', ''])
    return '\n'.join(rows)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('tag')
    parser.add_argument('--save', action='store_true')
    args = parser.parse_args()
    tag = checked(args.tag)
    report = review(tag)
    lines = markdown(report, tag)
    if args.save:
        entries = [(HERE / tag / 'scenario-review.json', json.dumps(report, indent=2, ensure_ascii=False) + '\n'),
                   (HERE / tag / '场景明细.md', lines)]
        ensure(not any(path.exists() for path, _ in entries), 'Fresh review files required')
        for path, body in entries:
            with path.open('x', encoding='utf-8') as out:
                out.write(body)
    print(report['status'], report['counts'], report['failures'])
    raise SystemExit(int(report['status'] != 'passed'))
