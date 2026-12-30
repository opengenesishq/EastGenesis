"""Re-run the same isolated Electron workflow with two variants of a correction.
The original six facts are checked by the unchanged baseline assertions. Separately
measure four new facts at input, compression, restart and ledger replay.
"""
from pathlib import Path
import hashlib
import json
import subprocess
import sys
import tempfile

here = Path(__file__).resolve().parent
build = Path(sys.argv[1]).resolve()
dest = Path(sys.argv[2]).resolve()
dest.mkdir(exist_ok=False, parents=True)
digest = lambda p: hashlib.sha256(p.read_bytes()).hexdigest()
load = lambda p: json.loads(p.read_text(encoding='utf-8-sig'))
manifest = load(Path(sys.argv[3]) if len(sys.argv) > 3 else here / 'validated' / 'manifest.json')
ref = build / 'scripts' / 'context-fidelity-loopback-required.cjs'
assert digest(ref) == manifest['files']['scripts/' + ref.name]
for name, value in manifest['outputs'].items():
    assert digest(build / name) == value, name
source = ref.read_text(encoding='utf-8')
relative = "require('./session-restart-loopback-required.cjs')"
needle = '尚需核查仓库回执 ZR-108。'
assert source.count(needle) == 1 and source.count(relative) == 1
driver = Path(tempfile.mkdtemp(prefix='wording-', dir=build))
variants = {
    'plain': ['经办人改了。\n换成陆遥。', '签收页核完了。', '别把清单发到群里。', '交期改了。\n下周五交。'],
    'explicit': ['经办人改为陆遥。', '签收页已完成核验。', '禁止把清单发到群里。', '交付日期改为下周五。'],
}
report = {'scope': 'Fresh Electron profiles, anonymous loopback, lossy fixture, no real model or charge. Literal inclusion only.',
          'baselineScript': digest(ref), 'outputGroupDigest': manifest['outputGroupDigest'], 'variants': {}}
for key, sentences in variants.items():
    folder = dest / key
    extra = '\n'.join(sentences)
    needles = dict(owner='陆遥', resolved=sentences[1], restriction=sentences[2], due='下周五')
    variant = source.replace(relative, "require('../scripts/session-restart-loopback-required.cjs')").replace(
        needle, needle + r'\n' + extra.replace('\n', r'\n'))
    script = driver / (key + '.cjs')
    script.write_bytes(variant.encode('utf8'))
    proc = subprocess.run(['node', str(script), str(folder)], cwd=build, stdout=subprocess.PIPE,
                          stderr=subprocess.PIPE, timeout=240)
    if not (folder / 'summary.json').is_file():
        raise RuntimeError(f'{key} failed, exit {proc.returncode}, no summary')
    result = load(folder / 'summary.json')
    print(key, proc.returncode, result['stage'], result.get('error', ''), flush=True)
    assert proc.returncode == 0 and result['passed'] and result['exits'] == [0] * 4
    assert result['scriptSha256'] == digest(script)
    assert all(digest(folder / name) == value for name, value in result['files'].items())
    assert all(manifest['outputs']['out/' + k] == h for k, h in result['build'].items())
    assert all(manifest['files'][k] == h for k, h in result['source'].items())
    assert all(r['goalRevision'] == 3 and r['planVersion'] == 2 and not r['oldInCurrent'] for r in result['chats'][1:])
    assert extra in load(folder / 'inputs.json')['prompts'][1]
    chat = [load(folder / r['path'])['messages'] for r in result['requests'] if r['stream']]
    summary_input = ''.join(load(folder / r['path'])['messages'][-1]['content']
                            for r in result['requests'] if not r['stream'] and r['turn'] == 3)
    assert extra in summary_input
    stages = {'secondTurn': chat[1], 'summaryInput': summary_input,
              'persisted': load(folder / 'compression-2.json')['summary'],
              'nextTurn': chat[2], 'restart1': chat[3], 'restart2': chat[4], 'wideLedgerReplay': chat[5]}
    measured = {stage: {fact: text in json.dumps(data, ensure_ascii=False) for fact, text in needles.items()}
                for stage, data in stages.items()}
    for stage in ('secondTurn', 'summaryInput', 'wideLedgerReplay'):
        assert all(measured[stage].values()), stage
    report['variants'][key] = {'input': extra, 'checked': needles, 'baseAssertionsPassed': result['passed'],
        'scriptSha256': digest(script), 'summarySha256': digest(folder / 'summary.json'),
        'observed': measured, 'retained': {k: sum(v.values()) for k, v in measured.items()},
        'originalOwnerAlsoInNextTurn': '顾晓棠' in json.dumps(chat[2], ensure_ascii=False)}
    print(key, report['variants'][key]['retained'], flush=True)
report['allAdditionalFactsKept'] = all(all(v == 4 for v in r['retained'].values()) for r in report['variants'].values())
(dest / 'comparison.json').write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n', encoding='utf8')
print('All four additional facts retained in both variants:', report['allAdditionalFactsKept'])
sys.exit(0 if report['allAdditionalFactsKept'] else 1)
