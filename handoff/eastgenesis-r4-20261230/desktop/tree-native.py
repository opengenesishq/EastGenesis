"""Run the original R403 entry in a fresh Windows user-temp clone.
No privilege, policy or user configuration is changed. The original fixture
cleans its own disposable test repository and never receives a user path.
"""
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime,timezone
from pathlib import Path
import json,os,re,shutil,subprocess,sys

from frozen import HERE,verify,load,save,digest,process_env
from matrix import destination,initialize,checked
from audit import ensure


def probe():
    info={}
    for name in ['wsl','docker','podman','nerdctl','qemu-system-x86_64']:
        info[name]=bool(shutil.which(name))
    if info['wsl']:
        for label,args in [('status',['--status']),('list',['--list','--quiet'])]:
            p=subprocess.run(['wsl.exe',*args],capture_output=True,timeout=15)
            output=(p.stderr+p.stdout).decode('utf-16le','replace')
            info['wsl_'+label]=dict(code=p.returncode,usage='--install' in output,
                available=bool(p.returncode==0 and not '--install' in output and output.strip()))
    return info

def execute(tag):
    entry='scripts/workspace-handoff-required.mjs'
    origin=destination('r403','build')
    meta=load(origin/'manifest.json')
    verify(origin,meta)
    prior=load(HERE.parent/'worktree/git403/summary.json')
    ensure(prior['identity']['manifestSha256']==digest(origin/'manifest.json')
           and prior['identity']['hashes'][entry]==meta['files'][entry], 'Prior identity mismatch')
    root=HERE/tag
    root.mkdir()
    work=initialize(tag,'addon',origin)
    verify(work,meta)
    ensure(not (work/'.git').exists(),'Expected plain copy')
    def run(index):
        temp=work/'tmp'/str(index)
        temp.mkdir()
        for key in ['home','local','roaming','tmp']:(temp/key).mkdir()
        begin=datetime.now(timezone.utc).isoformat()
        cmd=['node',entry]
        p=subprocess.run(cmd,cwd=work,env=process_env(temp),capture_output=True,timeout=180,
                         creationflags=subprocess.CREATE_NO_WINDOW)
        message=p.stderr.decode('utf-8','replace')
        denied=p.returncode==1 and 'EPERM: operation not permitted, symlink' in message and 'workspace-handoff-required.mjs:42:' in message
        checks=len([r for r in p.stdout.splitlines() if r.startswith(b'PASS ')])
        ensure(denied or (p.returncode==0 and checks==8),'Unknown failure')
        return dict(index=index,command=cmd,start=begin,end=datetime.now(timezone.utc).isoformat(),
            exit=p.returncode,passed=checks,denied=denied,stage='file-link-creation-line-42' if denied else 'passed')
    with ThreadPoolExecutor(max_workers=2) as pool:jobs=list(pool.map(run,[1,2]))
    verify(work,meta)
    verify(origin,meta)
    passed=all(r['exit']==0 for r in jobs)
    record=dict(scope='Original script, no wrapper transforms, isolated data and temp roots',platform=sys.platform,
        candidate=digest(origin/'manifest.json'),origin=meta['inputGroupDigest'],entry=meta['files'][entry],
        status='passed' if passed else 'file-symlink-unverified',jobs=jobs,linux=probe(),
        priorEvidence=digest(HERE.parent/'worktree/git403/summary.json'),unchanged=True)
    save(root/'original.json',record)
    print(record)
    return int(not passed)

if __name__=='__main__':
    raise SystemExit(execute(checked(sys.argv[1])))
