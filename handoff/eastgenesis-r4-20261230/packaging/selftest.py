"""Offline counterexamples for the audit tools. No Electron launch or packaging."""
import argparse
from pathlib import Path
import re
import shutil
import sys
import tempfile

sys.dont_write_bytecode = True
from journeys import check, digest, inspect_logs, isolated, load, Rejected
from series import aggregate
from verify import ASAR, HERE, asar_info, group, save, verify_manifest


def controls(frozen, segment):
    passed = []

    def blocked(name, reason, fn):
        try:
            fn()
        except Rejected as exc:
            check(str(exc) == reason, 'WRONG_BLOCK_REASON')
            passed.append({'case': name, 'blocked': reason})
            return
        raise Rejected('FALSE_PASS')

    with tempfile.TemporaryDirectory(prefix='eg-controls-') as tmp:
        root = Path(tmp).resolve()
        summary = load(segment / 'summary.json')
        pin = summary['installer']
        result = aggregate([segment], 1, pin)
        check(result['passed'] == 3, 'CONTROL_SEGMENT')
        blocked('wrong setup digest', 'WRONG_INSTALLER', lambda: aggregate([segment], 1, '0' * 64))
        blocked('duplicate gate runs', 'DUPLICATE_OR_WRONG_ROUND', lambda: aggregate([segment] * 2, 1, pin))
        blocked('missing paired round', 'INCOMPLETE_SERIES', lambda: aggregate([segment], 2, pin))
        fixtures = ['package.json', 'package-lock.json', 'electron.vite.config.ts',
                    'tsconfig.node.json', 'tsconfig.web.json', 'src/project.ts', 'resources/icon.png',
                    'scripts/run.cjs', 'out/main/index.js']
        for name in fixtures:
            path = root / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(b'local test')
        inputs = {k: digest(root / k) for k in fixtures[:-1]}
        outputs = {fixtures[-1]: digest(root / fixtures[-1])}
        manifest = {'files': inputs, 'outputs': outputs,
                    'inputGroupDigest': group(inputs), 'outputGroupDigest': group(outputs)}
        verify_manifest(root, manifest)
        blocked('false inventory digest', 'INVALID_MANIFEST_FILES',
                lambda: verify_manifest(root, {**manifest, 'inputGroupDigest': 'f' * 64}))
        (root / 'src/project.ts').write_bytes(b'drift')
        blocked('source drift', 'FROZEN_FILES_CHANGED', lambda: verify_manifest(root, manifest))
        (root / 'src/project.ts').write_bytes(b'local test')
        (root / 'out/main/index.js').write_bytes(b'drift')
        blocked('output drift', 'FROZEN_OUTPUTS_CHANGED', lambda: verify_manifest(root, manifest))
        (root / 'out/main/index.js').write_bytes(b'local test')
        (root / 'out/extra.js').write_bytes(b'drift')
        blocked('extra output', 'FROZEN_INVENTORY_OUT', lambda: verify_manifest(root, manifest))
        source = load(frozen / 'inputs.json')
        check(source['outputGroupDigest'] == summary['output'], 'WRONG_SELFTEST_BUILD')
        archive = frozen / 'dist/win-unpacked' / ASAR
        node = shutil.which('node.exe')
        def inspect(files):
            return asar_info(node, frozen, archive, files, root, isolated(root, frozen))
        inspect(source['outputs'])
        blocked('mismatched ASAR bytes', 'ASAR_CONTENTS',
                lambda: inspect({**source['outputs'], fixtures[-1]: '0' * 64}))
        blocked('undeclared ASAR file', 'ASAR_CONTENTS',
                lambda: inspect(dict(list(source['outputs'].items())[:-1])))
        examples = [
            b'synthetic-loopback-key', b'synthetic-primary-key', b'synthetic-fallback-key',
            b'Authorization: Bearer example-value', b'{"access_token": "dummy-value"}',
            b'{"apiKey":"dummy-secret"}', b'?X-Amz-Signature=dummy',
            b'https://dummy:fake@localhost/', b'{"messages":[{}]}',
        ]
        for index, example in enumerate(examples):
            check(inspect_logs([example])['sensitiveMatches'] > 0, 'MISSED_SENSITIVE_OUTPUT')
            blocked('log sample ' + str(index + 1), 'EXPORT_REDACTION',
                    lambda: save(root / 'unexpected-export.json', {'data': example.decode()}))
        blocked('absolute home path', 'EXPORT_REDACTION',
                lambda: save(root / 'unexpected-export.json', {'home': r'C:\Users\example'}))
    return {'status': 'passed', 'scope': 'Offline control cases only', 'blockedAsExpected': len(passed),
            'reference': digest(segment / 'summary.json'), 'cases': passed}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--frozen', type=Path, required=True)
    parser.add_argument('--segment', required=True)
    parser.add_argument('--name', required=True)
    args = parser.parse_args()
    if not all(re.fullmatch(r'[a-z0-9][a-z0-9-]{0,63}', s) for s in (args.name, args.segment)):
        parser.error('Only local result names are accepted.')
    report = controls(args.frozen.resolve(), HERE / args.segment)
    save(HERE / (args.name + '.json'), report)
    print('controls', report['blockedAsExpected'])
