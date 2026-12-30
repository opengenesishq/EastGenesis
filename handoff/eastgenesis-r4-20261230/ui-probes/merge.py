"""Assemble R4 UI evidence without starting a browser or the app.

The default is preview only. Pass --frozen-manifest and --candidate to issue
four board checks. Supply both original npm lanes for the QA-01 supplement.
"""
import argparse
import csv
import hashlib
import io
import json
from pathlib import Path
import subprocess
import sys

from subcommands import digest, ensure, inspect_pair, obj

HERE = Path(__file__).resolve().parent
BOARD = HERE.parent
ARCHIVE = BOARD.parent / 'agent-core-repair-20261228'
sys.path.insert(0, str(BOARD))
from board_data import check_frozen, safe_text
from matrix import verify_files

IDS = ('MODE-01', 'UI-01', 'UI-02', 'UI-03')
PRECHECK = '6c23889bcce2480e5526fe02c7b67f48adcc09ff2cafbd4c77b3ec8d3bed6a54'


def relative(file):
    return file.resolve().relative_to(BOARD).as_posix()


def write_once(file, content):
    """Idempotent rechecks may reread an artifact, never silently replace it."""
    if file.exists():
        ensure(file.read_bytes() == content, 'existing evidence changed: ' + file.name)
    else:
        with file.open('xb') as stream:
            stream.write(content)


def json_bytes(data):
    return (json.dumps(data, ensure_ascii=False, indent=2) + '\n').encode('utf-8')


def manifest_info(folder):
    source = folder / 'manifest.json'
    m = obj(source)
    info = {'sha256': digest(source)}
    for group, label in [('files', 'inputGroupDigest'), ('outputs', 'outputGroupDigest'), ('support', 'supportDigest')]:
        files = m[group]
        ensure(files and all(not Path(f).is_absolute() and '..' not in Path(f).parts
                             and ':' not in f for f in files), 'invalid path in candidate')
        raw = json.dumps(files, ensure_ascii=False, separators=(',', ':')).encode('utf-8')
        ensure(hashlib.sha256(raw).hexdigest() == m[label], 'invalid manifest ' + label)
        info[label], info[group] = m[label], len(files)
    verify_files(folder, m)
    return info


def inspect_ui(build, folder):
    info = manifest_info(build)
    report, runs = obj(folder / 'summary.json'), obj(folder / 'runs.json')
    ensure(report['candidate'] == info == runs['hashes']['manifest'], 'different UI build')
    ensure(report['synthetic'] is True and report['complete'] is True and runs['complete'] is True,
           'UI run incomplete')
    ensure(len(runs['steps']) == 8 and all(type(v['exit']) is int and v['exit'] == 0
           and v['signal'] is None for v in runs['steps'].values()), 'UI exit records incomplete')
    ensure(report['verifier'] == runs['hashes']['verifier'] == digest(HERE / 'verify.cjs')
           and runs['hashes']['runner'] == digest(HERE / 'run.cjs'), 'UI runner or verifier changed')
    originals = {k[8:]: h for k, h in runs['hashes'].items() if k.startswith('archive/')}
    ensure(len(originals) == 10 and all((ARCHIVE / f).resolve().is_relative_to(ARCHIVE)
           and digest(ARCHIVE / f) == h for f, h in originals.items()), 'original UI fixtures changed')
    ensure(len(runs['adapted']) == 8, 'UI adapter list changed')
    ensure(tuple(r['id'] for r in report['rows']) == IDS and
           all(r['passed'] is True for r in report['rows']), 'UI results incomplete')
    # verify.cjs re-checks raw result bodies, screenshots, input digests and statuses.
    # The existing summary is mandatory; no replay or application launch is involved.
    subprocess.run(['node', str(HERE / 'verify.cjs'), str(build), str(folder)],
                   check=True, stdout=subprocess.DEVNULL, timeout=180)
    ensure(report == obj(folder / 'summary.json'), 'UI summary changed while verifying')
    return info, report


def describe(row):
    m = row['metrics']
    if row['id'] == 'MODE-01':
        return (f"首页和独立窗各三档，点击与回车合计 {len(m['ids'])} 组。"
                f"界面 {m['ui']} 例、策略组合 {m['contracts']} 例、离线草稿 {m['drafts']} 例、"
                f"运行时 {m['runtime']} 例和本地计划 {m['localPlans']} 例通过。")
    if row['id'] == 'UI-01':
        a, b = m
        ensure({k: v for k, v in a.items() if k != 'css'} == {k: v for k, v in b.items() if k != 'css'},
               'source and built layout checks diverged')
        return (f"源码和构建样式各 {a['scenarios']} 个场景、{a['checks']} 项检查通过。"
                f"带附件追问初始可见 {a['initial']}/9，聚焦后 {a['focus']}/15，"
                f"阻止原因 {a['blocked']}/12，首条审批 {a['approval']}/12，停止可用 {a['stop']}/15。")
    if row['id'] == 'UI-02':
        return (f"360 像素中英文与两种密度共 {len(m)} 组，{sum(r['checks'] for r in m)} 项通过。"
                "鼠标与键盘均可选中五类，返回及重载保留草稿，全程未发送。")
    return (f"公开消息 {m[0]['checks']} 项、长消息 {m[1]['checks']} 项、超高消息 {m[2]['checks']} 项通过。"
            "覆盖折叠命中、源码定位、复制、阅读位置、Esc 返回焦点与私有内容隔离。")


def assemble_ui(folder, report, identity, candidate=None):
    summary = folder / 'summary.json'
    preview = candidate is None
    doc = dict(preview=preview, synthetic=True, manifestSha256=identity, summarySha256=digest(summary),
               scope='仅隔离构建的自动化专项。未接真实模型、安装程序、实体触控或真人验收。',
               reportCount=sum(len(r['names']) for r in report['rows']),
               images=sum(f.endswith('.png') for f in report['evidence']),
               evidenceFiles=len(report['evidence']), checks=[])
    evidence = [dict(id=r['id'], summary=safe_text(describe(r)),
                     evidence=[relative(folder / f) for f in [*r['names'], summary.name]])
                for r in report['rows']]
    if preview:
        doc.update(previewRows=evidence, reason='开发对照只核验界面数据，未纳入冻结候选验收。')
        return doc
    ensure(identity != PRECHECK, 'A02 is a UI preview only')
    doc.update(candidate=safe_text(candidate), manifest=relative(folder / 'manifest.json'),
               checks=[dict(r, status='passed') for r in evidence])
    check_frozen(doc, set(IDS))
    return doc


def regression(identity, full, core):
    results, lanes = inspect_pair(full, core, identity)
    groups = [row for rows, _, _ in results for row in rows]
    parts = [part for _, leaves, _ in results for part in leaves]
    ensure(len(groups) == 88 and len({r['命令'] for r in groups}) == 87, 'direct group mismatch')
    payload = io.StringIO(newline='')
    writer = csv.DictWriter(payload, fieldnames=list(groups[0]))
    writer.writeheader()
    writer.writerows(groups)
    content = payload.getvalue().encode('utf-8-sig')
    record = dict(manifestSha256=identity, csvSha256=hashlib.sha256(content).hexdigest(),
                  lanes=lanes, groups=len(groups), distinctGroups=len({r['命令'] for r in groups}),
                  expanded=len(parts), distinctExpanded=len(set(parts)), passed=True,
                  scope='父入口按顺序串联，逐条核对 npm 启动和命令正文。底层命令没有独立退出记录。'
                        '尚未逐条映射旧版用例及失败反例，QA-01 仍为部分验证。')
    return content, record


def combine(folder, doc, full, core):
    ensure(doc.get('preview') is False and doc['manifestSha256'] == digest(folder / 'manifest.json'),
           'regression needs verified candidate UI evidence')
    content, record = regression(doc['manifestSha256'], full, core)
    table, detail = folder / 'subcommands.csv', folder / 'regression.json'
    write_once(table, content)
    write_once(detail, json_bytes(record))
    qa = dict(id='QA-01', status='partial', evidence=[relative(table), relative(detail)],
              summary='默认 67 组、核心 21 组原入口均返回 0。共核对 88 行，含父入口及嵌套命令共 93 次启动。'
                      '尚需逐条映射旧版原子用例和修复前失败记录。')
    partial = dict(doc, checks=doc['checks'] + [qa], regressionSha256=digest(detail))
    check_frozen(partial, set(IDS) | {'QA-01'})
    return partial


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--ui-build', type=Path, required=True, help='isolated UI build')
    parser.add_argument('--ui', type=Path, required=True, help='UI result folder inside ui-probes')
    parser.add_argument('--candidate')
    parser.add_argument('--frozen-manifest', type=Path)
    parser.add_argument('--full', type=Path)
    parser.add_argument('--core', type=Path)
    args = parser.parse_args()
    if bool(args.full) != bool(args.core):
        parser.error('the two original regression lanes must be provided together')
    if bool(args.candidate) != bool(args.frozen_manifest) or (args.full and not args.candidate):
        parser.error('a formal merge needs --candidate and --frozen-manifest')
    build, folder = args.ui_build.resolve(), args.ui.resolve()
    ensure(folder.is_relative_to(HERE) and folder != HERE, 'expected a fresh UI results subdirectory')
    info, report = inspect_ui(build, folder)
    identity = info['sha256']
    if args.candidate:
        ensure(identity != PRECHECK and digest(args.frozen_manifest) == identity,
               'expected independent frozen manifest, A02 is preview only')
        write_once(folder / 'manifest.json', (build / 'manifest.json').read_bytes())
    doc = assemble_ui(folder, report, identity, args.candidate)
    write_once(folder / 'ui-only.json', json_bytes(doc))
    if args.full:
        doc = combine(folder, doc, args.full, args.core)
        write_once(folder / 'partial.json', json_bytes(doc))
    print(json.dumps(dict(preview=doc['preview'], manifestSha256=identity,
                          reports=doc['reportCount'], images=doc['images'], evidenceFiles=doc['evidenceFiles'],
                          statuses={r['id']: r['status'] for r in doc['checks']},
                          groups=88 if args.full else 0), ensure_ascii=False))


if __name__ == '__main__':
    main()
