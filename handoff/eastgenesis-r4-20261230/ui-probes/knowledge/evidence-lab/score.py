"""Score the same predeclared passage/document pairs in both search implementations."""
from pathlib import Path
import json
import hashlib
import sys
import csv

HERE = Path(__file__).resolve().parent
PIN = 'e100b21250284fe1c118f7aabe2e7e2c92bdd37b0fa3fbe3505aec7a02e5d8c0'
ROUTES = ['session','project']


def check(ok, message):
    if not ok:
        raise ValueError(message)


def load(f):
    return json.loads(f.read_text('utf-8-sig'))


def digest(f):
    return hashlib.sha256(f.read_bytes()).hexdigest()


def score(folder):
    cases = HERE/'cases.json'
    check(digest(cases) == PIN, 'fixture changed')
    spec = load(cases)
    a, b = [load(folder/(name+'.json')) for name in ('seed','reopen')]
    check(a.pop('phase') == 'seed' and b.pop('phase') == 'reopen' and a == b, 'restart changed the record')
    check(a['fixture'] == PIN and a['deniedOtherSessions'] == 2 and not a['unexpectedHeaders'], 'identity mismatch')
    check(len(a['records']) == len(spec['questions']) == 24, 'missing questions')
    rows = []
    index = 0
    for q, response in zip(spec['questions'],a['records'],strict=True):
        lib = q['library']
        check((response['id'],response['lib'],response['query']) == (q['id'],lib,q['query']), 'wrong query')
        expected = set(q['expected'])
        foreign = [key for key,value in spec['targets'].items() if value['library'] != lib]
        for route in ROUTES:
            results = response[route]
            packet = response[route+'Packet']
            check(bool(packet) == bool(results) and len(results) <= spec['limit'], 'invalid dispatch')
            if packet:
                index += 1
                data = json.dumps(packet['body'],ensure_ascii=False,separators=(',',':')).encode()
                check(packet['receipt'] == dict(index=index,bytes=len(data),sha256=hashlib.sha256(data).hexdigest(),
                                               route=route), 'receipt mismatch')
                check(packet['body']['id'] == lib, 'wrong library')
                if route == 'project':
                    check(packet['body']['rows'] == results, 'project transport mismatch')
                else:
                    passages = packet['body']['text'].split('【参考资料】\n')[-1].split('\n\n用户问题:')[0]
                    check(passages == '\n'.join('['+str(r['number'])+'] '+r['snippet'] for r in results),
                          'session transport mismatch')
                    check([r['id'] for r in results] ==
                          [x['docId'] for x in response['reply']['citationSources']], 'session citation mismatch')
            matches = []
            for rank, item in enumerate(results, 1):
                check(item['number'] == rank, 'rank mismatch')
                matches.append({key for key in expected if key in item['snippet'] and
                                spec['targets'][key] == dict(library=lib,document=item['id'])})
            observed = set().union(*matches)
            serialized = json.dumps([results,packet],ensure_ascii=False)
            rows.append(dict(id=q['id'],library=lib,route=route,category=q['kind'],query=q['query'],
                         expected=' '.join(sorted(expected)),found=' '.join(sorted(observed)),
                         expectedCount=len(expected),hitCount=len(observed),answerable=int(bool(expected)),
                         top1=int(bool(matches and matches[0])),complete=int(bool(expected) and observed==expected),
                         relevant=sum(map(bool,matches)),citations=len(results),
                         emptyForNoAnswer=int(not expected and not results),
                         staleFirst=int(bool(results) and any(k in results[0]['snippet'] for k in spec['expired'])),
                         staleAny=int(any(k in serialized for k in spec['expired'])),
                         replacedAny=int(any(k in serialized for k in spec['superseded'])),
                         foreignAny=int(any(k in serialized for k in foreign)),
                         receipt=packet['receipt']['sha256'] if packet else ''))
    check(index == a['requestCount'], 'receipt count')
    scores = {}
    for route in ROUTES:
        scoped = [x for x in rows if x['route']==route]
        totals = {k:sum(x[k] for x in scoped) for k in scoped[0] if type(scoped[0][k]) is int}
        scores[route] = dict(**totals,unanswerable=len(scoped)-totals['answerable'],
            requests=sum(bool(x['receipt']) for x in scoped),
            incomplete=[x['id'] for x in scoped if x['answerable'] and not x['complete']],
            extraForNoAnswer=[x['id'] for x in scoped if not x['answerable'] and x['citations']],
            staleCases=[x['id'] for x in scoped if x['staleAny']])
    return rows, dict(fixture=PIN,questions=len(spec['questions']),stableAcrossNodeRestart=True,
                      phases=['seed','reopen'],requestsPerProcess=index,
                      deniedCrossSessionPerProcess=a['deniedOtherSessions'],scores=scores)


if __name__ == '__main__':
    rows, report = score(Path(sys.argv[1]))
    print(json.dumps(report,ensure_ascii=False))
