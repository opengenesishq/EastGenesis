"""Strict independent check of the archived RGB screenshots. No pixel tolerance."""
from pathlib import Path
import hashlib,struct,zlib
def checksum(p):
    return hashlib.sha256(p.read_bytes()).hexdigest()
def decode(p):
    dat=p.read_bytes()
    assert dat[:8]==b'\x89PNG\r\n\x1a\n'
    width,height,depth,col,comp,flt,inter=struct.unpack('>IIBBBBB',dat[16:29])
    assert (depth,col,comp,flt,inter)==(8,2,0,0,0)
    off=8
    chunks=[]
    while off<len(dat):
        size,kind=struct.unpack_from('>I4s',dat,off)
        if kind==b'IDAT':chunks.append(dat[off+8:off+size+8])
        off+=12+size
    pix=zlib.decompress(b''.join(chunks))
    line=width*3
    assert len(pix)==(line+1)*height
    prior=bytes(line)
    for y in range(height):
        start=y*(line+1)
        how=pix[start]
        cur=bytearray(pix[start+1:start+1+line])
        assert 0<=how<=4
        if how:
            for i,c in enumerate(cur):
                left=cur[i-3] if i>=3 else 0
                above=prior[i]
                if how==1:pred=left
                elif how==2:pred=above
                elif how==3:pred=(left+above)//2
                else:
                    ul=prior[i-3] if i>=3 else 0
                    p0=left+above-ul
                    l,u,t=abs(p0-left),abs(p0-above),abs(p0-ul)
                    pred=left if l<=u and l<=t else above if u<=t else ul
                cur[i]=(c+pred)&255
        yield cur
        prior=cur
def delta(a,b):
    if checksum(a)==checksum(b):return []
    diff=[]
    for y,(x1,x2) in enumerate(zip(decode(a),decode(b),strict=True)):
        assert len(x1)==len(x2)
        if x1==x2:continue
        for j in range(0,len(x1),3):
            u=x1[j:j+3];v=x2[j:j+3]
            if u!=v:diff.append([j//3,y,list(u),list(v),max(abs(k-l) for k,l in zip(u,v))])
            if len(diff)>10:raise AssertionError('Inspect newly changed screenshot '+a.name)
    return diff
def compare(folder):
    before=folder/'before'
    after=folder/'forms'
    repeated=folder/'form-recheck'
    names=sorted(p.name for p in before.glob('*.png'))
    assert len(names)==18
    assert all(names==sorted(p.name for p in d.glob('*.png')) for d in (after,repeated))
    results={}
    for name in names:
        a,b,c=(f/name for f in (before,after,repeated))
        hs=[checksum(x) for x in (a,b,c)]
        first=delta(a,b)
        second=first if hs[1]==hs[2] else delta(a,c)
        results[name]=dict(before=hs[0],first=hs[1],repeat=hs[2],firstDiff=first,repeatDiff=second)
    def positions(key):
        return {n:[(x,y,m) for x,y,u,v,m in r[key]] for n,r in results.items() if r[key]}
    assert positions('firstDiff')=={'advanced-zh-1320.png':[(784,707,1)],'routine-zh-320.png':[(294,738,2)]}
    assert positions('repeatDiff')=={'advanced-zh-1320.png':[(784,707,1)]}
    assert sum(r['before']==r['first'] for r in results.values())==16
    assert sum(r['before']==r['repeat'] for r in results.values())==17
    return results
