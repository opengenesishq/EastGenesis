"""Check independent run segments for continuity and a common frozen build."""
import argparse
import re
import sys

sys.dont_write_bytecode = True
from journeys import check, digest, load, Rejected, validate_profile_record
from verify import APP, ASAR, HERE, MODE, SHA, group, save


def aggregate(folders, rounds, pin):
    check(SHA.fullmatch(pin) and rounds > 0, 'BAD_SERIES_INPUT')
    shared = ('source', 'output', 'installer', 'manifestSHA256', 'scriptSHA256', 'version', 'artifacts',
              'fileCount', 'payloadGroupDigest', 'locales', 'inPackage', 'outputs', 'inputs', 'support')
    keys, fingerprints, segments, combined = set(), {}, [], []
    reference = None
    for folder in folders:
        file = folder / 'summary.json'
        summary = load(file)
        check(summary['status'] == 'passed' and summary['stage'] == 'complete' and
              summary['unchanged'] is True and summary['mode'] == MODE and
              summary['passed'] == len(summary['runs']), 'INCOMPLETE_SEGMENT')
        check(summary['installer'] == pin, 'WRONG_INSTALLER')
        identity = {k: summary[k] for k in shared}
        if reference is None:
            reference = identity
        check(reference == identity, 'MIXED_BUILD_OR_SCRIPTS')
        static = load(folder / 'verification.json')
        check(static['installer'] == pin and static['fileCount'] == summary['fileCount'] ==
              static['unpackedCount'] == len(static['contents']) and static['mismatches'] == [] and
              static['extractExit'] == 0 and group(static['contents']) == summary['payloadGroupDigest'] and
              static['asar'] == summary['inPackage'] and static['asar']['matchedOutputs'] == summary['outputs'],
              'INCONSISTENT_STATIC_REPORT')
        for name in (APP, ASAR):
            check(static['contents'][name] == summary['artifacts']['dist/win-unpacked/' + name]['sha256'],
                  'INCONSISTENT_PAYLOAD_IDENTITY')
        start, count = summary['start'], summary['rounds']
        expected = {(n, k) for n in range(start, start + count) for k in ('task-loopback', 'failover-loopback')}
        if start == 1:
            expected.add((1, 'ui-click'))
        for row in summary['runs']:
            key = row['round'], row['kind']
            check(key in expected and key not in keys, 'DUPLICATE_OR_WRONG_ROUND')
            check(row == load(folder / (str(key[0]) + '-' + key[1] + '.json')), 'RUN_RECORD_MISMATCH')
            check(row['exit'] == 0 and row['status'] == 'passed' and row['loopbackGuard'] is True and
                  row['logAudit']['sensitiveMatches'] == row['logAudit']['localeWarnings'] == 0
                  and row['logAudit']['bytesScanned'] > 0, 'UNVERIFIED_RUNTIME')
            check(fingerprints.setdefault(key[1], row['testSha256']) == row['testSha256'], 'MIXED_GATE')
            validate_profile_record(row)
            keys.add(key)
            expected.remove(key)
            combined.append(row)
        check(not expected, 'SHORT_SEGMENT')
        segments.append({'start': start, 'rounds': count, 'summarySHA256': digest(file),
                         'verificationSHA256': digest(folder / 'verification.json')})
    required = {(n, kind) for n in range(1, rounds + 1) for kind in ('task-loopback', 'failover-loopback')}
    required.add((1, 'ui-click'))
    check(keys == required, 'INCOMPLETE_SERIES')
    profile_counts = [row['cleanupAttempts'] for row in combined if 'cleanupAttempts' in row]
    check(len(profile_counts) in (0, 2 * rounds), 'MIXED_CLEANUP_VERSION')
    extra = {'profileCleanup': {'version': 'bounded', 'removed': len(profile_counts),
             'neededRetry': sum(n > 1 for n in profile_counts), 'maxAttempts': max(profile_counts)}} if profile_counts else {}
    return {'status': 'passed', 'mode': MODE, **reference, **extra, 'segments': segments, 'rounds': rounds,
            'uiClick': 1, 'taskLoopback': rounds, 'failoverLoopback': rounds, 'passed': len(combined),
            'totalLogBytesScanned': sum(r['logAudit']['bytesScanned'] for r in combined),
            'sensitiveMatches': 0, 'localeWarnings': 0, 'verification': 'Local unsigned package only.'}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--name', required=True)
    parser.add_argument('--installer-sha256', required=True)
    parser.add_argument('--rounds', type=int, required=True)
    parser.add_argument('segments', nargs='+')
    args = parser.parse_args()
    if not all(re.fullmatch(r'[a-z0-9][a-z0-9-]{0,63}', s) for s in (args.name, *args.segments)):
        parser.error('Only local result names are accepted.')
    try:
        result = aggregate([HERE / name for name in args.segments], args.rounds, args.installer_sha256)
        save(HERE / (args.name + '.json'), result)
        print('passed', result['passed'], 'including', result['rounds'], 'paired rounds')
        return 0
    except Rejected as exc:
        print('blocked', str(exc))
    except Exception as exc:
        print('blocked', type(exc).__name__)
    return 1


if __name__ == '__main__':
    sys.exit(main())
