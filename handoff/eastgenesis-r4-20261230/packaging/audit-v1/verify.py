"""Audit already-built local unsigned Windows NSIS. Does not run the installer."""
import argparse
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import struct
import subprocess
import sys
import tempfile
import time
import zlib

sys.dont_write_bytecode = True
from journeys import LEAK, Rejected, check, digest, isolated, load, replay

HERE = Path(__file__).resolve().parent
SHA = re.compile(r'[a-f0-9]{64}')
APP = 'EastGenesis.exe'
ASAR = 'resources/app.asar'
MODE = 'local unsigned, no install, no publishing'


def group(files):
    blob = json.dumps(files, ensure_ascii=False, sort_keys=True, separators=(',', ':')).encode('utf8')
    return hashlib.sha256(blob).hexdigest()


def safe_name(name):
    parts = PurePosixPath(name).parts
    return (parts and '\\' not in name and ':' not in name and not name.startswith('/') and
            all(part not in ('', '.', '..') and not part.endswith(('.', ' ')) for part in name.split('/')))


def inventory(root):
    files = {}
    check(root.is_dir() and not root.is_symlink() and not root.is_junction(), 'MISSING_OR_LINKED_DIR')
    for item in root.rglob('*'):
        check(not item.is_symlink() and not item.is_junction(), 'UNEXPECTED_LINK')
        if item.is_file():
            files[item.relative_to(root).as_posix()] = digest(item)
    return files


def verify_manifest(base, manifest):
    for k, g in [('files', 'inputGroupDigest'), ('outputs', 'outputGroupDigest'), ('support', 'supportDigest')]:
        if k == 'support' and k not in manifest and g not in manifest:
            continue
        files = manifest[k]
        check(files and group(files) == manifest[g], 'INVALID_MANIFEST_' + k.upper())
        check(len({p.casefold() for p in files}) == len(files), 'DUPLICATE_NAME')
        for name, sha in files.items():
            check(safe_name(name) and SHA.fullmatch(sha), 'UNSAFE_MANIFEST')
            file = base / name
            check(file.is_file() and file.resolve() == file and not file.is_symlink() and digest(file) == sha,
                  'FROZEN_' + k.upper() + '_CHANGED')
    inputs = manifest['files']
    check(all(k in inputs for k in ['package.json', 'package-lock.json', 'electron.vite.config.ts',
                                    'tsconfig.node.json', 'tsconfig.web.json']), 'MISSING_PROJECT_FILES')
    for folder, key in [('src', 'files'), ('scripts', 'files'), ('resources', 'files'), ('out', 'outputs')]:
        actual = {file.relative_to(base).as_posix() for file in (base / folder).rglob('*') if file.is_file()}
        expected = {name for name in manifest[key] if name.startswith(folder + '/')}
        check(actual and actual == expected, 'FROZEN_INVENTORY_' + folder.upper())
    check(all(file.startswith('out/') for file in manifest['outputs']), 'BAD_OUTPUT_ROOT')


def extract(setup, stage, tool, env):
    archive = setup.read_bytes()
    sig = b'7z\xbc\xaf\x27\x1c'
    offset = archive.find(sig)
    found = []
    while offset > 0:
        if offset + 32 <= len(archive):
            start_crc, start, size, next_crc = struct.unpack_from('<IQQI', archive, offset + 8)
            pos = offset + 32 + start
            end = pos + size
            if (size > 0 and end <= len(archive) and
                    zlib.crc32(archive[offset+12:offset+32]) == start_crc and
                    zlib.crc32(archive[pos:end]) == next_crc):
                found.append((offset, end))
        offset = archive.find(sig, offset + 1)
    check(len(found) == 1, 'AMBIGUOUS_OR_MISSING_PAYLOAD')
    offset, end = found[0]
    payload = stage / 'embedded.7z'
    payload.write_bytes(archive[offset:end])
    dest = stage / 'unpacked'
    listing = subprocess.run([tool, 'l', '-slt', '-sccUTF-8', str(payload)], cwd=stage,
                             env=env, capture_output=True, timeout=60)
    check(listing.returncode == 0, 'CANNOT_LIST_ARCHIVE')
    lines = listing.stdout.decode('utf-8').replace('\r', '').split('----------\n')[-1].splitlines()
    names = [s[7:].replace('\\', '/') for s in lines if s.startswith('Path = ')]
    check(names and all(safe_name(s) for s in names) and len(set(s.casefold() for s in names)) == len(names)
          and not any(s.startswith(('Symbolic Link = ', 'Hard Link = ')) for s in lines), 'UNSAFE_PAYLOAD')
    run = subprocess.run([tool, 'x', '-y', '-o' + str(dest), str(payload)], cwd=stage,
                         env=env, capture_output=True, timeout=180)
    check(run.returncode == 0, 'EXTRACTION_FAILED')
    return dest, {'payloadOffset': offset, 'archiveSize': end - offset, 'payloadSHA256': digest(payload),
                  'trailingBytes': len(archive) - end, 'extractExit': run.returncode}


def pe_metadata(files, version, env, stage):
    code = r"""
$ErrorActionPreference='Stop'
$all = foreach ($p in ($env:AUDIT_PE_FILES | ConvertFrom-Json)) {
  $v=(Get-Item -LiteralPath $p).VersionInfo
  $s=Get-AuthenticodeSignature -LiteralPath $p
  [pscustomobject]@{product=$v.ProductName;version=$v.ProductVersion;fileVersion=$v.FileVersion;
    signature=[string]$s.Status;signer=[bool]$s.SignerCertificate;timestamp=[bool]$s.TimeStamperCertificate}
}
$all | ConvertTo-Json -Compress
"""
    run = subprocess.run([shutil.which('pwsh.exe') or 'powershell.exe', '-NoProfile', '-NonInteractive',
                          '-Command', code], cwd=stage, capture_output=True, timeout=70,
                         env={**env, 'AUDIT_PE_FILES': json.dumps([str(f) for f in files])})
    check(run.returncode == 0, 'PE_INSPECTION')
    entries = json.loads(run.stdout)
    check(len(entries) == len(files), 'PE_COUNT')
    for label, item, file in zip(('setup', 'unpacked', 'extracted'), entries, files):
        with file.open('rb') as stream:
            check(stream.read(2) == b'MZ', 'NOT_PE')
            stream.seek(60)
            stream.seek(struct.unpack('<I', stream.read(4))[0])
            check(stream.read(4) == b'PE\0\0', 'NOT_PE')
            machine = struct.unpack('<H', stream.read(2))[0]
            check(machine == 0x8664 if label != 'setup' else machine in (0x14C, 0x8664), 'NOT_X64')
        check(item['product'] == 'EastGenesis' and item['version'] in (version, version + '.0')
              and item['fileVersion'] in (version, version + '.0'), 'PE_IDENTITY')
        check(item['signature'] == 'NotSigned' and not item['signer'] and not item['timestamp'],
              'UNEXPECTED_SIGNING_STATE')
        item.update(file=label, machine=hex(machine))
    return entries


def asar_info(node, frozen, archive, outputs, stage, env):
    run = subprocess.run([node, str(HERE / 'verify-asar.cjs'), str(frozen), str(archive)], cwd=stage,
                         input=json.dumps(outputs).encode('utf8'), env=env, capture_output=True, timeout=90)
    check(run.returncode == 0, 'ASAR_CONTENTS')
    info = json.loads(run.stdout)
    check(info['matchedOutputs'] == len(outputs), 'ASAR_COUNT')
    return info


def save(file, data):
    encoded = json.dumps(data, ensure_ascii=False, indent=2) + '\n'
    check(not LEAK.search(encoded) and not re.search(r'[A-Za-z]:[\\/]|\\\\Users\\\\', encoded), 'EXPORT_REDACTION')
    with file.open('x', encoding='utf8') as stream:
        stream.write(encoded)


def verify(args, dest, result):
    frozen, dist = args.frozen.resolve(), args.dist.resolve()
    check(sys.platform == 'win32', 'WINDOWS_ONLY')
    check(args.installer_sha256 or args.package_result, 'REQUIRE_INSTALLER_PIN_OR_BUILD_REPORT')
    node = shutil.which('node.exe')
    check(node and (frozen / 'node_modules').is_dir(), 'RUNTIME_REQUIRED')
    result['stage'] = 'manifest'
    manifest = load(args.manifest)
    verify_manifest(frozen, manifest)
    result.update(source=manifest['inputGroupDigest'], output=manifest['outputGroupDigest'],
                  manifestSHA256=digest(args.manifest), inputs=len(manifest['files']),
                  outputs=len(manifest['outputs']), support=len(manifest.get('support', {})))
    pkg = load(frozen / 'package.json')
    version = pkg['version']
    check(pkg['productName'] == 'EastGenesis' and re.fullmatch(r'\d+\.\d+\.\d+', version), 'INVALID_VERSION')
    result['version'] = version
    setup = dist / ('EastGenesis Setup ' + version + '.exe')
    unpacked = dist / 'win-unpacked'
    result['stage'] = 'artifact-checks'
    check(setup.is_file() and not setup.is_symlink(), 'MISSING_INSTALLER')
    artifacts = {'dist/' + setup.name: setup, 'dist/win-unpacked/' + APP: unpacked / APP,
                 'dist/win-unpacked/' + ASAR: unpacked / ASAR}
    identities = {key: {'size': f.stat().st_size, 'sha256': digest(f)} for key, f in artifacts.items()}
    result['artifacts'] = identities
    result['installer'] = identities['dist/' + setup.name]['sha256']
    if args.installer_sha256:
        check(result['installer'] == args.installer_sha256, 'INSTALLER_DIGEST')
    if args.package_result:
        metadata = load(args.package_result)
        check(metadata['mode'] == MODE and metadata['version'] == version and
              metadata['source'] == result['source'] and metadata['output'] == result['output'] and
              metadata['arch'] == 'x64' and metadata['platform'] == 'win32' and
              any(item['name'] == 'package' and item['code'] == 0 for item in metadata['checks']) and
              metadata['artifacts'] == identities, 'BUILD_REPORT_MISMATCH')
        result['packageResultSHA256'] = digest(args.package_result)
    tool = args.seven_zip or next(iter(sorted(
        (Path(os.environ['LOCALAPPDATA']) / 'electron-builder/Cache').glob('7zip@*/7zip-win-x64-*/bin/7za.exe'))), None)
    check(tool and tool.is_file(), 'SEVEN_ZIP_REQUIRED')
    # A short canonical path avoids MAX_PATH and Electron's IPC path mismatch
    # with 8.3 aliases. Only this newly-created scratch tree is auto-cleaned.
    with tempfile.TemporaryDirectory(dir=Path(tempfile.gettempdir()).resolve(), prefix='eg-qa-') as tmp:
        stage = Path(tmp)
        env = isolated(stage, frozen)
        result['stage'] = 'static-payload'
        payload, static = extract(setup, stage, str(tool.resolve()), env)
        contents = inventory(payload)
        original = inventory(unpacked)
        check(contents == original and APP in contents and ASAR in contents, 'UNPACKED_DIFFERS_FROM_INSTALLER')
        locales = sorted(s for s in contents if s.startswith('locales/'))
        expected = sorted('locales/' + lang + '.pak' for lang in pkg['build']['win']['electronLanguages'])
        check(locales == expected and locales, 'CHROMIUM_LANGUAGES')
        static.update(installer=result['installer'], fileCount=len(contents), unpackedCount=len(original),
                      locales=locales, mismatches=[], contents=contents)
        result.update(fileCount=len(contents), payloadGroupDigest=group(contents), locales=locales)
        result['stage'] = 'pe'
        static['pe'] = pe_metadata([setup, unpacked / APP, payload / APP], version, env, stage)
        result['stage'] = 'asar'
        static['asar'] = asar_info(node, frozen, payload / ASAR, manifest['outputs'], stage, env)
        result['inPackage'] = static['asar']
        save(dest / 'verification.json', static)
        print('verified files', len(contents), 'ASAR', static['asar']['matchedOutputs'], flush=True)
        result['stage'] = 'packaged-ui'
        def save_row(row):
            result['runs'].append(row)
            save(dest / (str(row['round']) + '-' + row['kind'] + '.json'), row)
            print(row['round'], row['kind'], row['status'], row.get('reason', ''), flush=True)
        replay(stage, frozen, payload, contents, manifest, args, node, save_row)
        result['stage'] = 'unchanged'
        verify_manifest(frozen, manifest)
        check(digest(args.manifest) == result['manifestSHA256'] and digest(setup) == result['installer'] and
              inventory(unpacked) == original and inventory(payload) == contents, 'CHANGED_DURING_AUDIT')
        result['unchanged'] = True
        check(len(result['runs']) == args.rounds * 2 + int(args.start == 1) and
              all(row['status'] == 'passed' for row in result['runs']), 'PACKAGED_UI_FAILED')
    result['stage'] = 'complete'
    result['status'] = 'passed'


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ('frozen', 'manifest', 'dist'):
        parser.add_argument('--' + name, type=Path, required=True)
    parser.add_argument('--name', required=True)
    parser.add_argument('--installer-sha256')
    parser.add_argument('--package-result', type=Path)
    parser.add_argument('--seven-zip', type=Path)
    parser.add_argument('--start', type=int, default=1)
    parser.add_argument('--rounds', type=int, default=1)
    parser.add_argument('--workers', type=int, choices=(1, 2, 3), default=2)
    args = parser.parse_args()
    if not re.fullmatch(r'[a-z0-9][a-z0-9-]{0,63}', args.name) or args.start < 1 or args.rounds < 1:
        parser.error('Use a fresh lower-case run name, a positive start index and a positive round count.')
    dest = HERE / args.name
    if dest.exists():
        parser.error('Output name already exists. Choose a fresh name.')
    dest.mkdir()
    started = time.monotonic()
    result = {'status': 'failed', 'stage': 'arguments', 'mode': MODE,
              'scope': 'Extracted payload, local synthetic UI gates. No install or release acceptance.',
              'workers': args.workers, 'start': args.start, 'rounds': args.rounds, 'runs': [],
              'scriptSHA256': {name: digest(HERE / name) for name in (
                  'verify.py', 'verify-asar.cjs', 'journeys.py', 'local-launch.cjs')}}
    try:
        verify(args, dest, result)
    except Rejected as exc:
        result['reason'] = str(exc)
    except Exception as exc:
        result['reason'] = type(exc).__name__
        if getattr(exc, 'winerror', None):
            result['winerror'] = exc.winerror
    result['ms'] = round((time.monotonic() - started) * 1000)
    result['passed'] = sum(row['status'] == 'passed' for row in result['runs'])
    save(dest / 'summary.json', result)
    print(result['status'], result.get('reason', ''), result['stage'], result['passed'], '/', len(result['runs']))
    return 0 if result['status'] == 'passed' else 1


if __name__ == '__main__':
    sys.exit(main())
