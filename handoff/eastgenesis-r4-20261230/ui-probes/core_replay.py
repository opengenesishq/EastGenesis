"""Re-index UI, QA-01 and controls after a complete same-build retry of a timed-out core lane.

No test command is run here. Inputs remain in separate directories. The first attempt
is always checked and retained. None of its lines are used to fill a gap in the retry.
"""
import argparse
from pathlib import Path
import subprocess
import sys

from qa01 import verify as qa
from controls import Controls, csv_bytes, publish
from subcommands import ensure, inspect_lane
import matrix as M

UI = Path(__file__).resolve().parent
ENTRY = 'test:agent-core:required'


def attempt(tag, identity, *, timeout):
    folder = M.destination(tag, 'core')
    ensure(M.digest(folder/'manifest.json') == identity, 'different core manifest')
    manifest = M.load(folder/'manifest.json')
    M.verify_files(folder, manifest)
    checked = M.load(folder/'checked.json')
    ensure(checked == dict(input=identity, trace=M.digest(folder/'results-index.json'),
                           jobs=1, nonzero=['npm:'+ENTRY] if timeout else []), 'unexpected core receipt')
    item, = M.load(folder/'results-index.json')
    ensure(item['id'] == 'npm_test_agent-core_required' and item['command'] == 'npm run '+ENTRY
           and M.load(folder/'job-0-run.json') == [{k:v for k,v in item.items() if k != 'rawLogDigest'}],
           'command or original process differs')
    log = folder/'logs'/(item['id']+'.txt')
    ensure(M.digest(log) == item['rawLogDigest'], 'core log changed')
    if timeout:
        ensure(item['code'] is None and item['signal'] == 'SIGTERM' and item['ms'] >= 1_100_000
               and 'ETIMEDOUT' in log.read_text('utf-8-sig'), 'initial attempt was not a launcher timeout')
    else:
        groups, _, starts = inspect_lane(folder, ENTRY)
        ensure(len(groups) == 21 and starts == 23, 'incomplete core restart')
    return dict(tag=tag, checkedSha256=M.digest(folder/'checked.json'), traceSha256=checked['trace'],
                launcherSha256=M.digest(folder/'run.cjs'), rawLogSha256=item.pop('rawLogDigest'), **item)


def index_qa(tag, retry, identity):
    # The original probe binds its own bytes in qa-runs.json, including for the
    # historical r401 and r402 controls. Route only its read of the core directory.
    # All validation, file digests and the frozen probe source remain unchanged.
    class Inputs:
        load = staticmethod(M.load)
        digest = staticmethod(M.digest)
        verify_files = staticmethod(M.verify_files)

        @staticmethod
        def destination(candidate, lane):
            ensure(candidate == tag and lane in ('build','core','qa01'), 'unexpected source')
            return M.destination(retry if lane == 'core' else tag, lane)

    ensure(qa.M is M, 'unexpected runner')
    qa.M = Inputs
    try:
        code = qa.collect(tag, 'qa01')
    finally:
        qa.M = M
    runs = M.load(UI/'qa01'/tag/'runs.json')
    ensure(runs['manifestSha256'] == identity and runs['jobs']['sidebar'] == qa.sidebar(retry, identity),
           'Sidebar must come from the full retry')
    return code


def combine(tag, retry):
    ensure(tag != retry, 'use separate attempt directories')
    origin = M.destination(tag, 'build')
    identity = M.digest(origin/'manifest.json')
    first = attempt(tag, identity, timeout=True)
    last = attempt(retry, identity, timeout=False)
    ensure(first['launcherSha256'] == last['launcherSha256'], 'different launcher')
    report, limits, changes = Controls(tag, replacements={'core':retry}).run()
    ensure(report['manifestSha256'] == identity, 'control manifest changed')
    python = [sys.executable, '-B', '-S', '-X', 'utf8']
    subprocess.run([*python, str(UI/'merge.py'), '--ui-build', str(M.destination(tag, 'ui')),
                    '--ui', str(UI/tag), '--candidate', tag, '--frozen-manifest', str(origin/'manifest.json'),
                    '--full', str(M.destination(tag,'full')), '--core', str(M.destination(retry,'core'))],
                   cwd=M.REPO, check=True)
    indexed = M.load(UI/tag/'regression.json')['lanes']['core']
    ensure(all(indexed[k] == last[k] for k in ['checkedSha256','traceSha256','rawLogSha256','code','signal']),
           'retry does not match the 88 groups')
    qa.write(UI/tag/'core-replay.json', dict(candidate=tag, manifestSha256=identity, initial=first, retry=last,
             runnerSha256=M.digest(Path(__file__)),
             scope='原始核心入口超时，未计通过。复跑从头执行，全部核心断言和侧栏记录来自同一份复跑日志。'))
    code = index_qa(tag, retry, identity)
    subprocess.run([*python, str(UI/'qa01/audit.py'), tag], cwd=M.REPO, check=True)
    publish(tag, {'limits.csv':csv_bytes(limits),'changes.csv':csv_bytes(changes)}, report)
    return code


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('candidate')
    parser.add_argument('retry')
    args = parser.parse_args()
    sys.exit(combine(M.checked(args.candidate), M.checked(args.retry)))
