"""Supplementary permission failure observations. No file-link success claimed."""
import json,os,subprocess,sys,hashlib
from frozen import HERE,verify,load,save,digest,process_env
from matrix import destination,checked
from audit import ensure

tag=checked(sys.argv[1])
experiment=checked(sys.argv[2])
base=HERE/tag
work=destination(tag,'addon')
request=load(base/'original.json')
meta=load(work/'manifest.json')
verify(work,meta)
ensure(request['candidate']==digest(work/'manifest.json') and request['status']=='file-symlink-unverified','Reference')
entry=work/'scripts/workspace-handoff-required.mjs'
ensure(digest(entry)==request['entry'],'Entry mismatch')
source=entry.read_text('utf-8').split("  writeFileSync(join(repo, 'a.txt'), 'staged")[0]
ensure('const api = module.exports' in source and 'symlinkSync(' not in source,'Invalid preamble')
fragment=HERE/'tree-junction.inc'
code=source+fragment.read_text('utf-8')
profile=work/'tmp'/experiment
profile.mkdir()
for key in ['home','local','roaming','tmp']:(profile/key).mkdir()
file=base/(experiment+'.json')
ensure(not file.exists(),'New results only')
p=subprocess.run(['node','--input-type=module'],input=code.encode(),capture_output=True,cwd=work,
                 env=process_env(profile),creationflags=subprocess.CREATE_NO_WINDOW,timeout=160)
verify(work,meta)
out=p.stdout.decode('utf-8','replace')
labels=[line[5:] for line in out.splitlines() if line.startswith('PASS ')]
rows=[json.loads(line[6:]) for line in out.splitlines() if line.startswith('PROOF ')]
result=dict(status='passed' if p.returncode==0 else 'failed',scope='Windows supplemental directory junction and denied file-link write',
            entry=request['entry'],candidate=request['candidate'],fragment=digest(fragment),
            code=hashlib.sha256(code.encode()).hexdigest(),runner=digest(HERE/'tree-junction.py'),
            labels=labels,proof=rows,exit=p.returncode,unchanged=True)
if p.returncode:
    err=p.stderr.decode('utf-8','replace').replace(str(work),'<isolated>').replace(work.as_posix(),'<isolated>')
    print(err[:950])
else:
    ensure(len(rows)==1 and rows[0]['checks']==len(labels)==4,'Missing results')
save(file,result)
print(result)
raise SystemExit(p.returncode)
