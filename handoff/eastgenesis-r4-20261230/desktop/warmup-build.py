"""Build a fresh isolated candidate from the frozen input inventory with only the recorded change."""
from pathlib import Path
import argparse,sys,json,os,hashlib,shutil,subprocess
from audit import ensure
from frozen import HERE,verify,load,save,digest,process_env
from matrix import checked,destination,initialize,R3,REPO

REL='src/main/ipc/desktop-assist-handlers.ts'


def ensure_clone_dirs(work):
    # The input hash records files only. isolate.py also copies empty directories.
    for name in ('src','scripts','resources','design-system','.github','.signpath',
                 'docs','GOLDEN-USER-TASKS','PLAN-CONFIRMATION-FIXTURE','PRODUCT-LAUNCH-FIXTURE'):
        (work/name).mkdir(exist_ok=True)

def run(tag,variant):
    base=HERE/tag/'warm1'
    proof=load(base/'proof.json')
    origin=destination(tag,'build')
    m=load(origin/'manifest.json')
    verify(origin,m)
    ensure(proof['origin']==digest(origin/'manifest.json') and proof['source']==m['files'][REL]
           and proof['patch']==digest(base/'proposal.patch'),'Digest mismatch')
    work=destination(variant,'build')
    out=HERE/variant
    out.mkdir()
    work.mkdir()
    ensure_clone_dirs(work)
    for group in ['files','support']:
        for rel,want in m[group].items():
            file=work/rel
            file.parent.mkdir(parents=True,exist_ok=True)
            shutil.copy2(origin/rel,file)
            ensure(digest(file)==want,'Copied file differs')
    for key in ('logs','home','local','roaming','tmp'): (work/key).mkdir()
    shutil.copy2(R3/'run.cjs',work/'run.cjs')
    shutil.copy2(R3/'turn-results.json',work/'turn-results.json')
    subprocess.run(['powershell.exe','-NoProfile','-Command',
                    "$ErrorActionPreference='Stop'; New-Item -ItemType Junction -Path 'node_modules' -Target $env:EG_MODULE_DIR | Out-Null"],
                   env={**os.environ,'EG_MODULE_DIR':str(REPO/'node_modules')},cwd=work,check=True)
    env=process_env(work)
    for opts in [['--check'],[]]:
        subprocess.run(['git','-c','core.autocrlf=false','apply',*opts,str(base/'proposal.patch')],cwd=work,env=env,check=True)
    ensure(digest(work/REL)==proof['experiment'],'Patch mismatch')
    inventory=json.loads(json.dumps(m))
    inventory['files'][REL]=proof['experiment']
    inventory['outputs']={}
    for group,key in [('files','inputGroupDigest'),('outputs','outputGroupDigest')]:
        inventory[key]=hashlib.sha256(json.dumps(inventory[group],ensure_ascii=False,separators=(',',':')).encode()).hexdigest()
    save(work/'inputs.json',inventory)
    ensure(not (work/'out').exists(),'Fresh build only')
    subprocess.run(['node','run.cjs','stage','npm:build','npm:typecheck'],env=env,cwd=work,check=True)
    subprocess.run([sys.executable,'-B','-S','-X','utf8',str(R3/'isolate.py'),'manifest',str(work)],cwd=REPO,check=True)
    changed=load(work/'manifest.json')
    verify(work,changed)
    verify(origin,m)
    ensure(changed['support']==m['support'] and changed['files']==inventory['files'],'Multiple files changed')
    foreground=initialize(variant,'desktop',work)
    verify(foreground,changed)
    save(out/'candidate.json',dict(source=changed['inputGroupDigest'],build=changed['outputGroupDigest'],
                                  support=changed['supportDigest'],manifest=digest(work/'manifest.json')))
    save(out/'change.json',dict(original=proof['origin'],evidence=digest(base/'proof.json'),source=REL,
                               before=proof['source'],after=proof['experiment'],build=load(work/'stage-run.json'),
                               inputs=len(changed['files']),outputs=len(changed['outputs'])))
    print(variant,'ready',digest(work/'manifest.json'),flush=True)


if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('tag')
    p.add_argument('variant')
    args=p.parse_args()
    run(checked(args.tag),checked(args.variant))
