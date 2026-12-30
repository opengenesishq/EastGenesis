"""Test the actual isolated cleanup helper against real Windows file locks, offline."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import json
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import time

sys.dont_write_bytecode = True
from journeys import Rejected, check, digest, isolated
from verify import HERE, save

PROGRAM = r"""
import { strict as assert } from 'node:assert'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { realpath, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
const [source, kind, mode] = process.argv.slice(1)
const { createLoopbackProfile } = await import(pathToFileURL(source).href)
await assert.rejects(createLoopbackProfile('../invalid'), {code: 'ERR_ASSERTION'})
const { userData, dispose } = await createLoopbackProfile(kind)
assert.equal(path.dirname(userData), await realpath(tmpdir()))
const sub = path.join(userData, 'Cache', 'Cache_Data')
await mkdir(sub, {recursive:true})
await writeFile(path.join(sub, 'fixture.tmp'), 'synthetic', {flag:'wx'})
await writeFile(path.join(userData, 'other.tmp'), 'synthetic', {flag:'wx'})
const sentinel = path.resolve('unrelated.tmp')
await writeFile(sentinel, 'untouched', {flag:'wx'})
console.log(path.basename(userData))
await once(process.stdin, 'data')
const started = performance.now()
let attempts, code
try {
  if (mode === 'direct') {
    await rm(userData, {recursive: true, force: true})
    attempts = 1
  } else {
    const first = dispose(sentinel)
    assert.equal(first, dispose())
    attempts = await first
  }
  code = 'removed'
} catch (error) {
  code = error.code
  process.exitCode = 1
}
console.log(JSON.stringify({attempts, code, exists:existsSync(userData), sibling:existsSync(sentinel),
  elapsedMs:Math.round(performance.now()-started)}))
"""


def exercise(job):
    helper, kind, mode, lock = job
    with tempfile.TemporaryDirectory(dir=Path(tempfile.gettempdir()).resolve(), prefix='eg-bnd-') as directory:
        root = Path(directory)
        worker = subprocess.Popen([shutil.which('node.exe'), '--input-type=module', '-e', PROGRAM,
                                   str(helper), kind, mode], cwd=root, env=isolated(root, root),
                                  stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                  creationflags=subprocess.CREATE_NO_WINDOW)
        hold = None
        try:
            filename = worker.stdout.readline().decode('ascii').strip()
            check(re.fullmatch('eastgenesis-' + kind + '-loopback-[a-zA-Z0-9]{6}', filename), 'PROFILE_NAME')
            profile = root / 't' / filename
            check(profile.resolve() == profile, 'PROFILE_LINK')
            file = profile / 'Cache/Cache_Data/fixture.tmp'
            if lock != 'none':
                hold = file.open('rb')
            worker.stdin.write(b'1')
            worker.stdin.flush()
            if lock == 'brief':
                time.sleep(0.26)
                hold.close()
            out, err = worker.communicate(timeout=10)
            check(not err and out, 'WORKER_ERROR')
            row = json.loads(out)
            ok = lock == 'none' or (lock == 'brief' and mode == 'bounded')
            check(worker.returncode == int(not ok) and row['exists'] == profile.exists() == (not ok), 'CLEANUP_EXIT')
            check(row['sibling'] and (root / 'unrelated.tmp').read_bytes() == b'untouched', 'SIBLING_CHANGED')
            if ok:
                check(row['code'] == 'removed' and (row['attempts'] == 1 if lock == 'none'
                      else 2 <= row['attempts'] <= 5), 'MISSING_RECOVERY')
            else:
                check(row['code'] in ('EBUSY', 'EPERM', 'ENOTEMPTY') and file.is_file(), 'MISSING_FAILURE')
                if mode == 'bounded':
                    check(1400 <= row['elapsedMs'] < 9000, 'UNBOUNDED_RETRY')
            return dict(kind=kind, mode=mode, lock=lock, exit=worker.returncode, **row)
        finally:
            if hold is not None:
                hold.close()
            if worker.poll() is None:
                worker.kill()
                worker.communicate()


def run(frozen):
    check(sys.platform == 'win32', 'WINDOWS_ONLY')
    helper = frozen / 'scripts/lib/packaged-loopback-ui.mjs'
    sources = [helper]
    kinds = ('task', 'failover')
    for kind in kinds:
        source = frozen / ('scripts/packaged-' + kind + '-loopback-required.mjs')
        text = source.read_text(encoding='utf8')
        check("await createLoopbackProfile('" + kind + "')" in text and
              'report.cleanupAttempts = await dispose()' in text and 'await rm(userData' not in text,
              'GATE_HAS_NO_BOUNDED_DISPOSAL')
        sources.append(source)
    for path in sources:
        check(subprocess.run([shutil.which('node.exe'), '--check', str(path)], capture_output=True).returncode == 0,
              'MODULE_SYNTAX')
    jobs = [(helper, kind, mode, lock) for kind in kinds for mode in ('direct', 'bounded')
            for lock in ('none', 'brief', 'persistent')]
    with ThreadPoolExecutor(max_workers=4) as pool:
        rows = list(pool.map(exercise, jobs))
    return {'status': 'passed', 'scope': 'Isolated Windows synthetic locks. No Electron or installer launch.',
            'cases': rows, 'briefLockMs': 260, 'scriptSHA256': digest(Path(__file__)),
            'sourceSHA256': {file.relative_to(frozen).as_posix(): digest(file) for file in sources}}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--frozen', type=Path, required=True)
    parser.add_argument('--name', required=True)
    args = parser.parse_args()
    if not re.fullmatch('[a-z0-9][a-z0-9-]{0,63}', args.name) or (HERE / (args.name + '.json')).exists():
        parser.error('Provide a fresh output name.')
    try:
        data = run(args.frozen.resolve(strict=True))
    except Rejected as exc:
        data = {'status': 'failed', 'reason': str(exc)}
    except Exception as exc:
        data = {'status': 'failed', 'reason': type(exc).__name__}
    save(HERE / (args.name + '.json'), data)
    print(data['status'], data.get('reason', ''), len(data.get('cases', [])))
    sys.exit(int(data['status'] != 'passed'))
