"""Rebuild the bounded, offline test archive from hashes, original logs and observed requests.

Run with -B -S -X utf8 from the project root. No network or external dependencies.
--preview checks the lanes that finished without changing the board or the original records.
Final collection fails on a missing lane, command mismatch, byte change or unrecognized failure.
"""
from pathlib import Path
import argparse,csv,hashlib,io,json,os,re,sys,collections
from matrix import BASE,R3,REPO,TEMP,LANES,COMMANDS,destination,checked,load,digest,verify_files,observer

MATRIX='core full continuity interaction original-gates display safety proof code git context receipts report goal parallel graph meter resources early wait deskapi contracts office officegit team choices gpu'.split()
REQUIRED=R3/'required.csv'
def require(ok, why):
    if not ok: raise ValueError(str(why))
def raw(p):return p.read_text('utf-8-sig')
def rows(p):
    with p.open('r',encoding='utf-8-sig',newline='') as f:return list(csv.DictReader(f))
def group(d):return hashlib.sha256(json.dumps(dict(sorted(d.items())),ensure_ascii=False,separators=(',',':')).encode()).hexdigest()
def json_bytes(d):return (json.dumps(d,ensure_ascii=False,indent=2)+'\n').encode('utf8')
def local(path,rel):
    require(isinstance(rel,str) and rel and not re.search(r'[\\:\x00-\x1f]|(^|/)\.\.?(/|$)',rel),rel)
    p=(path/rel).resolve()
    require(p.is_relative_to(path.resolve()),rel)
    return p
def clean(s):
    for k,v in [(REPO,'<repo>'),(TEMP,'<temp>'),(Path(os.environ['USERPROFILE']),'<profile>')]:
        for t in [str(k).replace('\\','\\\\'),str(k),k.as_posix()]:
            s=re.sub(re.escape(t),lambda _:v,s,flags=re.I)
    s=re.sub(r'(?i)\b[a-z]:[\\/]+Users[\\/]+[^\\/\s"<]+','<profile>',s)
    s=re.sub(r'(?i)\b(https?://[^\s?"<>]+)\?[^\s"<>]+',r'\1?[redacted]',s)
    s=re.sub(r'(?i)\b(bearer\s+)[\w=.-]{9,}',r'\1[redacted]',s)
    s=re.sub(r'\b(?:sk-|ghp_|AKIA|AIza|github_pat_)[_\w-]{12,}',r'[redacted]',s)
    s=re.sub(r'(?i)(["\x27]?(?:api[_-]?key|access[_-]?token|refresh[_-]?token|authorization|password|client_secret|cookie)["\x27]?\s*[:=]\s*["\x27])[^"\x27\r\n]{6,}',r'\1[redacted]',s)
    return s
def objects(text):
    for m in re.finditer(r'^\{',text,re.M):
        try:yield json.JSONDecoder().raw_decode(text[m.start():])[0]
        except json.JSONDecodeError:continue
def expected(job):
    if job in COMMANDS:
        return job,'node '+('--require ./capture-model.cjs ' if job=='long-all' else '')+'scripts/'+COMMANDS[job]
    if job.startswith('approval-'):return job,'node approval-states.cjs '+job.split('-')[1]
    id=re.sub(r'\.[cmt]?js$|\.ts$','',job.replace(':','_'))
    if job.startswith('npm:'):return id,'npm run '+job[4:]
    if job.startswith('tsx:'):return id,'node --import tsx scripts/'+job[4:]
    if job.startswith('proof:'):
        v=job[6:]
        return id,'node scripts/context-fidelity-loopback-required.cjs '+v+' '+v
    params={'desktop-form-matrix-required.mjs':'forms','desktop-control-inventory-required.mjs':'control-inventory.json',
        'composer-outbound-preview-required.mjs':'preview','request-budget-reconciliation-required.mjs':'settlement.json',
        'provider-first-save-restart-loopback-required.cjs':'profile-restart','provider-context-loopback-required.cjs':'all provider-full',
        'plan-budget-press-required.cjs':'press','composer-overflow-required.mjs':'overflow turn-results.json',
        'context-fidelity-loopback-required.cjs':'fidelity'}
    return id,('node scripts/'+job+' '+params.get(job,'')).strip()
class Archive:
    def __init__(self,tag,preview=False,replacements=None,history=False):
        self.tag=checked(tag)
        self.preview=preview
        self.history=history
        self.replacements=dict(replacements or {})
        require(set(self.replacements).issubset(MATRIX),'replacement outside run')
        self.pending=[];self.failed=[];self.lanes=set();self.commands=[];self.copies=[];self.index={}
        self.build=destination(self.tag,'build')
        self.manifest=load(self.build/'manifest.json')
        self.sha=digest(self.build/'manifest.json')
        self.out=TEMP/('eg4-'+self.tag+'-audit') if preview else (BASE/'history'/self.tag if history else BASE)
        self.tallies={}
        for key,signature in [('files','inputGroupDigest'),('outputs','outputGroupDigest'),('support','supportDigest')]:
            data=self.manifest[key]
            require(data and all(isinstance(sha,str) and re.fullmatch('[0-9a-f]{64}',sha) for sha in data.values()),key)
            for file in data:local(self.build,file)
            require(group(data)==self.manifest[signature],'group '+key)
    def put(self,name,b):
        dest=local(self.out,name)
        if not self.preview and dest.exists():
            require(dest.read_bytes()==b,'Refuse replacing different evidence '+name)
        else:
            dest.parent.mkdir(exist_ok=True,parents=True)
            dest.write_bytes(b)
        self.index[name]=digest(dest)
        return self.index[name]
    def record(self,name,obj):
        b=clean(json_bytes(obj).decode()).encode()
        json.loads(b)
        return self.put(name,b)
    def table(self,name,items):
        require(items,'empty '+name)
        f=io.StringIO(newline='')
        w=csv.DictWriter(f,fieldnames=items[0].keys())
        w.writeheader();w.writerows(items)
        return self.put(name,f.getvalue().encode('utf-8-sig'))
    def export(self,src,name):
        b=src.read_bytes()
        if src.suffix.lower()=='.png':
            require(b.startswith(b'\x89PNG\r\n\x1a\n') and b[-8:-4]==b'IEND',name)
        else:
            b=clean(b.decode('utf8')).encode('utf8')
            if src.suffix=='.json':json.loads(b.decode('utf-8-sig'))
        return self.put('evidence/'+name,b)
    def loc(self,lane):return destination(self.replacements.get(lane,self.tag),lane)
    def original_attempts(self):
        # Verify both copies independently. Keep unsuccessful commands and
        # complete first transcripts out of the replacement run's totals.
        if not self.replacements:return
        report=[]
        for lane,replacement in sorted(self.replacements.items()):
            require(checked(replacement)!=self.tag,'identical original and retry')
            original=destination(self.tag,lane)
            repeat=self.loc(lane)
            require(digest(original/'manifest.json')==digest(repeat/'manifest.json')==self.sha,'retry build mismatch')
            require(load(original/'inputs.json')==self.manifest,'initial copy differs')
            verify_files(original,self.manifest)
            require(digest(original/'run.cjs')==digest(R3/'run.cjs'),'initial runner')
            trace=load(original/'results-index.json')
            trace2=load(repeat/'results-index.json')
            require(len(trace)==len(trace2)==len(LANES[lane]),'partial retry')
            failed=[]
            folder='initial/'+lane+'/'
            for job,a,b in zip(LANES[lane],trace,trace2):
                require(expected(job)==(a['id'],a['command'])==(b['id'],b['command']),'changed retry command')
                require(b['code']==0 and not b['signal'],'unsuccessful retry')
                log=original/'logs'/(a['id']+'.txt')
                require(digest(log)==a['rawLogDigest'],'initial log drift')
                self.export(log,folder+log.name)
                if a['code']!=0 or a['signal']:failed.append(job)
            require(failed and load(original/'checked.json')==dict(input=self.sha,trace=digest(original/'results-index.json'),
                    jobs=len(trace),nonzero=failed),'no failed attempt to replace')
            self.export(original/'results-index.json',folder+'index.json')
            self.export(original/'checked.json',folder+'checked.json')
            report.append(dict(lane=lane,original=original.name,retry=repeat.name,failed=failed,
                         commands=len(trace),before=digest(original/'results-index.json'),after=digest(repeat/'results-index.json')))
        self.record('verified/retries.json',dict(manifest=self.sha,lanes=report))
        self.tallies['replays']=len(report)
    def log(self,lane,id):return raw(self.loc(lane)/'logs'/(id+'.txt'))
    def collect(self,lane):
        base=self.loc(lane)
        build=lane=='build'
        if not build and not(base/'checked.json').is_file():
            self.pending.append(lane);return
        manifest=self.manifest
        require(digest(base/'manifest.json')==self.sha,lane+' manifest')
        before=load(base/'inputs.json')
        require(before['files']==manifest['files'] and before['support']==manifest['support'],lane+' source')
        require((before['outputs']=={} and before['outputGroupDigest']==group({})) if build else before==manifest,lane+' outputs')
        verify_files(base,manifest)
        require(digest(base/'run.cjs')==digest(R3/'run.cjs'),lane+' runner')
        if build:
            trace=load(base/'stage-run.json')
            names=['npm:build','npm:typecheck']
        else:
            trace=load(base/'results-index.json')
            names=LANES[lane]
            bad=[name for name,x in zip(names,trace) if x['code']!=0]
            require(load(base/'checked.json')==dict(input=self.sha,trace=digest(base/'results-index.json'),jobs=len(names),nonzero=bad),lane+' check')
            self.export(base/'checked.json','matrix/'+lane+'/checked.json')
        require(len(trace)==len(names),lane+' command count')
        traceFile=base/('stage-run.json' if build else 'results-index.json')
        self.export(traceFile,'matrix/'+lane+'/index.json')
        self.copies.append({'隔离副本':base.name,'套件':lane,'构建来源':'独立构建' if build else '同一清单逐件校验',
            '输入数':len(manifest['files']),'输入摘要':manifest['inputGroupDigest'],'构建文件数':len(manifest['outputs']),
            '构建摘要':manifest['outputGroupDigest'],'辅助资料摘要':manifest['supportDigest'],'命令索引摘要':digest(traceFile)})
        errors=[]
        for pos,(job,x) in enumerate(zip(names,trace)):
            expected_id,cmd=expected(job)
            require(x['id']==expected_id and x['command']==cmd,(lane,pos,'unexpected command',x['id'],x['command'],cmd))
            log=base/'logs'/(x['id']+'.txt')
            if not build:
                require(x['rawLogDigest']==digest(log),(lane,pos,'changed log'))
                if job not in COMMANDS and not job.startswith('approval-'):
                    original=load(base/('job-'+str(pos)+'-run.json'))
                    require(original==[{k:v for k,v in x.items() if k!='rawLogDigest'}],lane+' launcher')
            if job.startswith('approval-'):require(x['probeSha256']==digest(base/'approval-states.cjs')==digest(R3/'approval-states.cjs'),'approval script')
            if job=='long-all':
                require(x['probeSha256']==digest(base/'capture-model.cjs')==digest(observer(manifest)),'GPU observer')
                require(digest(base/'a02/cases.json')==digest(BASE/'context-review/a02/cases.json'),'cases')
            require(isinstance(x['ms'],int) and x['ms']>=0,lane+' time')
            scope={'office':'无 Git 历史时检查前置条件','officegit':'临时本机 Git 提交，无远端','gpu':'本机模型，合成任务','graph':'离线浏览器组件','early':'审批故障注入','wait':'审批故障注入'}.get(lane,'本机隔离')
            if x['code']!=0 or x['signal']:
                if lane=='office' and x['code']==1 and 'not a git repository' in raw(log):
                    scope='原入口失败，当前源码目录无 Git 历史'
                else:errors.append(job)
            out='logs/'+lane+'/'+log.name
            sha=self.export(log,out)
            self.commands.append({'套件':lane,'命令':cmd,'退出码':x['code'],'耗时毫秒':x['ms'],'范围':scope,
                '日志':'evidence/'+out,'归档日志 SHA-256':sha,'原始日志 SHA-256':digest(log)})
        if errors:self.failed.append((lane,errors))
        else:self.lanes.add(lane)
    def base(self):
        self.collect('build')
        self.put('verified/manifest.json',(self.build/'manifest.json').read_bytes())
        prev=load(R3/'verified/manifest.json')['files'];m=self.manifest['files']
        changes=[{'路径':k,'变更':'新增' if k not in prev else '移除' if k not in m else '修改','R3 SHA-256':prev.get(k,''),'候选 SHA-256':m.get(k,'')} for k in sorted(m.keys()|prev.keys()) if prev.get(k)!=m.get(k)]
        self.table('changes.csv',changes)
        self.tallies['changes']=dict(collections.Counter(x['变更'] for x in changes))
        for lane in MATRIX:self.collect(lane)
        self.original_attempts()
        self.table('copies.csv',self.copies)
        self.table('commands.csv',self.commands)
        refs=rows(REQUIRED)
        require(len(refs)==len(set(x['命令'] for x in refs))==16,'required baseline')
        matched=[]
        for r in refs:
            found=[v for v in self.commands if v['套件']==r['套件'] and v['命令']==r['命令'] and v['退出码']==0]
            if not self.preview:require(len(found)==1,'missing original '+r['命令'])
            if found:matched.append(dict(组别=r['组别'],**found[0]))
        self.table('required.csv',matched)
        self.tallies.update(required=len(matched),matched=len(self.copies),commands=len(self.commands),
            exitZero=sum(x['退出码']==0 for x in self.commands))
    def check(self):
        self.base()
        report=dict(candidate=self.tag,preview=self.preview,manifestSha256=self.sha,source=self.manifest['inputGroupDigest'],
            output=self.manifest['outputGroupDigest'],tallies=self.tallies,pending=self.pending,unexpected=self.failed)
        print(json.dumps(report,ensure_ascii=False),flush=True)
        if not self.preview:require(not self.pending and (not self.failed or self.history),'incomplete')
        if not self.preview and not self.history:
            paths={p.relative_to(REPO).as_posix() for sub in ['src','scripts','resources'] for p in (REPO/sub).rglob('*') if p.is_file()}
            paths.update({'package.json','package-lock.json','tsconfig.node.json','tsconfig.web.json','electron.vite.config.ts'})
            require(paths==set(self.manifest['files']) and all(digest(REPO/path)==h for path,h in self.manifest['files'].items()),'current source drift')
        self.enrich()
        if not self.preview and not self.history:require(not self.failed,'independent audit failed')
        self.record('verified/run.json',report)
        self.record('verified/index.json',dict(sorted(self.index.items())))
    def enrich(self):
        from observations import observations
        observations(self)
        print(json.dumps(self.tallies,ensure_ascii=False))

if __name__=='__main__':
    ap=argparse.ArgumentParser()
    ap.add_argument('tag')
    ap.add_argument('--preview',action='store_true')
    ap.add_argument('--history',action='store_true',help='Retain the entire previous attempt with its original failures')
    ap.add_argument('--replacement',action='append',default=[],help='lane=tag for a fully rerun lane of this same build')
    args=ap.parse_args()
    pairs=[item.split('=',1) for item in args.replacement]
    require(len(dict(pairs))==len(pairs),'duplicate replacement')
    Archive(args.tag,args.preview,pairs,args.history).check()
