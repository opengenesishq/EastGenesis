"""Audit GOAL-02 using sealed build copies, matrix receipts and redacted counters.
No test result is promoted from a script-only repair to an unmodified matrix run.
"""
import argparse,copy,json
from rerun import HERE,TEST,OLD,NEW,m
from probe import expected_source
if not __debug__:raise SystemExit('This audit requires assertions')
keys={'execution':['journey','decision'],'limits':['unbound','expired','invalid','approval','blocked','spent','repeated','missingUsage'],'completion':['settled','late']}
def one(d,pattern):
    files=list(d.glob(pattern))
    assert len(files)==1,(d.name,pattern,len(files))
    return files[0]
def get_cases(d,group):
    p=one(d,'test-results/goal-'+group+'/*/results.json')
    cases=m.load(p)
    assert [x['key'] for x in cases]==keys[group]
    return cases,m.digest(p)
def require_text(log,*items):
    for item in items:assert item in log,item
def boot_failure(d):
    rows,h=get_cases(d,'execution')
    assert all(row['stage']=='boot' and row['exits']==[None] and not row['posts'] and not row['samples']
        and 'Electron did not exit cleanly' in row['failure'] for row in rows)
    return {'cases':len(rows),'passed':0,'at':'boot','cleanExit':False,'modelRequests':0,'sha256':h}
def validate_cases(d,group):
    rows,h=get_cases(d,group)
    evidence=[]
    for r in rows:
        key=r['key']; s=r['samples']; posts=r['posts']; final=s['restored']
        assert r['stage']=='passed' and r['exits']==[0,0] and not r['unexpected'] and not r['errors'],key
        assert all(v['same'] and v['samePlan'] and v['plan']==1 and v['tools']==0 for v in s.values())
        assert len({v['billingDeadlineAt'] for v in s.values()})==1
        assert all(v['limitUsd']==2.25 or (key=='spent' and v['limitUsd']==.012) for v in s.values())
        assert not final.get('enabled') and final['reservedCount']==0
        prev=s[{'execution':'exited','limits':'end','completion':'stopped'}[group]]
        for field in ('count','turns','recordedSpentUsd','billingDeadlineAt','limitUsd','uncertainCount','phase','plan','answers','enabled'):
            assert final.get(field)==prev.get(field),(key,field)
        expected={'journey':2,'decision':4,'spent':1,'repeated':2,'missingUsage':1,'late':1,'settled':1}.get(key,0)
        automatic=sum(p['auto'] for p in posts)
        assert len(posts)==expected and automatic==expected-{'decision':2,'spent':1}.get(key,0)
        assert not any(p.get('leak') for p in posts)
        assert final['uncertainCount']==int(key=='missingUsage')
        assert abs(final['recordedSpentUsd']-.012*(expected-int(key=='missingUsage')))<1e-9
        if group=='execution':
            assert s['reserve']['turns']==1 and s['reserve']['reservedCount']==1 and s['reserve']['reservedUsd']>0
            assert s['paused']['phase']=='paused' and s['paused']['turns']==1 and not s['paused']['enabled']
            assert s['limited']['phase']=='limited' and s['limited']['turns']==2 and not s['limited']['enabled']
            assert final['phase']=='exited' and final['turns']==final['max']==2
            if key=='decision':
                p=s['decision']
                assert p['privateTurns']==1 and p['turns']==p['reservedCount']==0 and not p['enabled']
                assert '等你选择' in r['waitingDetails']['label'] and '写下你的选择' in r['waitingDetails']['placeholder']
                assert not r['localUI']['regen'] and not r['localUI']['complete']
                assert [p['at'] for p in posts]==['dispute','chosen','reserve','resume']
        if group=='completion':
            assert final['phase']==final['goalStatus']=='completed' and final['turns']==1
            assert len(final['runs'])==1 and final['runs'][0]['observed']
            assert r['audit']['restored']==r['audit']['stopped'] and all(r['audit']['restored']['valid'])
            assert r['audit']['restored']['supervisor']=={'owned':True,'status':'completed'}
            if key=='late':
                assert s['completed']['reservedCount']==1 and not s['completed']['enabled'] and s['completed']['recordedSpentUsd']==0
        if key=='approval':
            p=s['held']
            assert p['phase']=='waiting' and p['turns']==p['reservedCount']==0 and p['runs'] and all(x['phase']=='queued' for x in p['runs'])
            assert final['phase']=='exited' and all(x['status']=='failed' for x in final['runs'])
        if key in ('unbound','spent','invalid','expired','blocked'):assert final['count']==0
        if key=='spent':assert final['limitUsd']==.012
        if key=='repeated':assert final['phase']=='stalled' and final['turns']==2
        if key=='missingUsage': assert final['phase']=='paused' and final['turns']==1
        evidence.append({'key':key,'requests':len(posts),'automatic':automatic,'cleanExits':len(r['exits']),
            'restoredTurns':final.get('turns'),'restoredPhase':final.get('phase'),'unknownCount':final['uncertainCount'],
            'recordedSyntheticUsd':round(final['recordedSpentUsd'],6),'sameApprovedPlan':True,'sameCutoff':True})
    return {'passed':len(rows),'sha256':h,'cases':evidence}
def audit(args):
    base=m.destination(args.origin,'build')
    f=m.load(base/'manifest.json')
    m.verify_files(base,f)
    digest=m.digest(base/'manifest.json')
    assert all(r['code']==0 for r in m.load(base/'stage-run.json'))
    runs={}
    def verify(d):
        if d.name in runs:return d
        assert m.digest(d/'manifest.json')==digest and m.load(d/'inputs.json')==f
        m.verify_files(d,f)
        stamp=m.load(d/'checked.json'); jobs=m.load(d/'results-index.json')
        assert stamp['input']==digest and stamp['trace']==m.digest(d/'results-index.json') and stamp['jobs']==len(jobs)
        assert len(stamp['nonzero'])==sum(j['code']!=0 for j in jobs)
        for j in jobs: assert m.digest(d/'logs'/(j['id']+'.txt'))==j['rawLogDigest']
        runs[d.name]={'indexSha256':stamp['trace'],'jobs':[{'id':j['id'],'code':j['code'],'logSha256':j['rawLogDigest']} for j in jobs]}
        return d
    def lane(spec):
        tag,sep,name=spec.partition('/')
        return verify(m.destination(tag,name) if sep else m.destination(args.origin,tag))
    def log(d,job,code=0):
        row=next(r for r in runs[d.name]['jobs'] if r['id']==job)
        assert row['code']==code,(d.name,job,row['code'])
        return (d/'logs'/(job+'.txt')).read_text('utf8')
    g=lane(args.goal); core=lane(args.core); continuity=lane(args.continuity)
    obj=lane(args.objective); req=lane(args.requirements)
    require_text(log(g,'npm_test_monthly-usage_required'),'Monthly request accounting 14/14 passed, 0 network calls','Local receipt review 22/22 passed','unknown partial use, restart twice, late receipt and replay')
    require_text(log(g,'npm_test_goal-completion_required'),'{"passed":2,"total":2}')
    require_text(log(core,'npm_test_agent-core_required'),'goal-continuation-required: 30/30','PASS replacement goal, fresh acceptance','PASS stale plans and both stale entity revisions refused','PASS portable revised-goal receipt','PASS clear retires queued inputs','PASS generic dispatch gate refuses retired requests','unknown dispatch keeps the reserved turn','approval waits in the original task','concurrent reservations, repeated confirmation')
    require_text(log(continuity,'npm_test_agent-continuity_required'),'PASS goal-billing-deadline 19','Billing reconciliation 43/43 passed, 0 external transports','year boundary: one Goal holds summary, media and sibling requests across a restart','PASS T-1 allows, T and T+1 block')
    require_text(log(obj,'tsx_goal-objective-boundary-required'),'goal-objective-boundary-required: 6/6')
    reqJob='npm_test_goal-request-requirements_required' if any(j['id']=='npm_test_goal-request-requirements_required' for j in runs[req.name]['jobs']) else 'npm_test'
    require_text(log(req,reqJob),'Goal requirements: explicit extraction','long objectives passed. No Provider calls.')
    contract=m.load(one(core,'test-results/goal-contract/*/report.json'))
    intake=m.load(core/'test-results/goal-intake/latest.json')
    assert contract['status']=='pass' and intake['status']=='passed' and all(c['status']=='passed' for c in intake['checks'])
    summary={'scope':'GOAL-02','origin':args.origin,'manifestSha256':digest,'outputGroupDigest':f['outputGroupDigest'],
        'inputs':len(f['files']),'outputs':len(f['outputs']),'originalTestSha256':f['files'][TEST],'matrix':runs,
        'realProviderBillingVerified':False,'realUserAcceptanceVerified':False,'pricing':'synthetic loopback only',
        'coverage':{'contract':len(contract['checks']),'intake':len(intake['checks']),'revision':5,'continuation':30,'titleBoundary':6,
          'requestConditions':True,'monthly':14,'manualReviewSimulated':22,'deadline':19,'reconciliation':43},
        'completion':validate_cases(g,'completion')}
    if args.failure:
        require_text(log(g,'npm_test_goal-execution_required',1),'goal-execution-loopback-required.cjs && node scripts/goal-limits-loopback-required.cjs','{"passed":0,"total":2}')
        assert not list(g.glob('test-results/goal-limits/*/results.json'))
        repeat=lane(args.failure)
        require_text(log(repeat,'goal-execution-loopback-required',1),'{"passed":0,"total":2}')
        limits=lane(args.limits)
        require_text(log(limits,'goal-limits-loopback-required'),'{"passed":8,"total":8}')
        summary.update(frozenStatus='failed',execution=boot_failure(g),reproduced=boot_failure(repeat),
           limitsSkippedInOriginalJob=True,limits=validate_cases(limits,'limits'))
        if args.probe:
            probe=m.destination(args.probe,'goal')
            m.verify_files(probe,f)
            assert m.digest(probe/'manifest.json')==digest
            observations=[json.loads(line) for line in (probe/'entry-observed.jsonl').read_text().splitlines()]
            assert observations==[dict(isElectron=True,isMainModule=False,designated=True)]*4
            assert (probe/'goal-execution-loopback-required.cjs').read_text('utf8')==expected_source(probe)
            results=m.load(probe/'probe-results/results.json')
            assert [r['key'] for r in results]==keys['execution']
            assert all(r['stage']=='passed' and r['exits']==[0,0] for r in results)
            summary['entryProbe']={'runs':4,'observed':observations[0],'separateHarness':True}
        if args.diagnostic:
            dx=m.destination(args.diagnostic,'goal')
            receipt=m.load(dx/'audit-index.json')
            assert receipt['testOnlyChange'] and receipt['originalManifestSha256']==digest and receipt['code']==0
            assert receipt['originalScript']==f['files'][TEST] and receipt['executedScript']==m.digest(dx/TEST)
            assert (base/TEST).read_bytes().replace(OLD,NEW)==(dx/TEST).read_bytes()
            assert m.digest(dx/'logs/npm_test_goal-execution_required.txt')==receipt['rawLogDigest']
            assert receipt['command']=='npm run test:goal-execution:required'
            expected=copy.deepcopy(f); expected['files'][TEST]=receipt['executedScript']
            m.verify_files(dx,expected)
            summary['diagnostic']={'receipt':receipt,'execution':validate_cases(dx,'execution'),'limits':validate_cases(dx,'limits'),'frozenAcceptance':False}
    else:
        exe=lane(args.execution or args.goal); limits=lane(args.limits or args.goal)
        if exe==limits and any(j['id']=='npm_test_goal-execution_required' for j in runs[exe.name]['jobs']):
            require_text(log(exe,'npm_test_goal-execution_required'),'{"passed":2,"total":2}','{"passed":8,"total":8}')
        else:
            require_text(log(exe,'goal-execution-loopback-required'),'{"passed":2,"total":2}')
            require_text(log(limits,'goal-limits-loopback-required'),'{"passed":8,"total":8}')
        summary.update(frozenStatus='passed',execution=validate_cases(exe,'execution'),limits=validate_cases(limits,'limits'))
    dest=HERE/m.checked(args.origin)
    dest.mkdir(exist_ok=True)
    m.save(dest/'summary.json',summary)
    lines=['# '+args.origin.upper()+'　目标持续推进与费用核对','']
    if args.failure:
        lines+=['**冻结版 GOAL-02 未通过。** 原组合命令在 journey 和 decision 启动阶段均异常退出，退出码为空，尚未发出模型请求。串联的限额脚本被跳过。同版独立复跑重现 0/2。将限额脚本单独运行后 8/8 通过。','']
        if args.probe:lines+=['外置诊断记录到 4 次 Electron 启动。每次进程类型和指定脚本均匹配，只有 require.main === module 为假，导致应用与正常退出监听器均未启动。','']
        if args.diagnostic:
            lines+=['**修正测试入口后的独立副本**　只移除 Electron 分支多余的入口模块判断，仍检查 Electron 进程与指定文件。保留全部业务及正常退出断言。原 npm 组合命令执行 2/2、限额 8/8，通过前后均校验编译产物。该结论不能替换冻结版结果，需新候选正式复跑。','']
    else:
        lines+=['**冻结版 GOAL-02 专项脚本通过。** 原始构建及各测试副本逐文件核对一致，目标执行 2/2、限额 8/8、完成 2/2。','']
    lines+=[f"核对 {summary['inputs']:,} 个输入、{summary['outputs']} 个构建产物及支持文件。清单摘要为 {digest}。逐场汇总和原始记录摘要见 [summary.json](summary.json)。",'',
       '## 同版实际覆盖','',
       '| 环节 | 已核对内容 |','| --- | --- |',
       f"| 创建与变更 | 目标契约 {len(contract['checks'])} 项、创建 {len(intake['checks'])} 项、修订 5 项、长标题边界 6 项。另核对长目标、否定要求、审批及重试的持久化。 |",
       '| 持续推进 | 本地存储测试 30 项，含审批、暂停、退出、次数上限、旧请求退役、未知发送与重启不重派。 |',
       '| 绑定与限制 | 无绑定时提示并隐藏启动入口，另测截止时间过期、负数金额、待审批、已阻塞、已用尽、重复结果和用量缺失。待审批时未派发、未消耗轮次，退出后原排队任务停止。用量缺失时 1 笔待核对，重启后仍停派。 |',
       '| 目标完成 | 正常结算及迟到回执 2/2。后者在完成时仍有 1 笔预留，随后只计模拟金额 0.012 美元，重启后仍完成且未续发。 |',
       '| 月账与截止 | 跨月用量 14 项、模拟人工核账 22 项、计费截止 19 项、请求结算 43 项。覆盖截止前后、并发预留、迟到与重复回执、跨年重启。 |','']
    if not args.failure or args.diagnostic:
        scope='仅修正测试入口的副本' if args.failure else '本候选'
        lines+=[f'## 等待选择与恢复　{scope}','','用户选择前，自动推进已暂停，未消耗轮次或预留费用。选择后再恢复，两场均在第 1 轮暂停、第 2 轮到限，退出并重启后保留 2 轮、原计划和计费截止。普通场景共 2 次请求，待决场景含选择前后 2 次手工请求与 2 次自动请求，分别记模拟金额 0.024 和 0.048 美元。此处的等待选择对应历史 goal-wait，现由 decision 场景验证。','']
    lines+=['## 边界','','以上均为工程复验。界面场景运行实际 Electron 与本机回环服务，模型内容、令牌用量、价格和账单均为测试数据。缺失用量的已入账金额为零，另有一笔待核对，不能据此认定免费。尚未与供应商真实账单逐笔对账，也未完成真人、签名安装或发布验收。','']
    (dest/'report.md').write_text('\n'.join(lines),'utf8')
    print(args.origin,summary['frozenStatus'],'verified',len(runs),'matrix copies',flush=True)
if __name__=='__main__':
    ap=argparse.ArgumentParser()
    ap.add_argument('origin')
    for opt in ('goal','core','continuity','objective','requirements','execution','limits','failure','diagnostic','probe'):
        ap.add_argument('--'+opt,default={'goal':'goal','core':'core','continuity':'continuity','objective':'goal','requirements':'full'}.get(opt))
    audit(ap.parse_args())
