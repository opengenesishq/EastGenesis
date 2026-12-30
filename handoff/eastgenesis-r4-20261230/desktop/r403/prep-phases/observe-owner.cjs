'use strict'
;(()=>{
'use strict'
// Observe only timings and enumerated outcomes from the isolated app's own UIA
// workers. Never read or record a window list, controls, pixels, command or title.
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const { syncBuiltinESMExports } = require('node:module')
const { app, BrowserWindow } = require('electron')
const proc = require('node:child_process')
assert(process.versions.electron)
assert.equal(process.env.EG_DESKTOP_SCRIPT,__filename)
const file = path.join(__dirname,'native-phases.json')
assert(!fs.existsSync(file))
const origin = performance.now()
const now = () => Math.round(performance.now() - origin)
const report = { scope:'instrumented-first-choice-only', workers:[], events:[], issues:[] }
const focused = () => BrowserWindow.getFocusedWindow()?.webContents.getURL().startsWith('file:') === true
const safeOps = new Set(['list','observe','read','checklist','practice'])
const safeCodes = new Set(['target','changed','browser-pending','unsupported','unavailable','unconfirmed'])
const spawn=proc.spawn
let reference
proc.spawn=function(exe, args, ...other) {
  const start=now()
  const child=spawn.call(this,exe,args,...other)
  if (!/powershell.exe$/i.test(exe) || !args?.includes('-Command') ||
      !args.some(a=>typeof a==='string' && a.includes('[EastGenesisAssist]::Run()'))) return child
  const worker={start,returned:now(),calls:[]}
  report.workers.push(worker)
  let pending, prefix='',finished=false
  const send=child.stdin.write
  child.stdin.write=function(chunk,...rest) {
    if (typeof chunk==='string' && chunk.startsWith('{')) {
      try {
        const command=JSON.parse(chunk)
        const request={op:safeOps.has(command.op)?command.op:'other',start:now(),ownerFocused:focused()}
        if (request.op!=='list') {
          const t=command.target
          request.owned=!!t&&t.pid===Number(process.env.EG_EXERCISE_PID)&&t.app?.toLowerCase()==='chrome'
          reference??=t
          request.sameTarget=!!t&&!!reference&&['hwnd','pid','stamp','title','app'].every(k=>reference[k]===t[k])
        }
        worker.calls.push(request)
        pending=request
        prefix=''
        finished=false
      } catch { report.issues.push('unreadable request') }
    } else worker.sourceAt=now()
    return send.call(this,chunk,...rest)
  }
  child.stdout.on('data',buf=>{
    if (!pending||finished) return
    // A complete reply starts with {"ok":true, ...} or a short enumerated error.
    // Keep only a short prefix in memory, never save the streamed payload.
    prefix+=buf.toString('utf8').slice(0,Math.max(0,100-prefix.length))
    if (!prefix.includes('\n') && !/^\s*\{"ok":true/.test(prefix)) return
    const success=/^\s*\{"ok":true/.test(prefix)
    const match=/"error":"([a-z-]+)"/.exec(prefix)
    pending.outcome=success?'ok':safeCodes.has(match?.[1])?match[1]:'other'
    pending.replyAt=now()
    pending.firstByteMs=pending.replyAt-pending.start
    finished=true
    prefix=''
  })
  const kill=child.kill
  child.kill=function(...params) {
    worker.closedAt=now()
    if(pending&&!finished) {
      pending.outcome='closed-before-reply'
      pending.abortedAfter=worker.closedAt-pending.start
      pending.focusedAtClose=focused()
    }
    return kill.apply(this,params)
  }
  return child
}
syncBuiltinESMExports()
app.on('browser-window-created',(_e,window)=>{
  for(const event of ['show','focus','blur','hide','minimize'])window.on(event,()=>{
    if (!window.isDestroyed() && window.webContents.getURL().startsWith('file:'))
      report.events.push({event,at:now()})
  })
})
app.once('will-quit',()=>{
  fs.writeFileSync(file,JSON.stringify(report,null,2)+'\n',{flag:'wx'})
})

})();
'use strict'
// The stock desktop fixtures make Electron non-focusable. This separate
// fixture gives its own main window real OS focus before a Chrome selection.
const {BrowserWindow}=require('electron')
const path=require('node:path')
const assert=require('node:assert/strict')
assert.equal(process.env.EG_DESKTOP_SCRIPT,__filename)
const harness=path.join(process.env.EG_DRILL_BUILD,'scripts','session-restart-loopback-required.cjs')
require(harness).desktop({showAssistIndicators:true})
process.on('message',message=>{
  if(message!=='show-owned-preview')return
  const owners=BrowserWindow.getAllWindows().filter(w=>w.webContents.getURL().startsWith('file:'))
  assert.equal(owners.length,1)
  const owner=owners[0]
  owner.setFocusable(true)
  owner.setIgnoreMouseEvents(false)
  owner.setOpacity(1)
  owner.show()
  owner.focus()
  setTimeout(()=>process.send(owner.isFocused()?'preview-focused':'preview-unfocused'),300)
})

