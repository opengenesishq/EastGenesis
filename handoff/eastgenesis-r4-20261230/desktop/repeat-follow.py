"""Repeat a failed follow check three times in the original foreground clone.

    python -B -S -X utf8 repeat-follow.py <tag>

Uses the foreground desktop. Each test gets a new archive, preserving the failed first attempt.
"""
import argparse
import subprocess
import sys

from audit import ensure
from frozen import HERE, digest, load, verify
from matrix import checked, destination, save


def inspect(path, origin, code):
    proof = load(path / 'proof.json')
    raw = load(path / 'raw' / 'report.json')
    file = path / 'raw' / 'desktop' / 'follow' / 'result.json'
    data = load(file)
    ensure(proof['unchanged'] and proof['manifest'] == origin['manifest']
           and proof['source'] == origin['source'] and proof['compiled'] == origin['build']
           and proof['support'] == origin['support'] and proof['driver'] == digest(HERE / 'run.cjs')
           and proof['wrapper'] == digest(HERE / 'frozen.py') and proof['result'] == digest(path / 'raw' / 'report.json')
           and raw['entriesUnchanged'] and proof['groups'] == raw['selected'] == ['desktop=follow'], 'Identity')
    ensure(len(raw['results']) == 1 and raw['results'][0]['args'][2:] == ['follow']
           and raw['results'][0]['exitCode'] == code and (code == 0) == (raw['status'] == 'passed')
           == (proof['status'] == 'passed') == (data['stage'] == 'passed'), 'Exit status')
    ensure(data['mode'] == 'follow' and data['posts'] == data['approvals'] == [] and data['unexpected'] == 0,
           'Unexpected action')
    if code == 0:
        ensure(data['exits'] == [0] and data['observation'] == dict(
            unchangedTick=True, toggleRead=True, pinsCleared=True, reviewCleared=True)
            and data['changes'] == dict(toggle='Off → On', edit='updated', staleRemoved=True, filter=True,
                                       selectionUnchanged=True, previousValueNotInText=True), 'Follow changes')
    return dict(directory=path.name, stage=data['stage'], exit=code, ms=data['ms'], proof=digest(path / 'proof.json'),
                result=digest(file), requests=len(data['posts']), approvals=len(data['approvals']))


def main(tag):
    folder = HERE / tag
    front = destination(tag, 'desktop')
    manifest = load(front / 'manifest.json')
    verify(front, manifest)
    origin = load(folder / 'candidate.json')
    ensure(origin['manifest'] == digest(front / 'manifest.json'), 'Candidate')
    original = folder / 'extra' / 'raw' / 'desktop-extra' / 'follow' / 'result.json'
    first = load(original)
    ensure(load(folder / 'extra-run.json')['status'] == 'failed' and first['stage'] == 'follow'
           and first['posts'] == first['approvals'] == [], 'Expected a failed first record with no requests')
    report = dict(scope='Three isolated repeats of follow. Never substitutes the failed first run.', status='running',
                  candidate=origin, original=digest(original), priorStage=first['stage'], runs=[])
    out = folder / 'follow-independent.json'
    paths = [folder / ('follow-independent-' + str(n)) for n in (1, 2, 3)]
    ensure(not any(path.exists() for path in [out, *paths]), 'Fresh records required')
    save(out, report)
    for path in paths:
        cmd = [sys.executable, '-B', '-S', '-X', 'utf8', str(HERE / 'frozen.py'),
               str(front), str(path), 'desktop=follow']
        code = subprocess.run(cmd, cwd=HERE, creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0)).returncode
        item = inspect(path, origin, code)
        report['runs'].append(item)
        save(out, report)
        print(path.name, item['stage'], code, item['ms'], flush=True)
    verify(front, manifest)
    ensure(digest(original) == report['original'], 'First-run record changed')
    report.update(status='finished', passed=sum(row['exit'] == 0 for row in report['runs']), total=len(report['runs']))
    save(out, report)
    print('Independent', report['passed'], report['total'], digest(out))
    return int(report['passed'] != 3)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('tag')
    raise SystemExit(main(checked(parser.parse_args().tag)))
