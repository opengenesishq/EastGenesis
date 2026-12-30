"""Generate current.csv and the in-scope, priority-sorted queue next.csv."""
from collections import Counter
from pathlib import Path
import csv
import json
import os

from board_data import (HERE, HISTORY, RELEASE, DEFER, PRIORITY, check_frozen,
                        data, digest, observed_runs, reference, require, rows, row_state, verdict)
from board_notes import ACTIONS, DEVELOPMENT


def save_csv(name, items):
    with (HERE / name).open('w', encoding='utf-8-sig', newline='') as destination:
        writer = csv.DictWriter(destination, fieldnames=items[0])
        writer.writeheader()
        writer.writerows(items)


def action_for(row, saved, state, refs=()):
    key = row['编号']
    task, exit_text = ACTIONS.get(key, (saved.get('执行内容', row['下一步']), saved.get('退出依据', '对照原验收条件逐一记录输入、预期、实际结果与可复查证据。')))
    if key == 'QA-01' and any(p.startswith('ui-probes/qa01/') and p.endswith('/comparison.csv') for p in refs):
        task = '按对照表逐条找回缺失的旧版失败记录。核验中断脚本的兼容入口，把原命令、适配执行和复用断言分开归档。'
        exit_text = '每条独立断言都能复查修复前的实际失败与修复后的通过结果。原程序因依赖或定位变化中断须单列，复用行仅计一次。'
    if key == 'IDEA-02' and any(p.startswith('ui-probes/knowledge/') and p.endswith('/runtime.json') for p in refs):
        task = '用有标准出处的题集测试项目库与会话库切换。加入同名文档、同文多段、过期版本和无答案题，比较词项检索和向量召回。完整退出应用后再查一次。'
        exit_text = '逐题保留正确文段、候选排序、模型实际收到的段落和界面引用。分开报告召回率、引用准确率、无依据回答与跨库误引，核对重启前后结果。'
    if any(p.startswith('ui-probes/controls/') and p.endswith('/review.json') for p in refs):
        if key == 'DS-01':
            task = '按本轮差异表先核对新增控件，再检查厂商高级配置、配置管理和浏览器偏好。逐处比对同名操作的图标、热区和焦点，复测原 68 个下拉样本。'
        elif key == 'DS-02':
            task = '从本轮例外清单逐项检查无基础外观按钮。补齐文件、Office 预览、演示修订和冲突页的真实键盘路径，并复核行、树与菜单。'
        elif key == 'DS-05':
            task = '按本轮上限对照表复核控件类别。移除旧样式时同步下调登记上限，用新增和回增样例验证增量检查。'
    if state == '复验失败':
        task = '先用相同输入复现本轮失败，保留修复前后对照并回归相关功能。' + task
    elif state == '暂不可测':
        task = '先核实缺少的测试条件，条件满足后再跑完整入口。' + task
    elif row['当前状态'] == '专项通过' and state != '专项通过':
        task = '使用本轮候选复跑原专项并比对 R3 结果。' + task
    return task, exit_text


def build_rows():
    history = rows(HISTORY / 'current.csv')
    planned = {x['编号']: x for x in rows(HISTORY / 'next.csv')}
    ids = {r['编号'] for r in history}
    require(len(history) == len(ids) == 43 and DEVELOPMENT.keys() <= ids and ACTIONS.keys() <= ids,
            '原始条目有缺失或重复')
    require(Counter(r['当前状态'] for r in history) == Counter(
            {'专项通过': 18, '部分验证': 13, '待实测': 1, '发布阻断': 3, '后续': 4, '待定': 4}), '基线变更')
    probes = observed_runs()
    candidate, manifest, checks = '', '', {}
    source = HERE / 'frozen-results.json'
    if source.is_file():
        candidate, manifest, checks = check_frozen(data(source), ids)
        development_files = {(HERE / p).resolve() for _, p in probes.values()}
        for key, entries in checks.items():
            require(not any((HERE / p).resolve() in development_files for _, _, paths in entries for p in paths),
                    key + ' 开发对照不得作为同版记录，请单独保留复跑证据')
    current, tasks, links = [], [], {}
    for old in history:
        key = old['编号']
        prior = old['当前状态']
        raw = checks.get(key, [])
        measured = verdict(raw)
        state = row_state(key, prior, raw)
        proof = ' '.join(dict.fromkeys(c[1] for c in raw))
        development, evidence = DEVELOPMENT.get(key, ('', ''))
        action = '本期' if prior not in DEFER else prior
        refs = list(dict.fromkeys(name for check in raw for name in check[2]))
        task, exit_text = action_for(old, planned.get(key, {}), state, refs)
        lab = [probes[item] for item in evidence.split()]
        prior_file = reference(Path(os.path.relpath((HISTORY / old['证据']).resolve(), HERE)).as_posix())
        paths = list(dict.fromkeys(refs + [p for _, p in lab] + [prior_file]))
        digest_label = f'../{HISTORY.name}/board.html#{key}'
        links[key] = [('同版证据 ' + str(n + 1), path) for n, path in enumerate(refs)] + lab + [
            ('R3 原始证据', prior_file), ('R3 记录', digest_label)]
        note = proof or '尚未关联本轮候选的专项结果。'
        if key in RELEASE:
            note += ' 签名版交付条件未全部满足，继续阻断发布。'
        if prior in DEFER:
            note += ' 单列跟踪，不计入本期。'
        source_kind = '同版记录' if refs else '开发实测' if lab else 'R3 基线'
        record = dict(old)
        record.update({'当前状态': state, '本轮证据': note, '下一步': task, '证据': paths[0], '原状态': prior,
                       '状态变化': ('同版未关联' if not raw else ('同版通过' if state == '专项通过' else '已关联')),
                       '补充证据': '|'.join(paths[1:]), '原证据': prior_file, '上轮记录': old['本轮证据'],
                       '验收范围': action, '开发实测': development, '同版结论': measured, '同版证据': '|'.join(refs),
                       '开发证据': '|'.join(p for _, p in lab), '退出依据': exit_text, '候选': candidate if raw else '',
                       '首条证据来源': source_kind})
        current.append(record)
        if action == '本期' and state != '专项通过':
            assignment = ('修复失败' if measured == '复验失败' else '发布阻断' if key in RELEASE else
                          '实机与服务' if key in ('KEY-01', 'E2E-02', 'E2E-03') else
                          '补齐专项' if measured in ('部分验证', '暂不可测') or prior != '专项通过' else '复跑原专项')
            tasks.append({'批次': assignment, '工作方向': planned.get(key, {}).get('工作方向', old['分组']),
                          '编号': key, '优先级': old['优先级'], '当前状态': state, '建议负责方向': old['建议负责方向'],
                          '目标': old['目标'], '执行内容': task, '退出依据': exit_text, '原验收条件': old['原验收条件'],
                          '当前证据': paths[0], '验收看板': 'board.html#' + key, '本轮结论': note,
                          '开发实测': development, '首条证据来源': source_kind})
    tasks.sort(key=lambda r: (r['批次'] != '修复失败', PRIORITY.index(r['优先级']),
                              r['批次'] not in ('发布阻断','补齐专项')))
    require(len(tasks) + sum(x['当前状态'] == '专项通过' for x in current) == 35, '本期计数异常')
    save_csv('current.csv', current)
    save_csv('next.csv', tasks)
    sources = {p.split('#')[0] for pairs in links.values() for _, p in pairs}
    sources.update(record['原证据'] for record in current)
    sources.update({f'../{HISTORY.name}/current.csv', f'../{HISTORY.name}/next.csv',
                    '../../GOLDEN-USER-TASKS/manifest.json'})
    if manifest:
        sources.update([manifest, source.name])
    report = {'candidate': candidate, 'manifest': manifest, 'inScope': 35, 'tasks': len(tasks),
              'counts': dict(Counter(r['当前状态'] for r in current)),
              'inScopeEvidence': dict(Counter(r['首条证据来源'] for r in current if r['验收范围'] == '本期')),
              'development': [r['编号'] for r in current if r['开发实测']],
              'linked': [r['编号'] for r in current if r['同版证据']],
              'sha256': {name: digest(HERE / reference(name)) for name in sorted(sources)}}
    (HERE / 'board-sources.json').write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n', encoding='utf8')
    return current, tasks, links, report
