"""Compare the r401 source and the proposed patch in one isolated development copy."""
import argparse
import copy
import re
import subprocess
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import verify as v
import matrix as m

PATCH = v.HERE / 'restore-live.patch'
SRC = 'src/renderer/src/store.ts'
TEST = 'scripts/session-view-recovery-required.cjs'


def apply(folder, name, manifest):
    result = subprocess.run(['git','apply','--include='+name,str(PATCH)],cwd=folder,
                            env=m.process_env(folder),capture_output=True)
    v.ensure(not result.returncode and not result.stderr, 'patch failed '+name)
    digest = m.digest(folder/name)
    v.ensure(digest!=manifest['files'][name], 'patch did not apply')
    manifest['files'][name] = digest
    m.verify_files(folder,manifest)
    return digest


def test(folder, name, stage):
    args = {'session':['node', TEST],
            'approval':['node', 'scripts/permission-snapshot-required.cjs'],
            'stream':v.command('store-stream'),
            'history':v.command('store-races-adapted'),
            'types':['node','node_modules/typescript/bin/tsc','--project','tsconfig.web.json','--pretty','false','--noEmit']}[name]
    if name=='stream':
        args[-1]=stage+'.json'
    result = subprocess.run(args,cwd=folder,env=m.process_env(folder,host_paths=name=='history'),
                            capture_output=True,timeout=120)
    text=(result.stdout+result.stderr).decode('utf8')
    detail={'command':' '.join(args),'exitCode':result.returncode}
    if name=='stream':
        report=m.load(folder/'legacy'/(stage+'.json'))
        v.ensure(len(report['checks'])==43 and not report['attempts'] and not report['errors'], 'stream scope')
        detail['checks']=report['checks']
    elif name=='history':
        report=v.json.loads(text)
        v.ensure(len(report['checks'])==41,'history scope')
        detail['checks']=report['checks']
    elif name in ('session','approval'):
        # Retain all the per-case titles. Avoid stack frames with machine paths.
        detail['outcomes']=[s for s in text.splitlines() if s.startswith(('✔ ', '✖ ', 'ℹ '))]
        for field in ('tests','pass','fail','skipped','cancelled'):
            matched=re.search(r'^ℹ '+field+r' (\d+)$',text,re.M)
            v.ensure(matched is not None,'missing '+name+' '+field)
            detail[field]=int(matched[1])
        v.ensure(detail['skipped']==detail['cancelled']==0 and
                 detail['pass']+detail['fail']==detail['tests'] and
                 detail['tests']==(19 if name=='session' else 9),
                 'Node test counts')
    if 'checks' in detail:
        detail['tests']=len(detail['checks'])
        detail['pass']=sum(v.verified(row) for row in detail['checks'])
        detail['fail']=detail['tests']-detail['pass']
    v.ensure(result.returncode==int(bool(detail.get('fail',0))),name+' status')
    return detail


def main(lane):
    origin=m.destination('r401','build')
    folder=m.initialize('r401',lane,origin)
    v.install(folder/'legacy')
    manifest=copy.deepcopy(m.load(folder/'manifest.json'))
    result=dict(preview=True,checks=[],releaseClaim=False,
                scope='开发对照，独立副本内先加同一组断言，再仅替换渲染端会话恢复逻辑。未重建应用或运行桌面。',
                baselineSha256=m.digest(folder/'manifest.json'), patchSha256=m.digest(PATCH),
                originalSha256=m.digest(folder/SRC), runnerSha256=m.digest(Path(__file__)),
                testSha256=apply(folder,TEST,manifest))
    for stage,names in [('before',['session','stream']),('after',['session','stream','history','approval','types'])]:
        if stage=='after':
            result['proposedSha256']=apply(folder,SRC,manifest)
        with ThreadPoolExecutor(max_workers=4) as pool:
            result[stage]=dict(zip(names,pool.map(lambda name:test(folder,name,stage),names)))
        m.verify_files(folder,manifest)
        print(stage,[(k,e.get('pass'),e.get('fail'),e['exitCode']) for k,e in result[stage].items()],flush=True)
    v.ensure(result['before']['stream']['fail']==12 and result['before']['session']['fail']>0,'before')
    v.ensure(all(not row['exitCode'] for row in result['after'].values()),'after')
    v.ensure(m.digest(origin/SRC)==result['originalSha256'],'frozen source changed')
    v.write(v.HERE/'repair-control.json',result)


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('lane')
    main(parser.parse_args().lane)

