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
previous=read(base.parent/'home-local-20261229/validated/manifest.json')['files']
files=inventory(repo,roots)
outputs=inventory(build,['out'])
product={k:v for k,v in files.items() if not k.startswith('scripts/')}
extra=['GOLDEN-USER-TASKS','PLAN-CONFIRMATION-FIXTURE','PRODUCT-LAUNCH-FIXTURE']
fixtures=inventory(repo,extra)
changes=diff(previous,files)
table('changes.csv',['文件','状态','改前 SHA-256','候选 SHA-256'],[[key,'新增' if key not in previous else '修改' if key in files else '移除',previous.get(key,''),files.get(key,'')] for key in changes])
print('changes',len(changes),sum(k.startswith('src/') for k in changes),'product files',len(product),'build files',len(outputs))

sets=[('ready','构建与类型',2),('focused','本轮专项',8),('continuity','审批与费用',1),('recovery','恢复与连接',3),('full','默认回归',1),('core','核心回归',1)]
jobs=[]; groups={}
for key,label,count in sets:
    folder=build if key=='ready' else build.with_name(build.name+'-'+key)
    if not folder.is_dir():continue
    inputs=inventory(folder,roots)
    delta=diff(inputs,files)
    mismatch=diff(outputs,inventory(folder,['out']))
    print(key,'differences',delta,'outputs',len(mismatch))
    assert not delta and not mismatch and fixtures==inventory(folder,extra)
    record=folder/(key+'-run.json')
    rows=read(record) if record.exists() else []
    groups[key]={'expected':count,'finished':len(rows),'inputsMatch':True,'artifactsMatch':True,'examplesMatch':True}
    for row in rows:
        log=folder/'logs'/(row['id']+'.txt')
        jobs.append([label,row['command'],row['code'],row['ms'],digest(log)])
        if row['code']!=0: print('failed',key,row['id'])
        ident=row['id']
        if ident=='npm_test_context-pack-lifecycle_required':
            save('lifecycle.txt',log.read_text(encoding='utf-8-sig'))
        if ident in ['provider-context-loopback-required','npm_test_canonical-request-budget_required','npm_test_outbound-context_required']:
            save(ident+'.txt',log.read_text(encoding='utf-8-sig'))
        if key in ('core','full','recovery','continuity'):
            lines=log.read_text(encoding='utf-8-sig').splitlines()
            selected=[line for line in lines if line.startswith(('PASS ','> caogen@','Canonical request budget checks','context pack Electron runtime:','Composer browser checks passed','Context assembly checks passed','outbound-context-policy:'))]
            if selected:save(ident+'-checks.txt','\n'.join(selected)+'\n')
    if key=='full':
        path=folder/'test-results/release-workflow-contract/latest.json'
        if path.exists():
            contract=read(path)
            assert contract['releaseClaim']==False and contract['status']=='passed'
            assert all(c['status']=='passed' for c in contract['checks'])
            print('release checks',len(contract['checks']))
            save('release-workflow.json',contract)
    if key!='focused':continue
    electron=read(folder/'test-results/context-pack-electron-runtime/latest.json')
    assert electron['status']=='passed' and len(electron['requestOutput']['checks'])==27
    save('electron.json',electron)
    report=read(folder/'press/report.json')
    assert len(report['presses'])==31 and len(report['keyboard'])==14 and report['heldEnter']==[['approve',1]] and not report['problems']
    save('press.json',report)
    ui=read(folder/'overflow/results.json')
    assert ui['passed'] and len(ui['checks'])==110 and len(ui['engineReplay'])==13 and not ui['errors']
    assert digest(folder/'turn-results.json')==digest(base/'overflow-engine/turn-results.json')
    save('overflow.json',ui)
    cases=read(folder/'fidelity/summary.json')
    assert cases['passed'] and cases['exits']==[0,0,0,0] and len(cases['requests'])==10
    for f,h in cases['build'].items():assert outputs['out/'+f]==h,f
    for f,h in cases['source'].items():assert files[f]==h,f
    for f,h in cases['files'].items():assert digest(folder/'fidelity'/f)==h,f
    assert all(not a['accepted'] and not a['newMessages'] and not a['newRequests'] for a in cases['stale'].values())
    assert all(all(item['receivedFacts'].values()) for item in cases['requests'] if item['stream'])
    assert read(base/'loopback/after/summary.json')['build']==cases['build']
    save('fidelity.json',cases)
for f,h in read(base/'goal-caps/source-hashes.json')['sha256'].items():assert h.lower()==files[f],f
table('commands.csv',['组别','命令','退出码','耗时毫秒','日志 SHA-256'],jobs)
done=len(groups)==len(sets) and all(g['finished']==g['expected'] for g in groups.values()) and all(row[2]==0 for row in jobs)
save('manifest.json',dict(complete=done,platform='Windows x64',version=read(repo/'package.json')['version'],
    groups=groups,commandCount=len(jobs),changed=changes,inputCount=len(files),productCount=len(product),outputCount=len(outputs),
    fileGroupDigest=group_hash(files),outputGroupDigest=group_hash(outputs),files=files,outputs=outputs,examples=fixtures,
    limits='Isolated source copy, local fixtures and loopback only. No installed candidate or real model.'))
print('commands',len(jobs),'complete',done)
