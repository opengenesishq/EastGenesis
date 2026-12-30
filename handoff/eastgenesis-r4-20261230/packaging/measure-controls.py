"""Offline controls only. Read existing R3 measurements. Do not start Electron."""
from copy import deepcopy
import re
import sys

sys.dont_write_bytecode = True
from journeys import check, digest, load, Rejected
from measure import stats
from verify import HERE, save


def controls():
    file = HERE.parents[1] / 'eastgenesis-goal-20261229/evidence/package/report.json'
    rows = load(file)['samples']
    baseline = stats(rows, runtime=False)
    check(baseline['firstRunReadyMs']['count'] == 12 and baseline['windowMs']['count'] == 8,
          'INCOMPATIBLE_LANDMARKS')
    # Add synthetic process metadata only to test validation, never as candidate evidence.
    for row in rows:
        row.update(workerExit=0, fresh=True, sameExeProcesses=2, sameExePrivateMiB=128,
                   logAudit={'sensitiveMatches': 0, 'localeWarnings': 0})
    compared = stats(rows)
    check({k: compared[k] for k in baseline} == baseline and compared['sameExePrivateMiB']['median'] == 128,
          'STATS_DRIFT')
    checks = [
        ('too few launches', 'SAMPLE_COUNT', lambda arr: arr.pop()),
        ('duplicated pair', 'CASE_MISMATCH', lambda arr: arr.__setitem__(1, arr[0])),
        ('wrong order', 'CASE_MISMATCH', lambda arr: arr[3].update(iteration=1)),
        ('partial row', 'INCOMPLETE_LAUNCH', lambda arr: arr[5].update(stage='task window')),
        ('child exit status', 'INCOMPLETE_LAUNCH', lambda arr: arr[7].update(code=1)),
        ('missing configuration', 'WRONG_SETTING', lambda arr: arr[9].update(observed='provider')),
        ('wrong main scale', 'DPR_OR_LAYOUT', lambda arr: arr[0]['layout'].update(dpr=1.25)),
        ('main overflow', 'DPR_OR_LAYOUT', lambda arr: arr[1]['layout'].update(overflow=1)),
        ('zero working set', 'INVALID_MEASUREMENT', lambda arr: arr[4].update(mainRssMiB=0)),
        ('no matching process', 'PROCESS_SNAPSHOT', lambda arr: arr[4].update(sameExeProcesses=0)),
        ('zero private bytes', 'PROCESS_SNAPSHOT', lambda arr: arr[5].update(sameExePrivateMiB=0)),
        ('inverted milestones', 'INVALID_MEASUREMENT', lambda arr: arr[2].update(firstRunReadyMs=1)),
        ('unexpected second window', 'UNEXPECTED_TASK_WINDOW', lambda arr: arr[3].update(windowMs=4)),
        ('incorrect task', 'WRONG_TASK_WINDOW', lambda arr: arr[5]['independent'].update(correctTask=False)),
        ('second window scale', 'DPR_OR_LAYOUT', lambda arr: arr[6]['independent'].update(dpr=2)),
        ('second window overflow', 'DPR_OR_LAYOUT', lambda arr: arr[7]['independent'].update(overflow=1)),
        ('nonzero worker exit', 'FRESH_OR_EXIT', lambda arr: arr[9].update(workerExit=1)),
        ('nonempty profile', 'FRESH_OR_EXIT', lambda arr: arr[10].update(fresh=False)),
        ('sensitive log', 'LOG_REJECTED', lambda arr: arr[10]['logAudit'].update(sensitiveMatches=1)),
        ('language warning', 'LOG_REJECTED', lambda arr: arr[11]['logAudit'].update(localeWarnings=1)),
    ]
    blocked = []
    for name, code, edit in checks:
        altered = deepcopy(rows)
        edit(altered)
        try:
            stats(altered)
        except Rejected as error:
            check(str(error) == code, 'UNEXPECTED_FAILURE_CATEGORY')
            blocked.append({'case': name, 'blocked': code})
        else:
            raise Rejected('FALSE_PASS')
    return {'status': 'passed', 'scope': 'Offline controls using R3 timings and synthetic metadata. No launch.',
            'reference': digest(file), 'checkerSHA256': digest(HERE / 'measure.py'),
            'blockedAsExpected': len(blocked), 'cases': blocked}


if __name__ == '__main__':
    check(len(sys.argv) == 2 and re.fullmatch('[a-z0-9-]{1,64}', sys.argv[1]), 'OUTPUT_NAME')
    result = controls()
    save(HERE / (sys.argv[1] + '.json'), result)
    print('passed offline controls', result['blockedAsExpected'])
