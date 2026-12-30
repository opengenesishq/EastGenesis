"""Independent checks for the archived suite records, including failed model runs."""
import collections, json, re, subprocess, hashlib
from matrix import BASE, load, digest

def check(test,reason):
    if not test:raise ValueError(reason)

def indexed(a):
    required={
        'core':'native-tool-audit sidebar-history goal-intake context-pack-contract context-pack-persistence context-pack-electron-runtime plan-confirmation-ui mission-compile-ui effect-entry-inventory release-gates outbound-context-policy',
        'full':'provider-identity-rotation provider-integration-harness provider-restart-recheck work-inbox-projection packaged-preview-smoke packaged-failover-loopback packaged-task-loopback local-plan-session workflow-audit-identity change-impact-ledger-transaction recovery-runtime-contract',
        'contracts':'effect-entry-inventory verified-delivery-flow',
        'original-gates':'local-plan-session outbound-context-policy context-pack-contract context-pack-persistence context-pack-electron-runtime',
        'officegit':'office-delivery',
        'resources':'provider-restart-recheck'
    }
    out=[]
    names={}
    groups={}
    for lane,needed in required.items():
        if lane not in a.lanes:continue
        root=a.loc(lane)
        if lane in ('core','full'):
            entry='test:agent-core:required' if lane=='core' else 'test'
            body=load(root/'package.json')['scripts'][entry]
            line=a.log(lane,'npm_'+entry.replace(':','_'))
            check('\n> '+body+'\n' in line,'top-level scripts differ')
            units=body.split(' && ')
            check(all(x.startswith('npm run ') and '\n> caogen@'+load(root/'package.json')['version']+' '+x[8:]+'\n' in line for x in units),lane+' group launch')
            groups[lane]=len(units)
            a.record('evidence/series/'+lane+'.json',{'entry':entry,'commands':units,'manifestSha256':a.sha})
        names[lane]={}
        for p in sorted((root/'test-results').glob('*/latest.json')):
            key=p.parent.name
            d=load(p)
            checks=d.get('checks',d.get('results',[]))
            n=checks if isinstance(checks,int) else len(checks)
            state=d.get('status')
            if key=='provider-restart-recheck':
                check(d['ok'] and d['total']==d['pass']==len(checks) and all(c['ok'] for c in checks),key)
                state='passed'
            elif key=='provider-integration-harness':check(state=='contract_passed_real_provider_blocked',key)
            elif key=='packaged-preview-smoke':check(state=='source-contract-passed' and not d['published'],key)
            else:check(state in ('passed','pass'),(lane,key,state))
            if isinstance(checks,list):
                for v in checks:
                    if not isinstance(v,dict):continue
                    check(v.get('status','passed') in ('pass','passed') and v.get('passed') is not False,(key,'item'))
            if key=='change-impact-ledger-report':
                # Fault injection must replace a stale pass in all three phases.
                check([(x['scenario'],x['status']) for x in d['failures']]==[(s,'failed') for s in ('setup','write','read')],key)
            else:check(not d.get('failures'),key)
            if key=='native-tool-audit':
                check(n==d['expected']==50 and not d['releaseClaim'] and {c['storage'] for c in checks}=={'workspace','private'} and
                      collections.Counter(c['engine'] for c in checks)=={'openai':23,'anthropic':23,'shared-runtime':4},key)
            if key=='verified-delivery-flow':
                s=d['summary']
                check(s['ledgerValid'] and s['lifecycleValid'] and s['reportSanitized'] and s['failedRuns']==1 and
                  s['freshProcessReadbacks']>=13 and len(s['strongKillCheckpoints'])>=8,key)
            if key=='office-delivery':
                # The isolated Git fixture tracks project sources. The runner,
                # docs and generated QA files are present but never committed.
                def git(*args):return subprocess.check_output(['git','-C',str(root),*args],encoding='utf8').strip()
                check(n==44 and git('rev-parse','HEAD')==d['sourceRevision'] and not git('remote') and
                    not git('status','--porcelain','--untracked-files=no'),key)
                check(set(git('ls-files','-z').strip('\0').split('\0'))=={k for k in a.manifest['files'] if k.startswith(('src/','scripts/','resources/')) or k in ('package.json','package-lock.json')},key+' tracked set')
                a.tallies['officeFixture']=dict(checks=n,revision=d['sourceRevision'],trackedClean=True,untrackedAtTest=d['worktreeStatusCount'])
            if key=='release-gates':check(d['synthetic'] and not d['releaseClaim'] and n>=108,key)
            file='series/'+lane+'/'+key+'.json'
            h=a.export(p,file)
            names[lane][key]=n
            out.append({'套件':lane,'报告':key,'原判':state,'记录项数':n,'证据':'evidence/'+file,'归档 SHA-256':h,'原始 SHA-256':digest(p)})
        check(set(needed.split())<=set(names[lane]),(lane,'required missing',set(needed.split())-set(names[lane])))
    if out:
        a.table('reports.csv',out)
        a.record('evidence/series/index.json',dict(manifestSha256=a.sha,groups=groups,records=names))
        a.tallies['series']=dict(reports=len(out),groups=groups)

def protocols(a):
    totals={}
    for lane,sub,count,job in [
        ('context','scope',18,'scope'),('context','compound',12,'compound'),
        ('receipts','transport',18,'transport'),('receipts','decisions',42,'decision'),('receipts','follow',54,'follow'),
        ('choices','pending',48,'choice-original'),('choices','pending-r4',18,'choice-r4'),('choices','challenged',18,'choice-challenge')]:
        if lane not in a.lanes:continue
        p=a.loc(lane)/sub/'results.json'
        data=load(p)
        check(len(data)==count and json.loads(a.log(lane,job).strip().splitlines()[-1])=={'passed':count,'total':count},sub)
        protocols=['chat','responses','anthropic']
        keys=[{(r.get('key') or r.get('mode')) for r in data if r['protocol']==name} for name in protocols]
        check(len(keys[0])==count//3 and keys[0]==keys[1]==keys[2] and None not in keys[0],sub+' protocol variants')
        for r in data:
            check((r.get('stage')=='passed' or r.get('passed') is True) and r['exits'] and not any(r['exits']) and
                not r.get('unexpected') and not any(t.get('leaked') or t.get('hasPrivate') for t in r.get('posts',[])),sub+' status')
            if lane=='context':check(r['originalIntact'] and r['outputMissing'],sub+' changed')
            if lane=='choices':check(not r['wroteTestValue'] and not any(t.get('duplicatePrivateText') for t in r['turns']),sub+' disclosure')
            if sub=='challenged':check(r['rejectedWrite'] and r['exits']==[0,0,0],sub+' challenged')
        a.export(p,lane+'/'+sub+'/results.json')
        totals[sub]=len(data)
    if 'context' in a.lanes:
        root=a.loc('context')/'faults'
        sm=load(root/'summary.json')
        check(sm['passed']==sm['total']==len(sm['cases'])==12 and len(set(c['mode'] for c in sm['cases']))==12,'faults')
        a.export(root/'summary.json','context/faults/summary.json')
        for c in sm['cases']:
            check(re.fullmatch(r'[a-z-]+',c['mode']) and c['stage']=='verified' and c['passed'] and
              c['invalidRequests']==0 and c['exits']==[0,0],'fault status')
            p=root/(c['mode']+'.json')
            check(load(p)==c,'fault trace')
            a.export(p,'context/faults/'+p.name)
        totals['faults']=len(sm['cases'])
    if totals:a.tallies['protocols']=totals

def capacity(a):
    if 'team' in a.lanes:
        stats={}
        for key,n in [('failure',8),('success',12)]:
            p=a.loc('team')/'team'/(key+'.json')
            r=load(p)
            check(r['mode']==key and r['stage']=='passed' and r['exits']==[0,0] and not r['bad'] and
                r['beforeRestart']==len(r['calls'])==n and r['planRestored'] and r['overlapMs']>0 and
                r['running']['executionId']==r['again']['executionId'] and r['again']['status']==('success' if key=='success' else 'failed'),'team '+key)
            a.export(p,'team/'+p.name)
            stats[key]=dict(calls=n,overlapMs=r['overlapMs'],afterRestart=r['again']['status'],replayed=0)
        a.tallies['team']=stats
    if 'parallel' in a.lanes:
        t=a.log('parallel','npm_test_team-capacity_required')
        data=json.loads(t.strip().splitlines()[-1])
        check(data['passed']==data['total']>=21,'parallel')
        a.tallies['parallel']=data['passed']
    if 'meter' in a.lanes:
        p=a.loc('meter')/'settlement.json'
        s=load(p)
        check(s['networkAttempts']==s['failed']==0 and s['passed']==s['total']==len(s['checks'])==43 and all(v['ok'] for v in s['checks']),'settlement')
        if 'contracts' in a.lanes:check(load(a.loc('contracts')/'settlement.json')==s,'settlement divergence')
        a.export(p,'meter/settlement.json')
        t=a.log('meter','tsx_openai-stream-termination-required')
        m=dict(re.findall(r'ℹ (tests|pass|fail|cancelled|skipped|todo) (\d+)',t))
        check(m=={'tests':'70','pass':'70','fail':'0','cancelled':'0','skipped':'0','todo':'0'},('stream',m))
        u=a.log('meter','model-attempt-usage-required')
        hit=re.fullmatch(r'model-attempt-usage-required: (\d+) checks, (\d+) attempts, (\d+) events, network calls: (\d+)',u.strip())
        check(hit and list(map(int,hit.groups()))==[143,26,52,0],'usage')
        z=dict(zip(['usageChecks','attempts','events','networkCalls'],map(int,hit.groups())))
        if 'safety' in a.lanes:
            check('12/12 passed; no Provider calls' in a.log('safety','npm_test_canonical-request-budget_required'),'safety')
            z['canonicalBudget']=12
        z.update(streamChecks=int(m['pass']),settled=s['passed'])
        a.record('evidence/meter/summary.json',dict(manifestSha256=a.sha,**z))
        a.tallies['meter']=z
def model(a):
    # Recompute failure details even when the outer GPU process exited 1.
    if 'gpu' in a.pending:return
    root=a.loc('gpu')
    out=[]
    for name,argv,expected in [('audit-candidate',[root/'long-all',root/'manifest.json'],4),('audit-gpu',[root],41)]:
        probe=BASE/'context-review'/(name+'.cjs')
        r=subprocess.run(['node',str(probe),*map(str,argv)],capture_output=True)
        check(r.returncode in (0,1) and r.stdout.startswith(b'{'),(name,r.stderr[-350:]))
        d=json.loads(r.stdout)
        check(d['input']==a.manifest['inputGroupDigest'] and d['output']==a.manifest['outputGroupDigest'] and
            d['total']==expected and r.returncode==int(d['passed']!=expected),name)
        a.record('evidence/gpu/'+name+'.json',d)
        out.append(d)
    strict,suites=out
    check(suites['trace']==digest(root/'results-index.json') and strict['rawComplete'] and
        strict['rawCaptured'] and strict.get('statusVerified',True),'gpu capture')
    raw=sorted((root/'long-all.model-review').glob('*.json'))
    check(len(raw)==strict['posts'],'raw count')
    for p in raw:
        d=load(p)
        check(d['build']==a.manifest['inputGroupDigest'] and d['model']==suites['model'] and
            p.stem==d['key']+'-'+str(d['n']) and d['textSha256']==hashlib.sha256(d['text'].encode()).hexdigest(),'raw fingerprint')
        a.export(p,'gpu/raw/'+p.name)
    cases=[]
    for g in suites['suites']:
        sub='evidence-local' if g['id']=='decision-local' else g['id']
        for row in g['rows']:
            path=root/sub/('results.json' if sub=='project-local' else row['key']+'/result.json')
            check(digest(path)==row['recordSha256'],'model case digest')
            cases.append({'套件':g['id'],'场景':row['key'],'通过':row['pass'],'退出阶段':row['stage'],
                '失败检查':' / '.join(row['checks']),'请求数':row['requests'],'重启数':row['restored'],
                '记录':'evidence/gpu/'+path.relative_to(root).as_posix(),'原始 SHA-256':digest(path)})
        for p in sorted((root/sub).rglob('*')):
            if p.is_file() and (p.name in ('result.json','results.json','summary.json') or
                    re.fullmatch(r'pack-\d+\.json',p.name) or
                    sub in ('boundary','evidence-local') and p.name in ('result.md','memo.md','handoff.md','review.md')):
                a.export(p,'gpu/'+p.relative_to(root).as_posix())
    check(len(cases)==41 and sum(c['请求数'] for c in cases)==suites['requests'],'model records')
    a.table('model-cases.csv',cases)
    a.tallies['model']={k:suites[k] for k in ['model','jobs','total','passed','requests','nonzero']}
    a.tallies['model']['suites']={v['id']:[v['passed'],v['total']] for v in suites['suites']}
    a.tallies['model']['long']={k:v for k,v in strict.items() if k not in ('rows','scope','input','output')}
    if suites['passed']!=41 and 'gpu' in a.lanes:
        a.failed.append(('gpu',['independent-strict-audit']))
        a.lanes.remove('gpu')

def inspect(a):
    indexed(a)
    protocols(a)
    capacity(a)
    model(a)

