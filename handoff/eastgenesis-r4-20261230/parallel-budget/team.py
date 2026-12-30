"""Check two interrupted child requests against shared task limits and model changes.
Usage: python -B -S -X utf8 .../team.py [isolated-clone-tag]
No argument checks saved evidence only. A tag imports a fresh run with a pinned manifest.
"""
from pathlib import Path
from hashlib import sha256
import json,sys,math
if not __debug__:raise SystemExit('Assertions required')
HERE=Path(__file__).resolve().parent
sys.path.insert(0,str(HERE.parent))
import matrix as m

def check(r):
    checks=[]
    assert r['stage']=='recorded' and r['exits']==[0,0] and r['bad']==0 and not r.get('error')
    assert all(r[label]['accepted'] is True for label in ('first','second','during','fourth'))
    checks.append('two clean exits, no unexpected endpoint')
    calls=r['calls']
    assert len(calls)==5 and [c['n'] for c in calls]==[1,2,3,4,5]
    assert sorted(c['tag'] for c in calls)==['NOTE-711','NOTE-712','PEER-701','PEER-702','PEER-705']
    assert [c['model'] for c in calls]==['audit-red','audit-blue','audit-red','audit-red','audit-red']
    assert [c['closedEarly'] for c in calls]==[False,False,True,True,False]
    assert [c['stage'] for c in calls]==['baseline','switch','dispatch','dispatch','active-switch']
    start=max(c['at'] for c in calls[2:4])
    end=min(c['end'] for c in calls[2:4])
    assert start<calls[4]['at']<=calls[4]['end']<end
    checks.append('third peer request completed inside overlapping child streams')
    s=r['samples']
    assert set(s)=={'first','second','parallel','bothHeld','interrupted','after','restored','final'}
    for label,post,spent,reserved,unknown in [
        ('first',1,.002,0,0),('second',2,.006,0,0),('parallel',4,.006,2,0),('bothHeld',5,.008,2,0),
        ('interrupted',5,.008,0,2),('after',5,.008,0,2),('restored',5,.008,0,2),('final',5,.008,0,2)]:
        snapshot=s[label]
        records=snapshot['charges']
        assert post==snapshot['posts']==len(records)
        assert all(c['scoped'] and c['groups'] for c in records)
        assert all(c['model']==calls[i]['model'] for i,c in enumerate(records))
        assert len([c for c in records if c['status']=='settled'])==post-reserved-unknown
        assert [c['actual'] for c in records if c['status']=='settled']==[.002,.004,.002][:post-reserved-unknown]
        assert len([c for c in records if c['status']=='reserved'])==reserved
        assert len([c for c in records if c['status']=='unknown'])==unknown
        for item in [snapshot['peer'],snapshot['parent']]:
            b=item['b']
            assert item['goal'] and item['tools']==0 and b['bound'] and b['cutoff']
            assert b['cap']==r['cap']==2.25 and math.isclose(b['spent'],spent,abs_tol=1e-10)
            assert b['reserved']==reserved and b['unknown']==unknown
            assert math.isclose(b['held'],sum(c['estimated'] for c in records if c['status']=='reserved'),abs_tol=1e-10)
            assert math.isclose(b['uncertain'],sum(c['estimated'] for c in records if c['status']=='unknown'),abs_tol=1e-10)
            if unknown:assert b['state']=='unknown' and 'remaining' not in b
            else:assert b['state']=='available' and math.isclose(b['remaining'],b['cap']-b['spent']-b['held'],abs_tol=1e-10)
        if reserved:
            assert snapshot['parent']['plan']==['running','running','waiting']
            assert sorted(i['step'] for i in snapshot['children'])==['back','front']
            assert all(c['status']=='running' and c['goal'] and c['b']==snapshot['peer']['b'] for c in snapshot['children'])
        if unknown:
            assert records==s['interrupted']['charges']
        checks.append('balanced '+label)
    assert s['parallel']['peer']['model']=='audit-blue' and s['bothHeld']['peer']['model']=='audit-red'
    assert s['parallel']['peer']['b']['held']==s['bothHeld']['peer']['b']['held']==s['final']['peer']['b']['uncertain']>0
    assert sorted(i['step'] for i in r['interrupt'] if i['returned'])==['back','front']
    checks.append('two interrupted requests retain full holds')
    charges=s['final']['charges']
    assert len(set.intersection(*(set(c['groups']) for c in charges)))==1
    assert [c['observed'] for c in charges if 'observed' in c]==[.0006]
    assert all('actual' not in c for c in charges if c['status']=='unknown')
    checks.append('partial usage preserved without assigning a final price')
    for label in ('attempt','retry'):
        assert r[label]['changed'] is False and 'budget' in r[label]['error'].lower()
    assert all(s[label]['peer']['model']=='audit-red' for label in ('after','restored','final'))
    assert s['restored']['peer']['turns']==3 and s['final']['peer']['turns']==4
    assert s['final']['peer']['status']=='error' and '费用待对账' in s['final']['peer']['error']
    checks.append('model change refused on both sides of restart and fourth turn blocked before sending')
    assert all(s[label]['parent']['dag']=='failed' for label in ('after','restored','final'))
    assert all(c['step'] in ('front','back') for snap in s.values() for c in snap['children'])
    checks.append('no downstream verification or automatic retry reached the provider')
    return dict(checks=checks,overlapMs=end-start,posts=len(calls),unknown=2,spentUsd=.008,
        heldUsd=s['final']['peer']['b']['uncertain'],partialUsd=.0006,switches=2,rejectedSwitches=2,
        preRestartChildSessions=len(s['after']['children']))

def main():
    origin=m.load(HERE/'r403.json')
    if len(sys.argv)==1:
        r=m.load(HERE/'team.json')
        assert r['manifestSha256']==r['manifest']==origin['manifestSha256']
        assert m.digest(HERE/'team.cjs')==r['probe'] and m.digest(Path(__file__))==r['verifier']
        assert r['verification']==check(r)
        assert not r['externalBillingVerified'] and r['syntheticTraffic'] and not r['nativeModel']
    else:
        d=m.destination(sys.argv[1],'goal')
        manifest=m.load(d/'manifest.json')
        m.verify_files(d,manifest)
        r=m.load(d/'team.json')
        assert r['manifest']==m.digest(d/'manifest.json')==origin['manifestSha256']
        assert r['main']==manifest['outputs']['out/main/index.js'] and r['probe']==m.digest(d/'team.cjs')
        assert all(manifest['files'][k]==v for k,v in origin['files'].items())
        ledger,=d.glob('tmp/eg-sibling-*/CAOGEN_USER_DATA_DIR/request-budget-reservations.json')
        actual=m.load(ledger)
        assert len(actual['reservations'])==len(r['samples']['final']['charges'])
        for entry,c in zip(actual['reservations'],r['samples']['final']['charges']):
            assert entry['kind']=='model' and entry['taskOwnerDigest']
            assert entry['status']==c['status'] and entry['model']==c['model']
            assert all(c.get(k)==entry.get(k+'Usd') for k in ['observed','actual','estimated'])
            match,=[t for t in actual['sessions'] if t['key']==entry['sessionKey']]
            assert c['groups']==[sha256(g.encode()).hexdigest()[:12] for g in match['aggregateBudgetIds']]
        r.update(manifestSha256=r['manifest'],origin='r403',rawSha256=m.digest(d/'team.json'),
            verifier=m.digest(Path(__file__)),ledgerSha256=m.digest(ledger),verification=check(r),syntheticTraffic=True,
            nativeModel=False,externalBillingVerified=False,realUser=False)
        for file in ('team.json','team.cjs'):
            if (HERE/file).exists():raise FileExistsError(file)
        (HERE/'team.cjs').write_bytes((d/'team.cjs').read_bytes())
        with (HERE/'team.json').open('x',encoding='utf8',newline='\n') as f:
            f.write(json.dumps(r,ensure_ascii=False,indent=2)+'\n')
    print('Verified',r['origin'],r['manifest'],r['verification'])
if __name__=='__main__':main()
