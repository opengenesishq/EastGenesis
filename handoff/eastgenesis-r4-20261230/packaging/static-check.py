"""Preliminary NSIS and ASAR inspection. Never execute EastGenesis or its installer."""
import argparse
import os
from pathlib import Path
import re
import shutil
import sys
import tempfile

sys.dont_write_bytecode = True
from journeys import Rejected, check, digest, isolated, load
from verify import (APP, ASAR, HERE, MODE, asar_info, extract, group, inventory, pe_metadata, save, verify_manifest)


def inspect(args):
    frozen = args.frozen.resolve(strict=True)
    manifest = load(frozen / 'manifest.json')
    verify_manifest(frozen, manifest)
    record = load(frozen / 'package-result.json')
    check(record['status'] == 'passed' and record['launched'] is False and
          record['mode'] == MODE and record['source'] == manifest['inputGroupDigest'] and
          record['output'] == manifest['outputGroupDigest'] and
          record['manifestSHA256'] == digest(frozen / 'manifest.json') and
          record['scriptSHA256'] == digest(HERE / 'package-only.py') and
          record['platform'] == 'win32' and record['arch'] == 'x64', 'BUILD_REPORT')
    pkg = load(frozen / 'package.json')
    version = pkg['version']
    check(version == record['version'] and re.fullmatch(r'\d+\.\d+\.\d+', version), 'VERSION')
    setup = frozen / 'dist' / ('EastGenesis Setup ' + version + '.exe')
    unpacked = frozen / 'dist/win-unpacked'
    check(digest(setup) == args.installer_sha256 == record['installer'], 'INSTALLER_DIGEST')
    files = [setup, unpacked / APP, unpacked / ASAR]
    expected = {file.relative_to(frozen).as_posix(): {'size': file.stat().st_size, 'sha256': digest(file)}
                for file in files}
    check(record['artifacts'] == expected, 'ARTIFACT_MISMATCH')
    tool = next(iter(sorted((Path(os.environ['LOCALAPPDATA']) / 'electron-builder/Cache')
                            .glob('7zip@*/7zip-win-x64-*/bin/7za.exe'))), None)
    check(tool and tool.is_file(), 'EXTRACTOR_REQUIRED')
    with tempfile.TemporaryDirectory(prefix='eg-st-', dir=Path(tempfile.gettempdir()).resolve()) as directory:
        work = Path(directory)
        env = isolated(work, frozen)
        payload, audit = extract(setup, work, str(tool), env)
        contents = inventory(payload)
        check(inventory(unpacked) == contents, 'UNPACKED_IDENTITY')
        locales = sorted(name for name in contents if name.startswith('locales/'))
        check(locales == sorted('locales/' + lang + '.pak' for lang in pkg['build']['win']['electronLanguages']),
              'LANGUAGES')
        audit['pe'] = pe_metadata([setup, unpacked / APP, payload / APP], version, env, work)
        audit['asar'] = asar_info(shutil.which('node.exe'), frozen, payload / ASAR,
                                  manifest['outputs'], work, env)
        check(inventory(payload) == contents == inventory(unpacked) and digest(setup) == record['installer'],
              'ARTIFACT_DRIFT')
        verify_manifest(frozen, manifest)
    return {'status': 'static-passed', 'scope': 'Static checks only. No application, installer or UI runs.',
            'source': record['source'], 'output': record['output'], 'installer': record['installer'],
            'manifestSHA256': record['manifestSHA256'], 'packageResultSHA256': digest(frozen / 'package-result.json'),
            'scriptSHA256': {name: digest(HERE / name) for name in (
                'static-check.py', 'verify.py', 'journeys.py', 'verify-asar.cjs')},
            'fileCount': len(contents), 'payloadGroupDigest': group(contents), 'locales': locales, **audit}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--frozen', required=True, type=Path)
    parser.add_argument('--installer-sha256', required=True)
    parser.add_argument('--name', required=True)
    args = parser.parse_args()
    if not re.fullmatch('[a-z0-9][a-z0-9-]{0,63}', args.name) or (HERE / (args.name + '.json')).exists():
        parser.error('Use a new local name.')
    try:
        data = inspect(args)
    except Rejected as exc:
        data = {'status': 'failed', 'reason': str(exc)}
    except Exception as exc:
        data = {'status': 'failed', 'reason': type(exc).__name__}
    save(HERE / (args.name + '.json'), data)
    print(data['status'], data.get('reason', ''), data.get('fileCount', 0),
          data.get('asar', {}).get('matchedOutputs', 0), data.get('installer', ''))
    sys.exit(int(data['status'] != 'static-passed'))
