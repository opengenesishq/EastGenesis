"""Check the exported text records locally without printing any matched value."""
import argparse,hashlib,json,re
from pathlib import Path
from collections import Counter

ROOT = Path(__file__).resolve().parent
TEXT = {'.md','.json','.jsonl','.log','.txt','.csv','.html','.sha256','.tsv'}
PATTERNS = {
  'local-path': r'(?i)(?:\b[a-z]:[\\/]+(?:users|project|temp|program files|windows)[\\/]|/(?:users|home)/[^/]+/)',
  'mailbox': r'(?i)\b[\w.%-]+@[\w.-]+\.[a-z]{2,}\b',
  'credential': r'(?i)\b(?:sk-|bearer\s+|api[-_]?key\s*[=:]\s*|ghp_|gho_|github_pat_|xox[baprs]-)[A-Za-z0-9_/+=.-]{8,}',
  'private-key': r'-----BEGIN (?:[A-Z ]+ )?PRIVATE KEY-----',
  'signed-url': r'(?i)https?://[^\s"<>]+[?&](?:key|credential|ticket|token|sig|signature|x-amz-signature)=',
  'unmasked-field':r'''(?i)["'](?:password|access[_-]?token|refresh[_-]?token|api[_-]?key|authorization|client[_-]?secret|secret|cookie)["']\s*:\s*["'](?!\[(?:redacted|masked)\])[^"'\s]{6,}["']'''
}
PROBES = {key:re.compile(exp) for key,exp in PATTERNS.items()}
TRAY_RESOURCE = '"resources/trayTemplate@2x.png": "4831051b7f5f9779a33363117895f5ea2dbcb88f17fa80bcbbcb825d44b98c72"'

def is_tray_entry(name, text, match):
    # Restrict the exemption to the exact path, bytes and JSON mapping.
    if match[0] != 'trayTemplate@2x.png' or not re.fullmatch(
            r'(?:(?:history/r4\d{2,}/)?verified/manifest|packaging/r4\d{2,}-all/verification)\.json', name):
        return False
    line = text[text.rfind('\n',0,match.start())+1:].partition('\n')[0].strip()
    return line in (TRAY_RESOURCE, TRAY_RESOURCE + ',')

def audit(paths):
    paths=sorted(set(p.resolve() for p in paths))
    matched=Counter()
    exceptions=Counter()
    findings=[]
    entries={}
    ignored=Counter()
    for f in paths:
        name=f.relative_to(ROOT).as_posix()
        if not f.is_file():raise ValueError('missing file '+name)
        if f.suffix.lower() not in TEXT:
            ignored[f.suffix.lower()]+=1
            continue
        b=f.read_bytes()
        t=b.decode('utf-8-sig')
        entries[name]=hashlib.sha256(b).hexdigest()
        for key,rule in PROBES.items():
            for m in rule.finditer(t):
                if key=='mailbox' and is_tray_entry(name,t,m):
                    exceptions['scaled-image-resource']+=1
                    continue
                matched[key]+=1
                findings.append({'file':name,'line':t.count('\n',0,m.start())+1,'category':key})
    if not entries:raise ValueError('empty export')
    return {'scope':'Local pattern scan of UTF-8 text only. Excludes binary payloads, OCR and image metadata.',
            'files':len(entries),'bytes':sum((ROOT/f).stat().st_size for f in entries),
            'indexDigest':hashlib.sha256(json.dumps(entries,ensure_ascii=False,sort_keys=True,separators=(',',':')).encode()).hexdigest(),
            'categories':list(PATTERNS),'excludedFormats':dict(ignored),'exceptions':dict(exceptions),
            'hits':dict(matched),'findings':findings,'passed':not findings}

if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('names',nargs='+')
    opt=parser.parse_args()
    files=[]
    for item in opt.names:
        p=(ROOT/item).resolve()
        if not p.is_relative_to(ROOT):raise ValueError('outside of report directory')
        files.extend([p] if p.is_file() else (x for x in p.rglob('*') if x.is_file()))
    result=audit(files)
    print(json.dumps({**result,'findings':result['findings'][:10]},ensure_ascii=False))
    if not result['passed']:raise SystemExit(1)
