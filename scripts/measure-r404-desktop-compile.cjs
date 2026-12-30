'use strict'
// Optional local compiler timing. Only Add-Type and our own timing counters.
// This never creates a WindowsAssistBridge or enters the worker's Run method.
const {spawn}=require('node:child_process')
const {createHash}=require('node:crypto')
const {join,resolve,relative,win32}=require('node:path')
const {readFileSync,mkdirSync,mkdtempSync,writeFileSync,realpathSync}=require('node:fs')
const {setPriority,constants}=require('node:os')
const assert=require('node:assert/strict')
const root=resolve(__dirname,'..')
const worker=readFileSync(join(root,'src/main/desktop-assist/windows-worker-source.ts'),'utf8').replace(/\r\n/g,'\n')
const source=worker.split('String.raw'+String.fromCharCode(96))[1].split(String.fromCharCode(96))[0]
const sha=createHash('sha256').update(source).digest('hex')
assert.equal(sha,'8e8b942e076412f291158e1b369652863fa8a58d81729db7abb68f7c14f73cba')
const compile='Add-Type -TypeDefinition $source -ReferencedAssemblies System.Drawing,System.Web.Extensions,UIAutomationClient,UIAutomationTypes,WindowsBase,System.Core'
const bridge=readFileSync(join(root,'src/main/desktop-assist/windows-bridge.ts'),'utf8')
assert(bridge.includes(compile))
const program=[
  "$ErrorActionPreference='Stop'",
  '[Console]::InputEncoding=New-Object Text.UTF8Encoding($false)',
  '[Console]::OutputEncoding=New-Object Text.UTF8Encoding($false)',
  "[Console]::WriteLine('host-ready')",'[Console]::Out.Flush()',
  '$source=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String([Console]::ReadLine()))',
  "[Console]::WriteLine('source-ready')",'[Console]::Out.Flush()',
  compile,
  "[Console]::WriteLine('uia-compiled')",'[Console]::Out.Flush()',
  // Numeric counters for this compiler host only. No system enumeration.
  '$self=[Diagnostics.Process]::GetCurrentProcess()',
  "[Console]::WriteLine('self '+$self.PeakWorkingSet64+' '+$self.TotalProcessorTime.Ticks)",
  '[Console]::Out.Flush()','$self.Dispose()'
].join(';')
assert(!/EastGenesisAssist|\bRun\s*\(|Invoke-|Start-Process|New-PSSession/i.test(program))
const args=['-NoLogo','-NoProfile','-NonInteractive','-Mta','-Command',program]
const content=Buffer.from(source,'utf8').toString('base64')+'\n'

async function sample(exe,systemRoot,out,index) {
  const cwd=join(out,String(index))
  const profile=join(cwd,'home')
  const tmp=join(cwd,'tmp')
  mkdirSync(cwd)
  mkdirSync(profile)
  mkdirSync(tmp)
  const system=join(systemRoot,'System32')
  const env={SystemRoot:systemRoot,WINDIR:systemRoot,COMSPEC:join(system,'cmd.exe'),
    Path:[system,join(system,'WindowsPowerShell','v1.0')].join(';'),
    USERPROFILE:profile,HOME:profile,APPDATA:profile,LOCALAPPDATA:profile,TEMP:tmp,TMP:tmp,
    PSModulePath:join(system,'WindowsPowerShell','v1.0','Modules')}
  const t0=performance.now(),now=()=>Math.round(performance.now()-t0)
  const child=spawn(exe,args,{cwd,env,windowsHide:true,stdio:'pipe',shell:false})
  const row={index,spawnMs:now(),stderrBytes:0,timeout:false,unexpected:false}
  let tail=''
  await new Promise(resolve=>{
    const end=setTimeout(()=>{
      row.timeout=true
      if(child.pid>0&&child.spawnfile===exe&&child.exitCode===null&&!child.killed)child.kill()
    },15000)
    child.once('error',()=>{row.spawnFailed=true})
    child.stdin.once('error',()=>{row.inputFailed=true})
    child.stdout.once('error',()=>{row.outputFailed=true})
    child.stderr.once('error',()=>{row.outputFailed=true})
    child.stderr.on('data',chunk=>{row.stderrBytes+=chunk.length})
    child.stdout.setEncoding('utf8').on('data',chunk=>{
      tail+=chunk
      if(tail.length>256){row.unexpected=true;tail='';return}
      const parts=tail.split('\n')
      tail=parts.pop()
      for(const part of parts){
        const line=part.replace(/\r$/,'')
        const counters=/^self ([0-9]{1,15}) ([0-9]{1,15})$/.exec(line)
        if(line==='host-ready'&&row.hostMs===undefined)row.hostMs=now()
        else if(line==='source-ready'&&row.hostMs!==undefined&&row.sourceMs===undefined)row.sourceMs=now()
        else if(line==='uia-compiled'&&row.sourceMs!==undefined&&row.compiledMs===undefined)row.compiledMs=now()
        else if(counters&&row.compiledMs!==undefined&&row.peakWorkingSetBytes===undefined){
          row.peakWorkingSetBytes=Number(counters[1])
          row.cpuMs=Number(counters[2])/10000
        } else row.unexpected=true
      }
    })
    child.once('close',code=>{
      clearTimeout(end)
      row.exitCode=code
      row.totalMs=now()
      resolve()
    })
    if(child.pid>0&&child.spawnfile===exe){
      try {
        setPriority(child.pid,constants.priority.PRIORITY_BELOW_NORMAL)
        child.stdin.end(content)
      } catch {
        row.inputFailed=true
        child.stdin.end()
        if(child.exitCode===null&&!child.killed)child.kill()
      }
    } else {row.spawnFailed=true;child.stdin.end()}
  })
  row.passed=!row.spawnFailed&&!row.inputFailed&&!row.outputFailed&&!row.timeout&&!row.unexpected&&!tail&&
    row.exitCode===0&&!row.stderrBytes&&row.compiledMs>=row.sourceMs&&row.peakWorkingSetBytes>0&&row.cpuMs>=0
  return row
}
async function run(){
  if(!process.argv.includes('--compile-only')){
    console.log(JSON.stringify({scope:'Static inspection only. Pass --compile-only to measure the isolated compiler.',sha}))
    return
  }
  assert.equal(process.platform,'win32')
  setPriority(0,constants.priority.PRIORITY_BELOW_NORMAL)
  const systemRoot=realpathSync(process.env.SystemRoot)
  assert(win32.isAbsolute(systemRoot)&&/^[A-Z]:\\Windows$/i.test(systemRoot))
  const exe=join(systemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe')
  assert.equal(realpathSync(exe).toLowerCase(),exe.toLowerCase())
  const base=join(root,'tmp/r404')
  mkdirSync(base,{recursive:true})
  const out=mkdtempSync(join(base,'desktop-compile-'))
  const report={scope:'Compiler and marker only. No worker execution or UI Automation.',sha,rows:[]}
  try {
    for(let index=1;index<=3;index++){
      const row=await sample(exe,systemRoot,out,index)
      report.rows.push(row)
      if(!row.passed)break
    }
    const passed=report.rows.filter(r=>r.passed).length
    console.log(JSON.stringify({out:relative(root,out),passed,total:3,rows:report.rows}))
    if(passed!==3)process.exitCode=1
  } finally {writeFileSync(join(out,'result.json'),JSON.stringify(report,null,2),{flag:'wx'})}
}
run().catch(error=>{console.error(error);process.exitCode=1})
