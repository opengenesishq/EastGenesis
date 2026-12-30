"""Collect two isolated IDEA-02 observations from one existing matrix build.

Run first with "run", then "index" once that build's UI manifest is archived.
Use "verify" to validate the archive without running the application again.
"""
import argparse
from concurrent.futures import ThreadPoolExecutor
import hashlib
from pathlib import Path
import re
import shutil
import subprocess
import sys

HERE = Path(__file__).resolve().parent
BOARD = HERE.parents[1]
sys.path.insert(0, str(BOARD))
import matrix as M
from board_data import HISTORY, check_frozen, require, rows
import probe

ENTRY = 'test:knowledge-evidence:required'
SCRIPT = 'scripts/knowledge-evidence-required.mjs'
EXTRA = [SCRIPT, 'scripts/fixtures/desktop-renderer.mjs',
         'src/main/project-workspace/connector-resource.ts',
         'src/main/project-workspace/project-connector-lifecycle.ts',
         'src/main/project-workspace/project-connector-cache.ts']
LABELS = {'north': ['Exact', 'Scattered'], 'south': ['Secondary'],
          'multi': ['Two passages', 'Two passages'], 'legacy': ['Secondary']}


def hashes(base):
    return {p.relative_to(base).as_posix(): M.digest(p)
            for p in sorted(base.rglob('*')) if p.is_file()}


def save(file, result):
    if file.exists():
        require(M.load(file) == result, 'prior evidence differs: ' + str(file.name))
    else:
        M.save(file, result)


def product(tag, origin, manifest):
    work = M.initialize(tag, 'kbproof', origin)
    M.verify_files(work, manifest)
    dest = work/'evidence'
    command = [shutil.which('npm.cmd') or shutil.which('npm'), 'run', ENTRY, '--', 'evidence']
    scripts = M.load(work/'package.json')['scripts']
    require(scripts[ENTRY] == 'node '+SCRIPT and not any(q+ENTRY in scripts for q in ('pre','post')),
            'unexpected npm command')
    result = subprocess.run(command, cwd=work, env=M.process_env(work, host_paths=True),
                            timeout=180, capture_output=True)
    require(result.returncode == 0 and b'PASS project isolation, connector cache and refresh, session IPC and restart' in result.stdout
            and b'knowledge-evidence passed 9 checks at' in result.stdout, 'knowledge script failed')
    M.verify_files(work, manifest)
    return dest, dict(command=['npm', *command[1:]], code=result.returncode,
                      stdoutSha256=hashlib.sha256(result.stdout).hexdigest(),
                      stderrSha256=hashlib.sha256(result.stderr).hexdigest(),
                      outputs=hashes(dest))


def run(tag):
    origin = M.destination(tag, 'build')
    manifest = M.load(origin/'manifest.json')
    require(not (HERE/tag).exists(), 'use a fresh candidate')
    identity = M.digest(origin/'manifest.json')
    inputs = {p:manifest['files'][p] for p in probe.PATHS + EXTRA}
    with ThreadPoolExecutor(max_workers=2) as pool:
        script = pool.submit(product, tag, origin, manifest)
        require(probe.execute(tag, 'kbprobe', False) == 0, 'external probe failed')
        evidence, execution = script.result()
    out = HERE/tag
    shutil.copytree(evidence, out/'script')
    require(hashes(out/'script') == execution['outputs'], 'copy changed')
    require(identity == M.digest(origin/'manifest.json'), 'candidate changed')
    save(out/'runtime.json', dict(candidate=tag, manifestSha256=identity, preview=False, synthetic=True,
         inputs=inputs, runnerSha256=M.digest(Path(__file__)), reviewSha256=M.digest(out/'review.json'),
         **execution))
    inspect(out, origin/'manifest.json')
    print(tag, 'runtime', M.digest(out/'runtime.json'))


def inspect(out, manifest_path):
    manifest = M.load(manifest_path)
    identity = M.digest(manifest_path)
    review, runtime = [M.load(out/name) for name in ('review.json','runtime.json')]
    for item, files in ((review, probe.PATHS), (runtime, probe.PATHS+EXTRA)):
        require(item['candidate'] == out.name and item['manifestSha256'] == identity
                and item['preview'] is False, 'candidate mismatch')
        require(item['inputs'] == {p:manifest['files'][p] for p in files}, 'mixed build input')
    require(runtime['reviewSha256'] == M.digest(out/'review.json') and runtime['code'] == 0
            and runtime['command'] == ['npm','run',ENTRY,'--','evidence']
            and runtime['runnerSha256'] == M.digest(Path(__file__)), 'runtime receipt')
    require(runtime['outputs'] == hashes(out/'script') and set(runtime['outputs']) ==
            {'results.json', *(k+'.png' for k in LABELS)}, 'runtime evidence')
    require(review['references'] == {p:M.digest(HERE/p) for p in (*probe.TESTS,'probe.py')},
            'external probe changed')
    require(review['output'] == {'session-replay.json': M.digest(out/'session-replay.json'),
            **{'panel/'+p:h for p,h in hashes(out/'panel').items()}}, 'external evidence')
    require(review['passed'] is True and not review['releaseClaim'] and review['checks'] == 97 and
            len(review['specs']) == 4 and {s['name']:s['passed'] for s in review['specs'] if s['code'] == 0}
            == probe.SPECS, 'standalone specs')
    require(review['project']['passed'] and [r['phase'] for r in review['project']['runs']] ==
            ['seed','reopen'], 'project phases')
    initial, reopened = [r['records'] for r in review['project']['runs']]
    require(initial == reopened and [r['id'] for r in initial] == ['alpha','beta'] and
            all(not r['otherHits'] and r['version'].startswith('sha256:') for r in initial), 'project records')
    require(review['session'] == dict(stableAcrossRestart=True, dispatchesPerProcess=3, zeroMatchDispatches=0,
            orderedSources=['p','s'], exactFirst=True, numbering={'north':True,'south':True,'multi':True}),
            'session summary')
    for folder, n, cases in [('panel',4,3), ('script',9,4)]:
        record = M.load(out/folder/'results.json')
        require(record['passed'] is True and all(record[k] == [] for k in ('errors','forbidden','requests'))
                and len(record['checks']) == n and all(c['ok'] is True for c in record['checks']),
                'browser replay')
        require([r['id'] for r in record['observed']] == list(LABELS)[:cases], 'missing UI sample')
        for case in record['observed']:
            target = [[f'[{i}]', title] for i,title in enumerate(LABELS[case['id']], 1)]
            require(case['rows'] == target and (out/folder/(case['id']+'.png')).is_file(),
                    'wrong visible citation')
    cache = M.load(out/'script/results.json')['projects']
    expected = hashlib.sha256('pearl checkpoint，离线样本 "MN56"\n'.encode()).hexdigest()
    require(cache['cacheDigest'] == 'sha256:'+expected and expected in cache['cachedEvidence'],
            'connector UTF-8 round trip')
    return identity


def index(tag, verify_only):
    out = HERE/tag
    manifest = HERE.parent/tag/'manifest.json'
    identity = inspect(out, manifest)
    prefix = out.relative_to(BOARD).as_posix()+'/'
    names = ['runtime.json', 'review.json', 'script/results.json', 'panel/results.json',
             'script/north.png','script/multi.png','script/legacy.png']
    summary = ('知识库 4 组 97 项通过。两个本地项目隔离、模拟连接器首次读取、缓存及手动刷新均可写入证据。'
               '另起进程读回一致。三组会话及一组旧格式答复按顺序显示引文。'
               '窗口、连接器传输和模型派发为模拟，跨库切换、向量召回、完整应用重启与真实回答质量待验。')
    result = dict(candidate=tag, manifest=manifest.relative_to(BOARD).as_posix(), manifestSha256=identity,
                  preview=False, synthetic=True, checks=[dict(id='IDEA-02', status='partial', summary=summary,
                  evidence=[prefix + name for name in names])])
    check_frozen(result, {r['编号'] for r in rows(HISTORY/'current.csv')})
    if verify_only:
        require(M.load(out/'board.json') == result, 'incorrect board input')
    else:
        save(out/'board.json', result)
    print(tag, 'manifest', identity, 'board', M.digest(out/'board.json'))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('candidate')
    parser.add_argument('action', choices=['run','index','verify'])
    args = parser.parse_args()
    require(re.fullmatch('r4[0-9]{2,}', M.checked(args.candidate)), 'R4 candidate required')
    if args.action == 'run':
        run(args.candidate)
    else:
        index(args.candidate, args.action == 'verify')
