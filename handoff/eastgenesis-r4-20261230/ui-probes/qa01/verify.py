"""Regenerate QA-01's historical assertion map from an immutable, isolated R4 build.

Run the original npm core lane first for its hidden Sidebar receipt. No app
launch, network access or real approvals are required by this extra lane.
"""
import argparse
from concurrent.futures import ThreadPoolExecutor
import csv
import hashlib
import io
import json
from pathlib import Path
import re
import shutil
import subprocess
import sys

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE.parent), str(HERE.parents[1])]
import matrix as M
from subcommands import ensure, inspect_lane

repo = M.REPO
p2 = repo / 'test-results/phase2-review-20261224'
old = repo / 'test-results/phase3-independent-20261224'
p3 = old / 'repro/project'
w3 = repo / 'test-results/desktop-repair-20261228-wave3/checks'
initial = repo / 'test-results/desktop-repair-20261228/initial/history.json'
inputs = [p2/'review.cjs', p3/'store-races.cjs', p3/'pending.cjs', p3/'registry.cjs',
          w3/'stream/store-stream.cjs', *(w3/'history'/f for f in (
              'store-races-adapted.cjs', 'sidebar-races.cjs', 'fixture.tsx', 'store.ts'))]
sources = [*inputs, initial, w3/'stream/second.json', w3/'history/current.json',
           *(old/(stem+'.json') for stem in ('registry','store-races','pending','review'))]
raw = {
    'review': 'RunFileReads is not a constructor',
    'pending': 'RunFileReads is not a constructor',
    'store-races': 'Check the openHistoryEntry source anchor',
}
jobs = [*raw, 'registry', 'review-selected', 'pending-current', 'store-races-adapted', 'store-stream']
names = ['启动', '恢复', '历史', '注册表', '状态与侧栏', '并行待办', '渲染层', '流式']


def adapt(file, before, after):
    text = file.read_text('utf8')
    ensure(text.count(before) == 1, 'adapter anchor changed ' + file.name)
    return text.replace(before, after)


def install(folder):
    folder.mkdir()
    for file in inputs:
        shutil.copyfile(file, folder/file.name)
        ensure(M.digest(file) == M.digest(folder/file.name), 'fixture changed')
    # Keep each selected historical assertion and its expected values. Run
    # the real mounted Sidebar separately via the core suite's receipt.
    review=adapt(p2/'review.cjs',"{replay:replayPaths,denials:checkDenials,keys:keyRouting,views:providerViews,history:sidebar}","{replay:replayPaths}")
    pending=adapt(p3/'pending.cjs',"    'node:crypto':local('node:crypto'),","""    ...loadNativeDependencies(),
    'node:crypto':local('node:crypto'),""")
    pending+="""
function loadNativeDependencies() {
  const names = ['agent/read-context', 'agent/decision-excerpts', 'agent/source-citations',
    'agent/text-layout', 'agent/file-turn-receipt', 'agent/file-continuation', 'desktop-assist/runtime',
    'permission/limited-file-execution-policy']
  const result = { 'node:path': local('node:path') }
  for (const key of names) {
    const compiled = buildSync({entryPoints: ['src/main/' + key + '.ts'], platform:'node',
      target:'node22', format:'cjs', bundle:true, write:false, packages:'external',
      loader: {'.png':'empty'} }).outputFiles[0].text
    const mod = {exports:{}}
    new Function('require', 'module', 'exports', '__filename', '__dirname', compiled)(
      local,mod,mod.exports,__filename,__dirname)
    result['./'+key] = mod.exports
  }
  return result
}
"""
    for name, content in [('review-selected', review), ('pending-current', pending)]:
        (folder/(name+'.cjs')).write_text(content, encoding='utf8', newline='')


def command(name):
    return ['node', 'legacy/'+name+'.cjs'] + (['stream.json'] if name == 'store-stream' else [])


def execute(name, folder):
    argv = command(name)
    run = subprocess.run(argv, cwd=folder, env=M.process_env(folder,host_paths=name=='store-races-adapted'),
                         capture_output=True, timeout=120)
    result = dict(command=' '.join(argv), code=run.returncode, stdoutSha256=hashlib.sha256(run.stdout).hexdigest(),
                  stderrSha256=hashlib.sha256(run.stderr).hexdigest())
    if name in raw and run.returncode == 2:
        ensure(raw[name] in run.stderr.decode('utf8',errors='replace'), 'unexpected baseline error ' + name)
        result.update(status='incompatible', reason=raw[name])
        return result
    ensure(run.returncode in (0,1), 'probe did not return results ' + name)
    ensure(not run.stderr.strip(), 'unexpected diagnostic ' + name)
    report = M.load(folder/'legacy/stream.json') if name=='store-stream' else json.loads(run.stdout)
    if name == 'store-stream':
        ensure(not report['attempts'] and not report['errors'] and
               report['sha256']['store-stream.cjs'] == M.digest(folder/'legacy/store-stream.cjs'),
               'stream control changed')
    seq = sum(report['groups'].values(),[]) if 'groups' in report else report['checks']
    ensure(bool(seq) and all(verified(item) for item in seq) == (run.returncode == 0), 'probe status ' + name)
    result.update(status='passed' if run.returncode==0 else 'failed', report=report)
    return result


def canon(item):
    return json.dumps(item,ensure_ascii=False,separators=(',',':'),sort_keys=True)


def verified(row):
    passed = row['matched'] if 'matched' in row else row['pass']
    ensure(type(passed) is bool and passed == (canon(row['actual']) == canon(row['expected'])),
           'status disagrees with actual ' + row['id'])
    return passed


def index(items):
    result = {r['id']: r for r in items}
    ensure(len(result) == len(items), 'repeated assertion in group')
    return result


def file_digest(files):
    return {str(f.relative_to(repo).as_posix()):M.digest(f) for f in files}


def write(file, data):
    if not isinstance(data,bytes):
        data = (json.dumps(data,ensure_ascii=False,indent=2)+'\n').encode('utf8')
    ensure(not re.search(rb'(?i)([a-z]:[\\/]|https?://)',data), 'unexpected path or network address')
    if file.exists():
        ensure(file.read_bytes()==data,'refusing to replace '+file.name)
    else:
        with file.open('xb') as stream:
            stream.write(data)


def probe(tag, lane):
    folder = M.initialize(tag,lane,M.destination(tag,'build'))
    archive = file_digest(sources)
    install(folder/'legacy')
    fixtures = {f.name:M.digest(f) for f in (folder/'legacy').iterdir()}
    with ThreadPoolExecutor(max_workers=4) as pool:
        result = dict(zip(jobs,pool.map(lambda job:execute(job,folder), jobs)))
    ensure(archive == file_digest(sources) and all(M.digest(folder/'legacy'/f)==v for f,v in fixtures.items()),
           'fixtures modified')
    M.verify_files(folder,M.load(folder/'manifest.json'))
    write(folder/'qa-runs.json',dict(manifestSha256=M.digest(folder/'manifest.json'),runnerSha256=M.digest(Path(__file__)),
                                    inputs=archive,fixtures=fixtures,jobs=result))


def sidebar(tag, identity):
    folder = M.destination(tag,'core')
    ensure(M.digest(folder/'manifest.json')==identity, 'Sidebar core build differs')
    inspect_lane(folder, 'test:agent-core:required')
    file = folder/'test-results/sidebar-history/latest.json'
    report = M.load(file)
    names = [row['id'] for row in report['checks']]
    ensure(report['status']=='passed' and len(names)==11 and all(verified(r) for r in report['checks']),
           'hidden sidebar checks')
    record, = M.load(folder/'results-index.json')
    text = (folder/'logs'/(record['id']+'.txt')).read_text('utf-8-sig')
    ensure(all('PASS '+name in text for name in names), 'Sidebar command output incomplete')
    return dict(command='node scripts/sidebar-history-required.mjs', code=0,
                status='passed', report=report, reportSha256=M.digest(file), rawLogSha256=record['rawLogDigest'])

def series(archive):
    review = M.load(old/'review.json')['groups']
    before = [*(review[g] for g in ('startup','replay','history')), M.load(old/'registry.json')['checks'],
              M.load(old/'store-races.json')['checks'], M.load(old/'pending.json')['checks'],
              M.load(initial)['checks'], M.load(w3/'stream/second.json')['checks']]
    rendered = index(M.load(w3/'history/current.json')['checks'])
    ensure([len(c) for c in before]==[11,10,4,8,26,7,41,43] and
           all(r['expected']==rendered[r['id']]['expected'] for r in before[6]), 'historical checks changed')
    runner = ['review-selected','review-selected','sidebar','registry','store-races-adapted',
              'pending-current','store-races-adapted','store-stream']
    docs = ['phase3-independent-20261224/review.json']*3 + [
        'phase3-independent-20261224/'+f+'.json' for f in ('registry','store-races','pending')] + [
        'desktop-repair-20261228/initial/history.json','desktop-repair-20261228-wave3/checks/stream/second.json']
    for i,(items,job,doc) in enumerate(zip(before,runner,docs)):
        proc = archive[job]
        report = proc['report']
        rows = report['groups'][('startup','replay')[i]] if i<2 else report['checks']
        expected = index(items)
        current = index(rows)
        ensure(set(expected)<=set(current) and (i in (2,4) or len(current)==len(expected)),
               'historical group changed '+job)
        for key, previous in expected.items():
            row = current[key]
            ensure(canon(previous['expected'])==canon(row['expected']), 'changed expected '+key)
            yield i, key, doc, proc['command'], previous, row


def collect(tag, lane):
    folder = M.destination(tag,lane)
    identity = M.digest(M.destination(tag,'build')/'manifest.json')
    runs = M.load(folder/'qa-runs.json')
    ensure(runs['manifestSha256']==identity==M.digest(folder/'manifest.json') and
           runs['runnerSha256']==M.digest(Path(__file__)) and runs['inputs']==file_digest(sources),
           'candidate or runner changed')
    M.verify_files(folder,M.load(folder/'manifest.json'))
    ensure(all(M.digest(folder/'legacy'/f)==v for f,v in runs['fixtures'].items()), 'fixture mismatch')
    runs['jobs']['sidebar'] = sidebar(tag,identity)
    # Keep the separate pre-repair failing R401 stream run for later candidates.
    compare = HERE/'r401'/'runs.json'
    control = {}
    if tag!='r401' and compare.is_file():
        source = M.load(compare)
        ensure(source['manifestSha256']!=identity and
               source['fixtures']['store-stream.cjs']==runs['fixtures']['store-stream.cjs'], 'stream baseline differs')
        control = index(source['jobs']['store-stream']['report']['checks'])
    rows, checked, oldfails, missed = [],set(),set(),[]
    for i,key,doc,cmd,oldrow,row in series(runs['jobs']):
        ref = (cmd,key)
        historical = oldrow
        if i==7 and control:
            historical = control[key]
            ensure(historical['expected']==oldrow['expected'], 'old stream expected changed')
            doc = 'eastgenesis-r4-20261230/ui-probes/qa01/r401/runs.json'
        prior = verified(historical)
        current = verified(row)
        if not prior:
            oldfails.add(ref)
        if not current:
            missed.append(key)
        rows.append({
            '组别':names[i],'原编号':key,'对照来源':'test-results/'+doc,'对照结果':'符合' if prior else '不符',
            '旧版记录':'未见失败反例' if prior else canon(historical['actual']),
            '现版入口':cmd,'执行复用':'是' if ref in checked else '否','期望':canon(row['expected']),
            '实测':canon(row['actual']),'现版结果':'通过' if current else '不符',
            '差异':'' if current else ('检查点回执与实时输出交错' if key.startswith('checkpoint-')
                                     else '活动流或工具状态与旧断言不一致' if i==7 else '实际值与原期望不同')
        })
        checked.add(ref)
    ensure(len(rows)==150 and len(checked)==124, 'QA-01 cardinality changed')
    out = HERE/tag
    out.mkdir(exist_ok=True)
    write(out/'runs.json',runs)
    payload=io.StringIO(newline='')
    writer=csv.DictWriter(payload, fieldnames=list(rows[0]))
    writer.writeheader()
    writer.writerows(rows)
    write(out/'assertions.csv',payload.getvalue().encode('utf-8-sig'))
    summary=dict(candidate=tag, manifestSha256=identity, synthetic=True, releaseClaim=False,
                 rows=len(rows), sameExecutionRows=len(rows)-len(checked), distinctCommandChecks=len(checked),
                 originalMismatches=len(oldfails), withoutEarlierFailure=len(checked)-len(oldfails),
                 compatible=sum(row['现版结果']=='通过' for row in rows), mismatches=missed,
                 byGroup={name:dict(total=sum(r['组别']==name for r in rows),
                                   passed=sum(r['组别']==name and r['现版结果']=='通过' for r in rows))
                          for name in names},
                 incompatibleArchivalCommands=[name for name in raw if runs['jobs'][name]['status']=='incompatible'],
                 runsSha256=M.digest(out/'runs.json'),csvSha256=M.digest(out/'assertions.csv'),
                 scope='150 行按历史任务书列出。26 行由渲染层复用，单独执行的命令与编号组合共 124 项。'
                       '真实旧版失败记录按命令及编号去重。原件运行中断、适配运行与原期望逐条核对，均独立保存。'
                       '缺少失败反例的项目不推定为已验证修复。')
    if control:
        summary['preRepairStreamSha256']=M.digest(compare)
    write(out/'summary.json',summary)
    print(json.dumps(summary,ensure_ascii=False))
    return int(bool(missed))


if __name__=='__main__':
    cli=argparse.ArgumentParser(description=__doc__)
    cli.add_argument('candidate')
    cli.add_argument('--lane',default='qa01')
    cli.add_argument('--mode',choices=('both','run','index'),default='both')
    args=cli.parse_args()
    if args.mode!='index':
        probe(args.candidate,args.lane)
    if args.mode!='run':
        sys.exit(collect(args.candidate,args.lane))

