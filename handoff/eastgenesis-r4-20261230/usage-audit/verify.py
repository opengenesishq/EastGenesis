"""Reproduce the missing trailing usage on a checked pre-fix build copy only."""
import argparse,copy,re,subprocess,sys
from pathlib import Path
HERE=Path(__file__).resolve().parent
sys.path.insert(0,str(HERE.parent))
import matrix as m
if not __debug__:raise SystemExit('This verification requires assertions')
PARSER='src/main/protocol-adapters/openai-compatible-stream.ts'
STREAM='scripts/openai-stream-termination-required.ts'
USAGE='scripts/model-attempt-usage-required.mjs'
SETTLEMENT='scripts/request-budget-reconciliation-required.mjs'
def verify(origin,tag):
    source=m.destination(origin,'build')
    fixture=m.load(source/'manifest.json')
    m.verify_files(source,fixture)
    d=m.initialize(tag,'goal',source)
    expected=copy.deepcopy(fixture)
    env=m.process_env(d)
    def copy_input(filename):
        (d/filename).write_bytes((m.REPO/filename).read_bytes())
        expected['files'][filename]=m.digest(d/filename)
    def execute(*cmd):
        run=subprocess.run(['node',*cmd],cwd=d,env=env,capture_output=True,text=True,encoding='utf8',errors='replace',timeout=300)
        return run.returncode,run.stdout+run.stderr
    def parser():
        code,out=execute('--import','tsx','--test','--test-reporter=tap',STREAM)
        fields={field:int(re.search(r'^# '+field+r' (\d+)',out,re.MULTILINE)[1]) for field in ('tests','pass','fail','skipped')}
        assert fields['skipped']==0 and fields['tests']==fields['pass']+fields['fail']
        if code:
            assert fields['fail']==3 and all('not ok' in line for line in out.splitlines() if 'chat reads trailing usage' in line and not line.startswith('#'))
            for name in ('length','unknown','content_filter'):
                assert re.search(r'^not ok \d+ - chat reads trailing usage after '+name,out,re.MULTILINE)
        return {'exit':code,**fields}
    for name in (STREAM,USAGE):copy_input(name)
    m.verify_files(d,expected)
    assert m.digest(d/PARSER)!=m.digest(m.REPO/PARSER),'Use a pre-fix origin'
    before=parser()
    code,log=execute(USAGE)
    assert code==1 and before['exit']==1
    assert 'turn includes trailing counters exactly once' in log
    for field,count in [('input',948),('output',21)]:assert re.search(r'^\+\s+'+field+r': '+str(count)+r'\b',log,re.MULTILINE)
    print('Reproduced missing counters on old parser',flush=True)
    m.verify_files(d,expected)
    copy_input(PARSER)
    m.verify_files(d,expected)
    after=parser()
    assert after['exit']==after['fail']==0 and before['tests']==after['tests']
    code,log=execute(USAGE,'usage-checked.json')
    assert code==0, 'Usage regression failed'
    usage=m.load(d/'usage-checked.json')
    assert usage['attemptedNetworkCalls']==0 and usage['events']==2*usage['attempts']
    required=['turn includes trailing counters exactly once','failed SQL attempt retains its own usage',
        'observed cost uses the actual counters','first request independently settled',
        'failed request needs reconciliation, not a refund','observed amount above estimate remains held',
        'a finite cap stops new sends pending reconciliation']
    assert all(name in usage['checks'] for name in required)
    code,log=execute(SETTLEMENT,'budget-checked.json')
    budget=m.load(d/'budget-checked.json')
    assert code==budget['failed']==budget['networkAttempts']==0 and budget['passed']==budget['total']
    print('Parser',after,'usage',usage['passed'],'reconciliation',budget['passed'],flush=True)
    code,log=execute('node_modules/typescript/bin/tsc','--noEmit','-p','tsconfig.node.json')
    if code:
        print('\n'.join(line[:220] for line in log.splitlines() if 'error TS' in line)[:850])
        raise RuntimeError('Node type check failed')
    m.verify_files(d,expected)
    m.verify_files(source,fixture)
    changed={name:{'before':fixture['files'][name],'after':h} for name,h in expected['files'].items() if fixture['files'][name]!=h}
    assert set(changed)=={PARSER,USAGE,STREAM}
    m.save(HERE/'verification.json',{
        'origin':origin,'originManifestSha256':m.digest(source/'manifest.json'),'sourceOnly':True,'frozenBuildAcceptance':False,
        'inputCount':len(fixture['files']),'changedInDiagnosticCopy':changed,
        'before':{'parser':before,'turnInput':948,'turnOutput':21},
        'after':{'parser':after,'turnInput':2153,'turnOutput':1421,'nodeTypeCheck':'passed',
           'usage':{k:usage[k] for k in ('passed','attempts','events','attemptedNetworkCalls')},
           'budget':{k:budget[k] for k in ('passed','failed','total','networkAttempts')},'checks':required},
        'syntheticExample':{'requests':[{'input':948,'output':21,'status':'succeeded','settledUsd':.00396},
           {'input':1205,'output':1400,'status':'failed','budgetStatus':'unknown','observedUsd':.01602,'estimatedUsd':.01}],
           'displayedSpendIncludingHoldUsd':.01998,'nextFiniteRequestBlocked':True,'realBilling':False}
    })
    print('Verified; original build unchanged',flush=True)
if __name__=='__main__':
    ap=argparse.ArgumentParser()
    ap.add_argument('origin')
    ap.add_argument('tag')
    args=ap.parse_args()
    verify(args.origin,args.tag)
