"""Reproduce a synthetic Windows profile cleanup failure after the UI checks.

This is a negative control only. The original intermittent failure had no
retained error category, so this cannot attribute its cause retrospectively.
"""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import argparse
import os
import re
import shutil
import sys
import tempfile
import time

sys.dont_write_bytecode = True
from journeys import Rejected, check, digest, load, run_case
from verify import HERE, group, inventory, save, verify_manifest


def main(args):
    frozen = args.frozen.resolve()
    manifest = load(args.manifest)
    summary = load(HERE / args.segment / 'summary.json')
    payload = frozen / 'dist/win-unpacked'
    verify_manifest(frozen, manifest)
    check(os.name == 'nt' and summary['status'] == 'passed' and
          digest(args.manifest) == summary['manifestSHA256'], 'UNVERIFIED_REFERENCE')
    contents = inventory(payload)
    check(group(contents) == summary['payloadGroupDigest'], 'WRONG_PAYLOAD')
    result = {'status': 'failed', 'scope': 'Synthetic Windows cleanup contention only',
              'source': summary['source'], 'output': summary['output'], 'installer': summary['installer'],
              'scriptSHA256': digest(Path(__file__)), 'heldTestFile': False, 'naturalFailureAttributed': False}
    with tempfile.TemporaryDirectory(prefix='eg-busy-', dir=Path(tempfile.gettempdir()).resolve()) as tmp:
        root = Path(tmp)
        with ThreadPoolExecutor(max_workers=1) as pool:
            gate = pool.submit(run_case, root, frozen, payload, contents, manifest,
                               'failover-loopback', 1, shutil.which('node.exe'))
            # Hold only this new test-owned file in the unique synthetic profile.
            # The gate should still exercise every UI assertion, then reject the
            # attempt to remove the profile while this file is open on Windows.
            handle = None
            try:
                while not gate.done() and handle is None:
                    for profile in (root / 't').glob('eastgenesis-failover-loopback-*'):
                        check(profile.is_dir() and profile.resolve().parent == root / 't', 'NOT_TEST_PROFILE')
                        handle = (profile / 'cleanup-control.tmp').open('xb')
                        result['heldTestFile'] = True
                        break
                    time.sleep(0.05)
                row = gate.result()
            finally:
                if handle is not None:
                    handle.close()
    result['observed'] = row
    if (result['heldTestFile'] and row.get('exit') == 1 and row.get('completedBeforeError') == 6 and
            row.get('reportedCheckFailure') is False and row.get('failureCategory') in
            ('EBUSY', 'ENOTEMPTY', 'EACCES', 'EPERM') and row.get('reason') == 'CLICK_GATE_FAILED'):
        result['status'] = 'expected-rejection'
    save(HERE / (args.name + '.json'), result)
    print(result['status'], row.get('failureCategory'), row.get('completedBeforeError'), row.get('exit'))
    return 0 if result['status'] == 'expected-rejection' else 1


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--frozen', type=Path, required=True)
    parser.add_argument('--manifest', type=Path, required=True)
    parser.add_argument('--segment', required=True)
    parser.add_argument('--name', required=True)
    options = parser.parse_args()
    if not all(re.fullmatch(r'[a-z0-9][a-z0-9-]{0,63}', name) for name in (options.name, options.segment)):
        parser.error('Only local result names are accepted.')
    try:
        sys.exit(main(options))
    except Rejected as exc:
        print('blocked', str(exc))
        sys.exit(1)
