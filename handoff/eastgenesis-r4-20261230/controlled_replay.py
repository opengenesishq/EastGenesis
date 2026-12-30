"""Repeat only a failed lane on new copies. The test commands and timeouts are unchanged.
The original command transcripts remain separate. Only this test launcher samples CPU.
"""
import argparse, ctypes, sys, time, datetime, concurrent.futures, collections
from ctypes.wintypes import FILETIME
from matrix import BASE, LANES, checked, destination, load, save, digest, execute
from collect import MATRIX, require
def ticks():
    idle,kernel,user=FILETIME(),FILETIME(),FILETIME()
    if not ctypes.windll.kernel32.GetSystemTimes(ctypes.byref(idle),ctypes.byref(kernel),ctypes.byref(user)):
        raise ctypes.WinError()
    stamp=lambda f:(f.dwHighDateTime<<32)+f.dwLowDateTime
    return stamp(idle),stamp(kernel)+stamp(user)
def measure(previous):
    current=ticks()
    used=round(100*(1-(current[0]-previous[0])/(current[1]-previous[1])),1)
    return current,used
def utc():return datetime.datetime.now(datetime.timezone.utc).isoformat(timespec='seconds')
def main():
    a=argparse.ArgumentParser()
    a.add_argument('origin',type=checked)
    a.add_argument('retry',type=checked)
    a.add_argument('lanes',nargs='+',choices=[x for x in MATRIX if x not in ('office','gpu')])
    a.add_argument('--workers',type=int,choices=[1,2,3],default=2)
    a.add_argument('--threshold',type=int,default=78)
    p=a.parse_args()
    require(len(set(p.lanes))==len(p.lanes) and p.origin!=p.retry,'duplicate replay')
    require(all(not destination(p.retry,l).exists() for l in p.lanes),'destination exists')
    identity=digest(destination(p.origin,'build')/'manifest.json')
    trace=BASE/'replays'/p.origin/(p.retry+'.json')
    trace.parent.mkdir(exist_ok=True,parents=True)
    if trace.exists():raise FileExistsError(trace)
    todo=list(p.lanes)
    running={}
    recent=collections.deque(maxlen=3)
    report=dict(origin=p.origin,replay=p.retry,manifestSha256=identity,started=utc(),
                gating='3 consecutive four-second CPU samples; at most one additional lane per 3 samples',
                threshold=p.threshold,capacity=p.workers,samples=[],runs={})
    print('sampling',p.origin,p.retry,p.lanes,flush=True)
    save(trace,report)
    previous=ticks()
    with concurrent.futures.ThreadPoolExecutor(max_workers=p.workers) as pool:
        while todo or running:
            time.sleep(4)
            previous,cpu=measure(previous)
            recent.append(cpu)
            outstanding=[l for l in MATRIX if not (destination(p.origin,l)/'checked.json').exists()]
            report['samples'].append([utc(),cpu,len(outstanding),len(running)])
            for f in list(running):
                if f.done():
                    lane=running.pop(f)
                    report['runs'][lane].update(finished=utc(),failed=f.result())
                    print('complete',lane,report['runs'][lane]['failed'],flush=True)
            for lane in todo.copy():
                if lane not in outstanding:
                    item=load(destination(p.origin,lane)/'checked.json')
                    require(item['input']==identity,'first receipt')
                    if not item['nonzero']:
                        report['runs'][lane]=dict(skipped='first run passed')
                        todo.remove(lane)
                        continue
                    if len(running)>=p.workers or len(recent)<3 or max(recent)>p.threshold:
                        continue
                    print('replaying',lane,'CPU',list(recent),flush=True)
                    report['runs'][lane]=dict(started=utc(),cpu=list(recent),failedFirst=item['nonzero'])
                    running[pool.submit(execute,p.retry,lane,None,p.origin)]=lane
                    todo.remove(lane)
                    recent.clear()
                    break
            save(trace,report)
    report['finished']=utc()
    save(trace,report)
    if any(row.get('failed') for row in report['runs'].values()):sys.exit(1)
if __name__=='__main__':main()
