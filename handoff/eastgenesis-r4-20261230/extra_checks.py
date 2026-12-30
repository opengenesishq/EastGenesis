"""Independent, read-only review of additional checks bound to the same candidate."""
from board_data import HERE, digest, data, reference, require
from collections import Counter
from decimal import Decimal

CASES = """concurrent-exact interleave-overrun interleave-partial interleave-unpriced interleave-normal
interleave-no-extra interleave-peer-goal interleave-month interleave-failed-save after-overrun unknown-receipt
cancel-start identity-replay wire-mismatch overlap-eight decimal-exact new-admission-overrun new-admission-fits
new-admission-partial new-admission-missing new-admission-cancelled new-admission-cheap new-admission-failed-write
cancel-while-queued queued-start double-cancel overrun-with-room durable-hold throw nan infinite negative undefined
sql-write budget-write partial-budget both-fail""".split()
INTERRUPTED = {'interleave-failed-save','new-admission-failed-write','sql-write','both-fail'}

def checked_files(mapping, manifest, n):
    return len(mapping) == n and all(manifest['files'].get(k)==v for k,v in mapping.items())

def reservations(b,tag,identity,m):
    require(b['manifestSha256']==identity and b['origin']==tag and b['outputGroupDigest']==m['outputGroupDigest']
            and (b['inputs'],b['outputs'])==(len(m['files']),len(m['outputs']))
            and checked_files(b['files'],m,4),'并发计量来源')
    require(b['syntheticTraffic'] and not (b['realUser'] or b['nativeModel'] or b['externalBillingVerified'])
            and b['failed']==[] and b['external']==0 and b['total']==b['passed']==len(b['checks'])==37
            and Counter(x['key'] for x in b['checks'])==Counter(CASES),'并发计量覆盖或范围')
    sends=attempts=events=0
    for item in b['checks']:
        key=item['key']
        t=item['attempts']
        kinds=Counter(v['type'] for v in item['events'])
        require(item['passed'] is True and t['valid'] is True and kinds['send']==kinds['received']==item['sends']
                and t['events']==t['lastSeq']==2*t['attempts']-int(key in INTERRUPTED)
                and t['attempts']>=item['sends'], '并发费用事件 '+key)
        sends+=item['sends']
        attempts+=t['attempts']
        events+=t['events']
    require(sends==b['accepted']==57 and attempts==b['attempts']==66 and events==b['events']==128,'并发合计')
    return {'checks':len(b['checks']),'attempts':attempts,'events':events,'localSends':sends,'external':b['external']}

def team(t,tag,identity,m):
    require(t['manifestSha256']==t['manifest']==identity and t['main']==m['outputs']['out/main/index.js']
            and t['origin']==tag and t['syntheticTraffic'] and not (t['realUser'] or t['nativeModel'] or t['externalBillingVerified'])
            and t['bad']==0 and t['exits']==[0,0] and t['checks']==[],'双任务回环来源')
    v=t['verification']
    a,b,left,right,switch=t['calls']
    start=max(left['at'],right['at'])
    end=min(left['end'],right['end'])
    require([x['stage'] for x in t['calls']]==['baseline','switch','dispatch','dispatch','active-switch']
            and [x['closedEarly'] for x in t['calls']]==[False,False,True,True,False]
            and start < switch['at'] <= switch['end'] < end and end-start==v['overlapMs']>0
            and not t['attempt']['changed'] and not t['retry']['changed'] and t['fourth']['accepted']
            and len(t['interrupt'])==2 and all(x['returned'] for x in t['interrupt'])
            and v['switches']==v['rejectedSwitches']==2,'双任务中断与模型切换')
    samples=t['samples']
    require(len(samples['after']['children'])==v['preRestartChildSessions']==6
            and samples['bothHeld']['parent']['b']['reserved']==2,'在途预留')
    final=samples['final']['charges']
    require(len(final)==5 and all(x['scoped'] for x in final) and
            Counter(x['status'] for x in final)=={'settled':3,'unknown':2},'两笔待核')
    total=lambda field,status:sum(Decimal(str(x.get(field,0))) for x in final if x['status']==status)
    spent=total('actual','settled')
    held=total('estimated','unknown')
    observed=total('observed','unknown')
    require(v['unknown']==2 and spent==Decimal('0.008')==Decimal(str(v['spentUsd']))
            and held==Decimal('0.031376')==Decimal(str(v['heldUsd']))
            and observed==Decimal('0.0006')==Decimal(str(v['partialUsd']))
            and samples['bothHeld']['parent']['b']['held']==v['heldUsd'],'额度核算')
    for key in ['interrupted','after','restored','final']:
        stage=samples[key]
        budget=stage['parent']['b']
        require(stage['posts']==v['posts']==5 and stage['charges']==final and budget['unknown']==2
                and budget['uncertain']==v['heldUsd'] and budget['spent']==v['spentUsd']
                and budget['state']=='unknown' and budget['reserved']==0,'双任务重启 '+key)
    return {k:v[k] for k in ['overlapMs','posts','unknown','spentUsd','heldUsd','partialUsd','preRestartChildSessions']}

def rolling(d,tag,identity,m):
    stamp=d['stamps'][tag]
    require(d['status']=='passed' and stamp['manifest']==identity and stamp['input']==m['inputGroupDigest']
            and stamp['output']==m['outputGroupDigest'] and checked_files(stamp['files'],m,4),'调度版本')
    before=HERE/'history/r402/verified/manifest.json'
    require(d['stamps']['r402']['manifest']==digest(before) and
            checked_files(d['stamps']['r402']['files'],data(before),4),'调度对照')
    old=d['rows']['r402']
    current=d['rows'][tag]
    require(old['submitted']==current['submitted'] and len(set(old['submitted']))==43,'调度输入')
    for x in (old,current):
        require(x['total']==len(x['finished'])==len(x['trace'])==43 and x['capacityReleased']
                and [step['added'] for step in x['trace'] if step['added'] is not None]==x['submitted'][7:]
                and [step['finished'] for step in x['trace']]==x['finished'] and not x['trace'][-1]['active']
                and Counter(x['starts'])==Counter(x['finished'])==Counter(x['submitted'])
                and x['firstDPosition']==x['starts'].index('d')+1
                and x['laterArrivalsAheadOfD']==len(set(x['starts'][:x['starts'].index('d')])&set(x['submitted'][7:])),
                '调度计数')
    require((old['firstDPosition'],current['firstDPosition'])==(43,9),'调度顺位')
    return dict(firstBefore=old['firstDPosition'],firstAfter=current['firstDPosition'],total=current['total'])

def workspace(w,tag,identity,m):
    i=w['identity']
    r=w['result']
    require(i['manifestSha256']==identity and i['inputGroupDigest']==m['inputGroupDigest']
            and i['outputGroupDigest']==m['outputGroupDigest'] and w['origin']==tag
            and checked_files(i['hashes'],m,5),'工作树版本')
    require(r['exit']==2 and r['status']=='file-symlink-unverified' and not r['original']['passed']
            and r['original']['exits']==[1,1] and 'EPERM' in r['original']['error']
            and r['supplemental']=={'regular':8,'junctionAndIndexLock':4,'gitPointerText':6,'gitStates':20,'nativeFileLink':0},
            '工作树补充范围')
    return {'additional':sum(r['supplemental'].values()),'complete':False}

def extra(tag,identity,m):
    outputs={}
    routes={}
    for name,path,fn in [
        ('reservations',f'parallel-budget/{tag}.json',reservations),
        ('team','parallel-budget/team.json',team),
        ('rolling',f'parallel/bench/rolling-{tag}.json',rolling),
        ('workspace',f'worktree/git{tag[1:]}/summary.json',workspace)]:
        d=data(HERE/reference(path))
        outputs[name]=fn(d,tag,identity,m)
        routes[name]=path
    return outputs,routes

if __name__=='__main__':
    import sys
    from matrix import destination,checked
    tag=checked(sys.argv[1])
    path=destination(tag,'build')/'manifest.json'
    print(extra(tag,digest(path),data(path)))
