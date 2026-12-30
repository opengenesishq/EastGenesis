"""Read-only verification of the saved 28- and 37-case concurrency suites.
No network, subprocesses or private application profile are used.
"""
from pathlib import Path
from hashlib import sha256
import argparse
import json

if not __debug__:
    raise SystemExit('Assertions are required')

BASE=Path(__file__).resolve().parent
REPO=BASE.parents[2]

def digest(path):
    return sha256(path.read_bytes()).hexdigest()

def load(name):
    return json.loads((BASE/name).read_text('utf-8-sig'))

def verify_file(name,meta,expected):
    assert Path(name).name==name and digest(BASE/name)==meta['sha256'],name
    case=load(name)
    checks=case['checks']
    assert len({r['key'] for r in checks})==len(checks)==expected
    assert [r['key'] for r in checks if not r['passed']]==case['failed']
    assert meta['passed']==expected-len(case['failed'])
    assert meta['loopbackPosts']==case['accepted']==sum(r['sends'] for r in checks)
    assert meta['external']==case['external']==0
    if 'failed' in meta:assert case['failed']==meta['failed']
    for field in ['events','attempts']:
        if field in meta:assert sum(r['attempts'][field] for r in checks)==meta[field]
    for row in checks:
        assert row['attempts']['valid']
        assert row['sends']==sum(e['type']=='received' for e in row['events'])
    return {r['key']:r for r in checks}

def check_new(results):
    race=results['interleave-overrun']
    assert race['sends']==1 and race['recorded']==.85
    assert race['states']==[['model:a','settled',.85,None],['model:b','released',0,None]]
    events=[(e['type'],e['name']) for e in race['events']]
    assert events.index(('begin-complete','a')) < events.index(('release-wire','b')) < events.index(('durable-complete','a'))
    assert ('send','b') not in events
    assert results['overlap-eight']['sends']==5
    assert results['overrun-with-room']['sends']==results['interleave-peer-goal']['sends']==2
    assert results['interleave-month']['sends']==1
    for row in list(results.values())[28:]:
        assert row['before']['blocked'] and row['peer']=={'hits':0,'accepted':False}
        assert row['afterRecovery']['a']=='unknown' and row['afterRecovery']['blocked']
    for key in ('throw','nan','infinite','negative','undefined'):
        row=results[key]
        assert row['before']['status']=='unknown' and row['attempts']['events']==2
    for key in ('budget-write','partial-budget','both-fail'):
        row=results[key]
        assert row['newProcess']=={'seen':[1,0],'status':'unknown'}
        assert row['before']['status']=='reserved' and row['afterRecovery']['recovered']==1
    incomplete={k for k,v in results.items() if v['attempts']['events']!=2*v['attempts']['attempts']}
    assert incomplete=={'interleave-failed-save','new-admission-failed-write','sql-write','both-fail'}

def run(source):
    old=load('index.json')
    new=load('index37.json')
    assert old['baseManifestSha256']==new['baseManifestSha256'] and old['after']==new['before']
    assert old['before']==new['r402']
    assert new['priorIndexSha256']==digest(BASE/'index.json')
    assert not new['realUser'] and not new['gpuRequested'] and not new['providerInvoice']
    assert new['integrated'] and old['integrated']
    assert len(old['beforeRuns'])==2 and len(old['afterRuns'])==3
    first=[]
    for name,meta in {**old['beforeRuns'],**old['afterRuns'],old['integratedRun']['file']:old['integratedRun']}.items():
        cases=verify_file(name,meta,28)
        assert meta['passed']==(14 if name in old['beforeRuns'] else 28)
        first=first or list(cases)
        assert first==list(cases)
    expected={'r402':16,'race':31,'corrected':37,'worktree':37}
    assert set(new['batches'])==set(expected)
    assert sorted(new['results'])==sorted(n for files in new['batches'].values() for n in files)
    keys=None
    for label,count in expected.items():
        files=new['batches'][label]
        assert len(files)==(1 if label=='worktree' else 2)
        for name in files:
            meta=new['results'][name]
            cases=verify_file(name,meta,37)
            keys=keys or list(cases)
            assert keys==list(cases) and keys[:28]==first
            assert meta['passed']==count
            assert meta['failed']==new['results'][files[0]]['failed']
            if count==37:check_new(cases)
            if label=='r402':
                assert cases['interleave-overrun']['recorded']==1.35 and cases['interleave-overrun']['sends']==2
        print(label,len(files),'runs',count,'/ 37')
    assert new['regressionCount']==sum(r['checks'] or 0 for r in new['regressions'].values())==263
    assert all(r['code']==0 for r in new['regressions'].values()) and 'types' in new['regressions']
    if source:
        for file,sha in new['after'].items():
            assert digest(REPO/file)==sha, file+' differs from this tested revision'
        print('Matched all',len(new['after']),'current source and test hashes.')
    print('Verified 13 saved runs. Historical failures preserved. No new HTTP calls.')

if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--source',action='store_true')
    run(parser.parse_args().source)
