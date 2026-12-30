"""Isolated desktop recheck. Only 'core', 'extra' and 'front' use Windows foreground windows.

    python -B -S -X utf8 candidate.py <build-tag> prepare
    python -B -S -X utf8 candidate.py <build-tag> offline
    python -B -S -X utf8 candidate.py <build-tag> core
    python -B -S -X utf8 candidate.py <build-tag> extra
    python -B -S -X utf8 candidate.py <build-tag> proof
"""
from __future__ import annotations

import argparse
import concurrent.futures
import subprocess
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

from audit import audit
from frozen import HERE, load, save, verify, digest
from matrix import checked, destination, initialize

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('tag')
parser.add_argument('mode', choices=['prepare', 'offline', 'core', 'extra', 'front', 'proof'])
parser.add_argument('--origin', help='Origin of a fresh run if tag is a rerun label')
args = parser.parse_args()
tag = checked(args.tag)
bg = checked(tag + '-bg')
origin = destination(checked(args.origin or tag), 'build')
manifest = load(origin / 'manifest.json')
verify(origin, manifest)
front = destination(tag, 'desktop')
back = destination(bg, 'desktop')
evidence = HERE / tag
python = [sys.executable, '-B', '-S', '-X', 'utf8']


def prepare():
    if front.exists() or back.exists() or evidence.exists():
        raise FileExistsError('Use a fresh run tag, with --origin if necessary')
    evidence.mkdir()
    with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
        pending = [pool.submit(initialize, run, 'desktop', origin) for run in (tag,bg)]
        for task in pending:
            verify(task.result(), manifest)
    save(evidence/'candidate.json', {'source':manifest['inputGroupDigest'], 'build':manifest['outputGroupDigest'],
        'support':manifest['supportDigest'], 'manifest':digest(origin/'manifest.json')})
    print('Verified separate foreground and background clones.', flush=True)


def launch(journal, key, script, *arguments):
    started = time.monotonic()
    print(key, 'started', flush=True)
    process = subprocess.run(python + [str(HERE / script)] + [str(arg) for arg in arguments],
                              cwd=HERE, creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
    row = dict(job=key, exitCode=process.returncode, ms=round((time.monotonic()-started)*1000))
    journal['results'].append(row)
    save(evidence/(args.mode+'-run.json'), journal)
    print(row,flush=True)
    return row['exitCode']==0


def run():
    if args.mode == 'prepare':
        prepare()
        return
    if load(evidence/'candidate.json')['manifest']!=digest(origin/'manifest.json'):
        raise ValueError('Source build differs')
    check = back if args.mode=='offline' else front
    verify(check,manifest)
    if args.mode=='proof':
        verify(back,manifest)
        full=audit(front,[evidence/'offline',evidence/'core',evidence/'extra'],'all')
        cold=load(evidence/'cold.json')
        if not (cold['source']==full['source'] and cold['compiled']==full['compiled']
                and cold['trials']==cold['firstReadWithoutRefresh']==cold['reopenedWithoutRefresh']==3):
            raise ValueError('Cold-start coverage is incomplete')
        for item in cold['runs']:
            if digest(evidence/item['record']/'proof.json')!=item['proof']:
                raise ValueError('Cold-start evidence changed')
        full.update(coldStartTrials=3,coldStartEvidence=digest(evidence/'cold.json'))
        save(evidence/'full-proof.json',full)
        print(full['scenarioCounts'], len(full['scripts']), 'scripts plus 3 cold starts')
        return
    jobs = {'offline':['offline'], 'core':['cold','core'], 'extra':['extra'],'front':['cold','core','extra']}[args.mode]
    plans = {'core':['native','desktop','step','lesson'],'extra':['desktop-extra','step-extra','lesson-extra'],
             'offline':['pure','audio','office']}
    if any((evidence/name).exists() for name in jobs) or (evidence/(args.mode+'-run.json')).exists() or (
            'cold' in jobs and any(evidence.glob('cold-*'))):
        raise FileExistsError('Fresh output folders are required')
    journal = dict(status='running',started=datetime.now(timezone.utc).isoformat(),results=[])
    path = evidence/(args.mode+'-run.json')
    save(path,journal)
    ok=True
    for job in jobs:
        if job=='cold':
            runs=[evidence/('cold-'+str(i)) for i in (1,2,3)]
            for folder in runs:
                ok &= launch(journal,folder.name,'exercise-live.py',front,folder,'browser','focused')
            ok &= launch(journal,'cold-check','check-first-read.py',front,*runs,'--save',evidence/'cold.json')
        else:
            passed=launch(journal,job,'frozen.py',check,evidence/job,*plans[job])
            if passed:
                proof=audit(check,[evidence/job],job)
                save(evidence/job/'share'/'audit.json',proof)
            ok &= passed
    verify(check,manifest)
    journal.update(status='passed' if ok else 'failed',finished=datetime.now(timezone.utc).isoformat())
    save(path,journal)
    if not ok:
        sys.exit(1)


if __name__=='__main__':
    run()

