// Only aggregate machine counters. No title, process list, file paths or input events.
const os = require('node:os')
const fs = require('node:fs')
const path = require('node:path')
const {setTimeout:pause} = require('node:timers/promises')
const {performance} = require('node:perf_hooks')
const folder = path.resolve(process.argv[2])
const statusFile = path.join(folder,process.argv[3] || 'extra-run.json')
const output = path.join(folder,'resource-samples.jsonl')
const snapshot = () => {
  const cpus = os.cpus()
  const total = cpus.reduce((sum,cpu)=>sum+Object.values(cpu.times).reduce((a,b)=>a+b,0),0)
  const idle = cpus.reduce((sum,cpu)=>sum+cpu.times.idle,0)
  return {cores:cpus.length,total,idle,ms:performance.now(),utc:new Date().toISOString()}
}
async function run() {
  let prev=snapshot()
  const start=prev.ms
  const interval=2000
  const fh=fs.openSync(output,'wx')
  try {
    while(performance.now()-start<45*60*1000) {
      await pause(interval)
      const next=snapshot()
      const total=next.total-prev.total
      const idle=next.idle-prev.idle
      const pct=total>0 && idle>=0 && idle<=total ? Math.round(1000*(1-idle/total))/10 : null
      const row={start:prev.utc,end:next.utc,ms:Math.round(next.ms-prev.ms),
        logicalCPUs:next.cores,busyPercent:pct,freeMiB:Math.round(os.freemem()/1048576)}
      fs.writeSync(fh,JSON.stringify(row)+'\n')
      prev=next
      if(fs.existsSync(statusFile)) {
        let status
        try { status=JSON.parse(fs.readFileSync(statusFile,'utf8')).status } catch { continue }
        if(['passed','failed','diagnosed','finished'].includes(status)) break
      }
    }
  } finally { fs.closeSync(fh) }
}
run().catch(e=>{ console.error(e.message);process.exitCode=1 })
