"""Compare every isolated test input and shipped JS/CSS with the frozen workspace build."""
from pathlib import Path
import csv, hashlib, json, re, sys
base=Path(__file__).resolve().parent
repo=base.parents[1]
build=Path(sys.argv[1])
out=base/'validated'
out.mkdir(exist_ok=True)
def read(path):return json.loads(path.read_text(encoding='utf-8-sig'))
def clean(s):
    s=re.sub(r'(?i)[A-Z]:[\\/]+Users[\\/]+[^\\/\s"<>]+', '<profile>',s)
    return re.sub(r'(?i)\bsk-[a-z0-9_-]{20,}|bearer\s+[a-z0-9_-]{25,}', '<redacted>',s)
def save(name,obj):
    value=json.dumps(obj,ensure_ascii=False,indent=2)+'\n' if not isinstance(obj,str) else obj
    (out/name).write_text(clean(value),encoding='utf-8')
def digest(path):return hashlib.sha256(path.read_bytes()).hexdigest()
def inventory(root,dirs):
    files={}
    for n in dirs:
        d=root/n
        for f in (d.rglob('*') if d.is_dir() else [d]):
            if f.is_file(): files[f.relative_to(root).as_posix()]=digest(f)
    return dict(sorted(files.items()))
def diff(a,b):return sorted(k for k in set(a)|set(b) if a.get(k)!=b.get(k))
def group_hash(a):return hashlib.sha256(json.dumps(a,ensure_ascii=False,separators=(',',':')).encode()).hexdigest()
def table(name,cols,rows):
    with (out/name).open('w',encoding='utf-8-sig',newline='') as f:
        w=csv.writer(f)
        w.writerow(cols)
        w.writerows(rows)
roots=['src','scripts','resources','package.json','package-lock.json','electron.vite.config.ts','tsconfig.node.json','tsconfig.web.json']
previous=read(base.parent/'agent-resilience-20261228/validated/manifest.json')['files']
files=inventory(repo,roots)
outputs=inventory(build,['out'])
product={k:v for k,v in files.items() if not k.startswith('scripts/')}
extra=['GOLDEN-USER-TASKS','PLAN-CONFIRMATION-FIXTURE','PRODUCT-LAUNCH-FIXTURE']
fixtures=inventory(repo,extra)
changes=diff(previous,files)
table('changes.csv',['文件','状态','改前 SHA-256','候选 SHA-256'],[[key,'新增' if key not in previous else '修改' if key in files else '移除',previous.get(key,''),files.get(key,'')] for key in changes])
print('changes',len(changes),sum(k.startswith('src/') for k in changes),'product files',len(product),'build files',len(outputs))
sets=[('','ready','构建与类型',2),('tasks','tasks','项目与审批',5),('resume','resume','恢复与预算',3),('focused','focused','首页与控件',8),('recheck','core','核心回归',1),('full','all','默认回归',1)]
older={'scripts/goal-intake-required.ts','scripts/simple-workspace-ui-required.mjs'}
runs=[]
results={}
for suffix,name,label,count in sets:
    path=build if not suffix else build.with_name(build.name+'-'+suffix)
    inputs=inventory(path,roots)
    delta=diff(inputs,files)
    mismatch=diff(outputs,inventory(path,['out']))
    print(name,'differences',delta, 'out',len(mismatch),mismatch[:3])
    assert set(delta)<=older and not mismatch
    if name in ('focused','all'):assert not delta and fixtures==inventory(path,extra)
    record=path/(name+'-run.json')
    jobs=read(record) if record.exists() else []
    results[name]={'productMatches':True,'artifactsMatch':True,'testFileDifferences':{k:inputs[k] for k in delta},'expected':count,'recorded':len(jobs)}
    for job in jobs:
        log=path/'logs'/(job['id']+'.txt')
        runs.append([label,job['command'],job['code'],job['ms'],digest(log)])
        if job['code']!=0: print('FAIL',job['id'])
        if job['id']=='npm_test_local-plan-session_required':
            content=log.read_text(encoding='utf-8-sig')
            assert '28/28' in content and 'PASS 27' in content
            info=json.loads(content[content.index('{\n  "status"'):].split('npm notice')[0].strip())
            assert len(info['checks'])==14 and info['status']=='passed' and not info['providerCalls']
            save('dispatch.txt',content)
        if job['id'] in ['npm_test_welcome-task_required','npm_test_automatic-task-plan_required','npm_test_simple-workspace-ui_required','session-model-change-required','provider-context-loopback-required']:
            save(job['id']+'.txt',log.read_text(encoding='utf-8-sig'))
    if name=='tasks':
        personal=read(path/'personal.json')
        assert len(personal['cases'])==12 and len(personal['localPlanCases'])==16
        save('personal.json',personal)
    if name=='all' and jobs:
        contract=read(path/'test-results/release-workflow-contract/latest.json')
        assert contract['releaseClaim']==False and contract['status']=='passed'
        assert len(contract['checks'])==348 and all(c['status']=='passed' for c in contract['checks'])
        save('release-workflow.json',contract)
    if name=='resume':
        lines=(path/'logs/npm_test_agent-continuity_required.txt').read_text(encoding='utf-8-sig').splitlines()
        save('continuity.txt','\n'.join(line for line in lines if line.startswith('PASS '))+'\n')
    if name=='focused':
        reports=list((path/'tmp').glob('eg-task-strategy-*/results/report.json'))
        assert len(reports)==1
        report=read(reports[0])
        assert not report['errors'] and not report['requestsBlocked']
        assert len(report['cases'])==25 and len(report['contracts'])==24 and len(report['local'])==11
        assert all(x['ok'] for x in report['cases']+report['local'])
        for f,h in report['sources'].items():assert files[f]==h,f
        shots=out/'welcome-screens'
        shots.mkdir(exist_ok=True)
        for image,h in report['screenshots'].items():
            original=reports[0].parent/image
            assert Path(image).name==image and digest(original)==h
            (shots/image).write_bytes(original.read_bytes())
        save('welcome.json',report)
        for name2 in ['local-plan-session','goal-intake','simple-workspace-ui']:
            f=path/'test-results'/name2/'latest.json'
            if f.exists():save(name2+'.json',read(f))
snap=read(base/'controls/final-snapshot.json')
assert not snap['drift'] and snap['exitCode']==0 and read(base/'controls/final-summary.json')['passed']
for key,val in files.items():
    assert key in snap['inputs'] and snap['inputs'][key]==val,key
desktop=[]
for folder,n in [('run-gR1WTO',985),('run-UUirZB',660),('run-4sMgQg',119)]:
    where=base/'desktop'/folder
    meta=read(where/'manifest.json')
    report=read(where/'summary.json')
    assert report['passed'] and report['passedChecks']==report['checks']==n
    for f,h in meta['inputHashes'].items():assert (outputs|files).get(f)==h,f
    for f,h in meta['hashes'].items():
        if (where/f).is_file():assert digest(where/f)==h
    assert meta['copyMatchedBeforeRun'] and meta['copyMatchedAfterRun'] and meta['scriptsMatched']
    desktop.append([folder,meta['inputs'],n,digest(where/'summary.json')])
egress=read(base/'egress/manifest.json')
assert egress['componentChecks']['count']==27 and egress['exitCode']==0
assert egress['hashes']['summary.json']==digest(base/'egress/summary.json')
table('commands.csv',['组别','命令','退出码','耗时毫秒','日志 SHA-256'],runs)
ok=all(s['recorded']==s['expected'] for s in results.values()) and all(r[2]==0 for r in runs)
save('manifest.json',dict(kind='Windows isolated verification',inputRootSha256=group_hash(files),productSha256=group_hash(product),outputSha256=group_hash(outputs),results=results,desktop=desktop,complete=ok,files=files,output=outputs,fixtures=fixtures))
print('inputs',len(files),'outputs',len(outputs),'commands',len(runs),'complete',ok)
for f in changes:print(f)
