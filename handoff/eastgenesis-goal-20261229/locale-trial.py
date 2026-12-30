"""Trial only. Use a new physical package clone. Build an unsigned test container, never install."""
from pathlib import Path
import hashlib,json,subprocess,sys
base=Path(__file__).resolve().parent
root=Path(sys.argv[1]).resolve()
def read(f):return f.read_text(encoding='utf-8-sig')
def load(f):return json.loads(read(f))
def sha(f):
 with f.open('rb') as fd:return hashlib.file_digest(fd,'sha256').hexdigest()
def save(f,value):
 with f.open('x',encoding='utf8') as out:json.dump(value,out,indent=2,ensure_ascii=False)
assert root!=base.parents[1] and not (root/'dist').exists() and not (root/'node_modules').is_junction()
assert load(root/'inputs.json')==load(base/'current/manifest.json')
assert sha(root/'package.json')==load(root/'inputs.json')['files']['package.json']
config=load(root/'package.json')['build']
assert config['electronLanguages']==['en','zh_CN','zh_TW'] and 'electronLanguages' not in config['win']
config['win']['electronLanguages']=['en-US','en-GB','zh-CN','zh-TW']
save(root/'locale-trial.json',config)
audit=base/'package-audit.cjs'
assert sha(audit)=='c611d0f559db36f1e6b1d5d7406b90cd579ca8ebaa27c77b24f547ad9bff26ef'
code=read(audit)
old="const flags=['--win','nsis','--x64',"
assert code.count(old)==1
with (root/'locale-trial.cjs').open('x',encoding='utf8') as f:
 f.write(code.replace(old,"const flags=['--config','locale-trial.json','--win','nsis','--x64',"))
subprocess.run(['node','locale-trial.cjs'],cwd=root,check=True)
subprocess.run(['node',str(base/'packaged-measure.cjs'),'trial'],cwd=root,check=True)
assert len(list((root/'dist').glob('*Setup*.exe')))==1
output=root/'dist/win-unpacked'
payload=load(Path(sys.argv[2]).resolve()/'static-payload-final/verification.json')
orig=payload['contents']
trial={p.relative_to(output).as_posix():sha(p) for p in output.rglob('*') if p.is_file() and p!=output/'debug.log'}
source={q.stem:sha(q) for q in (root/'runtime-copy/locales').glob('*.pak')}
languages={k:v for k,v in trial.items() if k.startswith('locales/')}
log=output/'debug.log'
logs=read(log).splitlines() if log.is_file() else []
result=dict(scope='Windows x64 NSIS comparison. Full unpacked contents compared with R2 payload. No signing, installation, release or app source changes. Trial is separate from R2.',baseFlags=config['electronLanguages'],trialFlags=config['win']['electronLanguages'],runtimePaks=len(source),kept=languages,baseKept=[k for k in orig if k.startswith('locales/')],same=sum(orig[k]==trial.get(k) for k in orig),different=[k for k in orig if k in trial and trial[k]!=orig[k]],missing=sorted(orig.keys()-trial.keys()),added=sorted(trial.keys()-orig.keys()),originalWarnings=payload['launchLog']['localeWarnings'],trialLogPresent=log.exists(),trialLogLines=len(logs),trialWarnings=sum('locale_file_path.empty()' in l for l in logs),audit=load(root/'package-result.json'),launches=load(root/'trial/report.json'))
save(root/'locale-result.json',result)
print({k:v for k,v in result.items() if k not in ('audit','launches','kept')})
assert not result['baseKept'] and not result['missing'] and not result['trialWarnings']
assert languages=={'locales/'+l+'.pak':source[l] for l in config['win']['electronLanguages']}
assert result['different'] in ([],['EastGenesis.exe']) and result['added']==sorted(languages) and len(orig)==433
assert len(result['launches']['samples'])==12 and all(x['stage']=='complete' and x['code']==0 for x in result['launches']['samples'])
