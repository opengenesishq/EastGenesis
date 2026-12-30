"""Cross-check archived results against source, UI reports and original acceptance text.
The delivery check succeeds only if the additional PACK-02 failure is reported.
"""
from pathlib import Path
from collections import Counter
from urllib.parse import unquote
from datetime import datetime
import csv
import hashlib
import json
import re
from html.parser import HTMLParser

base=Path(__file__).resolve().parent
repo=base.parents[1]
task=repo/'docs/EastGenesis-上下文压缩与目标修订复验及下一步任务书-20261229.md'
target=base/'validated/delivery.json'
def digest(f):return hashlib.sha256(f.read_bytes()).hexdigest()
def read(name):return json.loads((base/name).read_text(encoding='utf-8-sig'))
def rows(name):
    with (base/name).open(encoding='utf-8-sig',newline='') as f:return list(csv.DictReader(f))
def refs(f,link):
    parts=link.split('#',1)
    p=(f.parent/unquote(parts[0])).resolve() if parts[0] else f.resolve()
    assert p.is_relative_to(repo), link
    if p!=target:assert p.is_file(), (f, link)
    if len(parts)>1 and p.suffix=='.html':
        assert 'id="'+parts[1]+'"' in p.read_text(encoding='utf-8'),link
class Links(HTMLParser):
    def __init__(self):
        super().__init__()
        self.links=[]
    def handle_starttag(self,tag,attrs):
        if tag=='a':self.links.append(dict(attrs)['href'])

manifest=read('validated/manifest.json')
assert manifest['complete'] and len(manifest['groups'])==6
assert all(g['finished']==g['expected'] and g['inputsMatch'] and g['examplesMatch'] and g['artifactsMatch'] for g in manifest['groups'].values())
assert len(manifest['outputs'])==178 and len(manifest['files'])==2079 and len(manifest['examples'])==6
assert all(digest(repo/name)==h for name,h in {**manifest['files'],**manifest['examples']}.items())
for folder in ['src','resources','scripts']:
    assert all(p.relative_to(repo).as_posix() in manifest['files'] for p in (repo/folder).rglob('*') if p.is_file())
commands=rows('validated/commands.csv')
assert len(commands)==16 and all(r['退出码']=='0' for r in commands)
delta=rows('validated/changes.csv')
assert len(delta)==46 and sum(r['文件'].startswith('src/') for r in delta)==33
assert all(r['候选 SHA-256']==manifest['files'][r['文件']] for r in delta)
release=read('validated/release-workflow.json')
assert release['status']=='passed' and release['releaseClaim']==False and len(release['checks'])==348
assert len(read('validated/electron.json')['requestOutput']['checks'])==27
assert sum(s.startswith('PASS ') for s in (base/'validated/provider-context-loopback-required.txt').read_text(encoding='utf8').splitlines())==25
assert read('goal-caps/deadline.json')['passed']==19
assert read('goal-caps/reconciliation.json')['passed']==41
assert read('goal-caps/reconciliation.json')['networkAttempts']==0
assert all(manifest['files'][f]==v.lower() for f,v in read('goal-caps/source-hashes.json')['sha256'].items())
assert all(manifest['files'][r['path']]==r['after'] for r in read('oversize/source-hashes.json'))
assert all(manifest['files'][r['file']]==r['verified'] for r in read('plan/manifest.json')['inputs'])
assert all(digest(base/'plan'/r['file'])==r['digest'] for r in read('plan/manifest.json')['evidence'])
assert all(digest(base/'attachments'/k)==r['sha256'] for k,r in read('attachments/manifest.json')['evidence'].items())
assert all(manifest['files'][k]==h for k,h in read('attachments/manifest.json')['scripts'].items())
for name,n in [('main',136),('renderer',26)]:
    info=read('attachments/'+name+'/results.json')
    assert info['passed'] and not info['network'] and len(info['checks'])==n
assert len(read('attachments/main/results.json')['attachmentCases'])==6
press=read('validated/press.json')
assert len(press['presses'])==31 and len(press['keyboard'])==14 and not press['problems'] and press['heldEnter']==[['approve',1]]
assert all(p['correct'] for p in press['presses']+press['keyboard'])
assert sum(p['change'] in ('ready','fail','disputed') for p in press['presses'])==18
overflow=read('validated/overflow.json')
assert overflow['passed'] and not overflow['requests'] and not overflow['errors'] and len(overflow['checks'])==110
assert len(overflow['layout'])==28 and len(overflow['engineReplay'])==13
assert sum(e['restored'] and e['files']==2 for e in overflow['engineReplay'])==10
assert sum(e['name'].endswith('-remote') and not e['restored'] for e in overflow['engineReplay'])==3
assert all(e['queues']==0 for e in overflow['engineReplay'])
assert overflow['eventFileSha256']==digest(base/'overflow-engine/turn-results.json')
for path in ['loopback/after/summary.json','validated/fidelity.json']:
    a=read(path)
    assert a['passed'] and a['exits']==[0]*4 and len(a['requests'])==10
    assert all(manifest['outputs']['out/'+k]==h for k,h in a['build'].items())
    assert all(manifest['files'][k]==h for k,h in a['source'].items())
    assert [sum(e['comparisons'].values()) for e in a['persisted']]==[5,6,6,6]
    assert all(t['goalRevision']==3 and t['planVersion']==2 and not t['oldInCurrent'] for t in a['chats'][1:])
    assert len(a['stale'])==3 and all(not any([s['accepted'],s['newMessages'],s['newRequests']]) for s in a['stale'].values())
old=read('loopback/before/summary.json')
assert not old['passed'] and [sum(e['comparisons'].values()) for e in old['persisted']]==[0]*4
for label in ['before','after']:
    path='loopback/'+label+'/'
    assert all(digest(base/path/k)==v for k,v in read(path+'summary.json')['files'].items())

proposal=read('proposal/manifest.json')
assert [k for k,h in manifest['files'].items() if proposal['files'][k]!=h]==['src/main/agent/context-source-quotes.ts']
assert proposal['changedOutputs']==['out/main/desktop.js']
assert len(read('proposal/commands.json')['commands'])==7 and all(r['code']==0 for r in read('proposal/commands.json')['commands'])
for folder,expected,record in [('wording/',False,manifest),('proposal/wording/',True,proposal)]:
    report=read(folder+'comparison.json')
    assert report['allAdditionalFactsKept']==expected and report['outputGroupDigest']==record['outputGroupDigest']
    for name,entry in report['variants'].items():
        case=folder+name+'/'
        orig=read(case+'summary.json')
        assert digest(base/case/'summary.json')==entry['summarySha256'] and orig['passed'] and orig['exits']==[0]*4
        assert all(digest(base/case/k)==h for k,h in orig['files'].items())
        assert all(record['outputs']['out/'+k]==h for k,h in orig['build'].items())
        assert all(record['files'][k]==h for k,h in orig['source'].items())
        score=4 if name=='explicit' or expected else 0
        assert list(entry['retained'].values())==[4,4,score,score,score,score,4]
        assert entry['originalOwnerAlsoInNextTurn']
selection=read('proposal/selection.json')
assert selection['currentSha']==proposal['baselineSha'] and selection['trialSha']==proposal['proposedSha']
assert len(selection['checks'])==20 and all(item['ok'] for item in selection['checks'])
assert len(selection['results'])==16 and len(selection['extra'])==4
assert [sum(r[v] for r in selection['results']) for v in ('current','trial')]==[2,11]
assert [sum(r[v] for r in selection['extra']) for v in ('current','trial')]==[0,4]

current=rows('current.csv')
previous=rows('../home-local-20261229/current.csv')
assert len(current)==len(previous)==len({r['编号'] for r in current})==43
for r,original in zip(current,previous):
    assert all(r[k]==original[k] for k in ('编号','目标','原验收条件','当前状态','优先级','分组','建议负责方向'))
    refs(base/'current.csv',r['证据'])
counts=Counter(row['当前状态'] for row in current)
assert counts=={'专项通过':15,'部分验证':16,'发布阻断':3,'待实测':1,'后续':4,'待定':4}
updated=[r['编号'] for r in current if not r['本轮证据'].startswith('沿用')]
assert len(updated)==17 and '新增反例未通过' in next(r for r in current if r['编号']=='PACK-02')['本轮证据']
assert len(rows('control-files.csv'))==127 and len(rows('control-sites.csv'))==697
assert not read('validated/inventory.json')['errors']
for f in rows('control-files.csv'):assert f['文件'] in manifest['files']
board=read('board-check.json')
assert board['rows']==43 and board['updated']==updated and board['jump'] and board['darkMobile']
assert board['downloadMatches'] and board['downloadBytes']==(base/'current.csv').stat().st_size
assert len(board['sizes'])==9 and board['filters']=={'全部':43,**counts}
assert not any(board[k] for k in ['errors','external','sourcesMissing','missing'])
ui={}
for label,n in [('review',294),('comparison',196)]:
    test=read(label+'-check.json')
    assert test['keyboard'] and test['checks']==n and not test['errors'] and not test['external']
    for link in test['links']:refs(base/(label+'.html'),link)
    ui[label]=dict(checks=n,uniqueLinks=len(test['links']))
assert len(read('review-check.json')['images'])==13 and read('review-check.json')['positions']==14
documents=[task,*sorted(base.rglob('*.md'))]
doclinks=0
for f in documents:
    for link in re.findall(r'\[[^\]]*\]\(([^)\s]+)\)',f.read_text(encoding='utf-8')):
        refs(f,link)
        doclinks+=1
for f in base.glob('*.html'):
    parser=Links()
    parser.feed(f.read_text(encoding='utf8'))
    for link in parser.links:refs(f,link)
    if f.stem=='board':assert len(parser.links)==board['links']
sensitive=re.compile(r'(?i)\b(?:sk-|ghp_|github_pat_)[a-z0-9_\-]{15,}|\bBearer [a-z0-9_\-]{25,}|[a-z]:[\\/]+users[\\/]+[^\\/<\s"]+|https?://[^/\s]+[/?][^\s"]*(?:token|signature|password|api_key)=')
for f in [task,*base.rglob('*')]:
    if f.is_file() and f.suffix.lower() in ['.txt','.html','.md','.json','.csv','.patch']:
        assert not sensitive.search(f.read_text(encoding='utf-8-sig')), f.name
artifacts=[task,*sorted(f for f in base.rglob('*') if f.is_file() and f!=target)]
report=dict(verifiedAt=datetime.now().astimezone().isoformat(timespec='seconds'),deliveryConsistent=True,releaseApproved=False,
            scope='Source builds and local synthetic tests only. No trial change merged into product.',
            baselineCommandsPassed=len(commands),additionalCorrectionTestPassed=False,remainingReleaseBlocks=['REL-02','QA-02','E2E-05'],
            inputs=len(manifest['files']),outputs=len(manifest['outputs']),candidateGroups=6,
            items=43,updated=updated,carriedForward=26,statuses=counts,originalCriteriaMatch=True,
            boardLinks=board['links'],boardWidths=len(board['sizes']),documentCount=len(documents),markdownLinks=doclinks,
            offlineViews=ui,contentScan='No matched credential, access URL or personal profile path patterns in text reports.',
            fileCount=len(artifacts),sha256={f.relative_to(repo).as_posix():digest(f) for f in artifacts})
target.write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
print('Verified',len(artifacts),'files,',len(current),'items,',len(updated),'updated,',doclinks,'Markdown links. Additional PACK-02 test remains FAILED.')
