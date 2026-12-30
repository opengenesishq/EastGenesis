"""Strict original cold-start result plus the independently checked eventual outcome.

This audits existing files only. No browser or desktop is opened.
A second selection can complete a practice run but cannot satisfy a cold start.
"""
import argparse
import json
import subprocess
import sys
from datetime import datetime
from pathlib import Path

from audit import ensure
from frozen import HERE, digest, load, verify
from matrix import checked, destination

JOBS = ['cold-1','cold-2','cold-3','cold-check']


def inspect(folder, identity):
    data = load(folder/'result.json')
    proof = load(folder/'proof.json')
    ensure(proof['source'] == identity['source'] and proof['build'] == identity['build'] and
           proof['layout'] == data['layout'] == 'browser' and proof['focus'] == 'focused' and
           proof['driver'] == digest(HERE/'exercise-live.cjs') and proof['owner'] == digest(HERE/'exercise-owner.cjs')
           and proof['exercise'] == data['exercise'] == digest(HERE/'上手'/'双开关练习.html') and
           proof['record'] == digest(folder/'result.json') and proof['unchanged'] is True, 'Chrome inputs or result')
    ensure(proof['code'] == 0 and proof['status'] == data['stage'] == 'passed' and data['ownerFocused'] == 2
           and data['nativeCheckboxes'] == 2 and data['exits'] == [0] and data['requests'] == data['sessions'] == 0
           and data['firstReleased'] is True and data['secondReleased'] is True and data['untrustedClickIgnored'] is True,
           'Practice incomplete or unsafe')
    ensure([(row['id'],row['mark'],row['count']) for row in data['changes']] ==
           [('copy','matched',1),('copy','reverted',0),('grid','matched',1),('copy','matched',2)],
           'Practice order')
    picks = data['selections']
    lengths = [sum(item['turn']==turn for item in picks) for turn in [1,2]]
    ensure(all(1<=n<=3 for n in lengths) and picks ==
           [dict(turn=t,attempt=i,ok=i==n) for t,n in enumerate(lengths,1) for i in range(1,n+1)],
           'Unexpected attempts or unreported selections')
    ensure(datetime.fromisoformat(proof['start']) < datetime.fromisoformat(proof['finish']), 'Clock order')
    return dict(record=folder.name, proof=digest(folder/'proof.json'), result=proof['record'],
                started=proof['start'], finished=proof['finish'], first=lengths[0], reopen=lengths[1],
                pageFocusLosses=data['focusLosses'], requests=data['requests'], sessions=data['sessions'])


def review(tag, trial=None):
    tag=checked(tag)
    base=HERE/tag
    folder=base if trial is None else base/checked(trial)
    front=destination(tag,'desktop')
    meta=load(front/'manifest.json')
    verify(front,meta)
    identity=load(base/'candidate.json')
    ensure(identity == dict(source=meta['inputGroupDigest'],build=meta['outputGroupDigest'],
                            support=meta['supportDigest'],manifest=digest(front/'manifest.json')), 'Identity')
    names=[folder/key for key in JOBS[:3]]
    journal=load(folder/('front-run.json' if (folder/'front-run.json').exists() else 'core-run.json'))
    jobs=journal['results'][:4]
    ensure([item['job'] for item in jobs]==JOBS and all(item['exitCode']==0 and item['ms']>0 for item in jobs[:3]),
           'Missing practice jobs')
    runs=[inspect(p,identity) for p in names]
    for left,right in zip(runs, runs[1:]):
        ensure(left['finished']<right['started'] and left['proof']!=right['proof'], 'Repeated or overlapping practice')
    for item, job in zip(runs,jobs):
        item['wrapperMs']=job['ms']
    first=sum(item['first']==1 for item in runs)
    reopened=sum(item['reopen']==1 for item in runs)
    passed=first==reopened==len(runs)==3
    strict=HERE/'check-first-read.py'
    original=subprocess.run([sys.executable,'-B','-S','-X','utf8',str(strict),str(front),*(str(p) for p in names)],
                            cwd=HERE, capture_output=True)
    ensure(original.returncode==jobs[3]['exitCode']==int(not passed), 'Strict verdict differs')
    if passed:
        ensure(json.loads(original.stdout.decode('utf-8'))==load(folder/'cold.json'), 'Strict evidence changed')
    else:
        ensure(b'A manual refresh was required' in original.stderr and not (folder/'cold.json').exists(),
               'Unexpected failure cause or conflicting certificate')
    return dict(status='passed' if passed else 'failed', scope='initial-cold-starts' if trial is None else 'isolated-repeat',
                candidate=identity,trials=3,firstReadWithoutRefresh=first,reopenedWithoutRefresh=reopened,
                practiceCompleted=len(runs), additionalSelections=sum(r['first']+r['reopen']-2 for r in runs),
                strictCheck=digest(strict),strictExit=original.returncode,
                reason='no-refresh' if passed else 'manual-refresh-required',runs=runs)


if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('tag')
    p.add_argument('--trial')
    p.add_argument('--save',action='store_true')
    args=p.parse_args()
    report=review(args.tag,args.trial)
    folder=HERE/args.tag
    if args.trial: folder=folder/args.trial
    if args.save:
        with (folder/'cold-review.json').open('x',encoding='utf-8') as f:
            f.write(json.dumps(report,indent=2,ensure_ascii=False)+'\n')
    print(report['status'],report['firstReadWithoutRefresh'],report['reopenedWithoutRefresh'],
          report['practiceCompleted'], report['strictExit'])
    raise SystemExit(report['strictExit'])
