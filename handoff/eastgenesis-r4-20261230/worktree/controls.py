"""Offline consistency controls for worktree/run.py. All changes stay in memory."""
import argparse
import copy
import json
import sys
from pathlib import Path

sys.dont_write_bytecode = True
import run


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('tag')
    ap.add_argument('name')
    args = ap.parse_args()
    tag = run.matrix.checked(args.tag)
    folder = run.HERE / tag
    target = folder / (run.matrix.checked(args.name) + '.json')
    run.require(not target.exists(), 'Use a fresh name')
    summary = run.matrix.load(folder / 'summary.json')
    expected, jobs = summary['identity'], summary['jobs']
    run.require(expected['tools']['run.py'] == run.matrix.digest(Path(run.__file__)), 'different classifier')
    for label in run.SUITES:
        run.require(jobs[label]['sha256'] == run.matrix.digest(folder / (label + '.json')), label + ' identity')
    cases = {key: run.matrix.load(folder / (key + '.json')) for key in run.SUITES}
    run.require(run.classify(cases, jobs, expected) == summary['result'], 'actual result not reproduced')
    run.require(summary['result']['status'] == 'file-symlink-unverified', 'requires observed non-native result')
    blocked = []

    def reject(label, edit):
        records = copy.deepcopy(cases)
        changes = copy.deepcopy(jobs)
        edit(records, changes)
        try:
            run.classify(records, changes, expected)
        except (ValueError, KeyError) as exc:
            blocked.append({'case': label, 'reason': str(exc)})
        else:
            raise ValueError('Accepted ' + label)

    for suite in run.SUITES:
        reject(suite + ' script hash', lambda d, j: d[suite].update(verifier='0'*64))
        reject(suite + ' source hash', lambda d, j: d[suite]['hashes'].update({run.ENTRY: '0'*64}))
        reject(suite + ' unexpected exit', lambda d, j: j[suite].update(exit=1))
        reject(suite + ' status mismatch', lambda d, j: d[suite].update(status='wrong'))
    reject('original exit masked', lambda d,j: d['regular']['results'][0].update(exit=0))
    reject('second original exit masked', lambda d,j: d['file-link']['original'].update(exit=0))
    reject('wrong error location', lambda d,j: d['regular']['results'][0].update(error='other'))
    reject('wrong original digest', lambda d,j: d['file-link']['original'].update(digest='0'*64))
    reject('silently dropped ordinary case', lambda d,j: d['regular']['results'][1]['checks'].pop())
    reject('silently dropped junction case', lambda d,j: d['regular']['results'][2]['checks'].pop())
    reject('reordered Git states', lambda d,j: d['git-states']['checks'].reverse())
    reject('suppressed Git failure', lambda d,j: d['git-states'].update(exit=1))
    reject('missing file-link scenario', lambda d,j: d['file-link']['supplemental']['checks'].pop())
    reject('missing probe', lambda d,j: d['file-link']['supplemental']['probes'].pop())
    reject('unknown tool failure', lambda d,j: d['file-link']['supplemental']['probes'][1].update(reason='missing'))
    reject('ordinary file mistaken for link', lambda d,j: d['file-link']['supplemental']['probes'][0].update(regular=True))
    reject('unsupported native success claim', lambda d,j: d['file-link'].update(originalFileLinkPassed=True))
    reject('mixed Node versions', lambda d,j: d['git-states'].update(node='other'))
    run.require(run.classify(cases, jobs, expected) == summary['result'], 'original mutated')
    record = {
        'status': 'passed', 'scope': 'Offline classification only. Modified copies in memory, no new handoff or native symlink.',
        'controlsSha256': run.matrix.digest(Path(__file__)), 'summarySha256': run.matrix.digest(folder/'summary.json'),
        'observed': summary['result']['status'], 'rejected': len(blocked), 'changes': blocked,
    }
    with target.open('x', encoding='utf8') as handle:
        json.dump(record, handle, ensure_ascii=False, indent=2)
        handle.write('\n')
    print('Offline changes refused', len(blocked), 'preserved', record['observed'])


if __name__ == '__main__':
    main()
