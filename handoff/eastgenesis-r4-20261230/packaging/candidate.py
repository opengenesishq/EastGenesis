"""Recheck a complete local package campaign and write a concise report and CSV."""
import argparse
import csv
import re
import shutil
import sys
from pathlib import Path

sys.dont_write_bytecode = True
from journeys import Rejected, check, digest, load
from measure import pinned, stats
from series import aggregate
from verify import HERE, MODE, SHA


def assess(args):
    frozen = args.frozen.resolve(strict=True)
    folders = [HERE / item for item in args.segments]
    summary = aggregate(folders, 12, args.installer_sha256)
    check(summary['passed'] == 25 and summary == load(HERE / (args.combined + '.json')), 'FUNCTIONAL_SUMMARY')
    args.segment = args.segments[0]
    args.manifest = frozen / 'manifest.json'
    identity, _ = pinned(args, frozen, frozen / 'dist/win-unpacked')
    timing = load(HERE / args.timing / 'report.json')
    check(timing['status'] == 'passed' and timing['stage'] == 'complete' and timing['unchanged'] is True and
          timing['passed'] == 12 and timing['taskWindows'] == 8, 'TIMING_INCOMPLETE')
    check(all(timing[name] == val for name, val in identity.items()), 'TIMING_BUILD')
    check(stats(timing['samples']) == timing['metrics'], 'TIMING_METRICS')
    build = frozen / 'package-result.json'
    record = load(build)
    check(record['status'] == 'passed' and record['mode'] == MODE and record['launched'] is False and
          record['logAudit']['sensitiveMatches'] == 0 and
          record['scriptSHA256'] == digest(HERE / 'package-only.py') and
          all(record[k] == summary[k] for k in ('source', 'output', 'version', 'artifacts', 'manifestSHA256',
                                                 'installer')), 'PACKAGE_IDENTITY')
    scripts = ('verify.py', 'verify-asar.cjs', 'journeys.py', 'local-launch.cjs')
    check(any({name: digest(root / name) for name in scripts} == summary['scriptSHA256']
              for root in (HERE, HERE / 'audit-v1')), 'FUNCTIONAL_SCRIPTS')
    rows = []
    for folder in folders:
        data = load(folder / 'summary.json')
        check(data['packageResultSHA256'] == digest(build), 'SEGMENT_BUILD')
        rows.extend(data['runs'])
    docs = [r['officeArtifact'] for r in rows if r['kind'] == 'task-loopback']
    check(len(docs) == 12 and all(d['zipVerified'] is True and d['bytes'] > 0 and SHA.fullmatch(d['sha256'])
                                  for d in docs), 'OFFICE_RESULTS')
    check(all(r['checksPassed'] >= {'task-loopback': 5, 'failover-loopback': 6, 'ui-click': 8}[r['kind']]
              for r in rows), 'FEW_ASSERTIONS')
    static = load(folders[0] / 'verification.json')
    check(len(static['pe']) == 3 and all(item['signature'] == 'NotSigned' and not item['signer'] and
          not item['timestamp'] for item in static['pe']), 'SIGNING_STATE')
    earlier = []
    for name in args.earlier:
        folder = HERE / name
        detail = load(folder / 'summary.json')
        check(detail['status'] == 'failed' and detail['reason'] == 'PACKAGED_UI_FAILED' and
              detail['unchanged'] is True and len(detail['runs']) == 25 and
              all(detail[k] == summary[k] for k in ('source', 'output', 'version', 'installer',
                                                   'manifestSHA256', 'payloadGroupDigest', 'scriptSHA256')),
              'EARLIER_CAMPAIGN_MISMATCH')
        expected = {(1, 'ui-click')} | {(i, k) for k in ('task-loopback', 'failover-loopback') for i in range(1, 13)}
        for row in detail['runs']:
            key = row['round'], row['kind']
            check(key in expected and row == load(folder / (str(key[0]) + '-' + key[1] + '.json')), 'EARLIER_RECORD')
            expected.remove(key)
        errors = [row for row in detail['runs'] if row['status'] == 'failed']
        check(len(errors) == 25 - detail['passed'] and all(row.get('exit') == 1 and
              row.get('failureCategory') == 'EBUSY' and row.get('reportedCheckFailure') is False and
              row['completedBeforeError'] == {'task-loopback': 5, 'failover-loopback': 6}[row['kind']]
              for row in errors), 'EARLIER_ERROR_UNCLASSIFIED')
        earlier.append(f"[同版先前记录]({name}/summary.json)以 {detail['workers']} 个进程并发，"
                       f"通过 {detail['passed']}/25。{len(errors)} 次在所列界面检查完成后因文件占用 EBUSY 退出 1。"
                       "记录未能识别实际持锁进程。该组单独保留，后续全组重测不能证明并发下的问题已经解决。")
    workers = sorted({load(folder / 'summary.json')['workers'] for folder in folders})
    strategy = '串行' if workers == [1] else '并发'
    cleanup = summary.get('profileCleanup')
    if cleanup:
        earlier.append(f"两类回环测试的 {cleanup['removed']} 个临时档案均已移除，"
                       f"其中 {cleanup['neededRetry']} 次需要重试，最多执行 {cleanup['maxAttempts']} 次移除。")
    return summary, timing, build, rows, strategy, '\n\n'.join(earlier)


def export(args, summary, timing, build, rows, strategy, extra):
    csvfile = HERE / (args.name + '-launch.csv')
    report = HERE / (args.name + '-report.md')
    copied = HERE / (args.name + '-package-result.json')
    check(not any(file.exists() for file in (csvfile, report, copied)), 'NAME_IN_USE')
    shutil.copyfile(build, copied)
    check(digest(copied) == digest(build), 'BUILD_COPY')
    with csvfile.open('x', newline='', encoding='utf-8-sig') as file:
        wr = csv.writer(file)
        wr.writerow(['初始配置', '模拟倍率', '首启就绪毫秒', '设置毫秒', '主进程常驻MiB', '主窗横溢px',
                     '独立窗毫秒', '独立窗横溢px', '退出毫秒', '退出码', '同路径进程数', '同路径私有内存合计MiB'])
        for s in timing['samples']:
            wr.writerow([s['mode'], s['scale'], s['firstRunReadyMs'], s['settingsMs'], s['mainRssMiB'],
                         s['layout']['overflow'], s.get('windowMs', ''), s.get('independent', {}).get('overflow', ''),
                         s['exitMs'], s['code'], s['sameExeProcesses'], s['sameExePrivateMiB']])
    setup = summary['artifacts']['dist/EastGenesis Setup ' + summary['version'] + '.exe']
    labels = [('firstRunReadyMs', '首启引导可见，毫秒'), ('settingsMs', '设置页可见，毫秒'),
              ('windowMs', '独立任务窗输入框可见，毫秒'), ('exitMs', '退出，毫秒'),
              ('mainRssMiB', '主进程工作集，MiB'), ('sameExeProcesses', '同一路径的进程数'),
              ('sameExePrivateMiB', '同一路径的进程私有内存合计，MiB')]
    table = []
    for name, label in labels:
        metric = timing['metrics'][name]
        table.append('| ' + label + ' | ' + ' | '.join(str(metric[k]) for k in ('count', 'min', 'median', 'max')) + ' |')
    segments = '、'.join(f'[{name}]({name}/summary.json)' for name in args.segments)
    language_count = len(summary['locales'])
    requests_blocked = sum(r['logAudit']['networkBlockMessages'] for r in rows)
    text = f"""# EastGenesis {summary['version']} Windows x64 本地候选复验

**本地未签名副本通过本组检查，发布仍受阻。** 安装器只做静态提取，未执行。下方功能验收组与计时组分别启动 25 次与 12 次。所有档案均为临时创建。

## 候选身份

- 安装器共 {setup['size']:,} 字节，SHA-256 为 `{summary['installer']}`。
- 冻结输入共 {summary['inputs']:,} 个，组摘要为 `{summary['source']}`。
- 编译输出共 {summary['outputs']} 个，组摘要为 `{summary['output']}`。
- [构建记录]({copied.name})与[载荷清单]({args.segments[0]}/verification.json)核对一致。安装器内 {summary['fileCount']} 个文件与原解包目录逐项匹配，ASAR 内编译输出全部一致，语言资源 {language_count} 个。安装器和应用均无签名、无时间戳。

## 功能复验

本轮{strategy}执行，[合计 25/25]({args.combined}.json)，包括 1 次欢迎页点击、12 次本机合成服务首问和 12 次主备切换。每次首问均核对 Word 文件摘要、ZIP 完整性与必要结构。主备场景逐轮核对主路和备路的模型列表与对话请求。分段明细见{segments}。

{extra}

功能日志中检测到的敏感格式及语言资源警告均为 0，记录网络拦截相关消息 {requests_blocked} 条。仅检查指定输出，不代表全机网络审计或零泄露保证。

## 启动与任务窗

[逐次数据]({csvfile.name})与[原始测量记录]({args.timing}/report.json)共 12 个新档案。所有首启均先进入空档案，再分别验证离线计划、厂商内自动、跨厂商自动。每组各测 Chromium DPR 1、1.25、1.5 和 2。12 个主窗和 8 个独立任务窗均未发现根文档横向溢出，独立窗均对应目标任务，主进程退出码均为 0。

| 观察项 | 样本数 | 最小 | 中位 | 最大 |
| --- | ---: | ---: | ---: | ---: |
""" + '\n'.join(table) + """

启动按顺序执行，禁用 GPU，保留系统缓存，未控制整机背景负载。首启从创建进程前计到自动化观察到引导可见。模拟倍率与 Windows 系统显示缩放分开看待。内存于关闭主窗前采样一次，主进程工作集与私有内存不能相加，不覆盖不同程序路径的子进程或峰值。每个组合只有一次数据。

仍需在明确授权的签名候选上验证装后身份、安装与升级、中断恢复、回滚和卸载。固定硬件与数据集的冷启动、长会话、大工程、切换性能、完整进程树内存和真实模型服务也需另测。
"""
    with report.open('x', encoding='utf8') as file:
        file.write(text)
    with csvfile.open(encoding='utf-8-sig') as file:
        exported = list(csv.reader(file))
    check(len(exported) == 13 and all(len(row) == 12 for row in exported), 'CSV_CHECK')
    check(all((HERE / link).is_file() for link in re.findall(r'\]\(([^)]+)\)', text)), 'REPORT_LINK')
    print('verified', args.name, 'functional', summary['passed'], 'timed', timing['passed'],
          'task windows', timing['taskWindows'])


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--frozen', type=Path, required=True)
    parser.add_argument('--earlier', action='append', default=[])
    for option in ('installer-sha256', 'name', 'combined', 'timing'):
        parser.add_argument('--' + option, required=True)
    parser.add_argument('segments', nargs='+')
    inputs = parser.parse_args()
    if not all(re.fullmatch('[a-z0-9][a-z0-9-]{0,63}', s) for s in (
            inputs.name, inputs.combined, inputs.timing, *inputs.segments, *inputs.earlier)):
        parser.error('Use local names only.')
    try:
        export(inputs, *assess(inputs))
    except Rejected as exc:
        print('report blocked', str(exc))
        sys.exit(1)
    except Exception as exc:
        print('report blocked', type(exc).__name__)
        sys.exit(1)
