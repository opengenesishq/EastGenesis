"""Recompute build identity, controls, per-run accounting and scheduling overhead."""
from pathlib import Path
import csv, hashlib, json, math, re, statistics, sys

HERE=Path(__file__).resolve().parent
sources={}
def sha(name):
    value=hashlib.sha256((HERE/name).read_bytes()).hexdigest()
    sources[name]=value
    return value

def read(name):
    sha(name)
    return json.loads((HERE/name).read_text('utf8'))

def check(ok,reason):
    if not ok: raise ValueError(reason)

def main(name):
    check(re.fullmatch('[a-z0-9-]{1,28}',name),'invalid name')
    out=HERE/(name+'.json')
    table=HERE/(name+'.csv')
    check(not out.exists() and not table.exists(),'fresh names required')
    v2=read('turn2-files.json')
    v3=read('hot3-files.json')
    check(sha('hot3.patch')==v3['patch'] and sha('turn2.patch')==v3['base']==v2['patch'],'patch')
    check({x['file']:x['before'] for x in v3['changed']}=={x['file']:x['after'] for x in v2['changed']},'continuity')
    alternate=read('verifyhot3.json')
    integrated=read('integratedhot.json')
    check(alternate['initial']==v2 and alternate['patch']==v3 and alternate['scriptSha256']==sha('checkhot.py'),'patch control')
    check(alternate['status']==integrated['status']=='passed','results')
    check(integrated['scriptSha256']==sha('integratedhot.py') and integrated['sourceStable'],'checkout hashes')
    check({x['file']:x['after'] for x in v3['changed']}==integrated['sources'],'identity')
    checks=alternate['checks']
    check([r['code'] for r in checks]==[0,0,0,1,0,0,0,0] and checks[3]['passed']==27 and
          len(checks[3]['failed'])==1 and '64 reversed parents' in checks[3]['failed'][0] and checks[5]['passed']==28,'test-only failure')
    check([r['name'] for r in integrated['checks']]==['capacity','dag','node-types'] and
          all(k['success'] and not k['code'] for k in integrated['checks']) and
          len(integrated['checks'][0]['passed'])==28,'checkout tests')
    raw={}
    variants=['first','second']
    for kind,script in [('observed','bench'),('fairness','fairness'),('rolling','rolling'),('backlog','backlog')]:
        d=read('hot3-'+kind+'.json')
        stamp=d['identity']
        check(stamp['script']==sha('hot.cjs') and stamp['workload']==sha(script+'.cjs'),'instrumentation '+kind)
        for tag,key in zip(variants,['before','after']):
            check(all(stamp[tag]['files'][e['file']]==e[key] for e in v3['changed']),'cohort')
        policy='src/shared/agent-capacity-policy.ts'
        check(stamp['first']['files'][policy]==stamp['second']['files'][policy],'policy')
        raw[kind]=d
    applied=read('rolling-hot.json')
    check(applied['script']==sha('final-rolling.cjs') and applied['status']=='passed','applied rolling')
    check(applied['rows']['r402']['firstDPosition']==43 and applied['rows']['live']['firstDPosition']==9,'D admission')
    for row in raw['rolling']['rows']:
        data=row['record']
        check(data==applied['rows']['live'] and len(set(data['starts']))==data['total']==43 and
              data['laterArrivalsAheadOfD']==2 and data['capacityReleased'],'rolling')
    for tag in variants:
        rows=raw['fairness']['results'][tag]['chains']
        check([row['depth'] for row in rows]==[1,4,12,33] and all(r['completionsBeforeD']==1 and
            r['firstDPosition']==4 and r['final']['released'] and not r['final']['missing'] and
            not r['final']['violations'] for r in rows),'fairness')
    timings=[]
    rawbench=raw['observed']
    check(rawbench['repeats']==21 and len(rawbench['results'])==11,'benchmark cohort size')
    for tag in variants:
        total=success=faults=0
        for label,case in rawbench['results'].items():
            rows=case['runs'][tag]
            spec=rawbench['scenarios'][label]
            check(len(rows)==21,'workload size')
            for r in rows:
                starts=[child['id'] for child in r['children']]
                target=spec['width']*spec['parents']-(spec['width']-1 if spec.get('shortD') else 0)
                check(len(starts)==len(set(starts))==r['success'] and r['expected']==target==r['success']+len(r['failed']),'attempts')
                check(r['failed']==(['a0'] if 'fail' in spec else []),'injected failures')
                check(not r['missing'] and not r['repeated'] and not r['violations'] and r['allNotified']
                      and r['completeMs']==r['settleMs'] and r['peak']<=6 and r['parentPeak']<=3 and r['ownerPeak']<=2,'limits')
                total+=target
                success+=r['success']
                faults+=len(r['failed'])
            item={'version':tag,'case':label,'rounds':len(rows)}
            for metric in ['firstStartMs','completeMs','dStartMs']:
                times=sorted(v for r in rows if (v:=(r['firstByParent'].get('d') if metric=='dStartMs' else r[metric])) is not None)
                item[metric+'Median']=statistics.median(times) if times else None
                item[metric+'P95']=times[math.ceil(.95*len(times))-1] if times else None
            timings.append(item)
        check((total,success,faults)==(2604,2562,42),'totals')
    backlog=[]
    check([(r['n'],r['reversed']) for r in raw['backlog']['rows']]==[(n,b) for n in (4,12,33,64) for b in (False,True)],'backlog conditions')
    for case in raw['backlog']['rows']:
        line={'n':case['n'],'reversed':case['reversed']}
        for tag in variants:
            rows=case[tag]
            check(len(rows)==7 and all(r['orderPreserved'] and r['peak']==3 and r['total']==case['n'] for r in rows),'backlog coverage')
            check(len({r['viewCalls'] for r in rows})==1,'view calls')
            line[tag]={k:rows[0][k] for k in ['viewCalls','probes','scans']}
            line[tag].update(medianMs=statistics.median(r['elapsedMs'] for r in rows),
               minMs=min(r['elapsedMs'] for r in rows),maxMs=max(r['elapsedMs'] for r in rows))
        check(line['second']['viewCalls']<line['first']['viewCalls'],'snapshot overhead')
        backlog.append(line)
    with table.open('x',encoding='utf-8-sig',newline='') as f:
        w=csv.DictWriter(f,fieldnames=timings[0].keys())
        w.writeheader()
        w.writerows(timings)
    sha(table.name)
    sha('summarizehot.py')
    result=dict(status='verified',checkoutChecks=28,oldPlusNewTests=27,
        firstDPosition=[43,9],cohorts=['turn2','hot3'],roundsPerWorkload=21,workloadsPerVersion=11,
        perVersion=dict(planned=2604,successful=2562,controlledFailures=42,missing=0,repeated=0,violations=0),
        backlogRoundsPerCondition=7,backlog=backlog,hashes=sources)
    with out.open('x',encoding='utf8') as f:
        json.dump(result,f,indent=2)
        f.write('\n')
    print(json.dumps(backlog[-2:],indent=2))
if __name__=='__main__':
    main(sys.argv[1])
