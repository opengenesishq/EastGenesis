"""Offline IDEA-02 probe. Source modules run from a fresh matrix clone.

The Chromium component uses replies captured from the real IPC handlers above.
No native window, supplier, API key or external URL is used.
"""
import argparse
from concurrent.futures import ThreadPoolExecutor
import json
from pathlib import Path
import re
import shutil
import subprocess
import sys

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parents[1]))
import matrix as M

TESTS = ('session-proof.cjs','project-proof.ts','panel-proof.mjs')
PATHS = ['src/main/project-workspace/project-knowledge-search.ts','src/main/ipc/knowledge-handlers.ts',
         'src/renderer/src/components/knowledge/KnowledgePanel.tsx','src/shared/knowledge-corpus.ts',
         'src/shared/knowledge-types.ts']
SPECS = dict(corpus=36,merge=29,qa=17,rerank=15)


def require(test,label):
    if not test:
        raise ValueError(label)


def execute(tag,lane,patched):
    tag=M.checked(tag)
    origin=M.destination(tag,'build')
    manifest=M.load(origin/'manifest.json')
    sha=M.digest(origin/'manifest.json')
    dest=(HERE/'dev'/tag if patched else HERE/tag)
    require(not dest.exists(),'choose a new evidence folder')
    work=M.initialize(tag,lane,origin)
    dest.mkdir(exist_ok=False,parents=True)
    if patched:
        for filename in PATHS:
            edited=M.destination('min4','kbtest') / filename
            require(M.digest(work/filename)==manifest['files'][filename],'unexpected base')
            require(M.digest(edited)!=manifest['files'][filename],'no local change')
            (work/filename).write_bytes(edited.read_bytes())
    else:
        M.verify_files(work,manifest)
    files={f:M.digest(work/f) for f in PATHS}
    for f in TESTS:
        shutil.copyfile(HERE/f,work/f)
    env=M.process_env(work,host_paths=True)
    def run(command):
        return subprocess.run(command,cwd=work,env=env,timeout=100,capture_output=True)
    def spec(name):
        command=['node','--import','./scripts/run-spec.mjs','scripts/knowledge-'+name+'.spec.ts']
        p=run(command)
        marker='== RESULT: '+str(SPECS[name])+' passed, 0 failed =='
        require(not p.returncode and p.stdout.decode('utf8').strip().endswith(marker),name+' failed')
        return dict(name=name,passed=SPECS[name],command=command,code=p.returncode)
    def project():
        records=[]
        for phase in ['seed','reopen']:
            p=run(['node','--import','tsx','project-proof.ts',phase,'projects'])
            if p.returncode:
                marker='WorkflowLedgerCorruptionError: Workflow ledger corruption: workflow evidence contentDigest must be 64 hexadecimal characters'
                require(marker in p.stderr.decode('utf8'),'unexpected project failure')
                return dict(passed=False,at=phase,code=p.returncode,reason=marker)
            records.append(json.loads(p.stdout))
        require(records[0]['records']==records[1]['records'],'project records changed on restart')
        return dict(passed=True,runs=records)
    def session():
        records=[]
        for phase in ['seed','reopen']:
            p=run(['node','session-proof.cjs',phase,'sessions'])
            require(not p.returncode,'IPC replay failed')
            item=json.loads(p.stdout)
            require(item.pop('phase')==phase,'phase')
            records.append(item)
        require(records[0]==records[1],'session replies changed on restart')
        M.save(dest/'session-replay.json',records[1])
        replies=records[0]
        ordered=[s['docId'] for s in replies['first']['sources']]
        require(ordered in (['s','p'],['p','s']),'wrong recall set')
        p=run(['node','panel-proof.mjs',str(dest/'panel'),str(dest/'session-replay.json')])
        require(not p.returncode,'browser replay failed')
        ui=M.load(dest/'panel/results.json')
        require(ui['passed'] and all(not ui[k] for k in ['requests','errors','forbidden'])
                and len(ui['checks'])==4 and len(ui['observed'])==3,'component failure')
        return dict(stableAcrossRestart=True,dispatchesPerProcess=replies['dispatches'],zeroMatchDispatches=0,
                    orderedSources=ordered,exactFirst=ordered==['p','s'],numbering={r['id']:r['aligned'] for r in ui['observed']})
    with ThreadPoolExecutor(max_workers=5) as pool:
        perProject=pool.submit(project)
        perSession=pool.submit(session)
        specs=list(pool.map(spec,SPECS))
        proj=perProject.result()
        sess=perSession.result()
    if not patched:
        M.verify_files(work,manifest)
    for f in TESTS:
        require(M.digest(work/f)==M.digest(HERE/f),'probe changed')
    require(all(M.digest(work/f)==h for f,h in files.items()),'changed modules')
    ok=proj['passed'] and sess['exactFirst'] and all(sess['numbering'].values())
    data=dict(candidate=tag,manifestSha256=sha,preview=patched,releaseClaim=False,passed=ok,
              references={f:M.digest(HERE/f) for f in (*TESTS,'probe.py')},inputs=files,
              specs=specs,checks=sum(SPECS.values()),project=proj,session=sess,
              output={f.relative_to(dest).as_posix():M.digest(f) for f in sorted(dest.rglob('*')) if f.is_file()},
              scope='Two isolated project stores in one local runtime root. Actual local search and workflow evidence. '
                    'Real session IPC and files, simulated window and send service. React panel replays captured results. '
                    'Fresh Node processes, no full app restart. No vector search, cross-library UI or model quality claim.')
    M.save(dest/'review.json',data)
    print(json.dumps({k:data[k] for k in ['candidate','preview','passed','checks','session']},ensure_ascii=False))
    print('project',proj['passed'],'review',M.digest(dest/'review.json'))
    return int(not ok)


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('candidate')
    parser.add_argument('--lane',default='knowledge')
    parser.add_argument('--patched',action='store_true')
    args=parser.parse_args()
    sys.exit(execute(args.candidate,args.lane,args.patched))
