import { BrowserWindow, globalShortcut, screen } from 'electron'
import { join } from 'node:path'
import type { DesktopAssistEvent, DesktopObservation, DesktopRect, ChecklistGoal } from '../../shared/desktop-assist-types'
import { practiceArea } from '../../shared/desktop-practice-guide'
import type { PracticePosition, ChecklistMark } from '../../shared/desktop-assist-types'
import { registerDesktopWindow } from '../desktop-window-registry'

// No app preload, node, remote resources, dynamic HTML supplied by apps or model,
// or keyboard focus. These two surfaces must not be able to approve a tool.
function floating(bounds: Electron.Rectangle, interactive: boolean, title: string): BrowserWindow {
  const win = new BrowserWindow({
    ...bounds, title, show:false, frame:false, transparent:true, resizable:false, minimizable:false,
    maximizable:false, fullscreenable:false, focusable:false, skipTaskbar:true, hasShadow:false,
    alwaysOnTop:true, backgroundColor:'#00000000',
    webPreferences:{ sandbox:true, contextIsolation:true, nodeIntegration:false, webSecurity:true,
      javascript:interactive, devTools:false, partition:'eastgenesis-assist-indicator',
      ...(interactive ? {preload:join(__dirname,'../preload/desktop-control.js')} : {}) }
  })
  registerDesktopWindow(win,'desktop-assist')
  win.setAlwaysOnTop(true,'floating')
  if (!interactive) win.setIgnoreMouseEvents(true)
  win.webContents.setWindowOpenHandler(() => ({action:'deny'}))
  return win
}
function page(body: string, styles: string): string {
  const html = '<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" ' +
    'content="default-src \'none\'; style-src \'unsafe-inline\'; base-uri \'none\'; form-action \'none\'">' +
    '<style>*{box-sizing:border-box}body{margin:0;font:13px system-ui, sans-serif;overflow:hidden;user-select:none}' +
    styles + '</style>' + body
  return 'data:text/html;charset=utf-8,' + encodeURIComponent(html)
}

export class DesktopIndicators {
  private marker?: BrowserWindow
  private monitor?: BrowserWindow
  private markerTimer?: NodeJS.Timeout
  private shortcut?: string
  private done = false

  // When another app covers the target, never point at that other app. Draw
  // a local schematic using only validated numbers. No pixels, app names,
  // field values or untrusted labels enter the indicator URL.
  async diagram(view:DesktopObservation, ref:string, zh:boolean, beforeShow?:()=>void):Promise<boolean> {
    if (this.done || !/^\d{1,3}\.\d{1,3}$/.test(ref) || !view.controls.some(item=>item.ref===ref)) return false
    this.clearPoint()
    const area=screen.getPrimaryDisplay().workArea
    const scale=Math.min(340/view.width,216/view.height)
    const width=Math.max(196,Math.round(view.width*scale)+28)
    const height=Math.max(104,Math.round(view.height*scale)+66)
    const bounds={x:area.x+area.width-width-22,y:area.y+area.height-height-22,width,height}
    const marker=this.marker=floating(bounds,false,'EastGenesis · '+ref)
    marker.webContents.on('will-navigate',event=>event.preventDefault())
    const controls=view.controls.map(({rect,ref:id})=>'<i class="'+(id===ref?'target':'')+'" style="left:'+
      rect.x*scale+'px;top:'+rect.y*scale+'px;width:'+rect.width*scale+'px;height:'+rect.height*scale+'px"></i>')
    try {
      await marker.loadURL(page('<b>'+ (zh?'窗口被遮挡 · 位置示意':'Window covered · control map')+' · '+ref+
        '</b><main style="width:'+view.width*scale+'px;height:'+view.height*scale+'px">'+controls.join('')+'</main>',
        'body{height:100vh;border-radius:14px;background:#172431;color:white;display:grid;place-items:center;padding:8px;gap:6px}' +
        'b{font-size:12px}main{position:relative;background:#fff;border-radius:5px}' +
        'i{position:absolute;background:#849bb227;outline:1px solid #738eaa6b;border-radius:3px}'+
        '.target{z-index:1;background:#0969da66;outline:3px solid #066acc;box-shadow:0 0 0 5px #fff}'))
      if (this.done || this.marker!==marker || marker.isDestroyed()) return false
      beforeShow?.()
      marker.showInactive()
      this.markerTimer=setTimeout(()=>{if(this.marker===marker)this.clearPoint()},4800)
      return marker.isVisible()
    } catch {if(this.marker===marker)this.clearPoint();return false}
  }

  async point(rect: DesktopRect, ref: string, beforeShow?:()=>void): Promise<boolean> {
    if (this.done || !/^\d{1,3}\.\d{1,3}$/.test(ref)) return false
    this.clearPoint()
    // UIA reports physical pixels. Convert the origin and the size together
    // to keep the outline on its target on mixed-scale Windows monitors.
    const dip = screen.screenToDipRect(null, rect)
    const bounds = { x: dip.x - 7, y: dip.y - 7, width: dip.width + 14, height:dip.height + 14 }
    const outline = this.marker = floating(bounds,false,'EastGenesis · ' + ref)
    outline.webContents.on('will-navigate', event => event.preventDefault())
    try {
      await outline.loadURL(page('<span>' + ref + '</span>',
        'body{margin:2px;height:calc(100vh - 4px);border:3px solid #0969da;box-shadow:inset 0 0 0 2px #fff,0 0 0 2px #fff;border-radius:9px;background:#1d7efa12}' +
        'span{position:absolute;right:1px;top:0;padding:1px 5px;background:#0957ba;color:white;font-size:11px;border-radius:6px;font-weight:650}'))
      if (this.done || this.marker !== outline || outline.isDestroyed()) return false
      beforeShow?.()
      outline.showInactive()
      this.markerTimer = setTimeout(() => { if (this.marker === outline) this.clearPoint() }, 2800)
      return outline.isVisible()
    } catch { if (this.marker === outline) this.clearPoint(); return false }
  }

  async start(owner: BrowserWindow, zh: boolean, stop: () => void, local=false,
    showTask?: () => void, beforeShow?: () => void): Promise<string | undefined> {
    if (this.done || this.monitor) throw new Error('桌面协作已经结束或正在运行。')
    const { workArea } = screen.getDisplayMatching(owner.getBounds())
    this.clearPoint()
    const width = Math.min(local?456:360,workArea.width)
    const monitor = this.monitor = floating({
      x: workArea.x + Math.round((workArea.width-width)/2), y:workArea.y+14, width,height:58
    },true,'EastGenesis · ' + (zh ? '桌面协作' : 'Desktop assistance'))
    monitor.once('closed', () => { if (!this.done) stop() })
    monitor.webContents.on('render-process-gone', () => { if (!this.done) stop() })
    monitor.webContents.on('will-navigate',event=>event.preventDefault())
    monitor.webContents.ipc.handle('desktop-control:action',(event,action:unknown) => {
      if (this.done || event.sender!==monitor.webContents || event.senderFrame!==monitor.webContents.mainFrame) return
      if (action === 'stop') stop()
      if (action === 'show' && !owner.isDestroyed()) {
        if (owner.isMinimized()) owner.restore()
        owner.show()
        owner.focus()
        showTask?.()
      }
    })
    const key = 'Control+Alt+.'
    try { if (globalShortcut.register(key,stop)) this.shortcut = key } catch { /* the on-screen stop remains required */ }
    const detail = local ? (this.shortcut ? (zh?'按 Ctrl + Alt + . 停止核对':'Ctrl + Alt + . to stop') :
      (zh?'快捷键被占用，点击停止':'Shortcut unavailable · click Stop')) : this.shortcut ? (zh?'按 Ctrl + Alt + . 接管':'Ctrl + Alt + . to stop') :
      (zh?'快捷键被占用，点击接管':'Shortcut unavailable · click Stop')
    await monitor.loadURL(page(
      '<main>'+(local?'<div id="map" aria-hidden="true">'+Array.from({length:25},(_,n)=>'<em id="cell-'+n+'"></em>').join('')+'</div>':'<i id="mission-dot"></i>')+
      '<button id="show"><b id="'+(local?'step-progress':'mission-progress')+'" aria-live="polite">EastGenesis · ' +
      (local?(zh?'本机核对':'Local check'):(zh?'返回任务':'Show task')) + '</b><small>' + (local?'<span id="mic"></span>':'') + detail + '</small></button>' +
      '<button class="stop" id="stop">' + (local?(zh?'停止':'Stop'):(zh?'接管':'Stop')) + '</button></main>',
      'main{margin:3px;display:flex;gap:11px;align-items:center;background:#192633;color:#fff;border:1px solid #ffffff5a;border-radius:17px;height:52px;padding:6px 9px 6px 17px}' +
      'i{width:9px;height:9px;border-radius:50%;background:#62e2af;box-shadow:0 0 0 4px #62e2af26}' +
      'i[data-active=warn]{background:#ffbf64;box-shadow:0 0 0 4px #ffbf6426}' +
      'button{font:inherit;text-align:left;background:none;border:0;color:inherit;flex:1;line-height:18px;cursor:pointer}button:hover b{text-decoration:underline}b{font-weight:600}small{display:block;color:#b9c8d6;font-size:11px}' +
      '#map{background:#263e50;display:grid;grid-template-columns:repeat(5,1fr);gap:2px;width:42px;height:32px;padding:3px;border-radius:6px;flex:none}' +
      'em{background:#64849d55;border-radius:2px}em[data-active=true]{background:#71f2c0;box-shadow:0 0 0 1px #71f2c0}em[data-active=warn]{background:#feb768;box-shadow:0 0 0 1px #feb768}' +
      '#mic{color:#79ebc3;font-weight:650}#show{min-width:0;padding-inline:0}b,small{display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
      '.stop{background:#fff0ed;border-radius:10px;color:#a02a19;flex:none;font-weight:600;padding:7px 17px}.stop:hover{background:#ffdcd4}'))
    if (this.done || monitor.isDestroyed()) throw new Error('无法显示接管按钮，已取消。')
    beforeShow?.()
    monitor.showInactive()
    // Never leave an active mission without its on-screen takeover control.
    monitor.once('hide',()=>{if(!this.done)stop()})
    if (!monitor.isVisible()) throw new Error('无法显示接管按钮，已取消。')
    return this.shortcut
  }
  // The strip never receives the task, text, app identity or control labels.
  // The only variable it displays is a validated, short control number.
  updateMission({phase,ref,verification}: Pick<DesktopAssistEvent,'phase'|'ref'|'verification'>, zh:boolean):void {
    if (this.done || !this.monitor || this.monitor.isDestroyed() || !this.monitor.isVisible()) {
      throw new Error('桌面接管浮条不可用。')
    }
    const check = phase==='unconfirmed' || verification==='changed'
    const status = phase==='waiting' ? (zh?'等你确认':'Review')
      : phase==='executing' ? (zh?'正在处理':'Working')
      : check ? (zh?'请核对结果':'Check result')
      : phase==='pointed' ? (verification==='diagram' ? (zh?'位置示意':'Diagram') : (zh?'已标注':'Highlighted'))
      : phase==='acted' ? (zh?'已回读':'Read back') : 'EastGenesis'
    const number = ref && /^\d{1,3}\.\d{1,3}$/.test(ref) ? ref+' ' : ''
    this.monitor.webContents.send('desktop-control:progress',number+status+(zh?' · 返回任务':' · Show task'),
      -1,phase==='waiting'||check)
  }
  setListening(on:boolean,zh:boolean):void {
    if(!this.monitor||this.monitor.isDestroyed()||!this.monitor.isVisible()) {
      if(on)throw new Error('无法显示麦克风状态。')
      return
    }
    this.monitor.webContents.send('desktop-control:microphone',on?(zh?'本机麦克风开启 · ':'Mic on · '):'')
  }
  updateChecklist(progress:{ref:string;goal:ChecklistGoal;count:number;total:number;reverted:boolean},zh:boolean,
    position?:PracticePosition,mark?:ChecklistMark):void {
    const {ref,goal,count,total,reverted}=progress
    if(this.done || !this.monitor || this.monitor.isDestroyed() || !this.monitor.isVisible() ||
      !/^\d{1,3}\.\d{1,3}$/.test(ref)||!Number.isSafeInteger(count)||!Number.isSafeInteger(total)||
      total>6||count<0||count>=total)throw new Error('核对浮条不可用。')
    const actions:Record<ChecklistGoal,[string,string]>={
      on:['打开','Turn on'],off:['关闭','Turn off'],selected:['选中','Select'],unselected:['取消选中','Deselect'],
      up:['上滚','Scroll up'],down:['下滚','Scroll down']
    }
    const location=position?' · '+practiceArea(position,zh):''
    const hint=mark==='checking'?(zh?'确认中':'Checking'):mark==='opposite'?(zh?'反向，请':'Reverse · ')+actions[goal][zh?0:1]:
      (reverted?(zh?'再查 ':'Recheck '):'')+actions[goal][zh?0:1]
    const label=(zh?'本机核对 ':'Practice ')+count+'/'+total+' · '+hint+' '+ref+location
    this.monitor.webContents.send('desktop-control:progress',label,
      position?position.row*5+position.column:-1,Boolean(reverted||mark==='opposite'))
  }
  private dismiss(win: BrowserWindow | undefined): void {
    if (!win) return
    try { if (!win.isDestroyed()) win.destroy() }
    catch {
      // A detached overlay is not allowed to prevent dismissal of the other
      // window. Hide it if Electron is still able to address this instance.
      try { win.hide() } catch { /* no longer addressable */ }
    }
  }
  private clearPoint(): void {
    clearTimeout(this.markerTimer)
    this.markerTimer = undefined
    const marker = this.marker
    this.marker = undefined
    this.dismiss(marker)
  }
  /** A completed lesson can leave its last visible hint briefly. Its owner
   * can still dismiss that hint on navigation, revocation or reselection. */
  close(keepLastPoint = false): (() => void) | undefined {
    if (this.done) return
    this.done = true
    if (this.shortcut) {
      try { globalShortcut.unregister(this.shortcut) } catch { /* continue dismissing both windows */ }
    }
    if (!keepLastPoint || !this.markerTimer) this.clearPoint()
    this.dismiss(this.monitor)
    this.monitor = undefined
    if (this.marker) return this.clearPoint.bind(this)
  }
}
