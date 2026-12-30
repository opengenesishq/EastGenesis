"""Recalculate the R4 facts from local records. Keep different user journeys separate."""
from matrix import load,digest,R3,BASE
import re,json,collections

def ok(condition,why):
    if not condition:raise ValueError(why)

def objects(txt):
    for m in re.finditer(r'^\{',txt,re.M):
        try: yield json.JSONDecoder().raw_decode(txt[m.start():])[0]
        except json.JSONDecodeError: continue

def validate_proofs(a):
    requests=[];variants={};b=a.loc('proof')
    old=load(R3/'evidence/context/comparison.json')['variants']
    for name in ('original','plain','explicit'):
        p=b/name
        s=load(p/'summary.json')
        ok(s['passed'] and s['variant']==name and s['stage']=='complete' and s['exits']==[0]*4 and
           s['sameIdentity']==[True]*3 and not s['rejectedRequests'],name+' basic')
        m=a.manifest
        ok(s['scriptSha256']==m['files']['scripts/context-fidelity-loopback-required.cjs'] and s['build'] and
           all(h==m['outputs']['out/'+f] for f,h in s['build'].items()) and s['source'] and
           all(h==m['files'][f] for f,h in s['source'].items()),name+' candidate')
        ok(set(s['files'])=={f.name for f in p.glob('*.json') if f.name!='summary.json'} and
           all(digest(p/f)==h for f,h in s['files'].items()),name+' result files')
        ok(len(s['chats'])==6 and all(row['goalRevision']==3 and row['planVersion']==2 and
           row['objective']==s['revision']['objective'] and not row['oldInCurrent'] and
           all(row['comparisons'].values()) for row in s['chats'][1:]),name+' revisions')
        ok(s['revision']['staleBlocked'] and s['revision']['unapprovedBlocked'] and
           len(s['stale'])==3 and all(not v['accepted'] and v['newMessages']==v['newRequests']==0 for v in s['stale'].values()),name+' stale')
        ok(len(s['persisted'])>=2 and all(e['digestVerified'] and e['boundaryVerified'] and e['recentVerified'] and
           e['historicalLabel'] and e['references'] and all(i['verified'] for i in e['references']) for e in s['persisted']),name+' source references')
        events=load(p/'source-review.json')['receipts']
        ok(len(events)==len(s['requests'])==s['responseReceiptsChecked']==10,name+' receipts')
        ok(len({v['seq'] for v in events})==10 and [v['stream'] for v in s['requests']]==[True,False,False,True,False,False,True,True,True,True],name+' order')
        for req,event in zip(s['requests'],reversed(events)):
            ok(re.fullmatch(r'request-\d\d-(?:chat|summary)\.json',req['path']) and req['path'] in s['files'],name+' request path')
            obj=load(p/req['path'])
            ok(event['origin'] and re.fullmatch(r'http://127\.0\.0\.1:\d+',event['origin']) and event['status']==200 and
                event['phase']==('turn' if req['stream'] else 'summary') and obj['model']==event['model']==req['model'] and
                event['bodyDigest']=='sha256:'+req['rawSha256'] and event['bodyBytes']==req['rawBytes'] and req['rawBytes']>0,name+' HTTP')
            requests.append({'写法':name,'回合':req['turn'],'阶段':event['phase'],'模型':event['model'],'本机接收方':event['origin'],
                '状态码':event['status'],'来源':','.join(event['sources']),'事件序号':event['seq'],'体字节':req['rawBytes'],
                '接收体 SHA-256':req['rawSha256'],'回执摘要':event['bodyDigest'],'文件':'evidence/context/'+name+'/'+req['path']})
        chats=[load(p/r['path'])['messages'] for r in s['requests'] if r['stream']]
        compression=''.join(load(p/r['path'])['messages'][-1]['content'] for r in s['requests'] if not r['stream'] and r['turn']==3)
        stages=dict(secondTurn=chats[1],summaryInput=compression,persisted=load(p/'compression-2.json')['summary'],
            nextTurn=chats[2],restart1=chats[3],restart2=chats[4],wideLedgerReplay=chats[5])
        fields=old[name]['exact']
        hit={k:[field for field,needle in fields.items() if needle in json.dumps(v,ensure_ascii=False)] for k,v in stages.items()}
        ok(len(fields)==(6 if name=='original' else 10) and all(len(v)==len(fields) for v in hit.values()),(name,'retained',hit))
        evidence={}
        for f in sorted(p.glob('*.json')):
            actual=a.export(f,'context/'+name+'/'+f.name)
            evidence[f.name]=dict(fixture=digest(f),archive=actual)
        variants[name]=dict(exact=fields,hit=hit,received=len(events),stale=s['stale'],currentGoalRevision=3,
                currentPlanVersion=2,persistedSourceCounts=[len(r['references']) for r in s['persisted']],verified=evidence)
    a.record('evidence/context/comparison.json',dict(scope='Generated fixtures on loopback. HTTP digests compare observed bytes with receipts. Archived JSON uses normalized paths and formatting.',
      manifest=a.sha,variants=variants))
    a.table('receipts.csv',requests)
    a.tallies['context']=dict(variants=len(variants),receipts=len(requests),staleRejections=9,restoredQueries=6,
        literalChecks=sum(len(hit) for v in variants.values() for hit in v['hit'].values()))

def ui(a):
    if 'display' in a.lanes:
        root=a.loc('display');r=load(root/'press/report.json');over=load(root/'overflow/results.json')
        ok(len(r['presses'])==31 and len(r['keyboard'])==14 and not r['problems'] and r['heldEnter']==[['approve',1]],'press')
        ok(over['passed'] and len(over['checks'])==130 and not over['errors'] and not over['requests'] and not over['forbidden'] and
           over['eventFileSha256']==digest(root/'turn-results.json')==digest(R3/'turn-results.json'),'overflow')
        a.export(root/'press/report.json','display/press/report.json')
        a.export(root/'overflow/results.json','display/overflow/results.json')
        a.export(root/'turn-results.json','display/turn-results.json')
        for p in (root/'overflow').glob('*.png'):a.export(p,'display/overflow/'+p.name)
        a.tallies['planInputs']=dict(presses=len(r['presses']),keyboard=len(r['keyboard']),heldEnter=r['heldEnter'],overflow=len(over['checks']))
    if 'graph' in a.lanes:
        root=a.loc('graph')/'graph';g=load(root/'results.json')
        ok(g['passed'] and not any(g[key] for key in ['errors','requests','forbidden']) and len(g['checks'])==118 and
            len(g['inputs'])==8 and all(a.manifest['files'][k]==v for k,v in g['inputs'].items()),'task graph')
        a.export(root/'results.json','graph/results.json')
        for code in ('zh','en'):
            for width in ('360','740'):a.export(root/(code+'-'+width+'.png'),'graph/'+code+'-'+width+'.png')
        a.tallies['graph']=len(g['checks'])
    if 'contracts' in a.lanes:
        root=a.loc('contracts')
        forms=load(root/'forms/results.json');preview=load(root/'preview/results.json')
        ok(forms['passed'] and len(forms['probes'])==168 and all(forms['errorsLinked']) and
           not any(v['legacy'] or v['out'] or v['missing'] or v['extra'] for v in forms['probes']) and len(forms['checks'])==29,'forms')
        ok(preview['passed'] and not preview['errors'] and not preview['network'] and len(preview['checks'])==26,'preview')
        controls=load(root/'control-inventory.json')
        ok(controls['allSites'] and not controls['errors'],'controls')
        labels={'legacyButtons':'旧按钮类名','legacyFields':'旧字段类名','legacyStyles':'旧样式','bare':'无基础外观按钮','native':'原生控件','custom':'自定义交互'}
        sites=[]
        for row in controls['allSites']:
            key=row['key'].split(':')[0];file='src/renderer/src/'+row['file']
            ok(file in a.manifest['files'] and row['line']>0,file)
            sites.append({'文件':file,'行':row['line'],'分类':labels[key],'原始标记':row['key']})
        a.table('control-sites.csv',sites)
        prof=load(root/'profile-restart/summary.json')
        ok(prof['total']==prof['passed']==4,'profile-restart')
        for name in ['forms/results.json','preview/results.json','profile-restart/summary.json','settlement.json','control-inventory.json']:
            a.export(root/name,'contracts/'+name)
        for name in ['forms','preview']:
            for file in (root/name).glob('*.png'):a.export(file,'contracts/'+name+'/'+file.name)
        a.tallies['controls']=dict(collections.Counter(s['分类'] for s in sites))
        a.tallies['forms']=dict(checks=len(forms['checks']),probes=len(forms['probes']),preview=len(preview['checks']))
    if 'code' in a.lanes:
        root=a.loc('code')/'review-ui'
        row=load(root/'results.json')
        ok(len(row)==1 and row[0]['stage']=='passed' and row[0]['unexpected']==0 and row[0]['exits']==[0,0],'review ui')
        a.export(root/'results.json','code/review-ui/results.json')
        names=[]
        for p in sorted(root.rglob('*.png')):
            name=p.relative_to(root).as_posix()
            ok('/' not in name,'screenshot outside controlled root')
            names.append(name);a.export(p,'code/review-ui/'+name)
        ok(len(names)>=5,'review ui screenshots')
        a.tallies['reviewUI']=names

def decisions(a):
    if 'core' in a.lanes:
        core=a.log('core','npm_test_agent-core_required')
        start=core.index('test:session-restart:required\n> ')
        end=core.index('test:permission-restart:required\n> ',start)
        session=list(objects(core[start:end]))
        ok([x.get('mode') for x in session]==['click','enter','closed',None],'restart modes')
        for r in session[:3]:
            ok(r['passed'] and r['exits']==[0,0] and r['transcript']['followups']==1 and r['transcript']['replies']==2 and
                all(all(w['visible']) and w['idle'] and w['inputAvailable'] for w in r['after']),'restart')
        draft=session[3]
        ok(draft['stage']=='complete' and draft['length']==209014 and draft['requests']==0 and draft['autosave'] and draft['after']['found'],'draft')
        a.record('evidence/restart.json',session)
    for lane in ['early','wait']:
        if lane not in a.lanes:continue
        path=a.loc(lane)/'states/result.json';s=load(path)
        ok(s['passed'] and s['stage']=='complete' and s['files']==[False,False] and s['recoveredCards']==s['emptyCards']==[0,0] and
            len(s['recheckTrace'])==4 and s['receipts']==['already-processed','submitted'] and s['unexpected']==0,'approval '+lane)
        ok(all(v[1] for k in ['syncing','syncError'] for r in s[k] for v in r['buttons']),'approval interlock')
        if lane=='early':ok(all(b[1] for v in s['earlySync'] for b in v['buttons']),'early wait')
        a.export(path,'approval/'+lane+'.json')
    if 'interaction' in a.lanes:
        root=a.loc('interaction')/'provider-full'
        files=sorted(root.glob('*.json'))
        ok(len(files)==25,'provider rechecks')
        for p in files:
            r=load(p)
            ok(r['passed'] and not r.get('unexpected') and not any(r.get('exits',[])),p.name)
            a.export(p,'provider/'+p.name)
        a.tallies['providerRechecks']=len(files)
    if {'continuity','interaction'}<=a.lanes:
        combined=[]
        for lane,job,num in [('interaction','agent-experience',4),('continuity','agent-continuity',9)]:
            rows=[r for r in objects(a.log(lane,'npm_test_'+job+'_required')) if 'mode' in r]
            ok(len(rows)==num and all(x['stage']=='complete' and x['passed'] and x['unexpected']==0 for x in rows),job)
            combined.extend(rows)
        text=json.dumps(combined)
        for k in ('singleEffect','singleAttempt'):
            ok(text.count('"'+k+'": true')==28 and '"'+k+'": false' not in text,k)
        a.record('evidence/approvals.json',combined)
        a.tallies['approvalModes']=len(combined)
        a.tallies['singleEffects']=28

def observations(a):
    from suite_records import inspect
    if 'proof' in a.lanes:validate_proofs(a)
    ui(a)
    decisions(a)
    inspect(a)
