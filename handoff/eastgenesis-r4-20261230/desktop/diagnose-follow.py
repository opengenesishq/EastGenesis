"""Run one diagnostic pass of the original follow script. Requires the foreground desktop.

    python -B -S -X utf8 diagnose-follow.py <candidate-tag> <new-output-path>

This diagnostic never changes the application's files and does not perform retries.
"""
import argparse
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path

from audit import ensure
from frozen import HERE, digest, load, verify
from matrix import checked, destination, process_env, save


def run(tag, target):
    front = destination(checked(tag), 'desktop')
    identity = load(HERE / tag / 'candidate.json')
    ensure(identity['manifest'] == digest(front / 'manifest.json'), 'Different candidate')
    manifest = load(front / 'manifest.json')
    verify(front, manifest)
    target = target.resolve()
    target.mkdir(parents=True, exist_ok=False)
    script = front / 'scripts' / 'desktop-assist-loopback-required.cjs'
    preload = HERE / 'trace-follow.cjs'
    proof = dict(status='running', candidate=identity, driver=digest(preload), entry=digest(script),
                 started=datetime.now(timezone.utc).isoformat(), attempts=1, scope='Independent fixture diagnostic')
    save(target / 'proof.json', proof)
    cmd = ['node', '--require', str(preload), str(script), 'follow', str(target)]
    with (target / 'stdout.txt').open('xb') as stdout, (target / 'stderr.txt').open('xb') as stderr:
        result = subprocess.run(cmd, cwd=front, env=process_env(front), stdout=stdout, stderr=stderr,
                                creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0), timeout=240)
    proof.update(scriptExit=result.returncode, finished=datetime.now(timezone.utc).isoformat(), status='failed')
    save(target / 'proof.json', proof)
    verify(front, manifest)
    data = load(target / 'result.json')
    trace = load(target / 'diagnostics.json')
    proof.update(unchanged=True, result=digest(target / 'result.json'), trace=digest(target / 'diagnostics.json'))
    save(target / 'proof.json', proof)
    print('script', result.returncode, data['stage'], 'trace', trace, flush=True)
    ensure(data['mode'] == 'follow' and data['posts'] == data['approvals'] == [] and data['unexpected'] == 0,
           'Unexpected application requests')
    ensure(trace['bridges'] == trace['taggedWorkers'] == 1 and not trace['issues'], 'Trace is incomplete')
    requests = trace['requests']
    expected = ['list', 'read', 'toggle', 'set']
    ensure([r['operation'] for r in requests] == expected[:len(requests)] and
           all(r['fixture'] and r['sameIdentity'] for r in requests[1:]), 'Unexpected fixture operation')
    if result.returncode:
        ensure(data['stage'] != 'passed', 'Contradictory result')
        return result.returncode
    ensure(len(requests) == len(expected) and not trace['targetBranches'] and all(r['ok'] for r in requests),
           'Missing observation or action')
    ensure(requests[1]['toggleWasOff'] and requests[2]['verified'] == 'toggle' and requests[3]['verified'] == 'value'
           and data['stage'] == 'passed' and data['exits'] == [0] and data['changes']['toggle'] == 'Off → On'
           and data['changes']['previousValueNotInText'] and data['observation']['pinsCleared']
           and data['observation']['reviewCleared'], 'Missing state or selection checks')
    proof['status'] = 'passed'
    save(target / 'proof.json', proof)
    return 0


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('tag')
    parser.add_argument('target', type=Path)
    args = parser.parse_args()
    sys.exit(run(args.tag, args.target))
