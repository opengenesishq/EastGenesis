"""Verify the three changed files on disk and exercise headless project checks."""
import concurrent.futures
from datetime import datetime, timezone
import hashlib, json, re, subprocess, sys, time
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[3]

def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()

def projected(cases):
    return {p['file']:digest(ROOT/p['file']) for p in cases}

def execute(pair):
    name, args = pair
    start = time.perf_counter()
    cmd = ['node.exe', *args]
    job = subprocess.run(cmd, cwd=ROOT, capture_output=True, encoding='utf8',errors='replace', timeout=240)
    lines = (job.stdout+'\n'+job.stderr).splitlines()
    passed = [line[5:] for line in lines if line.startswith('PASS ')]
    failed = sum(line.startswith('FAIL ') for line in lines)
    success = not job.returncode and failed==0 and (name!='capacity' or len(passed)==26)
    return dict(name=name,code=job.returncode,command=cmd,elapsedSeconds=round(time.perf_counter()-start,3),
        passed=passed if all(not re.search(r'[A-Z]:[\\/]', line, re.I) for line in passed) else len(passed), failed=failed, success=success)

def main(label):
    if not re.fullmatch(r'[a-z0-9-]+',label):
        raise ValueError('invalid tag')
    file = HERE / (label+'.json')
    if file.exists():
        raise ValueError('fresh evidence name required')
    config = json.loads((HERE/'turn2-files.json').read_text(encoding='utf8'))
    wanted = {p['file']:p['after'] for p in config['changed']}
    if projected(config['changed']) != wanted or config['patch']!=digest(HERE/'turn2.patch'):
        raise ValueError('source identity mismatch')
    cases = [
        ('capacity',['--import','tsx','scripts/team-capacity-required.cjs']),
        ('dag',['--import','tsx','scripts/team-dag-required.cjs']),
        ('node-types',['node_modules/typescript/bin/tsc','-p','tsconfig.node.json','--noEmit','--incremental','false'])
    ]
    with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
        checks = list(pool.map(execute, cases))
    stable = projected(config['changed']) == wanted
    status = 'passed' if stable and all(case['success'] for case in checks) else 'failed'
    report = dict(status=status,generatedAt=datetime.now(timezone.utc).isoformat(),
        scope='Headless checks in main checkout with three files matched against the isolated patch. No packaged or desktop flow.',
        sourceStable=stable, sources=wanted, checks=checks, scriptSha256=digest(Path(__file__)))
    with file.open('x',encoding='utf8') as f:
        json.dump(report,f,indent=2,ensure_ascii=False)
        f.write('\n')
    print(status, [(row['name'],row['code'],len(row['passed']),row['failed']) for row in checks])
    return status!='passed'

if __name__=='__main__':
    sys.exit(main(sys.argv[1]))
