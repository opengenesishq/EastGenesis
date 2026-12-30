"""Verify the archived lexical retrieval trial, or reproduce it in fresh temporary profiles."""
import argparse
import csv
import io
from pathlib import Path
import shutil
import subprocess
import sys

from score import score, check, digest, load, PIN
HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parents[2]))
import matrix as M

TAG = 'r403'
MANIFEST = 'd527432623cf9256c04fa61ca100dbc7ffb95fc5017f0888ecd3607532bfcc59'
FILES = {'cases.json': PIN, 'run.cjs': 'd12aa230ef5421dc90087200eb6804782bc8b20db8c99d564458e47c458c4b3a',
         'score.py':'9a0d4b67668d6b18b8a4f6b0ce497883c0b4dc664d8292d10de7e2c5161856e4'}
CHANGES = {
 'src/shared/knowledge-corpus.ts': 'f906f8388e36b461120873a1edcd9bf179ed9636dece0cd378c6394c2a47e262',
 'src/main/project-workspace/project-knowledge-search.ts':'a4a276557557fd5527e0340d2d115fba4c9deec6be7520e6488c61483dd9db2d'
}
PATCH = HERE/'coverage-v1.patch'
PATCH_PIN = 'b54454906015faa0bd046fc4b8ffcb99014741923610c49f7ac6e20ed995e553'


def inputs():
    check(digest(PATCH) == PATCH_PIN and all(digest(HERE/k) == v for k,v in FILES.items()), 'input changed')


def table(rows):
    buffer = io.StringIO(newline='')
    writer = csv.DictWriter(buffer,fieldnames=rows[0])
    writer.writeheader()
    writer.writerows(rows)
    return buffer.getvalue().encode('utf-8-sig')


def inspect(variant):
    folder = HERE/variant
    report = load(folder/'measurement.json')
    check(report['preview'] and not report['releaseClaim'] and report['candidate'] == TAG
          and report['manifestSha256'] == MANIFEST and report['inputs'] == FILES, 'invalid origin')
    check(all(digest(folder/p) == sha for p,sha in report['outputs'].items()), 'archive changed')
    if variant == 'coverage':
        check(report['edits'] == CHANGES and report['patch'] == PATCH_PIN, 'changed patch')
        tests = load(folder/'tests.json')
        check(all(item['code'] == 0 for item in tests.values()) and
              [tests[k]['passed'] for k in ('corpus','merge','qa','rerank','product')] == [36,29,17,15,9]
              and 'nodeTypes' in tests and 'webTypes' in tests, 'regression receipts')
    else:
        check(not report['edits'] and not report['patch'], 'baseline edited')
    rows, summary = score(folder)
    check(table(rows) == (folder/'questions.csv').read_bytes() and report['result'] == summary, 'score drift')
    print(variant, {k:(v['hitCount'],v['expectedCount']) for k,v in summary['scores'].items()},
          'receipts per process',summary['requestsPerProcess'],flush=True)


def replay(lane, candidate, variant):
    base = M.destination(candidate, 'build')
    identity = digest(base/'manifest.json')
    check(variant == 'candidate' or identity == MANIFEST, 'archive build required')
    manifest = load(base/'manifest.json')
    work = M.initialize(candidate,lane,base)
    M.verify_files(work,manifest)
    env = M.process_env(work)
    if variant == 'coverage':
        for flags in (['--check'], []):
            subprocess.run(['git','-c','core.autocrlf=false','apply',*flags,str(PATCH)],
                           cwd=work,env=env,timeout=60,check=True)
        manifest['files'].update(CHANGES)
        M.verify_files(work,manifest)
    for name in FILES:
        shutil.copyfile(HERE/name,work/name)
    for phase in ['seed','reopen']:
        subprocess.run(['node','--import','tsx','run.cjs',phase], cwd=work,env=env,check=True,timeout=180)
    M.verify_files(work,manifest)
    check(digest(base/'manifest.json') == identity, 'original manifest changed')
    rows, result = score(work)
    if variant != 'candidate':
        check(result == load(HERE/variant/'measurement.json')['result'], 'scores changed')
        check(table(rows) == (HERE/variant/'questions.csv').read_bytes(), 'question or transport drift')
    print(work.name, result['scores'], flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--lane',help='new temporary prefix. Omit for read-only verification')
    parser.add_argument('--candidate',help='with --lane, test only this new candidate without any patches')
    args = parser.parse_args()
    if args.candidate and not args.lane:
        parser.error('--candidate requires --lane')
    inputs()
    for v in ('baseline','coverage'):
        inspect(v)
    if args.candidate:
        replay(M.checked(args.lane),M.checked(args.candidate),'candidate')
    elif args.lane:
        for i,v in enumerate(('baseline','coverage')):
            replay(M.checked(args.lane+str(i)),TAG,v)
