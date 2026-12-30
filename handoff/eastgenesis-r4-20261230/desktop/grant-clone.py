"""Copy the parent's in-progress grant candidate, pin every input, use isolated profiles."""
import hashlib, json, shutil, os, subprocess, sys
from pathlib import Path
from audit import ensure
from frozen import HERE,save,digest,load
from matrix import checked,destination,REPO,R3,verify_files


def copy(tag):
    origin=destination('grant1','build')
    m=load(origin/'inputs.json')
    base=destination('r403','build')
    reference=load(base/'manifest.json')
    ensure(m['files']==reference['files'] and m['support']==reference['support'],'Unexpected origin')
    extras=['scripts/desktop-preview-expiry-required.mjs','scripts/desktop-preview-lifetime-required.cjs',
            'scripts/fixtures/desktop-expiry.jsx']
    names=sorted([*m['files'],*extras])
    changed={n:digest(origin/n) for n in names if not n in m['files'] or digest(origin/n)!=m['files'][n]}
    files=dict(sorted({**m['files'],**changed}.items()))
    ensure(set(changed)==set(extras+['scripts/desktop-takeover-required.cjs','src/main/desktop-assist/controls.ts',
        'src/main/desktop-assist/runtime.ts','src/main/ipc/desktop-assist-handlers.ts',
        'src/renderer/src/components/desktop-assist/DesktopAssistPanel.tsx',
        'src/renderer/src/components/desktop-assist/LocalChecklist.tsx','src/shared/desktop-assist-types.ts']),
        'Grant candidate changed')
    m['files']=files
    for name,key in [('files','inputGroupDigest'),('outputs','outputGroupDigest'),('support','supportDigest')]:
        m[key]=hashlib.sha256(json.dumps(m[name],ensure_ascii=False,separators=(',',':')).encode()).hexdigest()
    verify_files(origin,m)
    work=destination(tag,'build')
    work.mkdir()
    for name in ['src','scripts','resources','design-system','.github','.signpath','docs','GOLDEN-USER-TASKS',
                 'PLAN-CONFIRMATION-FIXTURE','PRODUCT-LAUNCH-FIXTURE','logs','tmp','home','roaming','local']:
        (work/name).mkdir()
    for rel in [*files,*m['support']]:
        (work/rel).parent.mkdir(parents=True,exist_ok=True)
        shutil.copy2(origin/rel,work/rel)
    for item in ('run.cjs','turn-results.json'):
        shutil.copy2(R3/item,work/item)
    subprocess.run(['powershell.exe','-NoProfile','-Command',
                    "$ErrorActionPreference='Stop'; New-Item -ItemType Junction -Path 'node_modules' -Target $env:EG_MODULE_DIR | Out-Null"],
                   env={**os.environ,'EG_MODULE_DIR':str(REPO/'node_modules')},cwd=work,check=True)
    verify_files(work,m)
    save(work/'inputs.json',m)
    record=HERE/tag
    record.mkdir()
    save(record/'source.json',dict(grantCandidate=m['inputGroupDigest'],origin=reference['inputGroupDigest'],
        changed=changed,files=len(files),support=m['supportDigest'],copy=digest(work/'inputs.json')))
    print(tag,'copied',m['inputGroupDigest'])

if __name__=='__main__':
    copy(checked(sys.argv[1]))
