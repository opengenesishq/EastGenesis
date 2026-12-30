"""Read-only newness and isolation checks. No claims about model training data."""
from pathlib import Path
import sys, os, hashlib,json,re,datetime,difflib
root=Path(__file__).resolve().parent
origin=Path(os.environ['TEMP'])/'eg4-r403-build'
sha=lambda p:hashlib.sha256(p.read_bytes()).hexdigest()
read=lambda p:json.loads(p.read_bytes())
reg=read(root/'registration.json')
assert sha(root/'registration.json')=='a907a4eb825eaafaa72582a89bdd95aa131093ea1aa6e5354c5b4c3d063d75c1'
for f,h in reg['files'].items():assert sha(root/f)==h
m=read(origin/'manifest.json')
assert m['inputGroupDigest']==reg['input'] and m['outputGroupDigest']==reg['output']
old=read(root.parent/'a02/cases.json')
new=read(root/'tasks.json')
truth=read(root/'truth.json')
assert not (set(old)&set(new))
groups={}
for k,t in new.items():
 g=truth[k]
 fields=list(g['answers'])
 ids=[d['value'] for d in g['answers'].values() if isinstance(d['value'],str) and re.fullmatch(r'[A-Z]+-[0-9]+',d['value'])]
 assert len(ids)==2
 labels=[k,t['goal'],t['revision'],*ids,*g['choices'],t['messages'][3],t['messages'][4]]
 assert len(set(labels))==9
 groups[k]=labels
 assert all(set(c['expected']).isdisjoint(fields) for c in old.values())
 assert all(t['goal']!=c['objective'] and t['revision']!=c['amendment'] for c in old.values())
 for text in labels:assert text not in json.dumps(old,ensure_ascii=False)
names=[k for k in m['files'] if k.startswith(('src/','scripts/')) and k.endswith(('.ts','.tsx','.js','.mjs','.cjs','.json','.vue','.html'))]
assert len(names)>1000
hits=[]
for name in names:
 data=(origin/name).read_bytes()
 assert hashlib.sha256(data).hexdigest()==m['files'][name]
 for key,ll in groups.items():
  for i,text in enumerate(ll):
   if text.encode() in data:hits.append(dict(case=key,marker=i,file=name))
deps=['./scripts/session-restart-loopback-required.cjs','./scripts/context-fidelity-loopback-required.cjs',
 './scripts/workbench-continuity-local-model.cjs','./scripts/local-inference-lab.cjs']
collector=(root/'collect.cjs').read_text('utf8')
projectImports=[n for n in re.findall(r"require\('([^']+)'\)",collector) if not n.startswith('node:')]
assert sorted(deps)==sorted(projectImports)
for n in deps:assert sha(origin/n)==reg['sources'][n[2:]]
assert not any(s in collector for s in ['read(\'truth.json\')','read(\'score.cjs\')','require(\'./score.cjs\')'])
assert all(id not in collector for ll in groups.values() for id in ll[1:])
idle=Path(os.environ['TEMP'])/'eg4-pack02m1-addon'
for k in ['collect.cjs','tasks.json']: assert sha(idle/k)==reg['files'][k]
assert not (idle/'truth.json').exists() and not (idle/'score.cjs').exists()
skim=read(idle/'manifest.json')
assert m==skim
oldFields=sorted({k for o in old.values() for k in o['expected']})
out=dict(scope='Literal marker scan of R403 source and fixture text plus comparison to the previous four prompts. Not external blind validation or training data analysis.',
 authority=sha(root/'registration.json'),script=sha(Path(__file__)),input=reg['input'],output=reg['output'],
 files=len(names),markersPerCase=9,markerOrder=['id','initial goal','revision','closed ID','open ID','choice A','choice B','JSON request','last turn'],
 hits=hits,domains={k:t['domain'] for k,t in truth.items()},oldFields=oldFields,disjointFields={k:list(t['answers']) for k,t in truth.items()},
 collectorDependencies=projectImports,keyFilesInCollectionCopy=False)
f=root/'independence.json'
if f.exists():assert read(f)==out
else:
 with f.open('xb') as stream:stream.write((json.dumps(out,indent=2,ensure_ascii=False)+'\n').encode())
print(out['files'],hits)
