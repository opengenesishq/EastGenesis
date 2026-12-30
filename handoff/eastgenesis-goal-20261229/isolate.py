"""Isolated QA. Use from the project root with a new destination and no installed app."""
from pathlib import Path
import json,hashlib,shutil,sys,subprocess,os
here=Path(__file__).resolve().parent
repo=here.parents[1]
root=Path(sys.argv[2]).resolve()
action=sys.argv[1]
dirs=['src','scripts','resources','design-system','.github','.signpath','docs','GOLDEN-USER-TASKS','PLAN-CONFIRMATION-FIXTURE','PRODUCT-LAUNCH-FIXTURE']
files=['package.json','package-lock.json','electron.vite.config.ts','tsconfig.node.json','tsconfig.web.json']
others=['LICENSE','NOTICE','.gitignore',*[p.name for glob in ('tsconfig.check*.json','electron-builder.*.cjs','*.md') for p in repo.glob(glob)]]
def sha(p):return hashlib.sha256(p.read_bytes()).hexdigest()
def inventory(base,names):
    r={}
    for item in names:
        f=base/item
        for p in f.rglob('*') if f.is_dir() else [f]:
            if p.is_file():r[p.relative_to(base).as_posix()]=sha(p)
    return dict(sorted(r.items()))
def group(obj):return hashlib.sha256(json.dumps(obj,ensure_ascii=False,separators=(',',':')).encode()).hexdigest()
def manifest(base):
    f=inventory(base,dirs[:3]+files)
    o=inventory(base,['out'])
    a=inventory(base,dirs[3:]+others)
    return dict(files=f,outputs=o,support=a,inputGroupDigest=group(f),outputGroupDigest=group(o),supportDigest=group(a))
def save(dest,info):
    dest.parent.mkdir(parents=True,exist_ok=True)
    dest.write_text(json.dumps(info,ensure_ascii=False,indent=2)+'\n',encoding='utf8')
def read(p):return json.loads(p.read_text(encoding='utf-8-sig'))
if action=='baseline':
    before=read(here.parent/'context-fidelity-20261229/validated/manifest.json')['files']
    assert inventory(repo,dirs[:3]+files)==before
    assert inventory(root,dirs[:3]+files)==before
    save(here/'initial.json',dict(files=before,inputGroupDigest=group(before)))
    print('baseline',len(before),group(before))
elif action in ['prepare','clone','package']:
    base=repo if action=='prepare' else Path(sys.argv[3]).resolve()
    root.mkdir(exist_ok=False,parents=True)
    for n in dirs+(['out'] if action!='prepare' else []):shutil.copytree(base/n,root/n)
    for n in files+others:shutil.copy2(base/n,root/n)
    for n in ['logs','home','local','roaming','tmp']: (root/n).mkdir()
    if action=='package':
        # npm's dependency collector follows directory junctions outside the
        # project and can omit transitive packages. Use a physical copy here.
        code=subprocess.run(['robocopy',str(repo/'node_modules'),str(root/'node_modules'),'/E','/COPY:DAT','/XJ','/R:1','/W:1','/MT:8','/NFL','/NDL','/NP','/NJH','/NJS'],cwd=root).returncode
        if code>7:raise RuntimeError('dependency copy failed: '+str(code))
    else:subprocess.run(['powershell.exe','-NoProfile','-Command',"$ErrorActionPreference='Stop'; New-Item -ItemType Junction -Path 'node_modules' -Target $env:EG_MODULE_DIR | Out-Null"],env={**os.environ,'EG_MODULE_DIR':str(repo/'node_modules')},cwd=root,check=True)
    shutil.copy2(here/'run.cjs',root/'run.cjs')
    if (here/'turn-results.json').exists():shutil.copy2(here/'turn-results.json',root/'turn-results.json')
    d=manifest(root)
    save(root/'inputs.json',d)
    if action!='prepare':assert d==read(base/'manifest.json')
    print('isolated',root.name,len(d['files']),d['inputGroupDigest'])
elif action=='manifest':
    d=manifest(root)
    start=read(root/'inputs.json')
    assert d['files']==start['files'] and d['support']==start['support']
    assert len(d['outputs'])>60
    save(root/'manifest.json',d)
    if len(sys.argv)>3: save(here/sys.argv[3]/'manifest.json',d)
    print('verified',len(d['files']),len(d['outputs']),d['inputGroupDigest'],d['outputGroupDigest'])
else:raise ValueError(action)
