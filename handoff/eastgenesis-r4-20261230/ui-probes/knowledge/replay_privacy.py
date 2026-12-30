"""Compare answer-local labels with raw IDs, or run the same 44 checks on an unmodified new build."""
import argparse
from pathlib import Path
import shutil
import subprocess

from replay_titles import HERE, TITLE, PANEL, TAG, M, require

PROBE = HERE/'title-privacy.mjs'
PROOF = 'f3cc972c6bf0a1e84f9a7ccd929093acada54db24f54b443329f6b9128fec4fb'


def checked_result(path, expected):
    report = M.load(path/'results.json')
    recorded = M.load(TITLE/expected/'results.json')
    require(report['passed'] == recorded['passed'] and report['checks'] == recorded['checks']
            and report['errors'] == report['requests'] == [] and not report.get('forbidden'),
            'incorrect verdict or unexpected browser action')
    if expected.startswith('privacy'):
        fields = ('lang','width','key','valid','distinct','readable','accessible','safe','numbered','overflow')
        actual, saved = [tuple(tuple(s[k] for k in fields) for s in item['samples'])
                         for item in (report, recorded)]
        expected_count = 44 if expected == 'privacy3' else 8
        require(len(actual) == 44 and actual == saved and sum(s['valid'] for s in report['samples']) == expected_count,
                'unexpected privacy outcome')
    else:
        require(len(report['checks']) == 9 and all(c['ok'] for c in report['checks']), 'regression failed')


def main(lane, candidate):
    metadata = TITLE/'comparison3.json'
    require(M.digest(metadata) == PROOF, 'comparison changed')
    report = M.load(metadata)
    require(report['preview'] is True and report['releaseClaim'] is False and report['candidate'] == TAG
            and report['probe'] == M.digest(PROBE)
            and all(M.digest(TITLE/name) == sha for name, sha in report['outputs'].items()),
            'archived samples or probe changed')
    tag = M.checked(candidate or TAG)
    base = M.destination(tag, 'build')
    identity = M.digest(base/'manifest.json')
    original = M.load(base/'manifest.json')
    if not candidate:
        require(identity == report['manifestSha256'] and original['files'][PANEL] == report['source'],
                'the archived r403 build is required')
    work = M.initialize(tag, M.checked(lane), base)
    M.verify_files(work, original)
    env = M.process_env(work, host_paths=True)
    shutil.copyfile(PROBE, work/PROBE.name)

    def apply(version, expected, edited):
        patch = TITLE/('same-title-'+version+'.patch')
        require(M.digest(patch) == expected and M.digest(work/PANEL) == report['source'],
                'patch or input mismatch')
        for flags in (['--check'], []):
            subprocess.run(['git','-c','core.autocrlf=false','apply',*flags,str(patch)],
                           cwd=work, env=env, check=True, timeout=60)
        require(M.digest(work/PANEL) == edited, 'edited source differs')
        manifest = M.load(base/'manifest.json')
        manifest['files'][PANEL] = edited
        M.verify_files(work, manifest)
        return manifest

    def probe(name):
        command = ['node','--import','tsx',PROBE.name,name] if name.startswith('privacy') else [
            'node','scripts/knowledge-evidence-required.mjs',name]
        result = subprocess.run(command, cwd=work, env=env, timeout=180, capture_output=True)
        require(result.returncode == int(name == 'privacy2'), name+' unexpected exit')
        checked_result(work/name, name)
        print(name, 'matched', 'exit', result.returncode, flush=True)

    manifest = original
    if not candidate:
        # Retain both reports. Restore only the working copy of this panel between trials.
        apply('v2', 'f859e091a9a335c06d29901ae01495df02e134cb969e964457db9df739cd2f51',
              report['comparisons']['privacy2']['panel'])
        probe('privacy2')
        shutil.copyfile(base/PANEL, work/PANEL)
        M.verify_files(work, original)
        manifest = apply('v3', report['patch'], report['edited'])
    probe('privacy3')
    probe('regression3')
    subprocess.run(['node','node_modules/typescript/bin/tsc','--noEmit','--project','tsconfig.web.json',
                    '--composite','false'], check=True, cwd=work, env=env, timeout=300)
    M.verify_files(work, manifest)
    require(M.digest(base/'manifest.json') == identity, 'source build changed')
    print(work.name, '44 privacy and placement checks, 9 product checks, typecheck passed',
          'unchanged candidate' if candidate else 'temporary V3 only', identity)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('lane', help='unused temporary clone name')
    parser.add_argument('--candidate', help='check this isolated build unchanged, without applying either patch')
    args = parser.parse_args()
    main(args.lane, args.candidate)
