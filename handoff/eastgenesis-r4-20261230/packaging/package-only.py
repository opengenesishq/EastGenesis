"""Build a local unsigned Windows QA package only. Never start the application."""
import argparse
from pathlib import Path
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time

sys.dont_write_bytecode = True
from journeys import Rejected, check, digest, inspect_logs, isolated, load
from verify import APP, ASAR, HERE, MODE, save, verify_manifest


def run(args):
    frozen = args.frozen.resolve(strict=True)
    check(sys.platform == 'win32', 'WINDOWS_ONLY')
    check(frozen not in HERE.parents and frozen != HERE and not frozen.is_relative_to(HERE), 'ISOLATED_COPY_REQUIRED')
    modules = frozen / 'node_modules'
    check(modules.is_dir() and modules.resolve() == modules and
          not modules.is_symlink() and not modules.is_junction(), 'PHYSICAL_DEPENDENCIES_REQUIRED')
    inputs = load(args.manifest)
    verify_manifest(frozen, inputs)
    pkg = load(frozen / 'package.json')
    version = pkg['version']
    check(pkg['productName'] == 'EastGenesis' and re.fullmatch(r'\d+\.\d+\.\d+', version), 'PROJECT_IDENTITY')
    check(pkg['build']['directories'].get('output', 'dist') == 'dist', 'OUTPUT_DIRECTORY')
    hooks = ('beforeBuild', 'beforePack', 'afterPack', 'afterSign', 'afterAllArtifactBuild',
             'artifactBuildStarted', 'artifactBuildCompleted')
    check(not any(pkg['build'].get(k) for k in hooks), 'REVIEW_BUILD_HOOKS')
    cache = Path(os.environ['LOCALAPPDATA']) / 'electron-builder' / 'Cache'
    for pattern in ('7zip@*/7zip-win-x64-*/bin/7za.exe', 'nsis-*/**/Bin/makensis.exe', 'nsis-resources-*'):
        check(any(cache.glob(pattern)), 'OFFLINE_CACHE_REQUIRED')
    runtime = modules / 'electron/dist'
    cli = modules / 'electron-builder/cli.js'
    node = shutil.which('node.exe')
    check(node and (runtime / 'electron.exe').is_file() and cli.is_file(), 'LOCAL_RUNTIME_REQUIRED')
    for name in ('dist', 'runtime-copy', 'package-result.json'):
        check(not os.path.lexists(frozen / name), 'EXISTING_BUILD_OUTPUT')
    print('preflight passed', version, inputs['inputGroupDigest'], inputs['outputGroupDigest'], flush=True)
    if not args.pack:
        return 0

    flags = ['--win', 'nsis', '--x64', '--publish', 'never', '-c.npmRebuild=false',
             '-c.win.signExecutable=false', '-c.electronDist=runtime-copy']
    record = {'source': inputs['inputGroupDigest'], 'output': inputs['outputGroupDigest'],
              'manifestSHA256': digest(args.manifest), 'scriptSHA256': digest(Path(__file__)),
              'platform': 'win32', 'arch': 'x64', 'version': version, 'flags': flags,
              'electron': load(modules / 'electron/package.json')['version'],
              'builder': load(modules / 'electron-builder/package.json')['version'],
              'mode': MODE, 'launched': False, 'checks': [], 'status': 'failed'}
    try:
        with tempfile.TemporaryDirectory(prefix='eg-builder-', dir=Path(tempfile.gettempdir()).resolve()) as tmp:
            work = Path(tmp)
            env = isolated(work, frozen)
            env.pop('NODE_PATH', None)
            env.update(ELECTRON_BUILDER_CACHE=str(work / 'cache'), npm_config_update_notifier='false',
                       npm_config_audit='false', npm_config_fund='false', npm_config_ignore_scripts='true')
            shutil.copytree(cache, work / 'cache')
            shutil.copytree(runtime, frozen / 'runtime-copy')
            started = time.monotonic()
            result = subprocess.run([node, str(cli), *flags], cwd=frozen, env=env, capture_output=True,
                                    timeout=900, creationflags=subprocess.CREATE_NO_WINDOW)
            record['checks'].append({'name': 'package', 'code': result.returncode, 'signal': None,
                                     'ms': round((time.monotonic() - started) * 1000)})
            record['logAudit'] = inspect_logs([result.stdout, result.stderr])
            check(record['logAudit']['sensitiveMatches'] == 0, 'SENSITIVE_LOG')
            check(result.returncode == 0, 'BUILDER_FAILED')
            verify_manifest(frozen, inputs)
            check(digest(args.manifest) == record['manifestSHA256'], 'MANIFEST_CHANGED')
            paths = ['dist/win-unpacked/' + APP, 'dist/win-unpacked/' + ASAR,
                     'dist/EastGenesis Setup ' + version + '.exe']
            record['artifacts'] = {name: {'size': (frozen / name).stat().st_size,
                                          'sha256': digest(frozen / name)} for name in paths}
            record['installer'] = record['artifacts'][paths[-1]]['sha256']
        record['status'] = 'passed'
    except Rejected as exc:
        record['reason'] = str(exc)
    except Exception as exc:
        record['reason'] = type(exc).__name__
        if getattr(exc, 'winerror', None):
            record['winerror'] = exc.winerror
    save(frozen / 'package-result.json', record)
    print('package only', record['status'], record.get('reason', ''), record.get('installer', ''))
    return 0 if record['status'] == 'passed' else 1


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--frozen', type=Path, required=True)
    parser.add_argument('--manifest', type=Path, required=True)
    parser.add_argument('--pack', action='store_true', help='Build after successful preflight')
    args = parser.parse_args()
    try:
        sys.exit(run(args))
    except Rejected as exc:
        print('preflight blocked', str(exc))
    except Exception as exc:
        print('preflight blocked', type(exc).__name__)
    sys.exit(1)
