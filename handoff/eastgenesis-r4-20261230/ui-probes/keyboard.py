"""Run the desktop-assist keyboard probe against a fresh clone of one matrix build.

The second observation modifies the fixture only, outside the candidate source.
It simulates fresh opaque target IDs, duplicate labels and a late callback.
"""
import argparse
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import shutil
import subprocess
import sys

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
import matrix as M
from board_data import require

SCRIPT = 'scripts/desktop-assist-keyboard-required.mjs'
PATCH = HERE/'controls-dev/rotate.patch'
CASES = ['zh light 360', 'en dark 1080', 'zh dark 1080', 'en light 360']


def hashes(folder):
    return {f.name:M.digest(f) for f in sorted(folder.iterdir()) if f.is_file()}


def rotate(root, env):
    require(M.digest(PATCH) == 'ba3ae99669bcc21fca7d28efa83cdc70bb13c9366978bea609d7bf3db77f42b2',
            'unexpected test patch')
    helper = root/'observer'
    artifact = helper/SCRIPT
    artifact.parent.mkdir(parents=True, exist_ok=False)
    shutil.copyfile(root/SCRIPT, artifact)
    subprocess.run(['git','-c','core.autocrlf=false','apply',str(PATCH)], cwd=helper, env=env, check=True)
    require(M.digest(artifact) == '7dedd2b278ad23cf194c01ab3fb80945a46a12bf0a36b16bc7922623ca3928b5',
            'fixture changed')
    # This copy stays one level down like scripts/. Bundle the original renderer
    # helper from the frozen tree. The original test and all product files stay intact.
    source = artifact.read_bytes().replace(b"from './fixtures/desktop-renderer.mjs'",
                                           b"from '../scripts/fixtures/desktop-renderer.mjs'")
    target = helper/'rotate.mjs'
    target.write_bytes(source)
    return target


def inspect(data, manifest, rotated):
    count = 108 if rotated else 100
    require(data['passed'] is True and len(data['checks']) == count and
            all(item['ok'] is True for item in data['checks']), 'unexpected keyboard verdict')
    require(all(data[k] == [] for k in ('errors','requests','forbidden')), 'extra action')
    require(len(data['inputs']) == 8 and SCRIPT in data['inputs'] and
            all(manifest['files'].get(k) == v for k, v in data['inputs'].items()), 'input mismatch')
    expected = []
    for label in CASES:
        expected.append((label+' filter after entering preview', 'INPUT'))
        expected.append((label+' focus search after key rotation', 'INPUT') if rotated else
                        (label+' restore original window on back', 'BUTTON'))
    if rotated:
        expected.append(('delayed reply respects explicit keyboard focus', 'BUTTON'))
    observed = data['transitions']
    require([(item['label'],item['actual']) for item in observed] == expected and
            all(item['ok'] is True for item in observed), 'incorrect focus')
    return dict(checks=count, transitions=len(expected))


def run(tag):
    origin = M.destination(tag, 'build')
    manifest = M.load(origin/'manifest.json')
    identity = M.digest(origin/'manifest.json')
    target = HERE/'keyboard'/tag
    require(not target.exists(), 'use a fresh evidence folder')
    work = M.initialize(tag, 'keyboard', origin)
    M.verify_files(work, manifest)
    env = M.process_env(work, host_paths=True)
    rotation = rotate(work, env)

    def execute(name):
        path = work/SCRIPT if name == 'standard' else rotation
        command = ['node', path.relative_to(work).as_posix(), name]
        result = subprocess.run(command, cwd=work, env=env, timeout=120, capture_output=True)
        require(result.returncode == 0, name+' keyboard process failed')
        info = inspect(M.load(work/name/'results.json'), manifest, name == 'rotated')
        require(('passed '+str(info['checks'])+' checks at').encode() in result.stdout, 'missing banner')
        return dict(**info, script=M.digest(path), command=command,
                    outputs=hashes(work/name), code=result.returncode)

    names = ['standard','rotated']
    with ThreadPoolExecutor(max_workers=2) as pool:
        trials = dict(zip(names, pool.map(execute, names)))
    M.verify_files(work, manifest)
    require(M.digest(origin/'manifest.json') == identity, 'build changed')
    target.mkdir(parents=True, exist_ok=False)
    for name in names:
        shutil.copytree(work/name, target/name)
    shutil.copyfile(rotation, target/'rotate.mjs')
    M.save(target/'review.json', dict(candidate=tag, preview=False, synthetic=True, manifestSha256=identity,
        scope='无头 Chrome 操作真实组件和模拟窗口。单独测试窗口标识轮换、同名目标和延迟返回。未接触真实桌面。',
        runnerSha256=M.digest(Path(__file__)), patchSha256=M.digest(PATCH), trials=trials))
    print(tag, verify(tag, manifest, identity), M.digest(target/'review.json'))


def verify(tag, manifest, identity):
    out = HERE/'keyboard'/tag
    record = M.load(out/'review.json')
    require(record['candidate'] == tag and record['manifestSha256'] == identity and
            record['preview'] is False and record['runnerSha256'] == M.digest(Path(__file__)) and
            record['patchSha256'] == M.digest(PATCH), 'stale keyboard receipt')
    names = {'standard':manifest['files'][SCRIPT], 'rotated':M.digest(out/'rotate.mjs')}
    require(set(names) == set(record['trials']), 'missing keyboard run')
    summaries = {}
    for name, digest in names.items():
        item = record['trials'][name]
        expected = {'results.json', 'zh-360.png','en-360.png','zh-1080.png','en-1080.png'}
        require(item['script'] == digest and item['code'] == 0 and item['outputs'] == hashes(out/name)
                and set(item['outputs']) == expected, 'keyboard files changed')
        summaries[name] = inspect(M.load(out/name/'results.json'), manifest, name == 'rotated')
        require(all(item[key] == v for key,v in summaries[name].items()), 'incorrect keyboard count')
    return summaries


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('candidate')
    parser.add_argument('--verify', action='store_true')
    args = parser.parse_args()
    tag = M.checked(args.candidate)
    if args.verify:
        manifest_file = HERE/tag/'manifest.json'
        print(verify(tag, M.load(manifest_file), M.digest(manifest_file)))
    else:
        run(tag)
