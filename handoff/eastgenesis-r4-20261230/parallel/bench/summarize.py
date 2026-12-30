"""Recalculate raw timings, dispatch counts and queue traces before exporting them."""
from pathlib import Path
import csv, hashlib, json, math, statistics, sys, re

HERE=Path(__file__).resolve().parent
def read(path):
    return json.loads((HERE/path).read_text('utf8'))
def digest(path):
    return hashlib.sha256((HERE/path).read_bytes()).hexdigest()
def require(ok,label):
    if not ok: raise ValueError(label)
def times(xs):
    ys=sorted(x for x in xs if x is not None)
    if not ys: return dict(count=0,median=None,p95=None)
    return dict(count=len(ys),median=statistics.median(ys),p95=ys[math.ceil(len(ys)*.95)-1])
def checkstamp(d):
    for name,sha in d['identity']['scripts'].items():
        require(sha==digest(name),'source '+name)
def main(name):
    require(re.fullmatch('[a-z0-9-]{1,24}',name),'name')
    csvfile=HERE/(name+'.csv')
    output=HERE/(name+'.json')
    require(not output.exists() and not csvfile.exists(),'fresh name')
    patch=read('turn2-files.json')
    require(digest('turn2.patch')==patch['patch'],'patch')
    verify=read('verifyturn2.json')
    require(verify['status']=='passed' and verify['patch']==patch and verify['scriptSha256']==digest('check.py'),'verification')
    records=verify['checks']
    require([r['code'] for r in records]==[0,0,1,0,0,0,0] and records[2]['passed']==23 and records[4]['passed']==26,'test outcomes')
    bundles=['observed-1.json','turn2-observed.json']
    out=[]
    summary={}
    for path in bundles:
        d=read(path)
        checkstamp(d)
        require(d['repeats']==21 and len(d['results'])==11,'sample count')
        require(d['identity']['r402']['inputs']==patch['base'],'baseline identity')
        for file in patch['changed'][:2]:
            require(d['identity']['r402']['files'][file['file']]==file['before'],'baseline source')
            if 'trial' in d['identity']:
                require(d['identity']['trial']['files'][file['file']]==file['after'],'trial source')
        section={}
        for label,case in d['results'].items():
            for variant,rows in case['runs'].items():
                spec=d['scenarios'][label]
                totals=case['summary'][variant]
                require(len(rows)==totals['rounds']==21,'rounds')
                for row in rows:
                    expected=spec['width']*spec['parents']-(spec['width']-1 if spec.get('shortD') else 0)
                    require(row['expected']==expected,'planned')
                    starts=[c['id'] for c in row['children']]
                    if label=='finalizer-fault' and variant=='r3':
                        require(row['missing']==['b0','c0'] and not row['allNotified'] and row['completeMs'] is None,'missing reference')
                    else:
                        require(not row['missing'] and row['allNotified'] and row['completeMs']==row['settleMs'],'unexpected omission')
                    require(len(starts)==len(set(starts))==row['success'],'duplicate')
                    require(row['success']+len(row['failed'])+len(row['missing'])==expected,'accounting')
                    require(row['failed']==(['a0'] if 'fail' in spec else []),'fault isolation')
                    require(row['firstStartMs']==(row['children'][0]['at'] if starts else None),'first')
                    for p,t in row['firstByParent'].items():
                        require(t==next((k['at'] for k in row['children'] if k['id'][0]==p),None),'owner first')
                    require(row['peak']<=6 and row['parentPeak']<=3 and row['ownerPeak']<=2 and not row['violations'],'capacity')
                    require(all(a['attempt']==1 for a in row['attempts']) and not row['repeated'],'attempt')
                    for child in row['children']:
                        require(0<=child['at']<=child['finish']<=row['settleMs'],'time')
                for field in ['firstStartMs','completeMs','settleMs','lastStartMs']:
                    require(times(row[field] for row in rows)==totals[field],field)
                for key,val in totals['firstByParent'].items():
                    require(times(row['firstByParent'][key] for row in rows)==val,'owner')
                require(sum(len(row['missing']) for row in rows)==totals['missing'],'missing')
                require(sum(row['success'] for row in rows)==totals['successful'],'success')
                require(totals['peak']==max(r['peak'] for r in rows) and totals['workPeak']==max(r['workPeak'] for r in rows),'peaks')
                require(totals['initial']['order']==[k['id'] for k in rows[0]['children']],'order')
                row={'cohort':path,'case':label,'version':variant,'rounds':21,
                     'firstRunStartMs':rows[0]['firstStartMs'],'firstRunCompleteMs':rows[0]['completeMs'],
                     'firstOrder':' '.join(totals['initial']['order'])}
                for key in ['firstStartMs','completeMs']:
                    for stat in ['median','p95']:row[key+'_'+stat]=totals[key][stat]
                for stat in ['median','p95']:row['dStartMs_'+stat]=totals['firstByParent'].get('d',{}).get(stat)
                for key in ('peak','workPeak','parentPeak','ownerPeak','expected','successful','controlledFailures',
                            'missing','repeated','violations','incompleteGraphs'):
                    row[key]=totals[key]
                out.append(row)
                ss=section.setdefault(variant,dict(rounds=0,planned=0,success=0,faults=0,missing=0,repeated=0,
                                                    violations=0,peak=0,parentPeak=0,ownerPeak=0,workPeak=0))
                ss['rounds']+=len(rows)
                for key,field in [('planned','expected'),('success','successful'),('faults','controlledFailures'),
                                  ('missing','missing'),('repeated','repeated'),('violations','violations')]:
                    ss[key]+=totals[field]
                for key in ['peak','parentPeak','ownerPeak','workPeak']:ss[key]=max(ss[key],totals[key])
        summary[path]=section
    turns={}
    for path in ['fairness-1.json','turn2.json']:
        d=read(path)
        checkstamp(d)
        for variant,data in d['results'].items():
            lengths=[row['completionsBeforeD'] for row in data['chains']]
            require(lengths==([1,1,1,1] if variant=='trial' else [1,10,34,97]),'chain')
            for row in data['chains']+data['continuous']:
                s=row['final']
                require(s['released'] and not s['missing'] and not s['violations'] and not s['duplicateStarts'],'fairness')
            turns[variant]={'depths':[r['depth'] for r in data['chains']],'completionsBeforeD':lengths,
                            'firstDPosition':[r['firstDPosition'] for r in data['chains']]}
    with csvfile.open('x',encoding='utf-8-sig',newline='') as f:
        writer=csv.DictWriter(f,fieldnames=list(out[0]))
        writer.writeheader()
        writer.writerows(out)
    require(len(out)==44,'output size')
    evidence=bundles+['fairness-1.json','turn2.json','turn2.patch','turn2-files.json','verifyturn2.json',csvfile.name,'summarize.py']
    with output.open('x',encoding='utf8') as f:
        json.dump(dict(status='verified',summary=summary,chainAdmission=turns,rows=len(out),
             hashes={n:digest(n) for n in evidence}),f,indent=2)
        f.write('\n')
    print(json.dumps(summary,indent=2))
if __name__=='__main__':
    main(sys.argv[1])
