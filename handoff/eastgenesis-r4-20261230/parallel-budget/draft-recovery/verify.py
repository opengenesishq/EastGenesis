"""Offline evidence check. Pass --copies to recheck the retained temporary ledgers and builds."""
from hashlib import sha256
from pathlib import Path
import json, os, sys

if not __debug__:raise SystemExit('Do not disable assertions')
root=Path(__file__).resolve().parent
def digest(p):return sha256(p.read_bytes()).hexdigest()
def load(p):return json.loads(p.read_text('utf8'))
def data(name):return load(root/(name+'.json'))
assert digest(root/'index.json')=='a0b8d6a36a0fd5f82c0aa5574e06481f20fb5838626be28063cb634c53da8b40'
assert digest(root/'ledgers.json')=='ed56e1894a073dc7525e7ad2faeef8990ef53ce620c646e28e3999c59a2cd51c'
files=data('index')
assert len(files)==25
for name,h in files.items():assert digest(root/name)==h,name
build=data('build')
source=data('pending-inputs')
assert build['base']['sha256']==source['origin'] and build['candidate']['sha256']!=source['origin']
assert build['base']['desktop']!=build['candidate']['desktop']
assert files['pending-review.patch']==build['patchSha256'] and build['checkCode']==0
patch=(root/'pending-review.patch').read_text('utf8')
assert set(source['before'])==set(source['after'])=={line[6:] for line in patch.splitlines() if line.startswith('+++ b/')}
assert len(source['before'])==5
assert [t['command'] for t in data('diagnostic')['originalResults'] if t['code']]==['test:session-model-change:required']
commands=data('patch-tests')
assert len(commands)==7
for t in commands:
    assert t['code']==0 and t['sha']==files['logs/patch-'+t['command'].replace(':','_')+'.txt']
text='\n'.join(p.read_text('utf8') for p in (root/'logs').glob('patch-*.txt'))
for token in ('tsc --noEmit -p tsconfig.node.json && tsc --noEmit -p tsconfig.web.json',
    'session-model-change-required: 14/14','session-routing-recovery-required: 7/7',
    'session-model-handoff-required: 8/8','projection checks: 7/7','IPC checks: 3/3',
    'Monthly request accounting 14/14','Local receipt review 22/22','"checks":37,"failed":[],"accepted":57,"external":0'):
    assert token in text,token
budget=data('../r403/budget37')
assert budget['manifestSha256']==source['origin'] and budget['passed']==budget['total']==37
assert len(budget['checks'])==37 and all(r['passed'] for r in budget['checks'])
assert [budget[k] for k in ('accepted','attempts','events','external')]==[57,66,128,0]
ledgers=data('ledgers')
def compare(name):
    r=data(name)
    original=name.startswith('../r403/')
    late=name in ('recovery','recovery2')
    ref=build['base' if original else 'candidate']
    assert r['manifest']==ref['sha256'] and r['main']==ref['main'] and r['probe']==files[name+'.cjs']
    assert r['stage']=='recorded' and not r.get('error') and not r['bad']
    assert r['exits']==[0]*(3 if late else 2)
    calls=r['calls']
    assert len(calls)==(6 if late else 5)
    assert [c['model'] for c in calls[:5]]==['audit-red','audit-blue','audit-red','audit-red','audit-red']
    assert all(c['closedEarly'] for c in calls[2:4])
    assert max(c['at'] for c in calls[2:4])<calls[4]['at']<=calls[4]['end']<min(c['end'] for c in calls[2:4])
    s=r['samples']
    for k,posts,spent,held,pending in [
        ('first',1,.002,0,0),('second',2,.006,0,0),('parallel',4,.006,2,0),('bothHeld',5,.008,2,0),
        *[(key,5,.008,0,2) for key in ('interrupted','after','restored','final')],
        *([('paidRestart',5,.032,0,0),('activated',6,.036,0,0),('last',6,.036,0,0)] if late else [])]:
        row=s[k]
        b=row['parent']['b']
        assert b['bound'] and b['cutoff'] and b['cap']==2.25 and row['posts']==posts
        assert len(row['charges'])==posts and all(c['scoped'] for c in row['charges'])
        assert round(sum(c.get('actual',0) for c in row['charges']),6)==b['spent']==spent
        assert sum(c['status']=='reserved' for c in row['charges'])==b['reserved']==held
        assert sum(c['status']=='unknown' for c in row['charges'])==b['unknown']==pending
        assert b['uncertain']==(.031376 if pending else 0)
        assert b['held']==(.031376 if held else 0)
        if pending:
            assert b['state']=='unknown' and [c['observed'] for c in row['charges'] if 'observed' in c]==[.0006]
        else:assert b['state']=='available'
        assert all(c['step'] in ('front','back') for c in row['children'])
    assert not r['attempt']['changed'] and not r['retry']['changed']
    assert all(s[k]['parent']['dag']=='failed' for k in ('after','restored','final'))
    if name=='../r403/team':
        assert r['fourth']['accepted'] and r['verification']['overlapMs']==12411
        return
    last=s['last' if late else 'final']
    ledger=ledgers[name]
    assert ledger['knownUsd']==last['parent']['b']['spent'] and ledger['unknown']==last['parent']['b']['unknown']
    assert ledger['count']==len(last['charges'])
    if original:
        assert s['after']['peer']['status']=='error' and s['restored']['peer']=={'missing':True}
        assert 'Only a pristine queued Run' in s['final']['parent']['error']
        if name=='../r403/composer':
            assert r['history']==dict(listed=True,active=False)
            assert r['third']['inChat'] and r['third']['draft'] and r['fourth']['draft']
            assert 'Only a pristine queued Run' in str(r['fourth']['visible'])
        else:assert r['third']['accepted'] and not r['fourth']['accepted']
        return
    assert r['history']==dict(listed=True,active=True)
    assert all(s[k]['peer']['status']=='idle' for k in ('after','restored','final'))
    for turn,op in [('third','attempt'),('fourth','retry')]:
        item=r[turn]
        assert item['draft'] and not item['empty'] and not item['inChat']
        assert '费用待核对' in str(item['visible']) and '费用待核对' in r[op]['error']
    if late:
        assert [(d['pending'],round(d['charged'],6),d['count']) for d in r['late']]==[(1,.019,5),(0,.032,5)]
        assert [c['actual'] for c in s['paidRestart']['charges']][2:4]==[.011,.013]
        assert r['manualModel']['changed'] and r['manual']['accepted']
        assert calls[-1]['stage']=='after-receipts' and calls[-1]['model']=='audit-blue'
        assert last['parent']['status']=='error' and '恢复中心' in last['parent']['error']
        fifth=r['fifth']
        assert '恢复中心' in str(fifth['visible']) and not fifth['inChat'] and not fifth['empty']
        if name=='recovery':assert not fifth['draft']  # first measurement did not account for the old draft
        else:assert fifth['draft'] and fifth['current'] and fifth['retained']

for name in ['../r403/team',*ledgers]:compare(name)
print('Verified 25 archive hashes, five ledger summaries, R403 reproduction and isolated recovery with synthetic receipts.')
if sys.argv[1:]==['--copies']:
    sys.path.insert(0,str(root.parent.parent))
    import matrix as m
    temp=Path(os.environ['TEMP'])
    base=temp/'eg4-r403-build'
    candidate=temp/'eg4-gpfui2-goal'
    a,b=base/'manifest.json',candidate/'candidate.json'
    assert digest(a)==source['origin'] and digest(b)==build['candidate']['sha256']
    original,adjusted=load(a),load(b)
    assert original['files']|source['after']==adjusted['files'] and adjusted['files']|source['before']==original['files']
    m.verify_files(base,original)
    m.verify_files(candidate,adjusted)
    for name,record in ledgers.items():
        d={'../r403/ipc':temp/'eg4-gpd403-goal','../r403/composer':temp/'eg4-gpuix1-goal'}.get(name,candidate)
        if d!=candidate:m.verify_files(d,original)
        p,=[p for p in d.glob('tmp/eg-sibling-*/CAOGEN_USER_DATA_DIR/request-budget-reservations.json') if digest(p)==record['sha256']]
        ledger=load(p)
        groups={s['key']:[sha256(g.encode()).hexdigest()[:12] for g in s['aggregateBudgetIds']] for s in ledger['sessions']}
        samples=data(name)['samples']
        charges=samples.get('last',samples['final'])['charges']
        assert len(ledger['reservations'])==len(charges)
        for e,c in zip(ledger['reservations'],charges):
            assert e.get('taskOwnerDigest') and e['kind']=='model'
            assert c['groups']==groups[e['sessionKey']] and e['status']==c['status'] and e['model']==c['model']
            assert all(c.get(f)==e.get(f+'Usd') for f in ('observed','actual','estimated'))
    print('Rechecked the two builds, two original reproduction copies and five temporary ledgers.')
elif sys.argv[1:]:raise SystemExit('Only --copies is supported.')
