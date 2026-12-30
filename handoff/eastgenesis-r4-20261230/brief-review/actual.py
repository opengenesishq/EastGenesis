"""Check the two native workbench batches without launching a model.
No change to their original assessment or produced files. Report even
an original failed case, as long as the source records are consistent.
"""
from pathlib import Path
from hashlib import sha256
import argparse
import json
import sys

HERE=Path(__file__).resolve().parent
sys.path.insert(0,str(HERE.parent))
import matrix as m
if not __debug__:
    raise SystemExit('Assertions are required')

def main(tag,location,reference):
    origin=m.destination(tag,'build')
    lane=m.destination(*location.split('/'))
    manifest=m.load(origin/'manifest.json')
    stamp=m.load(lane/'checked.json')
    jobs=m.load(lane/'results-index.json')
    assert m.digest(lane/'manifest.json')==m.digest(origin/'manifest.json')==stamp['input']
    assert m.load(lane/'inputs.json')==manifest
    assert m.digest(lane/'results-index.json')==stamp['trace'] and len(jobs)==stamp['jobs']
    assert [j['id'] for j in jobs if j['code']] == stamp['nonzero']
    m.verify_files(lane,manifest)
    m.verify_files(origin,manifest)
    baseline=m.load(HERE/'verification.json')
    replay=({'targetManifest':baseline['manifestSha256'],'files':baseline['inputs'],
             'outputs':{k:r['originalSha256'] for k,r in baseline['original'].items()}}
            if reference else m.load(HERE/(m.checked(tag)+'.json')))
    assert replay['targetManifest']==stamp['input']
    assert all(manifest['files'][f]==h for f,h in replay['files'].items())
    result={'origin':tag,'manifestSha256':stamp['input'],'matrixIndex':stamp['trace'],
            'nativeScoresPreserved':True,'reviewedGroups':{},'decisionFiles':{},
            'comparison':'original text' if reference else 'offline source replay',
            'launchesModel':False,'verifiedRealUserAcceptance':False}
    evidence={}
    def inspect(file):
        evidence[file]=m.digest(file)
        return m.load(file)
    for group,script in [('craft','workbench-local-model'),('transfer','workbench-transfer-local-model')]:
        scorer='scripts/'+script+'.cjs'
        assert manifest['files'][scorer]==baseline['inputs'][scorer]
        job,=[j for j in jobs if j['id']==group]
        assert job['rawLogDigest']==m.digest(lane/'logs'/(group+'.txt'))
        folder=lane/group
        rows=inspect(folder/'summary.json')
        prev=baseline['inspected'][group]
        assert [r['key'] for r in rows]==[x['key'] for x in prev['details']]
        checked=[]
        for row in rows:
            key=row['key']
            directory=folder/key
            raw=directory/'result.json'
            case=inspect(raw)
            assert case['key']==key and case['stage']==row['stage']
            assert not case.get('comparison') and not row.get('comparison')
            turn=case.get('end') or case.get('turn') or {}
            success=case['stage']=='passed'
            if success:
                assert case['outcomeVerified'] and case['posts'] and not case['rejected']
                assert all(p['status']==200 for p in case['posts'])
                assert case['exits'] and not any(case['exits'])
                assert turn['status']=='idle' and not turn['pending']
                assert [t if isinstance(t,str) else t['name'] for t in turn['tools']]==row['tools']
            assert row.get('requests',0)==len(case.get('posts',[]))
            checked.append({'key':key,'stage':case['stage'],'requests':len(case.get('posts',[])),
                'http200':sum(p['status']==200 for p in case.get('posts',[])),
                'cleanExits':sum(x==0 for x in case.get('exits',[])),
                'resultSha256':evidence[raw]})
            if key not in replay['outputs']:
                continue
            info={'stage':case['stage'],'verifiedReceipt':False}
            result['decisionFiles'][key]=info
            receipt=turn.get('receipt',{})
            if not receipt.get('outputs'):
                assert not success
                continue
            output,=receipt['outputs']
            file=directory/output['name']
            assert file.resolve().parent==directory.resolve()
            if not file.exists():
                assert not success
                continue
            evidence[file]=m.digest(file)
            proof=output.get('decision',{})
            # Preserve the complete proof for comparison without copying private paths or user text.
            # The model's finding and the source fingerprints/line order are both included.
            proof_hash=sha256(json.dumps(proof,sort_keys=True,ensure_ascii=False,separators=(',',':')).encode('utf-8'))
            info.update(fileSha256=evidence[file],sameAsReferenceText=evidence[file]==replay['outputs'][key],
                proofSha256=proof_hash.hexdigest(),bytes=file.stat().st_size,
                finding=proof.get('finding'),modelFinding=proof.get('modelFinding'),
                checkedBy=proof.get('check'),citations=receipt.get('citedSources'))
            info['verifiedReceipt']=bool(receipt.get('confirmed')==1 and receipt.get('failed')==0 and
                receipt.get('pending')==0 and output.get('readback')=='same' and
                output.get('fingerprint')==evidence[file][:12] and output.get('bytes')==file.stat().st_size)
            if success:
                assert info['verifiedReceipt'] and proof.get('sources')
                assert len(proof['sources'])==info['citations']['total']==info['citations']['complete']
                assert all(s['lines'] and len(s['fingerprint'])==12 for s in proof['sources'])
        failed=[c['key'] for c in checked if c['stage']!='passed']
        assert bool(failed)==bool(job['code'])
        result['reviewedGroups'][group]={'total':len(rows),'passed':len(rows)-len(failed),'failed':failed,
            'requests':sum(c['requests'] for c in checked),'cases':checked,
            'summarySha256':evidence[folder/'summary.json'],'scorerSha256':manifest['files'][scorer]}
    assert all(m.digest(k)==h for k,h in evidence.items())
    result['preservedFiles']=len(evidence)
    m.save(HERE/(tag+'-native.json'),result)
    for group,s in result['reviewedGroups'].items():print(group,s['passed'],s['total'],s['failed'])
    for key,info in result['decisionFiles'].items():print(key,info)

if __name__=='__main__':
    ap=argparse.ArgumentParser()
    ap.add_argument('tag')
    ap.add_argument('--lane')
    ap.add_argument('--baseline',action='store_true')
    parsed=ap.parse_args()
    main(parsed.tag,parsed.lane or parsed.tag+'/gpu',parsed.baseline)
