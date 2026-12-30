"""Run real Git checks against one new, isolated copy of a frozen Windows build."""
import argparse
import concurrent.futures
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import time

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
import matrix

# The hashes pin the ordered assertion names. A passing process with skipped
# checks, duplicate cases, a changed scenario or missing probes must be reviewed.
NAMES = {
    'original': '43d70e5db3d38295979d3e7415753cb603ae0bc3277d9d67f58cd351c2675975',
    'regular': '57633ad7d383a5bc4ca9491e71c3b39feefb3c2cb40750bac47ae59cb05fa1f4',
    'junction': '9b8f57a2939775ec93e55d3f554fb831696d3b9f453e9190a3769b42f83e7f73',
    'pointer': '6aee8f078d6426a03f7d4e59b13965783708127d19f0bb41363815c81e87fd82',
    'pointerNative': 'a92d74934504ce8d1e0c83f8e988e6ce8fcf98dd56a75ccf44934494043e71b4',
    'states': 'b9af442910dd01ef789a1e1f82abebfa0f60f9b4dc2f462286cbb30bff0461ea',
}
SUITES = {
    'regular': ('verify.cjs', 'worktree-handoff-supplemental'),
    'file-link': ('file-link-check.cjs', 'worktree-file-links'),
    'git-states': ('git-states.cjs', 'worktree-git-states'),
}
ENTRY = 'scripts/workspace-handoff-required.mjs'
FILES = [ENTRY, 'src/main/git/workspace-handoff-files.ts', 'src/main/workspace-handoff.ts',
         'src/main/workspace-handoff-operation.ts', 'src/main/managed-worktree-lifecycle.ts']


def require(ok, label):
    if not ok:
        raise ValueError(label)


def group(data):
    return hashlib.sha256(json.dumps(data, ensure_ascii=False, separators=(',', ':')).encode()).hexdigest()


def identity(origin, copy):
    manifest = matrix.load(origin / 'manifest.json')
    require(manifest == matrix.load(copy / 'manifest.json'), 'manifest mismatch')
    for field, key in [('files', 'inputGroupDigest'), ('outputs', 'outputGroupDigest'), ('support', 'supportDigest')]:
        require(group(manifest[field]) == manifest[key], field + ' digest')
    matrix.verify_files(copy, manifest)
    return {
        'manifestSha256': matrix.digest(origin / 'manifest.json'),
        'inputs': len(manifest['files']), 'outputs': len(manifest['outputs']), 'support': len(manifest['support']),
        **{key: manifest[key] for key in ('inputGroupDigest','outputGroupDigest','supportDigest')},
        'hashes': {name: manifest['files'][name] for name in FILES},
        'normalizedEntry': hashlib.sha256((copy / ENTRY).read_bytes().replace(b'\r\n', b'\n')).hexdigest(),
        'tools': {p.name: matrix.digest(p) for p in [Path(__file__), Path(matrix.__file__),
                   matrix.R3 / 'isolate.py', *(HERE / name for name, _ in SUITES.values())]},
    }


def successful(case, name):
    require(case['exit'] == 0 and case['signal'] is None, name + ' exit')
    require(group(case['checks']) == NAMES[name], name + ' cases')


def classify(data, jobs, expected):
    regular, links, states = (data[k] for k in SUITES)
    require(len({s['node'] for s in data.values()}) == 1, 'Node version mismatch')
    for label, (script, suite) in SUITES.items():
        d = data[label]
        require(d['suite'] == suite and d['schemaVersion'] == 1 and d['platform'] == 'win32', label + ' header')
        require(d['hashes'] == expected['hashes'] and d['verifier'] == expected['tools'][script], label + ' inputs')
    original, plain, junction = regular['results']
    require([d['id'] for d in regular['results']] == ['original','regular','junction'], 'regular suites')
    require(regular['supplementalPassed'] is True and links['supplementalPassed'] is True, 'supplements')
    successful(plain, 'regular')
    successful(junction, 'junction')
    successful(states, 'states')
    require(jobs['git-states']['exit'] == 0 and states['status'] == 'passed', 'Git states')
    control, probe = links['original'], links['supplemental']
    require(original['sha256'] == control['digest'] == expected['normalizedEntry'], 'original entry changed')
    probes = probe['probes']
    require([p['tool'] for p in probes] == ['Node fs.symlinkSync','Python os.symlink','PowerShell New-Item',
            'Git checkout core.symlinks=true'], 'tool inventory')
    for p, denied in zip(probes, [('EPERM','EACCES'), ('WinError 1314','WinError 5'),
                                  ('HRESULT -2147024891',), ('link denied',)]):
        require(p['regular'] is False, 'probe created regular file')
        if p['native'] is True:
            require(p['exit'] == 0 and 'reason' not in p, 'native probe disagreement')
        else:
            require(p['native'] is False and p['exit'] in (1,128) and p.get('reason') in denied, 'unknown probe error')
    native = probes[0]['native']
    successful(probe, 'pointerNative' if native else 'pointer')
    for result in [original, control]:
        if native:
            successful(result, 'original')
            require(result['deniedFileLink'] is False, 'native result mismatch')
        else:
            require(result['exit'] == 1 and result['signal'] is None and result['checks'] == []
                    and result['deniedFileLink'] is True, 'unexpected original error')
            require(original['error'] == 'EPERM: operation not permitted, symlink a.txt -> link, workspace-handoff-required.mjs:42',
                    'failure location')
    status, code = ('passed', 0) if native else ('file-symlink-unverified', 2)
    require(links['originalFileLinkPassed'] is native, 'file-link status')
    for label in ['regular', 'file-link']:
        require(jobs[label]['exit'] == code and data[label]['status'] == status, label + ' exit or status')
    return {
        'status': status, 'exit': code, 'node': regular['node'],
        'original': {'exits': [original['exit'], control['exit']], 'passed': native, 'error': original.get('error')},
        'supplemental': {'regular': len(plain['checks']), 'junctionAndIndexLock': len(junction['checks']),
                         'gitPointerText': 6, 'gitStates': len(states['checks']), 'nativeFileLink': int(native)},
        'probes': probes,
    }


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('tag', help='New result tag. Also names the disposable clone.')
    ap.add_argument('--origin', required=True, help='Build identifier in the matrix directory')
    ap.add_argument('--audit', action='store_true', help='Only verify existing evidence and candidate')
    args = ap.parse_args()
    tag, source = matrix.checked(args.tag), matrix.checked(args.origin)
    root, origin = HERE / tag, matrix.destination(source, 'build')
    copy = matrix.destination(tag, 'addon')
    if args.audit:
        summary = matrix.load(root / 'summary.json')
        expected = identity(origin, copy)
        require(summary['identity'] == expected and summary['origin'] == source and summary['tag'] == tag, 'origin')
        jobs = summary['jobs']
        for label in SUITES:
            require(matrix.digest(root / (label + '.json')) == jobs[label]['sha256'], label + ' digest')
        data = {label: matrix.load(root / (label + '.json')) for label in SUITES}
        require(summary['result'] == classify(data, jobs, expected), 'summary')
        print('Audit passed.', summary['result']['status'])
        return 0

    require(not copy.exists() and not root.exists(), 'Use a new result tag')
    copy = matrix.initialize(tag, 'addon', origin)
    expected = identity(origin, copy)
    root.mkdir()
    env = matrix.process_env(copy)
    # The wrappers require their checkout to be inside os.tmpdir(). Each
    # fixture then replaces its own profile, temporary root and Git settings.
    env.update(TEMP=str(matrix.TEMP), TMP=str(matrix.TEMP))
    git = subprocess.check_output(['git','--version'], cwd=copy, env=env, text=True).strip()

    def execute(label):
        output = root / (label + '.json')
        command = ['node', str(HERE / SUITES[label][0]), str(copy), str(output)]
        start = time.monotonic()
        task = subprocess.run(command, env=env, cwd=copy, timeout=500)
        print(label, 'exit', task.returncode, flush=True)
        return {'exit': task.returncode, 'ms': round((time.monotonic() - start) * 1000),
                'sha256': matrix.digest(output) if output.exists() else None}

    with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
        jobs = dict(zip(SUITES, pool.map(execute, SUITES)))
    record = {
        'schemaVersion': 1, 'tag': tag, 'origin': source, 'git': git,
        'generatedAt': datetime.now(timezone.utc).isoformat(), 'identity': expected, 'jobs': jobs,
        'scope': 'One isolated build copy, three concurrent wrappers, separate disposable Git repositories. '
                 'Original entry run twice. No system settings changed or external service exercised.',
    }
    try:
        require(expected == identity(origin, copy), 'frozen files changed during execution')
        data = {label: matrix.load(root / (label + '.json')) for label in SUITES}
        record['result'] = classify(data, jobs, expected)
    except Exception as exc:
        record['result'] = {'status': 'failed', 'exit': 1, 'error': type(exc).__name__}
        raise
    finally:
        with (root / 'summary.json').open('x', encoding='utf8') as f:
            json.dump(record, f, indent=2, ensure_ascii=False)
            f.write('\n')
    print(record['result']['status'], record['result']['supplemental'])
    return record['result']['exit']


if __name__ == '__main__':
    sys.exit(main())
