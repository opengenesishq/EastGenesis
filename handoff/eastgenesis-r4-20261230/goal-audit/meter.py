"""Exercise the checked compiled Electron build against a local, deterministic SSE fixture.
No live model or personal profile. A --baseline run can only attest reproduction.
"""
from pathlib import Path
import argparse,json,math,sqlite3,subprocess,sys
from rerun import HERE,m
if not __debug__:raise SystemExit('This verification requires assertions')
JOBS=[['--import','tsx','--test','--test-reporter=tap','scripts/openai-stream-termination-required.ts'],
      ['scripts/model-attempt-usage-required.mjs','meter-usage.json'],
      ['scripts/request-budget-reconciliation-required.mjs','meter-settlement.json']]
def run_node(d,cmd):
    p=subprocess.run(['node',*cmd],cwd=d,env=m.process_env(d),capture_output=True,text=True,encoding='utf8',errors='replace',timeout=300)
    if p.returncode:
        if cmd==['meter.cjs']:print(p.stderr[-260:])
        raise RuntimeError('Failed offline check '+cmd[0])
    return p.stdout
def check_gates(d):
    import re
    log=run_node(d,JOBS[0])
    info={key:int(re.search(r'^# '+key+r' (\d+)',log,re.MULTILINE)[1]) for key in ('tests','pass','fail','skipped')}
    assert info['tests']==info['pass']>=70 and info['fail']==info['skipped']==0
    for name in ('length','content_filter','unknown'):
        assert re.search(r'^ok \d+ - chat reads trailing usage after '+name,log,re.MULTILINE)
    run_node(d,JOBS[1])
    usage=m.load(d/'meter-usage.json')
    assert usage['attemptedNetworkCalls']==0 and usage['events']==usage['attempts']*2 and usage['passed']>=143
    assert all(name in usage['checks'] for name in [
        'turn includes trailing counters exactly once','failed SQL attempt retains its own usage',
        'observed cost uses the actual counters','first request independently settled',
        'failed request needs reconciliation, not a refund','observed amount above estimate remains held',
        'a finite cap stops new sends pending reconciliation'])
    run_node(d,JOBS[2])
    budget=m.load(d/'meter-settlement.json')
    assert budget['passed']==budget['total']>=43 and not budget['networkAttempts'] and not budget['failed']
    return {'parser':info,'usage':{k:usage[k] for k in ('passed','attempts','events','attemptedNetworkCalls')},
        'settlement':{k:budget[k] for k in ('passed','total','networkAttempts')}}
def close(a,b):
    return a==b or (type(a) in (float,int) and type(b) in (float,int) and math.isclose(a,b,abs_tol=1e-12))
def check_ledger(d,baseline):
    app=d/'meter-profile/CAOGEN_USER_DATA_DIR'
    captured=m.load(d/'meter-raw.json')
    assert captured['stage']=='captured' and captured['exits']==[0] and captured['errorIsLimit']
    assert captured['posts']==2 and not captured['rejected'] and captured['tools']==['read_file'] and captured['noWrite']
    transcript,=list(app.glob('transcripts/*.jsonl'))
    events=[json.loads(line)['event'] for line in transcript.read_text('utf8').splitlines()]
    turn,=[ev for ev in events if ev.get('kind')=='turn-result']
    assert turn['isError'] and '长度上限' in turn['resultText']
    assert turn['usage']==captured['usage']
    assert turn['usage']==dict(input=948 if baseline else 2153,output=21 if baseline else 1421,cacheRead=0,cacheCreation=0)
    sql=app/'task-snapshots.db'
    db=sqlite3.connect(sql.as_uri()+'?mode=ro&immutable=1',uri=True)
    try:
        rows=db.execute('select id,status,input_tokens,output_tokens,cost_usd from model_attempts order by started_at,ordinal').fetchall()
    finally:db.close()
    assert len(rows)==2 and rows[0][1:4]==('succeeded',948,21) and close(rows[0][4],.00396)
    assert rows[1][1:4]==(('failed',None,None) if baseline else ('failed',1205,1400))
    assert close(rows[1][4],None if baseline else .01602)
    budgetFile=app/'request-budget-reservations.json'
    holds=m.load(budgetFile)['reservations']
    assert len(holds)==2
    details=[]
    for rid,status,inp,out,cost in rows:
        h,=[r for r in holds if r['id']=='model:'+rid]
        assert h['kind']=='model'
        details.append({'status':status,'input':inp,'output':out,'costUsd':cost,
            'budget':{k:h.get(k) for k in ('status','estimatedUsd','actualUsd','observedUsd')}})
    first,second=[r['budget'] for r in details]
    assert first['status']=='settled' and close(first['actualUsd'],.00396)
    assert second['status']=='unknown' and second['actualUsd'] is None and second['estimatedUsd']>0
    assert close(second['observedUsd'],None if baseline else .01602)
    return {'turnResult':captured,'attempts':details,'sourceSha256':{
        'transcript':m.digest(transcript),'sql':m.digest(sql),'budget':m.digest(budgetFile),'raw':m.digest(d/'meter-raw.json')}}
def run(origin,tag,baseline):
    src=m.destination(origin,'build')
    f=m.load(src/'manifest.json')
    m.verify_files(src,f)
    d=m.initialize(tag,'goal',src)
    m.verify_files(d,f)
    harness=HERE/'meter.cjs'
    (d/'meter.cjs').write_bytes(harness.read_bytes())
    run_node(d,['meter.cjs'])
    result=check_ledger(d,baseline)
    if not baseline:result['regression']=check_gates(d)
    m.verify_files(d,f)
    m.verify_files(src,f)
    assert m.digest(d/'meter.cjs')==m.digest(harness)
    result.update(origin=origin,scope='Chat SSE trailing usage',manifestSha256=m.digest(src/'manifest.json'),
        inputs=len(f['files']),outputs=len(f['outputs']),outputGroupDigest=f['outputGroupDigest'],harnessSha256=m.digest(harness),
        sources={k:f['files'][k] for k in ('src/main/protocol-adapters/openai-compatible-stream.ts','src/main/openaiEngine.ts',
            'src/main/task/openai-model-attempt-runtime.ts','src/main/task/model-attempt-budget.ts',
            'scripts/model-attempt-usage-required.mjs','scripts/openai-stream-termination-required.ts','scripts/request-budget-reconciliation-required.mjs')},
        status='regression_reproduced' if baseline else 'passed',syntheticTraffic=True,externalBillingVerified=False,nativeModel=False)
    folder=HERE/m.checked(origin)
    folder.mkdir(exist_ok=True)
    m.save(folder/'meter.json',result)
    observed='空' if baseline else '0.01602'
    text=[
        '# '+origin.upper()+'　截断后用量核验','',
        '**旧版漏计已复现。**' if baseline else '**本候选的流式用量专项通过。**','',
        '独立启动实际 Electron 构建并核对落盘记录。只允许本机回环地址，以合成数据模拟两次请求。两次分别提供 948 入、21 出和 1,205 入、1,400 出。第二次先返回长度上限，再重复发送两次相同用量，最后发送完成标记。','',
        '第一笔计入 0.00396 模拟美元。第二笔仍标为失败，费用状态待核对。第二次试图写入的工具没有执行，原文件未改。','',
        '| 层级 | 实际记录 |','| --- | --- |',
        '| 本轮回执及落盘对话 | '+('948 入、21 出，仅统计第一笔' if baseline else '2,153 入、1,421 出，重复帧只计一次')+' |',
        '| 第二笔 SQL 用量 | '+('输入、输出均为空' if baseline else '1,205 入、1,400 出')+' |',
        f"| 第二笔费用 | 预留 {result['attempts'][1]['budget']['estimatedUsd']}，观测值为{observed}，最终收费仍为空 |",'']
    if not baseline:
        g=result['regression']
        text+=[f"同一副本另过流式解析 {g['parser']['pass']} 项、计量 {g['usage']['passed']} 项和预算核对 {g['settlement']['passed']} 项。覆盖重复帧、无回执、金额超预留、未知状态阻止有限额请求与迟到结算。",'']
    text+=['本次运行不使用真实模型、真实凭据或外部账单。仅核对流式计量和异常停派，不代表三文件任务完成。详见[记录摘要](meter.json)。','']
    (folder/'meter.md').write_text('\n'.join(text),'utf8')
    print(origin,result['status'],result['turnResult']['usage'],flush=True)
if __name__=='__main__':
    ap=argparse.ArgumentParser()
    ap.add_argument('origin')
    ap.add_argument('tag')
    ap.add_argument('--baseline',action='store_true')
    args=ap.parse_args()
    run(args.origin,args.tag,args.baseline)
