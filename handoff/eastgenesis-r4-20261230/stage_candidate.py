"""Copy only the original verified package, never run it or modify the installation."""
import sys,os,json,shutil
from board_data import HERE,digest,data,require
from matrix import destination,checked

def once(file,b):
    if file.exists():
        require(file.read_bytes()==b,'已有不同的文件 '+file.name)
        return
    with file.open('xb') as f:f.write(b)

def stage(tag):
    tag=checked(tag)
    report=data(HERE/'packaging'/(tag+'-static.json'))
    source=destination(tag+'qa','package')/'dist'
    manifest=destination(tag,'build')/'manifest.json'
    m=data(manifest)
    sha=report['installer']
    require(report['status']=='static-passed' and report['manifestSHA256']==digest(manifest)
            and m['outputGroupDigest']==report['output'] and m['inputGroupDigest']==report['source']
            and report['asar']['matchedOutputs']==len(m['outputs']) and report['extractExit']==0,'包来源')
    require(len(report['pe'])==3 and all(x['product']=='EastGenesis' and x['signature']=='NotSigned' and
            not x['signer'] and not x['timestamp'] for x in report['pe']) and all(
            x['machine']=='0x8664' for x in report['pe'] if x['file'] in ('extracted','unpacked')),'文件身份')
    version=report['asar']['version']
    require(version=='0.1.9','版本')
    src=source/f'EastGenesis Setup {version}.exe'
    require(digest(src)==sha,'安装文件不匹配')
    target=HERE/'candidates'/tag.upper()/'windows-x64'
    target.mkdir(exist_ok=True,parents=True)
    dst=target/src.name
    if not dst.exists():
        with src.open('rb') as origin,dst.open('xb') as out:
            shutil.copyfileobj(origin,out,1024*1024)
    require(dst.stat().st_size==src.stat().st_size and digest(dst)==sha,'交付摘要不匹配')
    once(target/'SHA256SUMS.txt',(sha+'  '+dst.name+'\n').encode('utf8'))
    record={'candidate':tag.upper(),'product':'EastGenesis','version':version,'target':'Windows x64',
       'file':dst.name,'byteLength':dst.stat().st_size,'sha256':sha,'manifestSha256':digest(manifest),
       'source':report['source'],'output':report['output'],'signed':False,'installerExecuted':False,
       'releaseAccepted':False,'fileCount':report['fileCount'],'matchedOutputs':report['asar']['matchedOutputs']}
    once(target/'identity.json',(json.dumps(record,indent=2)+'\n').encode('utf8'))
    print(json.dumps(record))
if __name__=='__main__':stage(sys.argv[1])
