"""Compare independent cold Chrome profile runs to a named build. Fail if any needs a manual refresh."""
import argparse
import json
from pathlib import Path
from frozen import HERE, digest, load, verify


def require(condition, detail):
    if not condition:
        raise ValueError(detail)


def inspect(folder, candidate=None, allow_refresh=False):
    proof = load(folder / 'proof.json')
    data = load(folder / 'result.json')
    require(proof['status']=='passed' and proof['unchanged'] is True and proof['code']==0, 'Run incomplete')
    require(proof['record']==digest(folder/'result.json') and proof['layout']==data['layout']=='browser'
            and proof['focus']=='focused' and data['ownerFocused']==2, 'Not a fresh focused Chrome test')
    require(proof['owner']==digest(HERE/'exercise-owner.cjs') and proof['driver']==digest(HERE/'exercise-live.cjs')
            and data['exercise']==proof['exercise']==digest(HERE/'上手'/'双开关练习.html'), 'Inputs differ')
    if candidate:
        require(proof['source']==candidate['inputGroupDigest'] and proof['build']==candidate['outputGroupDigest'], 'Build mismatch')
    require(data['stage']=='passed' and data['nativeCheckboxes']==2 and data['exits']==[0] and
            data['requests']==data['sessions']==0 and data['firstReleased'] and data['secondReleased'] and
            data['untrustedClickIgnored'], 'Exercise did not complete safely')
    require([(c['id'],c['mark'],c['count']) for c in data['changes']] ==
            [('copy','matched',1),('copy','reverted',0),('grid','matched',1),('copy','matched',2)], 'Wrong states')
    attempts = data['selections']
    first = [row for row in attempts if row['turn']==1]
    again = [row for row in attempts if row['turn']==2]
    for number, rows in enumerate([first,again],1):
        require(1<=len(rows)<=3 and rows==[dict(turn=number,attempt=i,ok=i==len(rows)) for i in range(1,len(rows)+1)],
                'Missing or out-of-order attempt')
    require(attempts==first+again and (allow_refresh or len(attempts)==2), 'A manual refresh was required')
    return dict(record=folder.name,started=proof['start'],proof=digest(folder/'proof.json'),source=proof['source'],
                build=proof['build'],first=len(first),reopen=len(again),pageFocusLosses=data['focusLosses'])


parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('clone',type=Path)
parser.add_argument('runs',type=Path,nargs='+')
parser.add_argument('--reference',type=Path)
parser.add_argument('--save',type=Path)
args = parser.parse_args()
manifest = load(args.clone/'manifest.json')
verify(args.clone,manifest)
runs = [inspect(run,manifest) for run in args.runs]
require(len({run['started'] for run in runs})==len(runs),'Duplicate run')
reference = inspect(args.reference,allow_refresh=True) if args.reference else None
if reference:
    require(reference['source'] != runs[0]['source'] and reference['first']>1,'Reference must show the observed failure')
paths = ['src/main/ipc/desktop-assist-handlers.ts','src/main/desktop-assist/windows-bridge.ts',
         'src/main/desktop-assist/windows-worker-source.ts','scripts/desktop-takeover-required.cjs']
report = dict(status='passed',scope='Chrome desktop practice in an isolated Windows session',source=manifest['inputGroupDigest'],
              compiled=manifest['outputGroupDigest'],files={path:manifest['files'][path] for path in paths},
              trials=len(runs),firstReadWithoutRefresh=sum(r['first']==1 for r in runs),
              reopenedWithoutRefresh=sum(r['reopen']==1 for r in runs),reference=reference,runs=runs)
rendered = json.dumps(report,ensure_ascii=False,indent=2)
if args.save:
    with args.save.open('x',encoding='utf-8') as target:
        target.write(rendered+'\n')
print(rendered)

