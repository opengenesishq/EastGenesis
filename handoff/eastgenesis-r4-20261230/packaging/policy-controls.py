"""Exercise both reviewed gate versions offline. No application is launched."""
import argparse
from pathlib import Path
import re
import sys

sys.dont_write_bytecode = True
from journeys import check, digest, load, profile_version, Rejected, validate_profile_record
from series import aggregate
from verify import HERE, save


def test(new):
    legacy = load(HERE / 'r401-combined.json')
    old = aggregate([HERE / 'r401-serial'], 12, legacy['installer'])
    check(old == legacy, 'LEGACY_SERIES_DRIFT')
    r3 = load(HERE / 'r3-final-pair.json')
    check(aggregate([HERE / 'r3-selftest-6', HERE / 'r3-selftest-7'], 2, r3['installer']) == r3, 'R3_SERIES_DRIFT')
    actual = {name: digest(new / name) for name in ('scripts/lib/packaged-loopback-ui.mjs',
                                                    'scripts/packaged-task-loopback-required.mjs',
                                                    'scripts/packaged-failover-loopback-required.mjs')}
    check(profile_version(actual) == 'bounded', 'MISSING_BOUNDED_VERSION')
    if (new / 'manifest.json').is_file():
        frozen = load(new / 'manifest.json')
        check(profile_version(frozen['files']) == 'bounded' and
              all(frozen['files'][k] == val for k, val in actual.items()), 'GATE_MANIFEST')
    blocked = []

    def inconsistent(label, fn):
        try:
            fn()
        except Rejected as exc:
            blocked.append({'case': label, 'reason': str(exc)})
        else:
            raise Rejected('FALSE_PASS')

    for name in actual:
        inconsistent('changed ' + name, lambda: profile_version({**actual, name: '0' * 64}))
    helper = actual['scripts/lib/packaged-loopback-ui.mjs']
    old_rows = load(HERE / 'r401-serial/summary.json')['runs']
    for kind in ('task-loopback', 'failover-loopback'):
        old_row = next(row for row in old_rows if row['kind'] == kind)
        validate_profile_record(old_row)
        inconsistent(kind + ' legacy row altered',
                     lambda: validate_profile_record({**old_row, 'cleanupAttempts': 1}))
        gate = actual['scripts/packaged-' + kind + '-required.mjs']
        row = dict(kind=kind, testSha256=gate, profileHelperSHA256=helper, profileRemoved=True)
        for attempts in (1, 2, 3, 4, 5):
            validate_profile_record({**row, 'cleanupAttempts': attempts})
        inconsistent(kind + ' missing attempts', lambda: validate_profile_record(row))
        for invalid in (0, -1, True, 6, 2.5, '1', None):
            inconsistent(kind + ' invalid ' + repr(invalid),
                         lambda: validate_profile_record(dict(row, cleanupAttempts=invalid)))
        inconsistent(kind + ' retained profile',
                     lambda: validate_profile_record(dict(row, cleanupAttempts=1, profileRemoved=False)))
        inconsistent(kind + ' changed helper',
                     lambda: validate_profile_record(dict(row, cleanupAttempts=1, profileHelperSHA256='0' * 64)))
        inconsistent(kind + ' changed gate',
                     lambda: validate_profile_record(dict(row, cleanupAttempts=1, testSha256='0' * 64)))
    return {'status': 'passed', 'scope': 'Offline controls. Real legacy reports plus synthetic bounded metadata.',
            'legacyR3Rechecked': r3['passed'], 'legacyR401Rechecked': old['passed'],
            'newFiles': actual, 'boundedAcceptedCases': 10, 'blockedAsExpected': len(blocked), 'cases': blocked,
            'auditorSHA256': {name: digest(HERE / name) for name in ('journeys.py', 'series.py', 'policy-controls.py')}}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--frozen', type=Path, required=True)
    parser.add_argument('--name', required=True)
    args = parser.parse_args()
    if not re.fullmatch('[a-z0-9][a-z0-9-]{0,63}', args.name) or (HERE / (args.name + '.json')).exists():
        parser.error('Use a new local name.')
    try:
        data = test(args.frozen.resolve(strict=True))
    except Rejected as exc:
        data = {'status': 'failed', 'reason': str(exc)}
    except Exception as exc:
        data = {'status': 'failed', 'reason': type(exc).__name__}
    save(HERE / (args.name + '.json'), data)
    print(data['status'], data.get('reason', ''), data.get('blockedAsExpected', 0))
    sys.exit(int(data['status'] != 'passed'))
