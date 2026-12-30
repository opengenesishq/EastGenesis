import { ipcRenderer } from 'electron'

// This preload is compiled with the main process, whose globals exclude DOM.
declare const window: {
  addEventListener(event: 'DOMContentLoaded', listener: () => void): void
  close(): void
}
declare const document: {
  getElementById(id: string): {
    textContent: string | null
    setAttribute(key:string,value:string):void
    addEventListener(event: 'click', listener: (event: { isTrusted: boolean }) => void): void
  } | null
}

// This isolated, fixed-content window has no AgentDesk bridge. The page cannot
// call IPC, send a selector, launch a task or approve an operation.
window.addEventListener('DOMContentLoaded', () => {
  const progress=document.getElementById('step-progress') ?? document.getElementById('mission-progress')
  const dot=document.getElementById('mission-dot')
  const mic=document.getElementById('mic')
  if(mic)ipcRenderer.on('desktop-control:microphone',(_event,label:unknown)=>{
    if(typeof label==='string'&&label.length<=32)mic.textContent=label
  })
  let last=-1
  if(progress)ipcRenderer.on('desktop-control:progress',(_event,label:unknown,cell:unknown,warn:unknown)=>{
    if(typeof label!=='string'||label.length>64)return
    progress.textContent=label
    dot?.setAttribute('data-active',warn===true?'warn':'true')
    if(last>=0)document.getElementById('cell-'+last)?.setAttribute('data-active','false')
    last=-1
    if(typeof cell==='number'&&Number.isInteger(cell)&&cell>=0&&cell<25){
      document.getElementById('cell-'+cell)?.setAttribute('data-active',warn===true?'warn':'true')
      last=cell
    }
  })
  for (const id of ['stop', 'show']) {
    document.getElementById(id)?.addEventListener('click', event => {
      if (!event.isTrusted) return
      void ipcRenderer.invoke('desktop-control:action', id).catch(() => window.close())
    })
  }
})
