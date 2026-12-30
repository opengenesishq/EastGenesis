"""Independent low-concurrency reproduction on an isolated Windows desktop.

Never overlaps the packaging/first-run owner. Use only after explicit desktop handoff.
The measurements must remain separate from the original acceptance run.
"""
from datetime import datetime,timezone
from pathlib import Path
import argparse
import json
import statistics
import subprocess
import sys
import time

from audit import ensure
from first_cold import review as review_cold
from frozen import HERE,digest,load,verify
from matrix import checked,destination,save


def summarize(path):
    samples=[json.loads(line) for line in path.read_text('utf-8').splitlines()]
    cpu=[r['busyPercent'] for r in samples if r['busyPercent'] is not None]
    return dict(start=samples[0]['start'],end=samples[-1]['end'],n=len(cpu),
                min=min(cpu),median=statistics.median(cpu),max=max(cpu),mean=round(statistics.mean(cpu),1),
                file=digest(path))


def run(tag,trial,count,comparison=None):
    origin=HERE/tag
    target=origin/trial
    candidate=load(origin/'candidate.json')
    clone=destination(tag,'desktop')
    meta=load(clone/'manifest.json')
    verify(clone,meta)
    ensure(candidate['manifest']==digest(clone/'manifest.json'),'Wrong copy')
    reference=origin if not comparison else HERE/checked(comparison)
    first=reference/'cold-review.json'
    revoke=reference/'core'/'raw'/'desktop'/'revoke'/'result.json'
    ensure(load(first)['status']=='failed' and load(revoke)['stage']!='passed','Expected failures')
    target.mkdir()
    journal=dict(status='running',scope='independent-reproduction',candidate=candidate,
                 originalCold=digest(first),originalRevoke=digest(revoke),started=datetime.now(timezone.utc).isoformat(),
                 results=[])
    if comparison:
        change=load(origin/'change.json')
        ensure(change['original']==load(reference/'candidate.json')['manifest'] and
               change['after']==meta['files'][change['source']], 'Unverified experiment')
        prior=load(reference/trial/'jobs.json')
        ensure(prior['status']=='finished' and prior['originalCold']==digest(first)
               and prior['finished']<journal['started'],'Comparison must follow independent baseline')
        journal.update(scope='experimental-cold-reproduction',baseline=digest(reference/trial/'jobs.json'),
                       changedSource=change['source'])
    status=target/'jobs.json'
    save(status,journal)
    env=[sys.executable,'-B','-S','-X','utf8']
    def launch(name,script,*args):
        start=time.monotonic()
        print('start',name,flush=True)
        with (target/(name+'.log')).open('xb') as log:
            proc=subprocess.run([*env,str(HERE/script),*map(str,args)],cwd=HERE,stdout=log,stderr=subprocess.STDOUT,
                                creationflags=subprocess.CREATE_NO_WINDOW)
        row=dict(job=name,exitCode=proc.returncode,ms=round(1000*(time.monotonic()-start)))
        journal['results'].append(row)
        save(status,journal)
        print(row,flush=True)
        return proc.returncode
    sampler=subprocess.Popen(['node',str(HERE/'resource-samples.cjs'),str(target),status.name],
                             cwd=HERE,creationflags=subprocess.CREATE_NO_WINDOW)
    try:
        # Poll a few samples first, and record all counters even if host activity
        # remains high. A low-concurrency rerun does not imply an idle machine.
        time.sleep(5)
        folders=[target/('cold-'+str(i)) for i in (1,2,3)]
        for out in folders:
            launch(out.name,'exercise-live.py',clone,out,'browser','focused')
        verdict=launch('cold-check','check-first-read.py',clone,*folders,'--save',target/'cold.json')
        save(target/'core-run.json',dict(status='passed' if verdict==0 else 'failed',
             results=journal['results'][:4],started=journal['started'],finished=datetime.now(timezone.utc).isoformat()))
        try:
            cold=review_cold(tag,trial)
            save(target/'cold-review.json',cold)
            journal['cold']=digest(target/'cold-review.json')
            print('cold',cold['firstReadWithoutRefresh'],cold['reopenedWithoutRefresh'],flush=True)
        except (ValueError,FileNotFoundError,KeyError):
            journal['cold']='incomplete'
            print('cold incomplete',flush=True)
        if not comparison:
            for i in range(1,count+1):
                name=trial+'-trace-'+str(i)
                launch(name,'preview-phases.py',tag,name)
            launch('revoke','frozen.py',clone,target/'revoke','desktop=revoke')
        verify(clone,meta)
        ensure(digest(first)==journal['originalCold'] and digest(revoke)==journal['originalRevoke'],'Original changed')
        journal.update(status='finished',unchanged=True,finished=datetime.now(timezone.utc).isoformat())
    finally:
        if journal['status']=='running':journal.update(status='failed')
        save(status,journal)
        sampler.wait(timeout=10)
    journal['load']=summarize(target/'resource-samples.jsonl')
    save(status,journal)
    print(journal['status'],journal['load'],flush=True)
    return int(any(row['exitCode'] for row in journal['results']))


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('tag')
    parser.add_argument('trial')
    parser.add_argument('--traces',type=int,choices=[1,2,3],default=2)
    parser.add_argument('--comparison',help='After the unmodified candidate, run only Chrome on its isolated experimental build')
    args=parser.parse_args()
    raise SystemExit(run(checked(args.tag),checked(args.trial),args.traces,args.comparison))
