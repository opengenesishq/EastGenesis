"""Rebuild the six negative controls and the integrated positive one in a new min4 clone.

Runs without touching product files or an old output directory. Needs the original
min4 build and the unchanged integrated test script from this checkout.
"""
import argparse
from pathlib import Path
import shutil
import subprocess
import sys

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parents[1]))
import matrix as M
from board_data import require

RECORDS = HERE/'dev/integration'
TEST = 'scripts/knowledge-evidence-required.mjs'
CASES = {
    'old-project': 'workflow evidence contentDigest must be 64 hexadecimal characters',
    'old-cache': 'Connector cache content digest does not match citation',
    'old-search': 'workflow evidence contentDigest must be 64 hexadecimal characters',
    'old-refresh': "actual: 'failed'",
    'old-order': "actual: [ 's', 'p' ]",
    'old-panel': 'multi displays every citation in prompt order',
    'green': 'knowledge-evidence passed 9 checks at'
}


def main(lane):
    base = M.destination('min4','build')
    require(M.digest(base/'manifest.json') == M.load(HERE/'min4/review.json')['manifestSha256'],
            'min4 is missing or changed')
    work = M.initialize('min4', M.checked(lane), base)
    env = M.process_env(work, host_paths=True)
    final = M.load(RECORDS/'green.json')['inputs']
    require(M.digest(M.REPO/TEST) == final[TEST], 'test script differs from the recorded version')
    shutil.copyfile(M.REPO/TEST, work/TEST)
    saved = {}

    def capture():
        for path in final:
            saved[(path, M.digest(work/path))] = (work/path).read_bytes()

    capture()
    for patch, digest in [
        (HERE/'project.patch', '53133ba302bc8e0aee7d8cedc85c5ff62c9e534916c2ebef609b80c16717bad5'),
        (HERE/'citations.patch', '826e7b6a97a0986729595891a7d6ae19f5c4c04b6baf6d63485b21e607f38713'),
        (RECORDS/'connectors.patch', 'a6170d6b7551bd94bc95fbe4de5ceaff23c5ebdbe199e73e31a3981be9417fbb')
    ]:
        require(M.digest(patch) == digest, 'unexpected patch')
        git = ['git','-c','core.autocrlf=false','apply']
        for flags in (['--check'], []):
            subprocess.run([*git,*flags,str(patch)], check=True, env=env, cwd=work)
        capture()
    require(all(M.digest(work/path) == h for path,h in final.items()), 'patch reconstruction differs')
    for case, expected in CASES.items():
        record = M.load(RECORDS/(case+'.json'))
        require(record['inputs'].keys() == final.keys() and record['command'] == ['node',TEST],
                'unexpected case')
        for path, digest in record['inputs'].items():
            (work/path).write_bytes(saved[(path, digest)])
            require(M.digest(work/path) == digest, 'incorrect runtime source')
        result = subprocess.run(['node',TEST], cwd=work, env=env, capture_output=True, timeout=150)
        log = (result.stdout+result.stderr).decode('utf8','replace')
        require(result.returncode == record['exit'] == int(case != 'green') and expected in log,
                case+' outcome changed')
        print(case, 'exit', result.returncode, 'matched', flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('lane', help='unused temporary clone name')
    main(parser.parse_args().lane)
