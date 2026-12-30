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

