"""Run the budget cases in a new clone of an existing build. Leaves the frozen files unchanged."""
from pathlib import Path
import sys, subprocess, json
import verify

if not __debug__:
    raise SystemExit('Assertions required')
HERE=Path(__file__).resolve().parent
sys.path.insert(0,str(HERE.parent))
import matrix as m

def run(origin,tag):
    out=HERE/(m.checked(origin)+'.json')
    if out.exists():
        raise FileExistsError(out.name)
    src=m.destination(origin,'build')
    manifest=m.load(src/'manifest.json')
    fingerprint=m.digest(src/'manifest.json')
    after=m.load(HERE/'index37.json')['after']
    assert all(manifest['files'][name]==digest for name,digest in after.items())
    clone=m.initialize(tag,'goal',src)
    assert m.digest(clone/'manifest.json')==fingerprint
    assert m.load(clone/'package.json')['scripts']['test:concurrent-agent-budget:required']=='node scripts/concurrent-agent-budget-required.mjs'
    cmd=['node','scripts/concurrent-agent-budget-required.mjs','parallel37.json']
    with (clone/'logs/parallel37.txt').open('xb') as log:
        subprocess.run(cmd,cwd=clone,env=m.process_env(clone),stdout=log,stderr=subprocess.STDOUT,check=True,timeout=360)
    log=(clone/'logs/parallel37.txt').read_text('utf-8')
    assert 'RESULT {"checks":37,"failed":[],"accepted":57,"external":0}' in log
    raw=clone/cmd[-1]
    result=m.load(raw)
    expected=m.load(HERE/'index37.json')['results']['worktree-37-1.json'].copy()
    expected['sha256']=m.digest(raw)
    reference=m.load(HERE/'worktree-37-1.json')
    original=verify.BASE
    try:
        verify.BASE=clone
        cases=verify.verify_file(raw.name,expected,37)
        assert [c['key'] for c in reference['checks']]==list(cases)
        verify.check_new(cases)
    finally:
        verify.BASE=original
    m.verify_files(clone,manifest)
    m.verify_files(src,manifest)
    result.update(origin=origin,manifestSha256=fingerprint,outputGroupDigest=manifest['outputGroupDigest'],
        inputs=len(manifest['files']),outputs=len(manifest['outputs']),files=after,rawSha256=expected['sha256'],
        command=' '.join(cmd),rawLogSha256=m.digest(clone/'logs/parallel37.txt'),auditSha256=m.digest(Path(__file__)),
        passed=len(cases),total=len(cases),attempts=expected['attempts'],events=expected['events'],
        syntheticTraffic=True,externalBillingVerified=False,nativeModel=False,realUser=False)
    with out.open('x',encoding='utf-8',newline='\n') as f:
        f.write(json.dumps(result,ensure_ascii=False,indent=2)+'\n')
    print(origin,fingerprint,m.digest(out),len(cases),result['accepted'],result['attempts'],result['events'])
if __name__=='__main__':
    run(*sys.argv[1:])
