from pathlib import Path
import sys,os,shutil,json,time,subprocess
sys.path.insert(0,str(Path('test-results/eastgenesis-r4-20261230').resolve()))
import matrix as m
mode=sys.argv[1]
assert mode in ['mock','real']
tag='pack02'+m.checked(sys.argv[2])
if mode=='real':
 busy=subprocess.run(['tasklist','/FI','IMAGENAME eq llama-server.exe','/NH'],stdout=subprocess.PIPE)
 assert busy.returncode==0 and b'llama-server.exe' not in busy.stdout.lower(),'GPU process is active'
p=m.BASE/'context-review/pack-02'
assert m.digest(p/'registration.json')=='a907a4eb825eaafaa72582a89bdd95aa131093ea1aa6e5354c5b4c3d063d75c1'
reg=m.load(p/'registration.json')
for name,d in reg['files'].items(): assert m.digest(p/name)==d
origin=m.destination('r403','build')
manifest=m.load(origin/'manifest.json')
assert reg['input']==manifest['inputGroupDigest'] and reg['output']==manifest['outputGroupDigest']
dest=m.initialize(tag,'addon',origin)
m.verify_files(dest,manifest)
for k,v in reg['sources'].items():assert v==m.digest(dest/k)
for k in ['collect.cjs','tasks.json']:
 assert not (dest/k).exists()
 shutil.copy2(p/k,dest/k)
 assert reg['files'][k]==m.digest(dest/k)
assert not (dest/'truth.json').exists() and not (dest/'score.cjs').exists()
print(mode,tag,'starting pinned collector',flush=True)
start=time.monotonic()
env=m.process_env(dest,gpu=mode=='real')
run=subprocess.run(['node','collect.cjs',mode],cwd=dest,env=env,timeout=1700)
m.verify_files(dest,manifest)
for name,d in reg['files'].items():assert m.digest(p/name)==d
for k in ['collect.cjs','tasks.json']:assert reg['files'][k]==m.digest(dest/k)
m.save(dest/'instrument.json',dict(mode=mode,tag=tag,collectorExit=run.returncode,ms=round((time.monotonic()-start)*1000),
 inputs=len(manifest['files']),outputs=len(manifest['outputs']),input=reg['input'],output=reg['output'],sources=reg['sources'],
 incremental=['collect.cjs','tasks.json'],registration=m.digest(p/'registration.json')))
print(mode,'completed',run.returncode,flush=True)
report=subprocess.run(['node',str(p/'score.cjs'),str(dest/('held-'+mode)),mode],cwd=p,stdout=subprocess.PIPE)
assert report.returncode in [0,1]
obj=json.loads(report.stdout)
print({k:v for k,v in obj.items() if k not in ['input','output','rows']},flush=True)
for row in obj['rows']:print(row['key'],row['failed'],row['app'],row['raw'],flush=True)
m.save(dest/'score.json',obj)
