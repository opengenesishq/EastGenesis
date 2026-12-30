"""Cross-check original desktop records without certifying any failed gate.

Requires the same foreground/background clones as the original tests. Does not
start any windows. A refused strict certificate must remain refused.
"""
import argparse
import json
import runpy
from pathlib import Path

from audit import audit, ensure
from first_cold import review as cold_review
from frozen import HERE, digest, load, verify
from matrix import checked, destination

strict = runpy.run_path(str(HERE / 'recheck-candidate.py'))
scenes = runpy.run_path(str(HERE / 'review-scenarios.py'))


def review(tag):
    base = HERE / checked(tag)
    front = destination(tag,'desktop')
    back = destination(tag+'-bg','desktop')
    origin = destination(tag,'build')
    meta = load(origin/'manifest.json')
    verify(origin,meta)
    verify(front,meta)
    verify(back,meta)
    candidate = load(base/'candidate.json')
    ensure(candidate['manifest'] == digest(origin/'manifest.json') == digest(front/'manifest.json')
           == digest(back/'manifest.json'), 'Candidate identity')
    cold = cold_review(tag)
    detail = scenes['review'](tag)
    ensure(cold == load(base/'cold-review.json') and detail == load(base/'scenario-review.json')
           and candidate == cold['candidate'] == detail['candidate'], 'Review mismatch')
    ensure(scenes['markdown'](detail,tag) == (base/'场景明细.md').read_text('utf-8'), 'Table changed')
    journal = {'offline':strict['journal'](base,'offline',['offline'])}
    offline = audit(back,[base/'offline'],'offline')
    ensure(offline == load(base/'offline'/'share'/'audit.json') and len(offline['scripts'])==19, 'Background')
    sample = strict['office_sample'](base,candidate)
    office = load(base/'offline'/'office-native.json')
    scripts = list(offline['scripts'])
    group_status = {}
    for lane in ('core','extra'):
        journal[lane] = digest(base/(lane+'-run.json'))
        proof = load(base/lane/'proof.json')
        raw = base / lane / 'raw'
        record = load(raw/'report.json')
        ensure(detail['evidence'][lane+'Journal']==journal[lane], 'Journal mismatch')
        ensure(all(meta['files'].get(name,meta['outputs'].get(name,meta['support'].get(name)))==value
                   for name,value in record['entryDigests'].items()), 'Script inputs')
        n=detail['counts'][lane]
        state='passed' if n['passed']==n['total'] else 'failed'
        ensure(state==record['status']==proof['status'], 'Scope mismatch')
        group_status[lane]=state
        if state=='passed':
            ensure(audit(front,[base/lane],lane)==load(base/lane/'share'/'audit.json'), 'Audit mismatch '+lane)
        else:
            ensure(not (base/lane/'share'/'audit.json').exists(), 'Failed group cannot have a passing audit')
        if lane=='core':
            native=load(raw/'desktop-assist-native.out.txt')
            preview=[json.loads(line) for line in (raw/'desktop-assist-preview.out.txt').read_text('utf-8').splitlines() if line]
            ensure(native['checks']=='passed' and native['saved']==1 and not native['otherWindowWrites'] and
                   native['passwordExcluded'] and native['renamedTargetRejected'] and native['staleRefRejected'], 'Native')
            ensure([w['app'] for w in preview]==['WinForms','Chrome','Chrome'] and all(
                w['overlaidBeforeSerialization'] and w['modelReceivesNoChangesOrPixels'] and w['scopedChange']
                for w in preview[:2]) and preview[-1]['revertedByForm'] and preview[-1]['unconfirmed']
                and preview[-1]['saves']==0 and preview[-1]['writeAttempts']==1, 'Preview')
            scripts.extend(['desktop-assist-native','desktop-assist-preview'])
    ensure(len(scripts)==len(set(scripts))==21, 'Unique scripts')
    posts,lesson,unexpected,exposed=0,0,0,0
    histories,returned,saved,failed,blocked=[],[],[],[],[]
    for row in detail['cases']:
        path = base / row['record']
        case = load(path)
        ensure(digest(path)==row['sha256'], 'Result changed')
        key=row['id']
        if not row['passed']:
            failed.append(dict(group=row['group'],id=key,stage=row['stage'],sha256=row['sha256']))
        if row['group']=='lesson':
            lesson+=case['requests']
            continue
        posts+=len(case['posts'])
        unexpected+=case['unexpected']
        exposed+=sum(p['privateData'] is not False or p['auth'] is not False for p in case['posts'])
        if not row['passed']: continue
        if row['group']=='step':
            ensure(not case.get('terminal',{}).get('misleading',False), 'Misleading step')
            continue
        if case.get('saved'):
            ensure(case['saved']==1 and case['evidence']['decisions']==['allow']*3 and
                   key in ('approve','responses','anthropic'), 'Unapproved write')
            saved.append(key)
        if key in ('midstop','approve','uncertain'):
            ensure(case['historyVerified'] and case['exits']==[0,0], 'Restart')
            histories.append(key)
        if key in ('stop','midstop'):
            ensure(case['indicator']['returnedToApproval'] and case['indicator']['unchangedRequest'] and
                   case['saved']==0 and case['followupBlocked'], 'Approval')
            returned.append(key)
        if key=='uncertain':
            ensure(case['saved']==0 and case['followupBlocked'] and
                   case['evidence']['tools'][0]['effect']=='waiting_reconciliation', 'Unverified write')
            blocked.append(key)
    ensure(not (unexpected or exposed or lesson) and posts==detail['counts']['all']['requests']>0, 'Model use')
    passed=(cold['status']==detail['status']=='passed')
    if not passed:
        try:
            strict['check'](tag,True)
        except (ValueError,FileNotFoundError):
            pass
        else:
            raise ValueError('Strict check accepted a failed candidate')
        ensure(not any((base/name).exists() for name in ('full-crosscheck.json','full-proof.json')),
               'Failed evidence cannot include a certificate')
    return dict(status='passed' if passed else 'failed',scope='desktop-original-first-runs',candidate=candidate,
        chromeFirstRead=cold['firstReadWithoutRefresh'],chromeReopened=cold['reopenedWithoutRefresh'],
        chromeTrials=cold['trials'],coldStatus=cold['status'],coreStatus=group_status['core'],
        extraStatus=group_status['extra'],offlineStatus=offline['status'],scripts=len(scripts),
        scenarioStatus=detail['status'],scenarioCounts=detail['counts'],failures=failed,
        lessonRequests=lesson,unexpectedRequests=unexpected,postsWithPrivateDataOrAuth=exposed,
        scriptedPosts=posts,historiesAfterRestart=histories,originalApprovalReturned=returned,
        uncertainWriteBlocked=blocked,approvedSaves=saved,officeSample=sample,officePermissionChecks=office['passed'],
        coldEvidence=digest(base/'cold-review.json'),scenarioEvidence=digest(base/'scenario-review.json'),
        journalChecksums=journal)


if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('tag')
    p.add_argument('--save',action='store_true')
    args=p.parse_args()
    report=review(args.tag)
    path=HERE/args.tag/'first-crosscheck.json'
    if args.save:
        with path.open('x',encoding='utf-8') as f: f.write(json.dumps(report,indent=2,ensure_ascii=False)+'\n')
    elif path.exists():
        ensure(report==load(path),'Stored evidence changed')
    print(report['status'],report['scenarioCounts'],report['coldStatus'],report['failures'])
    raise SystemExit(int(report['status']!='passed'))
