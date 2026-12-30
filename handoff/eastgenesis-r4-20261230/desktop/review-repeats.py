"""Read-only check of the R403 follow-ups. Never upgrades the original verdict.

Requires the retained Windows clones. Run with --save once, then omit it to
compare. Exit 1 means the original candidate still failed. A traceback means
that the evidence was missing or did not match.
"""
import argparse
import json
import runpy
import subprocess
import sys
from datetime import datetime

from audit import ensure
from first_cold import inspect, review as cold
from frozen import HERE, digest, load, verify
from matrix import destination

summary=runpy.run_path(str(HERE/'repeat-first.py'))['summarize']
reference=HERE/'r403'
experiment=HERE/'r403wa'


def run_group(base,scope,expected):
    folder=base/'low'
    jobs=load(folder/'jobs.json')
    meta=load(base/'candidate.json')
    front=destination(base.name,'desktop')
    inventory=load(front/'manifest.json')
    verify(front,inventory)
    ensure(meta==jobs['candidate']==dict(manifest=digest(front/'manifest.json'),
        source=inventory['inputGroupDigest'],build=inventory['outputGroupDigest'],support=inventory['supportDigest']),
        'Candidate differs')
    ensure(jobs['status']=='finished' and jobs['scope']==scope and jobs['unchanged']
           and jobs['originalCold']==digest(reference/'cold-review.json')
           and jobs['originalRevoke']==digest(reference/'core/raw/desktop/revoke/result.json')
           and jobs['load']==summary(folder/'resource-samples.jsonl'),'Unverified group')
    ensure([(r['job'],r['exitCode']) for r in jobs['results']]==expected and
           all(r['ms']>0 for r in jobs['results']), 'Job order or return code')
    ensure(jobs['results'][:4]==load(folder/'core-run.json')['results'], 'Cold-start journal')
    return jobs,inventory


def incomplete(jobs):
    base=reference/'low'
    ensure(jobs['cold']=='incomplete' and not (base/'cold.json').exists()
           and not (base/'cold-review.json').exists(), 'Unexpected cold certificate')
    lead=[inspect(base/key,jobs['candidate']) for key in ['cold-1','cold-2']]
    folder=base/'cold-3'
    proof=load(folder/'proof.json')
    data=load(folder/'result.json')
    for key in ('source','build'):
        ensure(proof[key]==jobs['candidate'][key],key)
    ensure([(r['first'],r['reopen']) for r in lead]==[(1,1),(1,2)],'Unexpected selection history')
    ensure(jobs['started']<lead[0]['started']<lead[0]['finished']<lead[1]['started']<lead[1]['finished']
           <proof['start']<proof['finish']<jobs['finished'], 'Interleaved practice')
    ensure(proof['layout']=='browser' and proof['focus']=='focused' and proof['code']==1 and proof['status']=='failed'
           and proof['record']==digest(folder/'result.json') and proof['unchanged']
           and proof['exercise']==data['exercise']==digest(HERE/'上手/双开关练习.html')
           and proof['driver']==digest(HERE/'exercise-live.cjs') and proof['owner']==digest(HERE/'exercise-owner.cjs')
           and data['stage']=='launch' and not data.get('ownerFocused') and not data['selections'] and not data['changes']
           and not data['requests'] and 'Expected values to be strictly equal' in data['error'], 'Launch evidence')
    check=subprocess.run([sys.executable,'-B','-S','-X','utf8',str(HERE/'check-first-read.py'),
        str(destination('r403','desktop')),*(str(base/('cold-'+str(i))) for i in (1,2,3))],capture_output=True)
    ensure(check.returncode==1 and b'A manual refresh was required' in check.stderr, 'Strict check differed')
    return dict(status='failed',scheduled=3,practiceCompleted=2,firstReadWithoutRefresh=2,reopenedWithoutRefresh=1,
                noSelection=1,launchProof=digest(folder/'proof.json'),strictExit=1,runs=lead)


def diagnostic(label,jobs):
    d=reference/label
    proof=load(d/'proof.json')
    native=load(d/'native-phases.json')
    raw=load(d/'result.json')
    ensure(proof['status']=='diagnosed' and proof['scope']=='diagnostic-only' and proof['exit']==0
           and proof['candidate']==jobs['candidate'] and proof['unchanged']
           and proof['originalCold']==jobs['originalCold'] and proof['result']==digest(d/'result.json')
           and proof['native']==digest(d/'native-phases.json') and raw['selections']==[proof['selection']]
           and raw['requests']==0 and raw['ownerFocused']==1 and raw['exits']==[0], 'Trace changed')
    for name,h in proof['files'].items():
        ensure(digest((d if name in ('observe-owner.cjs','diagnose-preview.cjs') else HERE)/name)==h,'Trace code')
    ensure(not native['issues'] and len(native['workers'])==1,'UIA issue')
    w=native['workers'][0]
    calls=w['calls']
    ensure([(r['op'],r['outcome']) for r in calls]==[('list','ok'),('observe','browser-pending'),
           ('observe','closed-before-reply')] and all(r['owned'] and r['sameTarget'] and r['ownerFocused']
           for r in calls[1:]), 'Unexpected native calls')
    ensure(not calls[-1]['focusedAtClose'] and any(e['event']=='blur' and calls[-1]['start']<=e['at']<=w['closedAt']
           for e in native['events']) and not proof['selection']['ok'] and
           proof['selection']['after']==dict(code='cancelled',hidden=False,focus=False),'Focus cancellation')
    return dict(file=digest(d/'proof.json'),selection=proof['selection'],firstPendingMs=calls[1]['firstByteMs'],
                closedSecondMs=calls[2]['abortedAfter'],started=proof['started'],finished=proof['finished'])


def revoke(jobs,meta):
    base=reference/'low/revoke'
    proof=load(base/'proof.json')
    report=load(base/'raw/report.json')
    record=base/'raw/desktop/revoke/result.json'
    data=load(record)
    previous=load(reference/'core/raw/desktop/revoke/result.json')
    ensure(previous['failure']=='Missing approval 0' and not previous['approvals'] and not previous['posts'] and any(
           'EPERM' in s['error'] and 'command-write.lock' in s['error'] for s in previous['details']['sessions']),
           'First failure changed')
    ensure(proof['manifest']==jobs['candidate']['manifest'] and proof['unchanged'] and
           proof['result']==digest(base/'raw/report.json') and proof['status']==report['status']=='passed' and
           report['driverDigest']==proof['driver']==digest(HERE/'run.cjs') and proof['wrapper']==digest(HERE/'frozen.py')
           and proof['groups']==report['selected']==['desktop=revoke'] and report['entriesUnchanged'] and
           all((meta['files']|meta['outputs'])[k]==v for k,v in report['entryDigests'].items()),'Revoke runner')
    ensure(data['stage']=='passed' and data['exits']==[0] and data['saved']==0 and data['followupBlocked'] and
           data['consentInvalidated'] and data['evidence']['decisions']==['deny'] and
           data['evidence']['tools'][0]['effect']=='abandoned' and not data['unexpected'] and
           len(data['approvals'])==len(data['posts'])==1 and not data['posts'][0]['privateData'] and
           not data['posts'][0]['auth'] and data['receipt']['steps'][0]['outcome']=='cancelled', 'Revoke effect')
    return dict(status=data['stage'],saved=data['saved'],followupBlocked=True,consentInvalidated=True,
                observedApprovals=len(data['approvals']),ms=data['ms'],record=digest(record),proof=digest(base/'proof.json'))


def compare():
    common=[('cold-'+str(i),0) for i in (1,2)]
    base,meta=run_group(reference,'independent-reproduction',common+[
        ('cold-3',1),('cold-check',1),('low-trace-1',0),('low-trace-2',0),('revoke',0)])
    alt,changed=run_group(experiment,'experimental-cold-reproduction',common+[('cold-3',0),('cold-check',0)])
    first=load(reference/'first-crosscheck.json')
    original=load(reference/'cold-review.json')
    samples=summary(reference/'resource-samples.jsonl')
    ensure(first['status']=='failed' and first['candidate']==base['candidate'] and first['chromeFirstRead']==0 and
           first['coldEvidence']==base['originalCold'] and first['failures'][0]['sha256']==base['originalRevoke']
           and datetime.fromisoformat(original['runs'][-1]['finished'])<datetime.fromisoformat(samples['start']),
           'Initial evidence')
    ensure(alt['baseline']==digest(reference/'low/jobs.json') and base['finished']<alt['started'],'Order')
    change=load(experiment/'change.json')
    source=change['source']
    warm=reference/'warm1'
    proof=load(warm/'proof.json')
    ensure(source==alt['changedSource']=='src/main/ipc/desktop-assist-handlers.ts'
           and proof['origin']==change['original']==base['candidate']['manifest']
           and proof['patch']==digest(warm/'proposal.patch') and change['evidence']==digest(warm/'proof.json')
           and proof['source']==meta['files'][source]==change['before'] and change['after']==proof['experiment']
           and {**meta['files'],source:change['after']}==changed['files'] and meta['support']==changed['support']
           and [(row['id'],row['code']) for row in change['build']]==[('npm_build',0),('npm_typecheck',0)],
           'Experimental build differs')
    for key,n in [('original',12),('experiment',12),('stock',52),('additional',5)]:
        p=warm/(key+'.json')
        r=load(p)
        ensure(digest(p)==proof['reports'][key] and r['passed']==r['total']==n,'Simulation evidence')
    lock=reference/'lock-v2'
    guard=load(lock/'proof.json')
    ensure(guard['candidate']==base['candidate'] and guard['input']==meta['files']['src/main/project-workspace/ledger-shadow-lock.ts']
           and guard['diff']==digest(lock/'proposal.patch') and guard['output']==digest(lock/'results.json')
           and guard['physicalCases']==len(load(lock/'results.json')['cases'])==15 and
           all(r['peak']==1 and r['executed']==r['requests']==10 and not r['failures'] for r in guard['contention'].values()),
           'Lock evidence')
    for key,n in [('original',12),('experiment',20)]:
        r=guard['checks'][key]
        ensure(r['cases']==digest(lock/(key+'.json')) and r['passed']==n and r['total']==20,'Lock tests')
    verified=cold('r403wa','low')
    ensure(verified==load(experiment/'low/cold-review.json') and verified['status']=='passed'
           and alt['cold']==digest(experiment/'low/cold-review.json'), 'Experimental run')
    traces=[diagnostic('low-trace-'+n,base) for n in ('1','2')]
    ensure(load(reference/'low/core-run.json')['finished']<traces[0]['started']<traces[0]['finished']<
           traces[1]['started']<traces[1]['finished']<load(reference/'low/revoke/proof.json')['started'],'Trace order')
    return dict(status='failed',scope='R403 follow-up evidence only',candidate=base['candidate'],
        initialCrosscheck=digest(reference/'first-crosscheck.json'),initialColdHasCpuSamples=False,
        originalJournal=alt['baseline'],originalLoad=base['load'],originalRepeat=incomplete(base),
        diagnostics=traces,revokeRepeat=revoke(base,meta),lockExperiment=digest(lock/'proof.json'),
        alternateCandidate=alt['candidate'],alternateJournal=digest(experiment/'low/jobs.json'),
        alternateLoad=alt['load'],alternateRepeat=verified,alternateGuard=change['evidence'],
        thirdReadObservedInFullPractice=None,causalImprovementEstablished=False)


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--save',action='store_true')
    args=parser.parse_args()
    report=compare()
    path=reference/'repeat-review.json'
    if args.save:
        with path.open('x',encoding='utf-8') as file:
            file.write(json.dumps(report,ensure_ascii=False,indent=2)+'\n')
    else:
        ensure(load(path)==report,'Stored follow-up evidence changed')
    print('verified',report['status'],'same build',report['originalRepeat']['status'],
          'revoke',report['revokeRepeat']['status'],'alternate',report['alternateRepeat']['status'])
    raise SystemExit(int(report['status']!='passed'))
