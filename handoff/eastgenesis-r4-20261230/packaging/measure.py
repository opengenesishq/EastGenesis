"""Preflight or explicitly measure 12 isolated starts on one verified local Windows candidate."""
import argparse
import re
import shutil
import statistics
import subprocess
import sys
import tempfile
import time
from pathlib import Path

sys.dont_write_bytecode = True
from journeys import Rejected, check, digest, inspect_logs, isolated, load
from series import aggregate
from verify import APP, ASAR, HERE, inventory, save, verify_manifest

MODES = ('empty', 'provider', 'global')
SCALES = (1, 1.25, 1.5, 2)
CASES = [(mode, scale) for mode in MODES for scale in SCALES]
METRICS = ('debugReadyMs', 'firstRunReadyMs', 'settingsMs', 'windowMs', 'mainRssMiB', 'exitMs')
EXTRA = ('sameExeProcesses', 'sameExePrivateMiB')
SCRIPTS = ('measure.py', 'measure.cjs', 'journeys.py', 'verify.py', 'series.py')
FIXTURE = 'scripts/session-restart-loopback-required.cjs'


def pinned(args, frozen, unpacked):
    folder = HERE / args.segment
    prior = load(folder / 'summary.json')
    ref = aggregate([folder], prior['rounds'], args.installer_sha256)
    check(prior['start'] == 1 and prior['rounds'] >= 1, 'FIRST_SEGMENT_REQUIRED')
    manifest = load(args.manifest)
    verify_manifest(frozen, manifest)
    check(ref['source'] == manifest['inputGroupDigest'] and ref['output'] == manifest['outputGroupDigest']
          and ref['manifestSHA256'] == digest(args.manifest), 'MANIFEST_IDENTITY')
    check(FIXTURE in manifest['files'], 'MISSING_PROFILE_HELPER')
    for test in prior['runs']:
        check(test['testSha256'] == manifest['files']['scripts/packaged-' + test['kind'] + '-required.mjs'],
              'SEGMENT_GATE_IDENTITY')
    contents = load(folder / 'verification.json')['contents']
    check(inventory(unpacked) == contents, 'UNPACKED_IDENTITY')
    version = load(frozen / 'package.json')['version']
    check(re.fullmatch(r'\d+\.\d+\.\d+', version) and ref['version'] == version, 'VERSION_IDENTITY')
    setup = unpacked.parent / ('EastGenesis Setup ' + version + '.exe')
    check(setup.is_file() and not setup.is_symlink(), 'INSTALLER_REQUIRED')
    check(setup.stat().st_size == ref['artifacts']['dist/' + setup.name]['size'] and
          digest(setup) == args.installer_sha256 == ref['artifacts']['dist/' + setup.name]['sha256'],
          'INSTALLER_IDENTITY')
    if 'packageResultSHA256' in prior:
        check(digest(frozen / 'package-result.json') == prior['packageResultSHA256'], 'BUILD_REPORT_IDENTITY')
    identity = {name: ref[name] for name in ('source', 'output', 'installer', 'version', 'manifestSHA256',
                                            'fileCount', 'artifacts', 'payloadGroupDigest')}
    identity.update(unpackedSha256=contents[APP], profileHelperSHA256=manifest['files'][FIXTURE],
                    scriptSHA256={name: digest(HERE / name) for name in SCRIPTS},
                    verifiedSegment=ref['segments'][0])
    return identity, contents


def positive(value):
    return type(value) is int and value > 0


def validate_layout(layout, scale):
    check(type(layout['overflow']) is int and layout['overflow'] == 0 and
          type(layout['dpr']) in (int, float) and layout['dpr'] == scale and
          positive(layout['width']) and positive(layout['height']), 'DPR_OR_LAYOUT')


def validate_sample(row, expected, runtime=True):
    mode, scale = expected
    check((row['mode'], row['scale']) == expected and type(row['scale']) in (int, float) and
          positive(row['iteration']) and row['iteration'] == SCALES.index(scale) + 1, 'CASE_MISMATCH')
    check(row['stage'] == 'complete' and type(row['code']) is int and row['code'] == 0, 'INCOMPLETE_LAUNCH')
    check(row['observed'] == ('offline plan' if mode == 'empty' else mode), 'WRONG_SETTING')
    validate_layout(row['layout'], scale)
    check(all(positive(row[k]) for k in METRICS if k != 'windowMs') and
          row['debugReadyMs'] <= row['firstRunReadyMs'], 'INVALID_MEASUREMENT')
    if mode == 'empty':
        check('windowMs' not in row and 'independent' not in row, 'UNEXPECTED_TASK_WINDOW')
    else:
        check(positive(row['windowMs']) and row['independent']['correctTask'] is True, 'WRONG_TASK_WINDOW')
        validate_layout(row['independent'], scale)
    if runtime:
        check(row['fresh'] is True and row['workerExit'] == 0, 'FRESH_OR_EXIT')
        check(all(positive(row[k]) for k in EXTRA), 'PROCESS_SNAPSHOT')
        log = row['logAudit']
        check(log['sensitiveMatches'] == log['localeWarnings'] == 0, 'LOG_REJECTED')


def stats(rows, runtime=True):
    check(len(rows) == len(CASES), 'SAMPLE_COUNT')
    for row, expected in zip(rows, CASES):
        validate_sample(row, expected, runtime)
    numbers = {}
    for metric in METRICS + (EXTRA if runtime else ()):
        values = [row[metric] for row in rows if metric in row]
        numbers[metric] = dict(count=len(values), min=min(values), median=statistics.median(values), max=max(values))
    check(numbers['windowMs']['count'] == 8, 'TASK_WINDOW_COUNT')
    return numbers


def measure(args, result):
    frozen = args.frozen.resolve(strict=True)
    unpacked = (args.dist or frozen / 'dist').resolve(strict=True) / 'win-unpacked'
    node = shutil.which('node.exe')
    check(sys.platform == 'win32' and node and (frozen / 'node_modules/puppeteer-core').is_dir(), 'WINDOWS_RUNTIME')
    result['stage'] = 'identity'
    identity, contents = pinned(args, frozen, unpacked)
    result.update(identity)
    print('preflight passed', result['installer'], result['fileCount'], flush=True)
    if not args.measure:
        result.update(status='preflight-only', stage='identity')
        return
    result['stage'] = 'copy'
    with tempfile.TemporaryDirectory(prefix='eg-tm-', dir=Path(tempfile.gettempdir()).resolve()) as tmp:
        stage = Path(tmp)
        app = stage / 'app'
        shutil.copytree(unpacked, app)
        check(inventory(app) == contents, 'APP_COPY')
        result['stage'] = 'launch'
        for i, (mode, scale) in enumerate(CASES, 1):
            root = stage / str(i)
            root.mkdir()
            env = isolated(root, frozen)
            check(digest(HERE / 'measure.cjs') == identity['scriptSHA256']['measure.cjs'] and
                  digest(frozen / FIXTURE) == identity['profileHelperSHA256'], 'CHANGED_SCRIPT')
            job = subprocess.run([node, str(HERE / 'measure.cjs'), '--isolated-launch', str(frozen),
                                  mode, str(scale), contents[APP], contents[ASAR]], cwd=root, env=env,
                                 capture_output=True, timeout=135, creationflags=subprocess.CREATE_NO_WINDOW)
            info = root / 'sample.json'
            streams = [job.stdout, job.stderr]
            streams.extend(file.read_bytes() for file in app.glob('*.log'))
            audit = inspect_logs(streams)
            sample = load(info) if info.is_file() else dict(mode=mode, scale=scale, stage='worker')
            sample.update(workerExit=job.returncode, logAudit=audit)
            result['samples'].append(sample)
            print('launch', i, mode, scale, sample['stage'], sample.get('firstRunReadyMs'),
                  sample.get('windowMs'), sample.get('exitMs'), flush=True)
            check(job.returncode == 0 and info.is_file(), 'WORKER_FAILED')
            validate_sample(sample, (mode, scale))
            result['passed'] += 1
        result['metrics'] = stats(result['samples'])
        result['taskWindows'] = result['metrics']['windowMs']['count']
        result['stage'] = 'unchanged'
        check(all(digest(app / name) == sha for name, sha in contents.items()), 'CHANGED_TEMP_RUNTIME')
        check(pinned(args, frozen, unpacked) == (identity, contents), 'CHANGED_DURING_TIMING')
        result['unchanged'] = True
    result.update(stage='complete', status='passed')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for option in ('frozen', 'manifest'):
        parser.add_argument('--' + option, type=Path, required=True)
    parser.add_argument('--dist', type=Path)
    parser.add_argument('--installer-sha256', required=True)
    parser.add_argument('--segment', required=True, help='Passed verify.py segment starting with round 1')
    parser.add_argument('--measure', action='store_true', help='Launch after preflight')
    parser.add_argument('--name', help='Fresh results directory for measurements')
    args = parser.parse_args()
    if not re.fullmatch(r'[a-z0-9][a-z0-9-]{0,63}', args.segment) or (args.measure and
            not re.fullmatch(r'[a-z0-9][a-z0-9-]{0,63}', args.name or '')):
        parser.error('Local segment and fresh measurement names must contain only lower case, digits or hyphens.')
    if args.measure:
        folder = HERE / args.name
        if folder.exists():
            parser.error('Run name already exists. Use a new name.')
        folder.mkdir()
    started = time.monotonic()
    result = {'status': 'failed', 'stage': 'arguments', 'system': sys.platform, 'passed': 0, 'samples': [],
              'scope': 'Sequential isolated profiles on a verified local unpacked copy. Forced Chromium DPR. '
                       'GPU disabled. OS cache retained. Main PID working set and same-executable '
                       'private bytes sampled once before close. '
                       'No installation, external provider task, or release acceptance.'}
    try:
        measure(args, result)
    except Rejected as exc:
        result['reason'] = str(exc)
    except Exception as exc:
        result['reason'] = type(exc).__name__
        if getattr(exc, 'winerror', None):
            result['winerror'] = exc.winerror
    result['ms'] = round(1000 * (time.monotonic() - started))
    if args.measure:
        save(folder / 'report.json', result)
    print(result['status'], result.get('reason', ''), result['stage'], result['passed'], 'launches')
    return int(result['status'] not in ('passed', 'preflight-only'))


if __name__ == '__main__':
    sys.exit(main())
