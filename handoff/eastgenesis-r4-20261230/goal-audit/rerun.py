"""Run the original npm goal test against a fresh, checked build clone.
This is a diagnostic job, never a replacement for a frozen matrix result.
"""
from pathlib import Path
import argparse,copy,subprocess,sys,time
HERE=Path(__file__).resolve().parent
sys.path.insert(0,str(HERE.parent))
import matrix as m

TEST='scripts/goal-execution-loopback-required.cjs'
OLD=b'if(require.main===module&&process.versions.electron&&process.env.EG_DESKTOP_SCRIPT===__filename)'
NEW=b'if(process.versions.electron&&process.env.EG_DESKTOP_SCRIPT===__filename)'
def run(origin,tag):
    source=m.destination(origin,'build')
    fixture=m.load(source/'manifest.json')
    m.verify_files(source,fixture)
    dest=m.initialize(tag,'goal',source)
    m.verify_files(dest,fixture)
    before=(source/TEST).read_bytes()
    patch=before.count(OLD)==1
    if not patch and before.count(NEW)!=1:
        raise ValueError('Unknown entry condition')
    expected=copy.deepcopy(fixture)
    if patch:
        after=before.replace(OLD,NEW)
        if (m.REPO/TEST).read_bytes()!=after:
            raise ValueError('Working test differs beyond the verified entry fix')
        (dest/TEST).write_bytes(after)
        expected['files'][TEST]=m.digest(dest/TEST)
    m.verify_files(dest,expected)
    job='npm:test:goal-execution:required'
    print('Checked build',origin,'test-only change:',patch,flush=True)
    begin=time.monotonic()
    result=subprocess.run(['node','run.cjs','goal-audit',job],cwd=dest,env=m.process_env(dest))
    elapsed=round((time.monotonic()-begin)*1000)
    m.verify_files(dest,expected)
    m.verify_files(source,fixture)
    status=m.load(dest/'goal-audit-run.json')[0]
    assert status['code']==result.returncode
    m.save(dest/'audit-index.json',{
        'origin':origin,'originalManifestSha256':m.digest(source/'manifest.json'),
        'testOnlyChange':patch,'originalScript':fixture['files'][TEST],'executedScript':m.digest(dest/TEST),
        'outputsVerified':len(expected['outputs']),'checkedInputs':len(expected['files']),
        'command':status['command'],'code':result.returncode,'ms':elapsed,
        'rawLogDigest':m.digest(dest/'logs'/(status['id']+'.txt'))
    })
    print('Diagnostic completed',tag,'code',result.returncode,flush=True)
    return result.returncode

if __name__=='__main__':
    ap=argparse.ArgumentParser()
    ap.add_argument('origin',help='frozen build tag')
    ap.add_argument('tag',help='new temporary clone tag')
    args=ap.parse_args()
    sys.exit(run(args.origin,args.tag))
