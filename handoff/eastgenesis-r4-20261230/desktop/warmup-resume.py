"""Recover only the foreground clone for a verified warmup build without overwriting the failed clone."""
from pathlib import Path
from runpy import run_path
from audit import ensure
from frozen import HERE,verify,load,save,digest
from matrix import destination,initialize

def resume():
    warmup=run_path(str(HERE/'warmup-build.py'))
    REL=warmup['REL']
    variant='r403wa'
    base=HERE/'r403'/'warm1'
    proof=load(base/'proof.json')
    origin=destination('r403','build')
    m=load(origin/'manifest.json')
    verify(origin,m)
    ensure(proof['origin']==digest(origin/'manifest.json') and proof['source']==m['files'][REL]
           and proof['patch']==digest(base/'proposal.patch'),'Digest mismatch')
    work=destination('r403warm','build')
    changed=load(work/'manifest.json')
    warmup['ensure_clone_dirs'](work)
    verify(work,changed)
    ensure(changed['support']==m['support'] and changed['files']=={**m['files'],REL:proof['experiment']},'Multiple changes')
    stages=load(work/'stage-run.json')
    ensure([(r['id'],r['code']) for r in stages]==[('npm_build',0),('npm_typecheck',0)],'Invalid build')
    out=HERE/variant
    out.mkdir()
    foreground=initialize(variant,'desktop',work)
    verify(foreground,changed)
    save(out/'candidate.json',dict(source=changed['inputGroupDigest'],build=changed['outputGroupDigest'],
                                  support=changed['supportDigest'],manifest=digest(work/'manifest.json')))
    save(out/'change.json',dict(original=proof['origin'],evidence=digest(base/'proof.json'),source=REL,
                               before=proof['source'],after=proof['experiment'],build=stages,
                               inputs=len(changed['files']),outputs=len(changed['outputs'])))
    print(variant,'ready',digest(work/'manifest.json'),flush=True)

if __name__=='__main__':
    resume()
