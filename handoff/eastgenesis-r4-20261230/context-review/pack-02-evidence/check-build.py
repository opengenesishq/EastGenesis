from pathlib import Path
import sys,os,shutil,json,time,subprocess
sys.path.insert(0,str(Path('test-results/eastgenesis-r4-20261230').resolve()))
import matrix as m
mode='real'
busy=subprocess.run(['tasklist','/FI','IMAGENAME eq llama-server.exe','/NH'],stdout=subprocess.PIPE)
assert busy.returncode==0 and b'llama-server.exe' not in busy.stdout.lower()
tag='pack02b1r1'
p=m.BASE/'context-review/pack-02'
assert m.digest(p/'registration.json')=='a907a4eb825eaafaa72582a89bdd95aa131093ea1aa6e5354c5b4c3d063d75c1'
reg=m.load(p/'registration.json')
for name,d in reg['files'].items(): assert m.digest(p/name)==d
origin=m.destination('cp404b1','build')
manifest=m.load(origin/'manifest.json')
proposal=m.load(m.BASE/'context-review/pack-02-evidence/input.json')
assert proposal['input']==manifest['inputGroupDigest'] and proposal['output']==manifest['outputGroupDigest']
for k,v in proposal['after'].items():assert manifest['files'][k]==v
dest=m.initialize(tag,'addon',origin)
m.verify_files(dest,manifest)
for k,v in reg['sources'].items():assert v==m.digest(dest/k)
for k in ['collect.cjs','tasks.json']:
 assert not (dest/k).exists()
 shutil.copy2(p/k,dest/k)
 assert reg['files'][k]==m.digest(dest/k)
# Strictly diagnostic. Bind the real collector to the separate build, keeping
# the original registration, benchmark inputs, score and collector unchanged.
collector=dest/'collect.cjs'
data=collector.read_bytes()
for name in ['input','output']:
 assert data.count(reg[name].encode())==1
 data=data.replace(reg[name].encode(),proposal[name].encode())
collector.write_bytes(data)
assert not (dest/'truth.json').exists() and not (dest/'score.cjs').exists()
# Keep the answer key and both scorers outside the runner.
audit=m.BASE/'context-review/pack-02-evidence/comparable'
audit.mkdir(exist_ok=False,parents=True)
for f in ['collect.cjs','score.cjs','tasks.json','truth.json']:
 raw=(p/f).read_bytes()
 if f.endswith('.cjs'):
  for name in ['input','output']:
   assert raw.count(reg[name].encode())==1
   raw=raw.replace(reg[name].encode(),proposal[name].encode())
 (audit/f).write_bytes(raw)
assert collector.read_bytes()==(audit/'collect.cjs').read_bytes()
pins={f.name:m.digest(f) for f in audit.iterdir()}
m.save(audit/'pinned.json',dict(scope='Post-registration diagnostic on a separate build. Only the two build digests vary. No changes to scoring or prompts.', files=pins, registration=m.digest(p/'registration.json'),runner=m.digest(Path(__file__)),build=proposal['input'],output=proposal['output']))
print(mode,tag,'starting pinned collector',flush=True)
start=time.monotonic()
env=m.process_env(dest,gpu=mode=='real')
run=subprocess.run(['node','collect.cjs',mode],cwd=dest,env=env,timeout=1700)
m.verify_files(dest,manifest)
for name,d in reg['files'].items():assert m.digest(p/name)==d
assert collector.read_bytes()==data and reg['files']['tasks.json']==m.digest(dest/'tasks.json')
m.save(dest/'instrument.json',dict(mode=mode,tag=tag,collectorExit=run.returncode,ms=round((time.monotonic()-start)*1000),
 inputs=len(manifest['files']),outputs=len(manifest['outputs']),input=proposal['input'],output=proposal['output'],collector=m.digest(collector),sources=reg['sources'],
 incremental=['collect.cjs','tasks.json'],registration=m.digest(p/'registration.json')))
print(mode,'completed',run.returncode,flush=True)
report=subprocess.run(['node',str(p/'score.cjs'),str(dest/('held-'+mode)),mode],cwd=p,stdout=subprocess.PIPE)
assert report.returncode in [0,1]
obj=json.loads(report.stdout)
print({k:v for k,v in obj.items() if k not in ['input','output','rows']},flush=True)
for row in obj['rows']:print(row['key'],row['failed'],row['app'],row['raw'],flush=True)
assert all('run' in row['failed'] for row in obj['rows'])
m.save(dest/'score-original-pins.json',obj)
for f,d in pins.items():assert m.digest(audit/f)==d
result=subprocess.run(['node',str(audit/'score.cjs'),str(dest/('held-'+mode)),mode],cwd=audit,stdout=subprocess.PIPE)
assert result.returncode in [0,1]
delta=json.loads(result.stdout)
for old,new in zip(obj['rows'],delta['rows']):
 assert old['key']==new['key'] and old['raw']==new['raw'] and old['app']==new['app']
 assert [s for s in old['failed'] if s!='run']==new['failed']
print('diagnostic',delta['passed'],delta['modelFields'],delta['appFields'],flush=True)
m.save(dest/'score.json',delta)
