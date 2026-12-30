  const fs=createRequire(import.meta.url)('node:fs')
  const hash=x=>createRequire(import.meta.url)('node:crypto').createHash('sha256').update(x).digest('hex')
  const destination=join(root,'other'), blobs=join(data,'snapshots')
  const external=join(root,'own-outside'), link='zzz-folder',marker='private.guard'
  const token='isolated local outside test file',newText='new-file-content'
  mkdirSync(external)
  writeFileSync(join(external,marker),token)
  writeFileSync(join(repo,'.gitignore'),'ignored\n*.guard\n')
  git(repo,'add','.gitignore');git(repo,'commit','-m','fixture only')
  git(repo,'worktree','add','--detach',destination,'HEAD')
  const gitDir=resolve(destination,git(destination,'rev-parse','--git-dir'))
  const index=join(gitDir,'index'), lock=join(gitDir,'index.lock')
  const indexBefore=hash(readFileSync(index)), head=git(destination,'rev-parse','HEAD')
  const pointer=join(root,'pointer.txt')
  writeFileSync(pointer,external)
  const object=git(repo,'hash-object','-w',pointer)
  git(repo,'update-index','--add','--cacheinfo','120000,'+object+','+link)
  symlinkSync(external,join(repo,link),'junction')
  writeFileSync(join(repo,'aaa-new.txt'),newText)
  const safe=()=>{
    assert.deepEqual(readdirSync(external),[marker])
    assert.equal(readFileSync(join(external,marker),'utf8'),token)
    assert(!fs.existsSync(join(blobs,hash(token))))
    assert.equal(git(destination,'rev-parse','HEAD'),head)
    assert.equal(hash(readFileSync(index)),indexBefore)
    assert(!fs.existsSync(lock))
    assert(!readdirSync(destination).some(name=>name.startsWith(link)))
  }
  const target=api.captureHandoffFiles(destination,blobs)
  const source=api.captureHandoffFiles(repo,blobs)
  const item=source.files.find(r=>r.path===link)
  assert(item && item.kind==='symlink')
  assert.equal(hash(fs.readlinkSync(join(repo,link))),item.sha256)
  assert.equal(readFileSync(join(blobs,item.sha256),'utf8'),external)
  safe()
  pass('Controlled directory junction captured as link data with no outside content')
  const denied=()=>{
    let failure
    try {api.transferHandoffFiles(source,target,blobs)}catch(error){failure=error}
    assert(failure && failure.code==='EPERM' && failure.syscall==='symlink')
    assert.equal(readFileSync(join(destination,'aaa-new.txt'),'utf8'),newText)
    safe()
  }
  denied()
  pass('Native creation denied during transfer. Prefix written, lock released, index and external marker unchanged')
  denied()
  pass('Retry is denied without duplication or Git index mutation')
  writeFileSync(join(destination,'aaa-new.txt'),'unrelated edit')
  assert.throws(()=>api.transferHandoffFiles(source,target,blobs),/目标文件已被修改/)
  assert.equal(readFileSync(join(destination,'aaa-new.txt'),'utf8'),'unrelated edit')
  safe()
  pass('Changed destination prefix is not overwritten on retry')
  const evidence={checks,symlinkCreation:'denied',junctionOnly:true,externalContentImported:false,
                  prefixWritten:true,headAndIndexUnchanged:true,lockReleased:true,concurrentEditPreserved:true}
  console.log('PROOF '+JSON.stringify(evidence))
} finally {delete globalThis.__handoffRoot}
