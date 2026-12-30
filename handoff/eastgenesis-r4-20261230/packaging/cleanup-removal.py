"""Exercise the frozen Windows profile removal options offline on new synthetic files."""
from concurrent.futures import ThreadPoolExecutor
import argparse
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import time

sys.dont_write_bytecode = True
from journeys import check, digest, isolated, Rejected
from verify import HERE, save

SOURCES = ('ui-click', 'task-loopback', 'failover-loopback')
BASE = 'await rm(userData, { recursive: true, force: true })'
RETRY = 'await rm(userData, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })'
# Node owns only a newly made "profile" in its isolated temporary cwd.
# The script accepts one of two known options. Never evaluate source text.
WORKER = r"""
const { rm } = require('node:fs/promises')
const { existsSync } = require('node:fs')
const opts = process.argv[1] === 'retry' ?
  { recursive: true, force: true, maxRetries: 5, retryDelay: 200 } :
  { recursive: true, force: true }
if (!existsSync('profile/fixture.tmp')) process.exit(3)
console.log('ready')
rm('profile', opts).then(() => console.log('removed')).catch(e => {
  console.log(e.code)
  process.exitCode = 1
})
"""


def exercise(case):
    retry, lock = case
    with tempfile.TemporaryDirectory(dir=Path(tempfile.gettempdir()).resolve(), prefix='eg-rm-') as folder:
        root = Path(folder)
        data = root / 'profile'
        data.mkdir()
        file = data / 'fixture.tmp'
        hold = file.open('xb')
        try:
            if lock == 'none':
                hold.close()
            worker = subprocess.Popen([shutil.which('node.exe'), '-e', WORKER, 'retry' if retry else 'direct'],
                                      cwd=root, env=isolated(root, root), stdout=subprocess.PIPE,
                                      stderr=subprocess.PIPE, creationflags=subprocess.CREATE_NO_WINDOW)
            try:
                check(worker.stdout.readline().strip() == b'ready', 'CONTROL_NOT_STARTED')
                started = time.monotonic()
                if lock == 'brief':
                    time.sleep(0.26)
                    hold.close()
                out, err = worker.communicate(timeout=20)
                elapsed = round((time.monotonic() - started) * 1000)
                code = out.decode('ascii').strip()
                success = lock == 'none' or (lock == 'brief' and retry)
                check(not err and worker.returncode == int(not success), 'UNEXPECTED_REMOVAL_EXIT')
                check((success and code == 'removed' and not data.exists()) or
                      (not success and code in ('EBUSY', 'EPERM', 'ENOTEMPTY', 'EACCES') and file.is_file()),
                      'INCORRECT_REMOVAL_BEHAVIOR')
                return {'retry': retry, 'lock': lock, 'observed': code, 'exit': worker.returncode,
                        'profileExistsAtExit': data.exists(), 'observationMs': elapsed}
            finally:
                if worker.poll() is None:
                    worker.kill()
                    worker.communicate()
        finally:
            hold.close()


def controls(frozen):
    mapping = {}
    for kind in SOURCES:
        source = frozen / 'scripts' / ('packaged-' + kind + '-required.mjs')
        data = source.read_text(encoding='utf8')
        matches = re.findall(r'await rm\(userData, \{[^}]*\}\)', data)
        check(len(matches) == 1 and matches[0] in (BASE, RETRY), 'UNRECOGNIZED_CLEANUP')
        mapping[kind] = {'sha256': digest(source), 'retry': matches[0] == RETRY}
    check(sys.platform == 'win32', 'WINDOWS_REQUIRED')
    options = [(retry, lock) for retry in (False, True) for lock in ('none', 'brief', 'persistent')]
    with ThreadPoolExecutor(max_workers=4) as pool:
        results = list(pool.map(exercise, options))
    return {'status': 'passed', 'scope': 'Offline Windows removal controls on new synthetic files only. '
            'No UI or installer launch. Cannot identify a process holding a file in historical runs.',
            'briefLockMs': 260, 'direct': BASE, 'retry': RETRY, 'sourcePolicy': mapping, 'cases': results}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--frozen', type=Path, required=True)
    parser.add_argument('--name', required=True)
    args = parser.parse_args()
    if not re.fullmatch(r'[a-z0-9][a-z0-9-]{0,63}', args.name) or (HERE / (args.name + '.json')).exists():
        parser.error('Provide a fresh output name.')
    try:
        data = controls(args.frozen.resolve(strict=True))
    except Rejected as exc:
        data = {'status': 'failed', 'reason': str(exc)}
    except Exception as exc:
        data = {'status': 'failed', 'reason': type(exc).__name__}
    save(HERE / (args.name + '.json'), data)
    print(data['status'], data.get('reason', ''), len(data.get('cases', [])))
    sys.exit(int(data['status'] != 'passed'))
