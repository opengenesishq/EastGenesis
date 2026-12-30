"""Read-only verification of the delivery against the checked-out source and archived evidence."""
import csv,hashlib,json,re,sys
from collections import Counter
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urlsplit,unquote
if not __debug__:raise SystemExit('Use Python without -O so assertions remain enabled.')
N=Path(__file__).resolve().parent
E=N/'evidence'
R=N.parents[1]
C=N.parent/'context-fidelity-20261229'
D=R/'docs/EastGenesis-目标整改复验与下一步任务书-20261229.md'
P=N.parent/'eastgenesis-unsigned-20261229-r3'
def read(p):return p.read_text('utf-8-sig')
def j(p):return json.loads(read(p))
def rows(p):
 with p.open(encoding='utf-8-sig',newline='') as f:return list(csv.DictReader(f))
def h(p):
 with p.open('rb') as f:return hashlib.file_digest(f,'sha256').hexdigest()
def digest(x):return hashlib.sha256(json.dumps(x,ensure_ascii=False,sort_keys=True,separators=(',',':')).encode()).hexdigest()
def ref(parent,text):
 url=urlsplit(text)
 assert not url.scheme and not url.netloc and not url.query,(parent.name,text)
 path=(parent.parent/unquote(url.path)).resolve() if url.path else parent
 assert path.is_relative_to(R) and path.is_file(),(parent.name,text)
 if url.fragment and path.suffix=='.html':
  assert f'id="{unquote(url.fragment)}"' in read(path),(parent.name,text)
 return path
class VerifyLinks(HTMLParser):
 def __init__(self,file):
  super().__init__();self.file=file;self.links=0;self.ids=set();self.entries=[];self.feed(read(file));self.close()
 def handle_starttag(self,tag,attributes):
  attrs=dict(attributes)
  if 'id' in attrs:
   assert attrs['id'] not in self.ids,attrs['id']
   self.ids.add(attrs['id'])
  if tag in ('a','img'):
   url=attrs['href' if tag=='a' else 'src'];ref(self.file,url);self.links+=1
  if tag=='details' and attrs.get('class')=='issue':
   self.entries.append((attrs['id'],attrs['data-state'],attrs['data-group']))
M=j(N/'verified/manifest.json')
before=j(N/'initial.json')
assert before['files']==j(C/'validated/manifest.json')['files'] and digest(before['files'])==before['inputGroupDigest']
assert len(before['files'])==2079 and len(M['files'])==2090 and len(M['outputs'])==178
assert M['inputGroupDigest']==digest(M['files'])=='576847fc44a0bf21afb1ef37d7fe2bf931920ea55420e6aeada3715b6196416d'
assert M['outputGroupDigest']==digest(M['outputs'])=='893247218f5235c8ccadbefba1c038c9d6a9f746499465a49f0e4725614e4b2a'
assert M['supportDigest']==digest(M['support'])
dirs=('src','scripts','resources')
actual={f.relative_to(R).as_posix():h(f) for sub in dirs for f in (R/sub).rglob('*') if f.is_file()}
for k in ('package.json','package-lock.json','tsconfig.node.json','tsconfig.web.json','electron.vite.config.ts'):actual[k]=h(R/k)
assert actual==M['files'],('source drift',sorted(k for k in actual.keys()|M['files'].keys() if actual.get(k)!=M['files'].get(k))[:12])
assert j(N/'current/manifest.json')==j(N/'release/manifest.json')==M
assert M['supportDigest']=='ed98f124a885e5b6c55c8cbcbb27580fd92ba98f6f3351858ba7edf4f7ac3bd8'
for k,v in M['support'].items():assert h(R/k)==v,k
assert h(D)==h(N/'verified/task-at-freeze.md')==M['support'][D.relative_to(R).as_posix()]=='46a72241bddd513ad79a6d3cea0be2e842ddba228a9f8a662bffe7fd15361419'
r2folder=N.parent/'eastgenesis-goal-20261229-r2'
history=j(N/'verified/task-update.json')
assert history['R2']==h(r2folder/'original-task.md') and history['R3']==h(D)
r2=j(N/'verified/pre-focus-manifest.json')
assert r2==j(r2folder/'verified/manifest.json')
assert r2['inputGroupDigest']==digest(r2['files'])=='64f96056f0e3a320b3cfb936f38c64390d2d7c9238c9e6b4e6ba8d952ec6bc0b'
assert r2['outputGroupDigest']==digest(r2['outputs'])=='e6ecdc5c3a721db8385ebfefe27d39f960cc41719d841dc4a454e8ac4e5091ab'
assert M['files'].keys()==r2['files'].keys()
r2changed={k for k,v in M['files'].items() if r2['files'][k]!=v}
assert r2changed==set(["package.json","src/renderer/src/components/ProviderQuickSetup.tsx","scripts/provider-quick-setup-ui-entry.tsx","scripts/provider-quick-setup-ui-required.mjs"])
for k in r2changed:assert h(r2folder/'input-delta'/k)==r2['files'][k]
assert len(set(M['outputs'])-set(r2['outputs']))==61
assert sum(r2['outputs'].get(k)==v for k,v in M['outputs'].items())==116
assert len(set(M['outputs'].values())-set(r2['outputs'].values()))==62
assert M['outputs']['out/main/desktop.js']==r2['outputs']['out/main/desktop.js']
beforePkg=j(r2folder/'input-delta/package.json')
finalPkg=j(R/'package.json')
langs=['en-US','en-GB','zh-CN','zh-TW']
assert finalPkg['build']['win'].pop('electronLanguages')==langs and finalPkg==beforePkg
r1=j(N/'verified/pre-language-manifest.json')
assert r1['inputGroupDigest']==digest(r1['files'])=='0b3978f63f802b3c8388e092a4e35ed31824e1d23b62cc9f8d94d6f07c35d42b'
assert r1['outputGroupDigest']==digest(r1['outputs'])=='68268fa11c72654b3732c09199daef8639f07bbd2fc71d3afeb95b1e1e41b134'
assert len(r1['files'])==2089 and len(r1['outputs'])==178
assert set(r1['outputs'])==set(r2['outputs'])
assert [k for k,v in r2['outputs'].items() if r1['outputs'].get(k)!=v]==['out/main/desktop.js']
r1changed={k for k,h0 in r1['files'].items() if r2['files'].get(k)!=h0}
assert r1changed=={'package.json','src/main/agent/context-revisions.ts','src/main/agent/context-source-quotes.ts','src/main/agent/context-source-review.ts'}
assert r2['files'].keys()-r1['files'].keys()=={'scripts/context-revision-language-required.cjs'}
for k in r1changed:assert h(N.parent/'eastgenesis-goal-20261229-r1/input-delta'/k)==r1['files'][k]
changed={k for k in actual if before['files'].get(k)!=actual[k]}
diff=rows(N/'changes.csv')
assert len(diff)==63 and len(set(actual)-set(before['files']))==11 and not set(before['files'])-set(actual)
assert {r['路径'] for r in diff}==changed
for r in diff:
 k=r['路径'];assert [r['原版 SHA-256'],r['候选 SHA-256']]==[before['files'].get(k,''),actual[k]]
copies=rows(N/'copies.csv')
assert len(copies)==len({r['隔离副本'] for r in copies})==18
assert sum(r['构建来源']=='独立构建' for r in copies)==2
assert all((r['输入摘要'],r['构建摘要'],r['冻结时辅助资料摘要'])==(M['inputGroupDigest'],M['outputGroupDigest'],M['supportDigest']) for r in copies)
print('PASS  2,090 current files, 178 output hashes, 18 isolated inventories, 63 changes')
old=rows(C/'current.csv');new=rows(N/'current.csv')
assert len(old)==len(new)==len({r['编号'] for r in new})==43
expected=Counter({'专项通过':18,'部分验证':13,'待实测':1,'发布阻断':3,'后续':4,'待定':4})
assert Counter(r['当前状态'] for r in new)==expected
notes={r[0]:r[1:] for r in j(N/'findings.json')}
for r in new:
 topic,proof,nextStep,*evidence=notes[r['编号']]
 assert [r['核验主题'],r['本轮证据'],r['下一步']]==[topic,proof,nextStep]
 if evidence:assert [r['证据'],*filter(None,r['补充证据'].split('|'))]==[p[1:] if p.startswith('@') else 'evidence/'+p for p in evidence]
assert Counter(r['当前状态'] for r in old)==expected+Counter({'部分验证':3})-Counter({'专项通过':3})
assert {r['编号'] for r in new if r['当前状态']!=r['原状态']}=={'SES-01','APR-01','PACK-03'}
assert {r['编号'] for r in new if r['当前状态']=='发布阻断'}=={'REL-02','QA-02','E2E-05'}
assert Counter(r['当前状态'] for r in new if r['优先级']=='P0')=={'专项通过':8,'发布阻断':1}
for a,b in zip(old,new):
 for k in ['编号','优先级','目标','原验收条件','建议负责方向','分组']:assert a[k]==b[k],(b['编号'],k)
 assert a['当前状态']==b['原状态'] and a['本轮证据']==b['上轮记录']
 assert ref(N/'current.csv',b['原证据'])==(C/a['证据']).resolve()
 for x in [b['证据'],*b['补充证据'].split('|')]:
  if x:ref(N/'current.csv',x)
 if b['当前状态'] in ('部分验证','待实测','发布阻断'):assert b['编号'] in read(D),b['编号']
assert all(r['编号'] in read(D) for r in new if r['当前状态'] in ['后续','待定'] and r['编号'].endswith(('01','04')))
for p in [N/'README.md',D,P/'README.md']:
 for link in re.findall(r'\]\(([^)]+)\)',read(p)):ref(p,link)
pages=[VerifyLinks(N/(name+'.html')) for name in ('board','review','comparison','tasks')]
assert pages[0].entries==[(b['编号'],b['当前状态'],b['分组']) for b in new]
qa=j(N/'browser/checks.json')
assert qa['passed'] and not qa['errors'] and not qa['external'] and qa['rows']==43 and qa['stages']==7 and qa['pairs']==18
assert qa['links']==sum(p.links for p in pages)
assert len(qa['views'])==72 and all(not v['overflow'] and not v['clipped'] and not v['duplicateIDs'] for v in qa['views'])
for path in qa['screens']:ref(N/'board.html',path)
assert qa['filters']=={'全部':43,'本期':35,'本期待补':17,'新增通过':3,**expected}
assert qa['groups']==Counter(r['分组'] for r in new)
assert qa['pixelExceptions']==1
tasks=rows(N/'next.csv')
assert qa['tasks']==len(tasks)==17
assert [r['编号'] for r in tasks]==['PACK-02','CTX-03','GOAL-02','KEY-01','E2E-03','UI-04','DS-01','DS-02','DS-03','DS-04','E2E-01','E2E-02','QA-01','E2E-04','REL-02','QA-02','E2E-05']
assert Counter(r['批次'] for r in tasks)==dict(zip('12345',[2,3,7,2,3]))
active={r['编号']:r for r in new if r['当前状态'] in ['部分验证','待实测','发布阻断']}
assert active.keys()=={r['编号'] for r in tasks}
for row in tasks:
 b=active[row['编号']]
 assert all(row[k]==b[k] for k in ['目标','当前状态','建议负责方向','原验收条件','优先级'])
 assert row['执行内容'] and row['退出依据'] and row['当前证据']==b['证据']
 ref(N/'next.csv',row['验收看板']);ref(N/'next.csv',row['当前证据'])
assert {(r['name'],r['width'],r['theme']) for r in qa['views']}=={(a,b,c) for a in ['board','review','comparison','tasks'] for b in (320,344,360,600,680,681,760,900,1320) for c in ('light','dark')}
reproduction=j(E/'reproduction.json')
assert reproduction['inputGroupDigest']==M['inputGroupDigest'] and reproduction['outputGroupDigest']==M['outputGroupDigest']
assert reproduction['outputsMatched']==178 and reproduction['deliveredTask']==h(D) and reproduction['supportDigest']==M['supportDigest']
assert len(reproduction['commands'])==8 and all(c['code']==0 and not c['signal'] for c in reproduction['commands'])
assert reproduction['overflow']['checked']==130 and reproduction['overflow']['matchedLightweightReceipts']==13
print('PASS  43 rows unchanged in scope, 17 open items assigned,',qa['links'],'page references, 72 visual checks')
# A shell's aggregate status alone cannot attest to a child command.
commands=rows(N/'commands.csv')
assert len(commands)==51 and Counter(r['退出码'] for r in commands)=={'0':48,'1':3}
assert {r['套件'] for r in commands if r['退出码']!='0'}=={'tree','office','独立复验'}
for r in commands:assert h(ref(N/'commands.csv',r['日志']))==r['归档日志 SHA-256'],r['命令']
req=rows(N/'required.csv')
assert len(req)==16 and [r['命令'] for r in req]==[r['命令'] for r in rows(C/'validated/commands.csv')]
for r in req:
 assert r['退出码']=='0' and any(all(r[k]==v for k,v in item.items()) for item in commands)
sub=rows(N/'subcommands.csv');package=j(R/'package.json')
assert len(sub)==88
for key,size,path in [('test',67,'full/npm_test.txt'),('test:agent-core:required',21,'core/npm_test_agent-core_required.txt')]:
 names=[r['命令'] for r in sub if r['入口']==key]
 assert len(names)==size and ' && '.join(names)==package['scripts'][key]
 log=read(E/'logs'/path)
 starts=[log.index('> '+package['name']+'@'+package['version']+' '+s[8:]+'\n') for s in names]
 assert starts==sorted(starts)
assert 'EPERM' in read(E/'logs/tree/worktree-original.txt') and '8/8' in read(E/'logs/tree/worktree-regular.txt')
assert len(j(E/'contracts/office-delivery.json')['checks'])==44
releaseChecks=j(E/'contracts/release-workflow-contract.json')['checks']
assert len(releaseChecks)==359 and all(x['status']=='passed' for x in releaseChecks)
assert sum('scripts/context-revision-language-required.cjs' in x['name'] for x in releaseChecks)==1
for q in j(E/'contracts/release-gates.json')['groups'].values():assert q['passed']==q['total']
print('PASS  16 original entry points, 67 default and 21 core groups. Three extra failed attempts retained.')

# Recompute from the archived messages, not just a passing flag.
failed=E/'failures/independent-r3'
failure=j(failed/'failure.json')
assert failure['source']==M['inputGroupDigest'] and failure['output']==M['outputGroupDigest']
assert failure['exitCode']==1 and failure['stage']=='compression 2' and failure['failedVariant']=='explicit'
assert failure['receipts']==5 and failure['afterFailedSummaryDialogues']==0
assert failure['events']['47']['event']=='context-compression-skipped'
overflow=failure['events']['48']
assert overflow['isError'] and overflow['subtype']=='routing-blocked' and overflow['contextOverflow']['source']=='history'
assert [overflow['contextOverflow'][k] for k in ('used','limit')]==[31491,16384]
assert failure['events']['45']['outboundResponse']['bodyDigest']=='sha256:'+j(failed/'explicit/summary.json')['requests'][-1]['rawSha256']
for baseFolder,passed in [(failed,False),(E/'context/repeats/replication',True),(E/'context/repeats/independent3',True)]:
 for variant in ('plain','explicit'):
  run=j(baseFolder/variant/'summary.json')
  expected=passed or variant=='plain'
  assert run['passed']==expected and run['exits']==([0,0,0,0] if expected else [0])
  for k,v in run['files'].items():assert h(baseFolder/variant/k)==v
  for k,v in run['build'].items():assert M['outputs']['out/'+k]==v
  if not expected:assert len(run['requests'])==5 and run['stage']=='compression 2' and not any(r['turn']==3 and r['stream'] for r in run['requests'])
  else:assert run['stage']=='complete' and len(run['requests'])==10
for f in ['independent.json','independent-confirm.json']:
 comparison=j(E/'context'/f)
 assert comparison['allAdditionalFactsKept'] and comparison['outputGroupDigest']==M['outputGroupDigest']
 for typ in ('plain','explicit'):assert list(comparison['variants'][typ]['retained'].values())==[4]*7
def normalize_request(path):
 return re.sub(r'(?<=goal-objective:)[0-9a-f]{64}|(?<=requirement-change-)[0-9a-f]{20}|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}','<id>',read(path))
prefixProof=j(failed/'prefix.json')
assert len(prefixProof['requests'])==5
for name in ('replication','independent3'):
 path=E/'context/repeats'/name/'explicit'
 refcase=failed/'explicit'
 assert h(path/'inputs.json')==h(refcase/'inputs.json')==prefixProof['inputSha256']
 assert j(path/'summary.json')['scriptSha256']==j(refcase/'summary.json')['scriptSha256']
 for index,req in enumerate(prefixProof['requests']):
  a=j(refcase/'summary.json')['requests'][index]
  b=j(path/'summary.json')['requests'][index]
  assert a['rawBytes']==b['rawBytes']==req['rawBytes'] and a['path']==b['path']==req['path']
  assert req['original']==h(refcase/a['path']) and req[name]==h(path/b['path'])
  assert normalize_request(path/b['path'])==normalize_request(refcase/a['path'])
  assert hashlib.sha256(normalize_request(path/b['path']).encode()).hexdigest()==req['normalized']
print('PASS  initial additional compression failure archived, two full repeats retained all four corrections at seven stages')
cases=j(N/'untuned-cases.json')
caseHash=h(N/'untuned-cases.json')
assert caseHash=='9f77c7f91509553d1a61a2317a424b40bfd30e4d0bc85ae9cb42af0bb054945d'
assert len(cases)==len({row[0] for row in cases})==28
assert h(E/'language-r1.json')==h(E/'failures/language-before.json')
for test,release,tallies in [('failures/language-before.json',r1,(7,6,4)),('focus/language-r2.json',r2,(10,10,0)),('untuned.json',M,(10,10,0))]:
 probe=j(E/test)
 assert probe['inputDigest']==release['inputGroupDigest'] and probe['sampleSha256']==caseHash
 assert len(probe['results'])==28
 for (num,subject,topic,phrase,needle),rec in zip(cases,probe['results']):
  assert [rec[k] for k in ('id','subject','expected','text','needle')]==[num,subject,topic,phrase,needle]
  emitted='"messageId"' in rec['quote'] and ('synthetic-'+num) in rec['quote']
  assert emitted==rec['emitted'] and all(n['messageId']=='synthetic-'+num and n['seq']==1 for n in rec['notes'])
  if topic=='irrelevant':
   assert rec['target']==rec['tagged']==None and (not emitted and not rec['notes'])==rec['matched']
  else:
   assert needle in phrase and (emitted and needle in rec['quote'])==rec['target']
   assert any(needle in n['text'] and topic in n['topics'] for n in rec['notes'])==rec['tagged']
   assert (rec['target'] and rec['tagged'])==rec['matched']
 for letter,expectedLen,n in zip('ZEN',[10,10,8],tallies):
  group=[r for r in probe['results'] if r['id'][0]==letter]
  summary=probe['summary'][letter]
  assert len(group)==summary['cases']==expectedLen
  for k,t in [('emitted','emitted'),('target','targets'),('tagged','tagged'),('matched','matched')]:
   assert sum(bool(r[k]) for r in group)==summary[t]
  assert summary['emitted' if letter=='N' else 'matched']==n
 if release==M:assert all(r['matched'] for r in probe['results'])
for f in ['original-gates/npm_test_context-pack_required.txt','core/npm_test_agent-core_required.txt']:
 text=read(E/'logs'/f)
 assert text.count('PASS language guard · ')==12 and 'Context language cases: 28 expressions, 12 boundaries. Local, no transport.' in text
assert qa['language'] and 'context-revision-language-required.cjs' in package['scripts']['test:context-pack:required']
print('PASS  R1 to R3 changes, fixed Chinese / English cases 13 to 20 of 20, false positives 4 to 0 of 8, 12 guards')
report=j(E/'context/comparison.json');older=j(C/'wording/comparison.json')['variants']
rcpt=rows(N/'receipts.csv')
assert len(rcpt)==30 and Counter(r['阶段'] for r in rcpt)=={'turn':18,'summary':12}
base=['38,506.70','2027 年 3 月 18 日','顾晓棠','禁止把分项表发给第三方','QJ-731','ZR-108']
for variant in ['original','plain','explicit']:
 loc=E/'context'/variant
 r=j(loc/'summary.json')
 assert r['passed'] and r['exits']==[0]*4 and r['rejectedRequests']==r['catalogueLookups']==0
 assert r['scriptSha256']==actual['scripts/context-fidelity-loopback-required.cjs']
 assert all(actual[k]==v for k,v in r['source'].items())
 assert all(M['outputs']['out/'+k]==v for k,v in r['build'].items())
 assert all(h(loc/k)==v for k,v in r['files'].items())
 assert len(r['requests'])==r['responseReceiptsChecked']==10
 review=j(loc/'source-review.json')
 assert len(review['receipts'])==10
 linked=[q for q in rcpt if q['写法']==variant]
 assert len(linked)==10
 for record,event,wire in zip(linked,review['receipts'][::-1],r['requests']):
  assert wire['rawSha256']==record['接收体 SHA-256']
  assert 'sha256:'+wire['rawSha256']==event['bodyDigest']==record['回执摘要']
  assert record['本机接收方']==event['origin'] and re.fullmatch(r'http://127\.0\.0\.1:\d+',event['origin'])
  assert event['model']==wire['model']==record['模型'] and event['status']==int(record['状态码'])==200
  assert event['phase']==record['阶段']==('turn' if wire['stream'] else 'summary')
  assert ref(N/'receipts.csv',record['文件'])==loc/wire['path']
 assert r['revision']['staleBlocked'] and r['revision']['unapprovedBlocked']
 assert all(not action['accepted'] and action['newMessages']==action['newRequests']==0 for action in r['stale'].values()) and len(r['stale'])==3
 assert len(r['chats'])==6 and all(x['goalRevision']==3 and x['planVersion']==2 and not x['oldInCurrent'] for x in r['chats'][1:])
 assert len(r['persisted'])==4 and all(p['digestVerified'] and p['boundaryVerified'] and p['historicalLabel'] and p['recentVerified'] and all(i['verified'] for i in p['references']) for p in r['persisted'])
 assert len({p['digest'] for p in r['persisted'][1:]})==1
 assert j(loc/'compression-2.json')==j(loc/'restart-1.json')==j(loc/'restart-2.json')
 prompts=[j(loc/w['path'])['messages'] for w in r['requests'] if w['stream']]
 inputs=''.join(j(loc/w['path'])['messages'][-1]['content'] for w in r['requests'] if w['turn']==3 and not w['stream'])
 phases=[prompts[1],inputs,j(loc/'compression-2.json')['summary'],*prompts[2:]]
 variant_report=report['variants'][variant]
 assert len(phases)==7 and list(variant_report['base'].values())==[6]*7
 expect=base[:]
 if variant!='original':
  beforeFacts=older[variant]['checked']
  assert set(beforeFacts)=={'owner','resolved','restriction','due'}
  expect+=list(beforeFacts.values())
  assert variant_report['previous']==older[variant]['retained']
  assert list(variant_report['additional'].values())==[4]*7
  assert variant_report['additional']==j(E/'context/independent.json')['variants'][variant]['retained']
  evidence=variant_report['event']
  assert evidence['seq']==21 and all(any(q in x for x in evidence['quotes']) for q in beforeFacts.values())
  assert all(q['messageId']==evidence['messageId'] for q in review['notes'] if q['seq']==21)
 for phase in phases:
  text=json.dumps(phase,ensure_ascii=False)
  assert all(value in text for value in expect),(variant,'missing text')
assert list(older['plain']['retained'].values())==[4,4,0,0,0,0,4]
assert len(j(E/'contracts/context-pack-electron-runtime.json')['requestOutput']['checks'])==31
window=j(E/'review-windows.json');main,task=window['windows']
assert main['text']==task['text'] and main['hashes']==task['hashes'] and window['added']==main['clips']==task['clips']==0
assert len(main['hashes'])==10 and main['hashes'][::-1]==['sha256:'+w['rawSha256'] for w in j(E/'review-proof.json')['requests']]
assert all(word in main['text'] for word in ['目标版本 3','计划版本 2','已批准','9.375 USD','陆遥','下周五','核完了','别把清单发到群里。','有后续更正'])
print('PASS  7 phases x 3 variants, 30 HTTP receipts, 9 stale previews, 2-window review with 0 extra requests')
restart=j(E/'restart.json')
assert [r.get('mode') for r in restart]==['click','enter','closed',None]
for r in restart[:3]:
 assert r['passed'] and r['exits']==[0,0] and r['sameTask'] and r['sameEvents'] and r['uniqueEvents']
 assert r['transcript']=={'idle':True,'followups':1,'replies':2}
 assert len(r['after'])==2 and all(x['idle'] and x['inputAvailable'] and x['visible']==[True]*4 for x in r['after'])
draft=restart[-1]
assert draft['length']==209014 and draft['utf8Bytes']==452867 and draft['existing']=='exists'
assert draft['requests']==0 and draft['after']['found'] and draft['autosave'] and draft['reopened']==[0,0]
assert draft['sha256']=='eaf9a2ff7886119642a66f4e42e6faf091c3b43e0c92a13add8cf6804b83fb0e'
assert h(N/'turn-results.json')==h(C/'overflow-engine/turn-results.json')
for label in ('short','nested'):
 t=E/'regenerated'/label
 fresh=j(t/'fresh-events.json')
 meta=j(t/'regenerated.json');ui=j(t/'results.json')
 assert meta['engine']==meta['browser']==0 and meta['matchedLightweightReceipts']==len(fresh)==13
 assert meta['driver']==actual['scripts/context-pack-electron-runtime-required.mjs']
 assert meta['prior']==h(N/'turn-results.json') and meta['fresh']==h(t/'fresh-events.json')==ui['eventFileSha256']
 assert ui['passed'] and len(ui['checks'])==130 and len(ui['layout'])==28
 assert len(ui['engineReplay'])==13 and sum(1 for x in ui['engineReplay'] if x['restored'] and x['files']==2)==10
 assert len(j(t/'latest.json')['requestOutput']['checks'])==31
 if label=='short':assert fresh==j(N/'turn-results.json') and not meta['differences']
 else:
  a=j(E/'regenerated/short/fresh-events.json')
  expected={}
  for k,oldEvent in a.items():
   oldVal=oldEvent.get('contextOverflow',{}).pop('used',None)
   newVal=fresh[k].get('contextOverflow',{}).pop('used',None)
   if oldVal!=newVal:expected[k]=dict(before=oldVal,now=newVal,delta=newVal-oldVal)
  assert a==fresh and meta['differences']==expected
  assert Counter(v['delta'] for v in expected.values())=={40:2,80:7}
  assert meta['quotedPathBytes']-j(E/'regenerated/short/regenerated.json')['quotedPathBytes']==40
ap=j(E/'approvals.json')
assert len(ap)==13 and all(v['passed'] and not v['unexpected'] and all(x==0 for x in v['exits']) for v in ap)
assert Counter(a['mode'] for a in ap)==Counter('parallel parallel serial disconnect revoke-task revoke-settings revoke-all already-revoked two-tasks lost-reply lost-submit midwrite expiry'.split())
def lookup(x,name):
 if isinstance(x,list):
  for item in x:yield from lookup(item,name)
 if isinstance(x,dict):
  for k,v in x.items():
   if k==name:yield v
   yield from lookup(v,name)
assert list(lookup(ap,'singleEffect'))==list(lookup(ap,'singleAttempt'))==[True]*28
expiry=next(v for v in ap if v['mode']=='expiry')
assert all(v['deadline']-v['issued']==300000 and v['count']==1 and v['at']<v['deadline'] for v in expiry['before'])
assert all(v['count']==0 and v['at']>=expiry['before'][0]['deadline'] for v in expiry['after'])
for step in ['early','wait']:
 res=j(E/('approval-'+step+'.json'))
 assert res['passed'] and res['recoveredCards']==res['emptyCards']==[0,0] and res['files']==[False,False]
 assert res['receipts']==['already-processed','submitted'] and res['exits']==[0,0]
 assert len(res['recheckTrace'])==4 and all(button[1] for stage in ['syncing','syncError'] for pane in res[stage] for button in pane['buttons'])
 assert all(not button[1] for pane in res['afterRecheck'] for button in pane['buttons'])
 if step=='early':assert all(button[1] for pane in res['earlySync'] for button in pane['buttons'])
budget=j(E/'ui/settlement.json')
assert budget['passed']==budget['total']==len(budget['checks'])==43 and not budget['failed'] and not budget['networkAttempts']
assert all(s['ok'] for s in budget['checks'])
assert len(j(E/'contracts/native-tool-audit.json')['checks'])==50
assert j(E/'contracts/effect-entry-inventory.json')['summary']['entries']==592
print('PASS  drafts, 2 regenerated sets of 13 events, 13 approval scenarios, timed expiry, 43 billing checks')

forms=j(E/'ui/forms/results.json')
assert forms['passed'] and len(forms['checks'])==29 and all(row['ok'] for row in forms['checks'])
assert len(forms['probes'])==len(set((q['scene'],q['theme'],q['language'],q['density'],q['width']) for q in forms['probes']))==168
assert all(not q['out'] and not q['missing'] and not q['legacy'] and not q['extra'] for q in forms['probes'])
assert j(E/'ui/before/results.json')['errorsLinked']==[False]*8 and forms['errorsLinked']==[True]*8
pairs=rows(N/'screens.csv')
assert len(pairs)==18
sys.dont_write_bytecode=True
from pixel_check import compare
images=compare(E/'ui')
assert images==j(E/'ui/pixels.json')
rechecked=j(E/'ui/form-recheck/results.json')
assert rechecked['passed'] and rechecked['probes']==forms['probes'] and rechecked['errorsLinked']==[True]*8
assert j(E/'ui/form-recheck/command.json')[0]['code']==0
for row in pairs:
 item=images[row['截图']]
 assert row['整改后']==item['first'] and row['整改前']==item['before'] and row['复跑摘要']==item['repeat']
 assert row['相同']==str(item['first']==item['before'])
 assert [int(row['不同像素数']),int(row['复跑不同像素数'])]==[len(item['firstDiff']),len(item['repeatDiff'])]
ctl=j(E/'ui/control-inventory.json')
sites=rows(N/'control-sites.csv')
assert len(ctl['allSites'])==len(sites)==567 and not ctl['errors']
assert Counter((r['文件'],int(r['行']),r['原始标记']) for r in sites)==Counter(('src/renderer/src/'+r['file'],r['line'],r['key']) for r in ctl['allSites'])
priorSites=rows(C/'control-sites.csv')
assert len(priorSites)==697
priorCount=Counter(r['文件'] for r in priorSites)
newCount=Counter(r['文件'] for r in sites)
assert len(priorCount)==127 and len(newCount)==119
for r in rows(N/'control-files.csv'):
 name=r['文件'];assert int(r['原标记数'])==priorCount[name] and int(r['现标记数'])==newCount[name]
 assert int(r['净变化'])==newCount[name]-priorCount[name]
press=j(E/'ui/press/report.json')
assert not press['problems'] and len(press['presses'])==31 and len(press['keyboard'])==14 and press['heldEnter']==[['approve',1]]
provider=list((E/'provider').glob('*.json'))
assert len(provider)==25 and all(j(f)['passed'] and j(f)['stage']=='complete' for f in provider)
print('PASS  168 form combinations, 18 screenshot pairs, 31 press + 14 keyboard, 25 provider checks, 567 control markers')
package=j(E/'package/package-result.json')
assert package['source']==M['inputGroupDigest'] and package['output']==M['outputGroupDigest'] and package['inPackage']['matchedOutputs']==178
assert len(package['checks'])==4 and not any(v['code'] for v in package['checks'])
for file in (E/'package').glob('packaged-*.json'):assert j(file)['status']=='passed'
payload=j(E/'package/verification.json')
assert payload['fileCount']==len(payload['contents'])==437 and payload['unpackedCount']==437 and payload['extractExit']==0
assert not payload['changedOrMissing'] and not payload['mismatches'] and not payload['extraAfterLaunch'] and 'launchLog' not in payload
assert len(payload['pe'])==3 and all(v['signature']=='NotSigned' and not v['signer'] and not v['timestamp'] and v['fileVersion']=='0.1.9' for v in payload['pe'])
for k in ['EastGenesis.exe','resources/app.asar']:
 assert payload['contents'][k]==package['artifacts']['dist/win-unpacked/'+k]['sha256']
setup=P/'EastGenesis Setup 0.1.9.exe'
assert setup.stat().st_size==146589720
assert all(h(N.parent/path/setup.name)==j(N.parent/hist/'evidence/package/verification.json')['installer'] for path,hist in [('eastgenesis-unsigned-20261229','eastgenesis-goal-20261229-r1'),('eastgenesis-unsigned-20261229-r2','eastgenesis-goal-20261229-r2')])
assert h(setup)==payload['installer']==package['artifacts']['dist/'+setup.name]['sha256']=='9a6c67134a0c81c505ac376e1b1f0c16ac510dcb8c6148c7d298f53c23e26101'
for row in j(E/'package/existing-pair.json'):assert h(R/row['file'])==row['sha256'].lower()==row['verifiedNow']
timing=j(E/'package/report.json')
assert timing['source']==M['inputGroupDigest'] and timing['output']==M['outputGroupDigest']
assert timing['unpackedSha256']==payload['contents']['EastGenesis.exe']
assert len(timing['samples'])==len(rows(N/'launch.csv'))==12
assert {(q['mode'],q['scale']) for q in timing['samples']}=={(m,s) for m in ['empty','provider','global'] for s in [1,1.25,1.5,2]}
for q,r in zip(timing['samples'],rows(N/'launch.csv')):
 assert q['stage']=='complete' and q['code']==q['layout']['overflow']==0 and q['layout']['dpr']==q['scale']
 assert (q['mode'],q['scale'],q['firstRunReadyMs'],q['exitMs'],q['mainRssMiB'])==(r['初始配置'],float(r['模拟倍率']),int(r['首启就绪毫秒']),int(r['退出毫秒']),int(r['主进程常驻MiB']))
 if q['mode']!='empty':assert q['independent']['correctTask'] and q['independent']['overflow']==0 and q['independent']['dpr']==q['scale']
print('PASS  installer fingerprint, 437-file payload report, two unchanged previous binaries, 12 launches / 8 task windows')
# Previously observed focus race and the same operations on the new candidate.
F=E/'focus'
oldPackage=j(r2folder/'evidence/package/verification.json')
testPackage=j(F/'locale-payload.json')
assert oldPackage['fileCount']==433 and oldPackage['launchLog']['localeWarnings']==48
assert testPackage['fileCount']==437 and not testPackage['mismatches']
assert set(testPackage['contents'])-set(oldPackage['contents'])=={'locales/'+name+'.pak' for name in langs}
assert all(testPackage['contents'][k]==v for k,v in oldPackage['contents'].items())
assert all(payload['contents']['locales/'+n+'.pak']==testPackage['contents']['locales/'+n+'.pak'] for n in langs)
assert payload['contents'].keys()==testPackage['contents'].keys()
assert not any(k.startswith('locales/') for k in oldPackage['contents'])
assert len(j(F/'locale-12-launches.json')['samples'])==12
assert [a['code'] for a in j(F/'locale-setup.json')['checks']]==[0,0,0,1]
assert [a['code'] for a in j(F/'locale-retry.json')['checks']]==[0,0,1,0]
assert len(j(F/'invalid-paths.json')['runs'])==12 and all('debugging port did not start' in i['error'] for i in j(F/'invalid-paths.json')['runs'])
oldRun=j(F/'summary.json')
currentRun=j(F/'repeated-r3/summary.json')
for group,src,root in [(oldRun,r2,F),(currentRun,M,F/'repeated-r3')]:
 assert group['source']==src['inputGroupDigest'] and group['output']==src['outputGroupDigest'] and len(group['runs'])==12
 for event in group['runs']:
  obs=j(root/(event['key']+'.json'))
  assert obs['artifact']==event['label'] and event['status']==obs['status']==('failed' if event['code'] else 'passed')
  if event['code']:
   assert obs['error']==event['error']=='Expected visible selector [data-provider-setup-receipt]'
   assert obs['requestPaths'] in ([],{'primary':[],'fallback':[]})
  else:
   assert obs['requestPaths']
for label,original in [('R2-unpacked',oldPackage),('trial-unpacked',testPackage),('R3-unpacked',payload)]:
 runs=currentRun if original is payload else oldRun
 assert runs['payloads'][label]['installer']==original['installer']
 selected=[r for r in runs['runs'] if r['label']==label]
 total=12 if original is payload else 6
 assert len(selected)==total and Counter(r['name'] for r in selected)=={'failover':total//2,'task':total//2}
 assert sum(x['code'] for x in selected)==(0 if original is payload else 2)
 assert sum(x['warningDelta'] for x in selected)==(15 if original is oldPackage else 0)
for outcome,delay in [('before',1),('after',0)]:
 assert j(F/('test-'+outcome+'-focus-run.json'))[0]['code']==delay
assert 'Delayed preset focus displaced' in j(F/'test-before-latest.json')['error']
finalFocus=j(F/'final.json')
proposed=j(F/'proposal.json')
assert proposed['input']==r2['inputGroupDigest'] and finalFocus['input']==M['inputGroupDigest']
assert r2['files'][proposed['source']]==proposed['original']
assert proposed['proposal']==finalFocus['sourceSha']==M['files'][finalFocus['source']]
assert len(finalFocus['R3Checks'])==9 and finalFocus['R3Checks']==j(F/'test-after-latest.json')['checks']==j(E/'contracts/provider-simple-ui.json')['checks']
for q in [proposed,finalFocus]:assert q['requests']==q['errors']==[]
for name,trace in [('R2',proposed),('proposal',proposed),('R3',finalFocus)]:
 scenarios={r['trial']:r for r in trace['cases'] if r['tag']==name}
 assert len(scenarios)==5 and all(q['frames']>0 for q in scenarios.values())
 assert scenarios['default-key']['focus']=='key' and scenarios['default-address']['focus']=='address'
 assert scenarios['early-other']['focus']==('address' if name=='R2' else 'outside')
 for k in ('stable-key','early-key'):
  r=scenarios[k];exception=k=='early-key' and name=='R2'
  assert r['markerInAddress']==exception and r['correctKey']==r['correctAddress']==(not exception)
  assert r['focus']==('address' if exception else 'key')
for file,errs in [('selector-trace.json',4),('selector-final.json',0)]:
 samples=j(F/file)['samples']
 assert len(samples)==8 and sum(r['code'] for r in samples)==errs
 hits=0
 for rec in samples:
  clicks=[t for t in rec['trace'] if t['kind']=='click' and t['target']=='save']
  assert clicks
  if rec['code']:
   assert not clicks[0]['addrOK'] and not clicks[0]['keyOK']
  else:
   assert all(t['addrOK'] and t['keyOK'] for t in clicks)
   assert len(clicks)==(2 if rec['name']=='failover' else 1)
   hits+=len(clicks)
 if not errs:assert hits==12
print('PASS  R2 and locale-only contrast, R3 12 packaged repetitions and 8 traced runs, 12 correct field pairs, 5 focus tests')
# This is a local evidence integrity check, not code signing, publishing, or a provider audit.
for p in sorted(N.rglob('*')):
 if p.is_file() and p.suffix in {'.json','.txt','.md','.html','.csv'}:
  txt=read(p)
  assert not re.search(r'(?i)[a-z]:[\\/]+Users[\\/]+|eg-(?:goal|context)-1229-|(?:\bsk-|ghp_|AKIA)[\w-]{12,}|Bearer\s+[a-z0-9_.-]{12,}|https?://[^"<> \n?]+\?[^"<> \n]+',txt),('review export',p.relative_to(N))
  if p.suffix=='.json':json.loads(txt)
print('PASS  exported text scan. Local unsigned QA only. REL-02, QA-02 and E2E-05 remain blocked.')

