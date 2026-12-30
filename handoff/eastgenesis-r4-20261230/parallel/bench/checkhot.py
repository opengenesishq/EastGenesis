"""Apply both three-file patches in a new disposable R402 clone and compare old vs patched behavior."""
import json
import os
from pathlib import Path
import re
import subprocess
import sys
from datetime import datetime, timezone

HERE = Path(__file__).resolve().parent
sys.path.insert(0,str(HERE.parents[1]))
import matrix

def check(ok, label):
    if not ok:
        raise RuntimeError(label)

def main(tag):
    tag = matrix.checked(tag)
    file = HERE / (tag + '.json')
    check(not file.exists(), 'new evidence name required')
    base = matrix.destination('r402','build')
    tree = matrix.initialize(tag, 'addon', base)
    check(tree.resolve().parent == matrix.TEMP and not (tree / '.git').exists(), 'isolated copy')
    initial = matrix.load(HERE / 'turn2-files.json')
    config = matrix.load(HERE / 'hot3-files.json')
    check(matrix.digest(HERE / 'turn2.patch') == initial['patch'] == config['base'], 'precursor patch')
    patch = HERE / 'hot3.patch'
    check(config['patch'] == matrix.digest(patch), 'patch hash')
    frozen = matrix.load(tree / 'manifest.json')
    check(initial['base'] == frozen['inputGroupDigest'], 'candidate')
    matrix.verify_files(tree, frozen)
    env=matrix.process_env(tree)
    env['GIT_CEILING_DIRECTORIES']=str(matrix.TEMP)
    env['GIT_CONFIG_GLOBAL']=os.devnull
    records=[]
    def execute(label, args):
        task=subprocess.run(args, cwd=tree, env=env, capture_output=True, encoding='utf8', errors='replace', timeout=240)
        text=task.stdout+'\n'+task.stderr
        lines = [line for line in text.splitlines() if line.startswith('PASS ')]
        failed = [line for line in text.splitlines() if line.startswith('FAIL ')]
        check(not any(re.search(r'[A-Z]:[\\/]', line, re.I) for line in lines + failed), 'local path')
        row=dict(name=label,code=task.returncode,passed=len(lines),failed=failed)
        records.append(row)
        print(label,task.returncode,len(lines),len(failed),flush=True)
        return task.returncode
    check(execute('apply-turn2',['git','apply',str(HERE/'turn2.patch')]) == 0, 'turn2')
    for item in config['changed']:
        check(item['before'] == matrix.digest(tree/item['file']), 'baseline file')
    check(execute('apply-check',['git','apply','--check',str(patch)]) == 0, 'apply-check')
    check(execute('test-only',['git','apply','--include=scripts/team-capacity-required.cjs',str(patch)]) == 0, 'apply-tests')
    cap=['node','--import','tsx','scripts/team-capacity-required.cjs']
    check(execute('turn2-with-new-tests',cap) == 1 and records[-1]['passed'] == 27 and
          len(records[-1]['failed']) == 1 and '64 reversed parents' in records[-1]['failed'][0], 'negative control')
    check(execute('apply-source',['git','apply','--include=src/main/agent/*.ts',str(patch)]) == 0, 'apply-source')
    for item in config['changed']:
        check(item['after'] == matrix.digest(tree/item['file']), 'patched file')
        frozen['files'][item['file']]=item['after']
    check(execute('capacity',cap) == 0 and records[-1]['passed'] == 28, 'capacity')
    check(execute('dag',['node','--import','tsx','scripts/team-dag-required.cjs']) == 0, 'DAG')
    check(execute('node-types',['node','node_modules/typescript/bin/tsc','-p','tsconfig.node.json','--noEmit',
                                '--incremental','false']) == 0,'node-types')
    matrix.verify_files(tree, frozen)
    with file.open('x',encoding='utf8') as f:
        json.dump(dict(status='passed',generatedAt=datetime.now(timezone.utc).isoformat(),
            scope='Isolated branch test only, no main checkout or foreground window. Negative control uses the new test file with original turn2 sources.',
            initial=initial,patch=config,checks=records,scriptSha256=matrix.digest(Path(__file__))),f,indent=2,ensure_ascii=False)
        f.write('\n')
if __name__=='__main__':
    main(sys.argv[1])
