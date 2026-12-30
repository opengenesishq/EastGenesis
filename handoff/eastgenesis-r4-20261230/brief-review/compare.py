"""Match the 16 decision replays to real files produced by both local runs.
Requires each candidate's signed-off matrix and the two workbench audit files.
Reads only the temporary test copies and compact, local audit reports.
"""
from collections import Counter
from hashlib import sha256
from pathlib import Path
import argparse
import json
import sys

HERE=Path(__file__).resolve().parent
sys.path.insert(0,str(HERE.parent))
import matrix as m
if not __debug__:raise SystemExit('Validation requires assertions')

GROUPS={'craft':('craft','workbench-local-model',1),
        'transfer':('transfer','workbench-transfer-local-model',1),
        'boundary':('boundary','decision-boundary-local-model',10),
        'evidence-local':('decision-local','decision-evidence-local-model',4)}

def proof_digest(value):
    return sha256(json.dumps(value,sort_keys=True,ensure_ascii=False,separators=(',',':')).encode('utf8')).hexdigest()

def inspect(tag,replay,baseline):
    lane=m.destination(tag,'gpu')
    native=m.load(HERE/(m.checked(tag)+'-native.json'))
    manifest=m.load(lane/'manifest.json')
    sha=m.digest(lane/'manifest.json')
    assert sha==native['manifestSha256']==replay['baseline' if baseline else 'targetManifest']
    assert sha==m.digest(m.destination(tag,'build')/'manifest.json')
    assert native['nativeScoresPreserved'] and native['origin']==tag
    stamp=m.load(lane/'checked.json')
    assert stamp['input']==sha and stamp['trace']==native['matrixIndex']==m.digest(lane/'results-index.json')
    assert m.load(lane/'inputs.json')==manifest
    m.verify_files(lane,manifest)
    jobs=m.load(lane/'results-index.json')
    assert len(jobs)==stamp['jobs'] and stamp['nonzero']==[j['id'] for j in jobs if j['code']]
    result={'tag':tag,'manifestSha256':sha,'indexSha256':stamp['trace'],'groups':{},'decisions':[]}
    evidence={}
    def read(p):
        evidence[p]=m.digest(p)
        return m.load(p)
    for group,(job,scorer,size) in GROUPS.items():
        folder=lane/group
        rows=read(folder/'summary.json')
        by_key={x['key']:x for x in rows}
        assert len(rows)==len(by_key)
        item,=[j for j in jobs if j['id']==job]
        assert item['rawLogDigest']==m.digest(lane/'logs'/(job+'.txt'))
        failed=[x['key'] for x in rows if x['stage']!='passed']
        assert bool(failed)==bool(item['code'])
        script='scripts/'+scorer+'.cjs'
        script_sha=manifest['files'][script]
        chosen=[x for x in replay['cases'] if x['group']==group]
        assert len(chosen)==size and len({x['key'] for x in chosen})==size
        if group in native['reviewedGroups']:
            batch=native['reviewedGroups'][group]
            assert batch['summarySha256']==evidence[folder/'summary.json'] and batch['scorerSha256']==script_sha
            assert batch['total']==len(rows) and batch['failed']==failed
        else:
            assert set(by_key)=={x['key'] for x in chosen}
        result['groups'][group]={'total':len(rows),'passed':len(rows)-len(failed),'failed':failed,
            'scorerSha256':script_sha,'requests':sum(x['requests'] for x in rows),
            'summarySha256':evidence[folder/'summary.json']}
        for ref in chosen:
            key=ref['key']
            assert key.isalpha()
            row=by_key[key]
            directory=folder/key
            case=read(directory/'result.json')
            assert case['key']==key and case['stage']==row['stage'] and not case.get('comparison')
            if group!='craft':assert row['spec']==case['spec']==script_sha
            assert case['posts'] and len(case['posts'])==row['requests']
            assert all(p['status']==200 for p in case['posts']) and not case['rejected']
            assert case['exits'] and all(x==0 for x in case['exits'])
            turn=case.get('end') or case['turn']
            assert turn['status']=='idle' and turn['pending']==0
            tools=[v if isinstance(v,str) else v['name'] for v in turn['tools']]
            assert tools[-2:]==['write_file','read_file'] and tools.count('write_file')==1
            receipt=turn['receipt']
            assert receipt['confirmed']==1 and receipt['pending']==receipt['failed']==0
            output,=receipt['outputs']
            file=directory/output['name']
            assert file.resolve().parent==directory.resolve() and output['readback']=='same'
            assert file.stat().st_size==output['bytes']
            evidence[file]=m.digest(file)
            assert evidence[file][:12]==output['fingerprint']
            proof=output['decision']
            count=len(proof['sources'])
            assert receipt['citedSources']=={'complete':count,'total':count}
            assert count and all(s['lines'] and len(s['fingerprint'])==12 for s in proof['sources'])
            if group in native['reviewedGroups']:
                a=native['decisionFiles'][key]
                assert a['verifiedReceipt'] and a['fileSha256']==evidence[file] and a['proofSha256']==proof_digest(proof)
            else:
                assert file.read_text('utf8').splitlines()[-1]==case['verdict']
            if baseline:
                assert ref['originalSha256']==evidence[file] and ref['originalStage']==row['stage']
            result['decisions'].append({'group':group,'key':key,'stage':row['stage'],'model':case['model'],
                'requests':row['requests'],'fileSha256':evidence[file],'proofSha256':proof_digest(proof),
                'resultSha256':evidence[directory/'result.json'],'readback':'same',
                'sameAsReplay':evidence[file]==ref['originalSha256' if baseline else 'newTextSha256']})
    assert all(m.digest(p)==h for p,h in evidence.items())
    result['uniqueCases']=sum(x['total'] for x in result['groups'].values())
    result['uniquePassed']=sum(x['passed'] for x in result['groups'].values())
    result['requests']=sum(x['requests'] for x in result['groups'].values())
    assert result['uniqueCases']==34 and len(result['decisions'])==16
    return result

def main(original,target):
    replay=m.load(HERE/(m.checked(target)+'.json'))
    assert replay['target']==target and not replay['nativeModelInvoked'] and not replay['newReceipt']
    assert Counter(x['group'] for x in replay['cases'])=={g:v[-1] for g,v in GROUPS.items()}
    old=inspect(original,replay,True)
    new=inspect(target,replay,False)
    for group in GROUPS:assert old['groups'][group]['scorerSha256']==new['groups'][group]['scorerSha256']
    pairs=list(zip(old['decisions'],new['decisions']))
    for a,b in pairs:assert all(a[k]==b[k] for k in ('key','group','model'))
    records={'original':old,'candidate':new,'nativeScoresPreserved':True,'humanAcceptance':False,
             'decisionSubset':len(pairs),'filesMatchingReplay':sum(b['sameAsReplay'] for _,b in pairs),
             'unchangedProofs':sum(a['proofSha256']==b['proofSha256'] for a,b in pairs),
             'changedText':[b['key'] for a,b in pairs if a['fileSha256']!=b['fileSha256']]}
    m.save(HERE/(target+'-comparison.json'),records)
    print(original,old['uniquePassed'],old['requests'],target,new['uniquePassed'],new['requests'])
    print({k:v for k,v in records.items() if k not in ('original','candidate')})

if __name__=='__main__':
    args=argparse.ArgumentParser()
    args.add_argument('original')
    args.add_argument('target')
    ns=args.parse_args()
    main(ns.original,ns.target)
