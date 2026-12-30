"""Replay frozen UI gates on a disposable copy of the verified payload."""
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path
import hashlib
import json
import os
import re
import shutil
import subprocess
import tempfile
import time
import zipfile


class Rejected(Exception):
    """Only constant reason codes cross the reporting boundary."""


def check(ok, reason):
    if not ok:
        raise Rejected(reason)


def digest(file):
    with file.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def load(file):
    return json.loads(file.read_text(encoding='utf-8-sig'))


# Gate identities are compared to the frozen manifest AND the reviewed source
# set. Never infer the policy from whether a runtime report happens to contain
# a retry count. The R3 and R401 sources are byte-identical for these files.
PROFILE_VERSIONS = {
    'direct': {
        'task-loopback': '0b12d122852627ed5db75692b5979dac4bf4d2e741896764e0f171e6ad01222d',
        'failover-loopback': 'ce4f9980f4b57574aca35aa0c37bf39d8c5a1f61e53ccdff2e8b32ea570134de',
        'helper': '1fbc603719354514272f9ba61711fb715eb19109b3528f4da7b212e5dabdd848',
    },
    'bounded': {
        'task-loopback': 'f94cb259155c88a255bce828d05c6a6e8e7d597c7eb5c0e2d226193056043dce',
        'failover-loopback': '3ac383dd57729a9ebf56884b7dba1ed39c0ed12ec734f9bf0d171ffc0533033a',
        'helper': 'd67269f9e19378b238e2454be21a694bec0cfe9d32804432520cad4816f1bc66',
    },
}


def profile_version(files):
    actual = {key: files['scripts/packaged-' + key + '-required.mjs']
              for key in ('task-loopback', 'failover-loopback')}
    actual['helper'] = files['scripts/lib/packaged-loopback-ui.mjs']
    for name, expected in PROFILE_VERSIONS.items():
        if actual == expected:
            return name
    raise Rejected('UNKNOWN_PROFILE_GATE_SET')


def validate_profile_record(row):
    kind = row['kind']
    if kind == 'ui-click':
        return
    if row['testSha256'] == PROFILE_VERSIONS['direct'][kind]:
        check(not any(k in row for k in ('cleanupAttempts', 'profileHelperSHA256', 'profileRemoved')),
              'UNEXPECTED_LEGACY_CLEANUP')
        return
    version = PROFILE_VERSIONS['bounded']
    check(row['testSha256'] == version[kind] and row.get('profileHelperSHA256') == version['helper'],
          'PROFILE_CODE_IDENTITY')
    check(type(row.get('cleanupAttempts')) is int and 1 <= row['cleanupAttempts'] <= 5 and
          row.get('profileRemoved') is True, 'INVALID_PROFILE_REMOVAL')


def isolated(root, frozen):
    keep = {'PATH', 'PATHEXT', 'SYSTEMROOT', 'WINDIR', 'COMSPEC', 'PROGRAMFILES',
            'PROGRAMFILES(X86)', 'PROGRAMW6432', 'SYSTEMDRIVE', 'NUMBER_OF_PROCESSORS',
            'PROCESSOR_ARCHITECTURE', 'OS', 'LANG', 'PROGRAMDATA', 'ALLUSERSPROFILE', 'PUBLIC'}
    env = {k: v for k, v in os.environ.items() if k.upper() in keep}
    for key, rel in {'HOME': 'h', 'USERPROFILE': 'h', 'LOCALAPPDATA': 'l', 'APPDATA': 'r',
                     'TEMP': 't', 'TMP': 't', 'CAOGEN_USER_DATA_DIR': 'u', 'CAOGEN_MEMORY_DIR': 'm'}.items():
        (root / rel).mkdir(exist_ok=True, parents=True)
        env[key] = str(root / rel)
    env.update(NODE_PATH=str(frozen / 'node_modules'), npm_config_offline='true',
               HTTP_PROXY='http://127.0.0.1:1', HTTPS_PROXY='http://127.0.0.1:1',
               NO_PROXY='127.0.0.1,localhost', CSC_IDENTITY_AUTO_DISCOVERY='false')
    return env


# Raw subprocess output, error messages, absolute paths and screenshots are
# never exported. These detectors also block apparent leaks in local QA logs.
LEAK = re.compile(
    r'synthetic-(?:primary|fallback|loopback)-key|'
    r'(?:authorization|proxy-authorization)[\\"\s]*[:=]\s*[\\"\s]*(?:bearer|basic)\s+\S+|'
    r'\bbearer\s+[A-Za-z0-9._~+/=-]{8,}|'
    r'(?:api[_-]?key|access[_-]?token|refresh[_-]?token|password|client[_-]?secret|usersig)'
    r'[\\"\s]*[:=]\s*[\\"\s]*[A-Za-z0-9._~+/=-]{6,}|'
    r'(?<![\w-])sk-[A-Za-z0-9_-]{16,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|'
    r'[?&](?:signature|x-amz-signature|x-goog-signature|q-signature|ticket|sig|token)=\S+|'
    r'https?://[^\s/@:]+:[^/\s@]+@|["\x27](?:messages|requestBody|requestHeaders)\\*["\x27]\s*:',
    re.I)


def inspect_logs(chunks):
    text = [chunk.decode('utf-8', 'replace') for chunk in chunks]
    return {'bytesScanned': sum(map(len, chunks)),
            'sensitiveMatches': sum(len(LEAK.findall(item)) for item in text),
            'networkBlockMessages': sum(len(re.findall(r'ERR_(?:PROXY_CONNECTION_FAILED|NAME_NOT_RESOLVED|TUNNEL_CONNECTION_FAILED)', item)) for item in text),
            'localeWarnings': sum(item.count('locale_file_path.empty()') for item in text)}


def validate_report(root, kind, entry, row):
    check(entry['status'] == 'passed' and entry['schemaVersion'] == 1 and
          entry['artifact'] == 'app-unpacked' and entry['gate'] == 'test:packaged-' + kind + ':required',
          'NOT_PACKAGED_PASS')
    checks = entry['checks']
    check(len(checks) >= {'ui-click': 8, 'task-loopback': 5, 'failover-loopback': 6}[kind] and
          all(c['status'] == 'passed' for c in checks), 'CHECKS_MISSING')
    row['checksPassed'] = len(checks)
    if kind == 'ui-click':
        check(entry['providerCalls'] is False and entry['humanEvidence'] is False and
              entry['evidenceStrength'] == 'packaged-renderer-click-observed', 'INVALID_UI_EVIDENCE')
        return

    check(entry['externalNetwork'] is False, 'EXTERNAL_PROVIDER')
    paths = entry['requestPaths']
    post = 'POST /v1/chat/completions'
    models = 'GET /v1/models'
    if kind == 'task-loopback':
        check(entry['providerMode'] == 'local-synthetic-loopback' and
              entry['evidenceStrength'] == 'packaged-renderer-loopback-click-observed' and
              paths == [models, post, post], 'FIRST_TURN_TRACE')
        check(entry['officePermission'] == 'no-interactive-request', 'UNEXPECTED_APPROVAL')
        meta = entry['officeArtifact']
        sha = meta['sha256']
        check(re.fullmatch('[0-9a-f]{64}', sha) and
              meta['path'] == 'eastgenesis-office-loopback-' + sha[:16] + '.docx', 'DOCX_ID')
        doc = root / meta['path']
        check(doc.is_file() and not doc.is_symlink() and digest(doc) == sha and
              doc.stat().st_size == meta['bytes'] > 0, 'DOCX_BYTES')
        with zipfile.ZipFile(doc) as office:
            check(office.testzip() is None and 'word/document.xml' in office.namelist() and
                  '[Content_Types].xml' in office.namelist(), 'DOCX_STRUCTURE')
            check(not LEAK.search(office.read('word/document.xml').decode('utf8')), 'DOCX_LOG_LEAK')
        row['officeArtifact'] = {'sha256': sha, 'bytes': meta['bytes'], 'zipVerified': True}
    else:
        check(entry['providerMode'] == 'local-synthetic-dual-loopback' and
              entry['evidenceStrength'] == 'packaged-renderer-failover-click-observed' and
              paths == {'primary': [models, post], 'fallback': [models, post]}, 'FAILOVER_TRACE')
    row['requestPaths'] = paths


def journey(base, frozen, payload, contents, manifest, kind, number, node):
    with tempfile.TemporaryDirectory(dir=base, prefix=kind[:2]) as tmp:
        return run_case(Path(tmp), frozen, payload, contents, manifest, kind, number, node)


def run_case(root, frozen, payload, contents, manifest, kind, number, node):
    start = time.monotonic()
    row = {'kind': kind, 'round': number, 'status': 'failed'}
    try:
        src = 'scripts/packaged-' + kind + '-required.mjs'
        policy = profile_version(manifest['files'])
        row['testSha256'] = manifest['files'][src]
        for group in ('files', 'outputs'):
            for rel, sha in manifest[group].items():
                # Keep the test's own cwd separate from the frozen source.
                if group == 'files' and not (rel == 'package.json' or rel.startswith(
                        ('scripts/lib/', 'src/renderer/src/components/')) or rel == src):
                    continue
                dest = root / rel
                dest.parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(frozen / rel, dest)
                check(digest(dest) == sha, 'GATE_INPUT_CHANGED')

        app = root / 'app-unpacked'
        shutil.copytree(payload, app)
        for name, sha in contents.items():
            check(digest(app / name) == sha, 'PAYLOAD_COPY_CHANGED')
        env = isolated(root, frozen)
        launcher = Path(__file__).resolve().with_name('local-launch.cjs')
        job = subprocess.run([node, '--require', str(launcher), src, '--artifact', 'app-unpacked'], cwd=root, env=env,
                             capture_output=True, timeout=170,
                             creationflags=subprocess.CREATE_NO_WINDOW)
        row['exit'] = job.returncode
        output = root / 'test-results' / ('packaged-' + kind)
        report = output / 'latest.json'
        streams = [job.stdout, job.stderr]
        if report.is_file():
            streams.append(report.read_bytes())
        for file in app.glob('*.log'):
            streams.append(file.read_bytes())
        row['logAudit'] = inspect_logs(streams)
        guard = root / 'launch-guard.txt'
        row['loopbackGuard'] = guard.is_file() and guard.read_bytes() == b'loopback'
        check(row['loopbackGuard'], 'LOCAL_LAUNCH_REQUIRED')
        check(row['logAudit']['sensitiveMatches'] == 0, 'SENSITIVE_LOG')
        check(row['logAudit']['localeWarnings'] == 0, 'LOCALE_WARNING')
        check(report.is_file(), 'MISSING_CLICK_REPORT')
        entry = load(report)
        row['completedBeforeError'] = sum(c.get('status') == 'passed' for c in entry.get('checks', []))
        if job.returncode or entry.get('status') != 'passed':
            # Project only stable categories. Never copy raw messages, paths,
            # selectors, credentials or request bodies into retained evidence.
            failure = str(entry.get('error', ''))
            code = re.search(r'\b(EBUSY|ENOTEMPTY|EACCES|EPERM|ENOENT|ETIMEDOUT|ECONNRESET|ECONNREFUSED)\b',
                             failure)
            row['failureCategory'] = (code.group(1) if code else
                                      'UI_TIMEOUT' if re.search(r'timeout|waiting for|expected visible', failure, re.I)
                                      else 'OTHER')
            row['reportedCheckFailure'] = any(c.get('status') == 'failed' for c in entry.get('checks', []))
        check(job.returncode == 0, 'CLICK_GATE_FAILED')
        validate_report(output, kind, entry, row)
        if kind != 'ui-click':
            if policy == 'bounded':
                path = root / 'scripts/lib/packaged-loopback-ui.mjs'
                check(digest(root / src) == row['testSha256'], 'CHANGED_GATE_SOURCE')
                row.update(profileHelperSHA256=digest(path), cleanupAttempts=entry.get('cleanupAttempts'),
                           profileRemoved=not any((root / 't').glob('eastgenesis-*-loopback-*')))
            else:
                check('cleanupAttempts' not in entry, 'UNEXPECTED_LEGACY_CLEANUP')
            validate_profile_record(row)
        for name in ('EastGenesis.exe', 'resources/app.asar'):
            check(digest(app / name) == contents[name], 'RUNTIME_CHANGED')
        row.pop('completedBeforeError')
        row['status'] = 'passed'
    except Rejected as exc:
        row['reason'] = str(exc)
    except Exception as exc:
        row['reason'] = type(exc).__name__
    row['ms'] = round(1000 * (time.monotonic() - start))
    return row


def replay(base, frozen, payload, contents, manifest, args, node, save_row):
    # Isolated applications can overlap without sharing test-results or profiles.
    jobs = [('ui-click', args.start)] if args.start == 1 else []
    jobs.extend((kind, n) for n in range(args.start, args.start + args.rounds)
                for kind in ('task-loopback', 'failover-loopback'))
    with ThreadPoolExecutor(max_workers=args.workers) as pool:
        futures = [pool.submit(journey, base, frozen, payload, contents, manifest, kind, n, node)
                   for kind, n in jobs]
        for future in as_completed(futures):
            save_row(future.result())
