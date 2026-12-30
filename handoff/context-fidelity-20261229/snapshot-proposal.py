"""Record a single-file candidate without editing the product workspace."""
import difflib
import hashlib
import json
import sys
from pathlib import Path

here = Path(__file__).resolve().parent
workspace = here.parents[1]
candidate = Path(sys.argv[1]).resolve()
out = Path(sys.argv[2]).resolve()
assert workspace != candidate
sha = lambda f: hashlib.sha256(f.read_bytes()).hexdigest()
load = lambda f: json.loads(f.read_text(encoding='utf-8-sig'))
path = 'src/main/agent/context-source-quotes.ts'
baseline = load(here / 'validated/manifest.json')
assert baseline['complete'] and baseline['commandCount'] == 16
assert all(sha(workspace / f) == h for f, h in baseline['files'].items())
inputs = {f: sha(candidate / f) for f in baseline['files']}
changed = [f for f in inputs if inputs[f] != baseline['files'][f]]
assert changed == [path], changed
for root in ['src', 'scripts', 'resources']:
    assert all(f.relative_to(candidate).as_posix() in inputs for f in (candidate/root).rglob('*') if f.is_file())
assert all(sha(candidate / f) == h for f, h in baseline['examples'].items())
jobs = load(candidate / 'ready-run.json')
assert [r['code'] for r in jobs] == [0,0]
artifacts = dict(sorted((f.relative_to(candidate).as_posix(),sha(f)) for f in (candidate / 'out').rglob('*') if f.is_file()))
assert 'out/main/index.js' in artifacts and 'out/main/desktop.js' in artifacts and 'out/preload/index.js' in artifacts
assert artifacts != baseline['outputs']
out.mkdir(parents=True,exist_ok=False)
text = lambda f: f.read_text(encoding='utf-8').splitlines(keepends=True)
patch = ''.join(difflib.unified_diff(text(workspace / path), text(candidate / path), 'a/'+path, 'b/'+path))
(out / 'context-source-quotes.patch').write_bytes(patch.encode('utf-8'))
group = lambda fields: hashlib.sha256(json.dumps(fields,ensure_ascii=False,separators=(',',':')).encode()).hexdigest()
report = dict(scope='Separate test build. One proposed file. No workspace source or installed client changed.',
              source=path, baselineSha=baseline['files'][path], proposedSha=inputs[path], changed=changed,
              commands=jobs, fileGroupDigest=group(inputs),outputGroupDigest=group(artifacts), files=inputs,outputs=artifacts,
              changedOutputs=sorted(k for k in set(artifacts) | set(baseline['outputs']) if artifacts.get(k)!=baseline['outputs'].get(k)))
(out/'manifest.json').write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n',encoding='utf8')
print('Compared',len(inputs),'inputs;',len(artifacts),'built files;',len(report['changedOutputs']),'different outputs.')
