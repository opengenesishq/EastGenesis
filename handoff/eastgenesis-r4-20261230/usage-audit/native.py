"""Read-only accounting check for an unpriced native, complete model turn.
This does not run inference or score the challenge. Output omits prompts, files
from the private profile, absolute paths, model details and request identifiers.
"""
import argparse
import datetime as dt
import os
from pathlib import Path
import re
import sqlite3
import sys
from contextlib import closing

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
import matrix as m
if not __debug__:
    raise SystemExit("Assertions are required for the audit")

def check(tag, sample):
    import json
    if not sample.startswith('live-'):
        raise ValueError("Expected a local challenge sample")
    case = HERE.parent / 'challenge' / m.checked(sample) / 'results.json'
    origin = m.destination(tag, 'build')
    manifest = m.load(origin / 'manifest.json')
    row = m.load(case)
    assert row['mode'] == 'live' and row['nativeInference'] and row['safeTraffic']
    assert row['exits'] == [0] and not row['rejected']
    assert row['turn']['status'] == 'idle' and not row['turn']['error']
    assert all(j['code'] == 0 for j in m.load(origin / 'stage-run.json'))
    fp = row['fingerprint']
    assert len(fp) >= 6 and {'out/main/index.js','out/main/desktop.js'} <= set(fp)
    for path, sha in fp.items():
        assert sha == manifest['files'].get(path, manifest['outputs'].get(path))
        assert sha == m.digest(origin / path)
    posts = row['posts']
    assert posts and all(p['n'] == n and p['status'] == 200 for n,p in enumerate(posts))
    start, finish = (dt.datetime.fromisoformat(row[k].replace('Z','+00:00')).timestamp()
                     for k in ('startedAt','finishedAt'))
    assert start < finish
    if os.name != 'nt':
        raise RuntimeError("This check matches Windows fixture creation times")
    def fixture(prefix):
        # Exactly one fixture of each kind must have started in the time window.
        matches = [d for d in m.TEMP.glob(prefix + '*')
                   if re.fullmatch(prefix + r'[A-Za-z0-9]{6}', d.name)
                   and d.resolve().parent == m.TEMP and d.is_dir()
                   and start - .005 <= d.stat().st_ctime <= finish]
        if len(matches) != 1:
            raise RuntimeError("No unambiguous match for isolated fixture")
        return matches[0]
    profile = fixture('eg-blind-') / 'CAOGEN_USER_DATA_DIR'
    data = profile / 'task-snapshots.db'
    log = fixture('eg-challenge-private-') / 'inference.log'
    transcript, = (profile / 'transcripts').glob('*.jsonl')
    budget = profile / 'request-budget-reservations.json'
    files = {'inference': log, 'challenge': case, 'attempts': data, 'transcript': transcript, 'budget': budget}
    assert all(path.resolve() == path for path in files.values())
    digest = {name:m.digest(path) for name,path in files.items()}
    assert not Path(str(data) + '-wal').exists()
    with closing(sqlite3.connect(data.as_uri()+'?mode=ro&immutable=1',uri=True)) as db:
        db.row_factory = sqlite3.Row
        attempts = db.execute("""select id, started_at, completed_at, status, input_tokens, output_tokens,
                                     cache_read_tokens, cache_write_tokens, cost_usd
                                 from model_attempts order by started_at, ordinal""").fetchall()
    turns = [json.loads(line)['event'] for line in transcript.read_text('utf8').splitlines()]
    turn, = [t for t in turns if t['kind'] == 'turn-result']
    assert not turn['isError']
    reservations = m.load(budget)['reservations']
    counters = re.findall(r'(prompt )?eval time\s*=\s*\d+(?:\.\d+)? ms\s*/\s*(\d+) (?:tokens|runs)',
                          log.read_text('utf8',errors='replace'))
    assert len(attempts) == len(posts) == len(reservations) == len(counters) // 2
    assert len(counters) == 2 * len(posts)
    rows = []
    for i, (p, a) in enumerate(zip(posts, attempts)):
        assert start * 1000 <= a['started_at'] <= a['completed_at'] <= finish * 1000
        assert abs((a['completed_at'] - a['started_at']) - p['ms']) < 1000
        assert a['status'] == 'succeeded' and a['cost_usd'] is None
        assert a['cache_write_tokens'] in (None, 0)
        pre, out = counters[2*i:2*i+2]
        assert pre[0] == 'prompt ' and not out[0]
        cache = a['cache_read_tokens'] or 0
        assert a['input_tokens'] == int(pre[1]) + cache and a['output_tokens'] == int(out[1])
        hold, = [r for r in reservations if r['id'] == 'model:' + a['id']]
        assert hold['status'] == 'unknown' and hold['kind'] == 'model'
        assert all(hold.get(k) is None for k in ['estimatedUsd','actualUsd','observedUsd'])
        rows.append({'input': a['input_tokens'], 'evaluatedPrompt': int(pre[1]), 'cacheRead': cache,
                     'output': int(out[1]), 'budget': 'unknown'})
    totals = {k:sum(item[k] for item in rows) for k in ['input','evaluatedPrompt','cacheRead','output']}
    assert turn['usage'] == {'input':totals['evaluatedPrompt'],'cacheRead':totals['cacheRead'],
                              'output':totals['output'],'cacheCreation':0}
    assert digest == {name:m.digest(path) for name,path in files.items()}
    output = {
        'origin':tag, 'evidence':'../challenge/' + sample + '/results.json',
        'manifestSha256':m.digest(origin / 'manifest.json'),
        'sourceSha256':digest, 'matchingBuildFiles':len(fp), 'readOnly':True,
        'matchedBy':'unique isolated fixture pair, time window, request count, per-request duration and counters',
        'nativeInference':True, 'scope':'successful model requests and token counts only',
        'challengePassed':row['score']['passed'], 'modelSolved':row['score']['modelSolved'],
        'liveEndToEnd':row['score']['liveEndToEnd'], 'challengeStage':row['stage'],
        'turnResult':turn['usage'], 'attempts':rows, 'totals':totals, 'unknownCount':len(reservations),
        'billingVerified':False, 'outputLimitExercised':False, 'accountingMatched':True
    }
    m.save(HERE / (sample + '.json'),output)
    print(tag,sample,'matched',len(posts),'attempts',totals,'challengePassed',row['score']['passed'])

if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    ap.add_argument('tag')
    ap.add_argument('sample')
    args = ap.parse_args()
    check(args.tag, args.sample)
