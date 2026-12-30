"""Verify the 150 mapped items offline and include the earlier Phase 2 controls."""
import argparse
import csv
import io
from pathlib import Path
import verify as v
from board_data import check_frozen, rows, digest, data, safe_text
from subcommands import ensure

HERE = v.HERE
BOARD = HERE.parents[1]


def control_index():
    early = v.p2/'results.json'
    historic = v.repo/'test-results/desktop-repair-20261228/checks/history/prior.json'
    groups = data(early)['groups']
    return {i:(early,v.index(groups[key])) for i,key in enumerate(('startup','replay','history'))} | {
        6:(historic,v.index(data(historic)['checks']))
    }


def verify_rows(folder, runs, first):
    ensure(first['runsSha256']==digest(folder/'runs.json') and
           first['csvSha256']==digest(folder/'assertions.csv') and
           runs['runnerSha256']==digest(HERE/'verify.py') and
           runs['inputs']==v.file_digest(v.sources), 'inputs or receipts changed')
    ensure(first['manifestSha256']==runs['manifestSha256'] and first['candidate']==folder.name,
           'mismatched candidate')
    baseline = control_index()
    stream = HERE/'r401/runs.json'
    if folder.name != 'r401':
        ensure(first['preRepairStreamSha256']==digest(stream), 'old stream controls changed')
        baseline[7]=(stream,v.index(data(stream)['jobs']['store-stream']['report']['checks']))
    archived = rows(folder/'assertions.csv')
    problems, checked, failing, samples, recovered = [],set(),set(),[],set()
    for entry, (i,key,source,cmd,old,now) in zip(archived,v.series(runs['jobs']),strict=True):
        ref = (cmd,key)
        ensure(entry['组别']==v.names[i] and entry['原编号']==key and entry['现版入口']==cmd and
               entry['期望']==v.canon(now['expected']) and entry['实测']==v.canon(now['actual']) and
               entry['现版结果']==('通过' if v.verified(now) else '不符') and
               entry['执行复用']==('是' if ref in checked else '否'), 'CSV row mismatch '+key)
        source = 'test-results/'+source
        if i in baseline:
            path, earlier = baseline[i]
            ensure(key in earlier and v.canon(earlier[key]['expected'])==entry['期望'], 'earlier fixture changed '+key)
            if not v.verified(earlier[key]) or v.verified(old):
                old = earlier[key]
                source = path.relative_to(v.repo).as_posix()
        if not v.verified(old):
            failing.add(ref)
            if v.verified(now):
                recovered.add(ref)
        if not v.verified(now):
            problems.append(key)
        checked.add(ref)
        samples.append(dict(entry, 对照来源=source, 对照结果='符合' if v.verified(old) else '不符',
                            旧版记录='未见失败反例' if v.verified(old) else v.canon(old['actual'])))
    ensure(len(samples)==150 and len(checked)==124 and first['mismatches']==problems and
           first['compatible']==150-len(problems), 'inconsistent aggregate')
    stream_passed = sum(row['组别']=='流式' and row['现版结果']=='通过' for row in samples)
    receipt = dict(candidate=folder.name, manifestSha256=first['manifestSha256'],
                   rows=len(samples), compatible=len(samples)-len(problems), reused=len(samples)-len(checked),
                   distinctCommandChecks=len(checked), earlierFailures=len(failing),
                   nowMatching=len(recovered), withoutFailure=len(checked)-len(failing),
                   streamPassed=stream_passed, mismatches=problems,
                   archivalCommandErrors=first['incompatibleArchivalCommands'],
                   additionalControls=v.file_digest(dict.fromkeys(path for path,_ in baseline.values())),
                   summarySha256=digest(folder/'summary.json'), runsSha256=digest(folder/'runs.json'),
                   scope='同名断言逐个核对原期望、原实际结果和当前实际结果。补入更早的独立记录。'
                         '每个命令和编号组合只计算一次。缺少逐条失败记录时，不据历史通过率反推。')
    return samples,receipt


def merged(folder, record):
    ui = HERE.parent/folder.name
    document = data(ui/'partial.json')
    ensure(document['candidate']==folder.name and not document['preview'] and
           document['manifestSha256']==record['manifestSha256']==digest(ui/'manifest.json') and
           document['regressionSha256']==digest(ui/'regression.json') and
           data(ui/'regression.json')['csvSha256']==digest(ui/'subcommands.csv'), 'UI or regression build differs')
    rows = document['checks']
    ensure([row['id'] for row in rows]==['MODE-01','UI-01','UI-02','UI-03','QA-01'], 'unexpected board group')
    check = rows[-1]
    check['status'] = 'failed' if record['mismatches'] else 'partial'
    check['summary'] = safe_text(
        f"默认和核心共 88 组通过。历史断言 {record['compatible']}/150 行符合，流式 {record['streamPassed']}/43。"
        f"去掉复用后共 124 项，其中 {record['nowMatching']} 项有旧版失败和本版通过对照。"
        f"另有 {record['withoutFailure']} 项缺少具名失败反例。"
        f"原归档程序中有 {len(record['archivalCommandErrors'])} 个因接口改变中断，适配结果单列。")
    check['evidence'] = [(folder/name).relative_to(BOARD).as_posix()
                         for name in ('comparison.csv','comparison.json','runs.json')] + check['evidence']
    replay = ui/'core-replay.json'
    if replay.is_file():
        source = data(replay)
        first, last = source['initial'], source['retry']
        indexed = data(ui/'regression.json')['lanes']['core']
        ensure(source['candidate'] == first['tag'] == folder.name and first['tag'] != last['tag']
               and source['manifestSha256'] == document['manifestSha256']
               and source['runnerSha256'] == digest(ui.parent/'core_replay.py')
               and first['command'] == last['command'] == 'npm run test:agent-core:required'
               and first['launcherSha256'] == last['launcherSha256']
               and first['code'] is None and first['signal'] == 'SIGTERM' and first['ms'] >= 1_100_000
               and last['code'] == 0 and last['signal'] is None
               and all(last[k] == indexed[k] for k in ('checkedSha256','traceSha256','rawLogSha256'))
               and last['rawLogSha256'] == data(folder/'runs.json')['jobs']['sidebar']['rawLogSha256'],
               'core retry provenance changed')
        check['summary'] = '核心入口首轮超时，保留原记录。以下核心结果只计同一构建从头复跑。' + check['summary']
        check['evidence'].append(replay.relative_to(BOARD).as_posix())
    check_frozen(document,{row['id'] for row in rows})
    return document


def main(tag):
    folder = HERE/v.M.checked(tag)
    samples,record=verify_rows(folder,data(folder/'runs.json'),data(folder/'summary.json'))
    payload=io.StringIO(newline='')
    writer=csv.DictWriter(payload, fieldnames=list(samples[0]))
    writer.writeheader()
    writer.writerows(samples)
    v.write(folder/'comparison.csv',payload.getvalue().encode('utf-8-sig'))
    record['csvSha256']=digest(folder/'comparison.csv')
    v.write(folder/'comparison.json',record)
    output = merged(folder,record)
    v.write(folder/'board.json',output)
    print(output['checks'][-1]['summary'])
    print('board.json',digest(folder/'board.json'))


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('candidate')
    main(parser.parse_args().candidate)

