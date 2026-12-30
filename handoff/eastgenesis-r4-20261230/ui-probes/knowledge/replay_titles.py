"""Replay the r403 ambiguous-source failure and the V2 label experiment, offline."""
import argparse
from pathlib import Path
import shutil
import subprocess
import sys

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parents[1]))
import matrix as M
from board_data import require

TITLE = HERE/'dev/titles'
PANEL = 'src/renderer/src/components/knowledge/KnowledgePanel.tsx'
TAG = 'r403'


def main(lane):
    base = M.destination(TAG, 'build')
    patch = TITLE/'same-title-v2.patch'
    metadata = TITLE/'comparison2.json'
    require(M.digest(metadata) == '7857d8f57caf23276de40f2a53e708658dfd70ceee7368d6e671126d16de2fbc',
            'V2 record changed')
    record = M.load(metadata)
    require(record['candidate'] == TAG and record['preview'] is True and record['releaseClaim'] is False
            and record['manifestSha256'] == M.digest(base/'manifest.json')
            and M.digest(patch) == record['patch'], 'build or patch changed')
    require(all(M.digest(TITLE/name) == sha for name, sha in record['outputs'].items()), 'archive changed')
    require(set(record['probes']) == {'same-title.mjs', 'title-limits.mjs'}
            and all(M.digest(HERE/name) == sha for name, sha in record['probes'].items()), 'probe changed')
    work = M.initialize(TAG, M.checked(lane), base)
    env = M.process_env(work, host_paths=True)
    manifest = M.load(base/'manifest.json')
    M.verify_files(work, manifest)
    require(M.digest(work/PANEL) == record['source'], 'unexpected panel')
    for name in record['probes']:
        shutil.copyfile(HERE/name, work/name)

    def trial(folder, script, checks, expected=0):
        args = ['node'] + (['--import', 'tsx'] if script in record['probes'] else [])
        result = subprocess.run([*args, script, folder], cwd=work, env=env, capture_output=True, timeout=150)
        require(result.returncode == expected, folder+' process outcome changed')
        observed = M.load(work/folder/'results.json')
        saved = M.load(TITLE/folder/'results.json')
        require(observed['passed'] is (not expected) and observed['errors'] == observed['requests'] == []
                and not observed.get('forbidden') and observed['checks'] == saved['checks']
                and sum(c['ok'] is True for c in observed['checks']) == checks,
                folder+' assertion set or browser side effect changed')
        if expected:
            misses = [(s['language'], s['id']) for s in observed['samples'] if not s['distinct']]
            require(len(observed['samples']) == 8 and not any(s['overflows'] for s in observed['samples'])
                    and misses == [(lang, key) for lang in ('zh', 'en') for key in ('collision', 'legacy')],
                    'did not reproduce the four label failures')
            print(folder, 'reproduced', misses, flush=True)
        else:
            require(len(observed['checks']) == checks, folder+' unexpected failures')
            print(folder, checks, 'passed', flush=True)

    trial('before', 'same-title.mjs', 8, 1)
    M.verify_files(work, manifest)
    for flags in (['--check'], []):
        subprocess.run(['git', '-c', 'core.autocrlf=false', 'apply', *flags, str(patch)],
                       check=True, cwd=work, env=env, timeout=60)
    require(M.digest(work/PANEL) == record['edited'], 'patch result changed')
    manifest['files'][PANEL] = record['edited']
    trial('ipc2', 'same-title.mjs', 16)
    trial('boundary2', 'title-limits.mjs', 20)
    trial('regression2', 'scripts/knowledge-evidence-required.mjs', 9)
    subprocess.run(['node', 'node_modules/typescript/bin/tsc', '--noEmit', '--project', 'tsconfig.web.json',
                    '--composite', 'false'], check=True, cwd=work, env=env, timeout=300)
    M.verify_files(work, manifest)
    require(record['manifestSha256'] == M.digest(base/'manifest.json'), 'build changed during replay')
    print('typecheck passed, isolated only', work.name)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('lane', help='unused temporary clone name')
    main(parser.parse_args().lane)
