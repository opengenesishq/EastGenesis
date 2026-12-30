'use strict'
const {openFixture}=require('./desktop-assist-fixture.cjs')
const {WindowsAssistBridge}=require('../src/main/desktop-assist/windows-bridge.ts')
const {setTimeout:sleep}=require('node:timers/promises')
const {spawnSync}=require('node:child_process')
const path=require('node:path')
async function run(){
  const own=await openFixture({top:true})
  const bridge=new WindowsAssistBridge()
  try{
    const target=(await bridge.list()).find(t=>t.title===own.title&&t.pid===own.pid)
    if(!target)throw Error('missing own window')
    const program=[
     "Add-Type -TypeDefinition @'",
     'using System; using System.Runtime.InteropServices;',
     'public static class ProbeOwn {',
     '[StructLayout(LayoutKind.Sequential)] public struct Rect { public int l,t,r,b; }',
     '[StructLayout(LayoutKind.Sequential)] public struct Point { public int x,y; }',
     '[DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr h, uint n);',
     '[DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(Point p);',
     '[DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h,out uint pid);',
     '[DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr h,int index);',
     '[DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h,out Rect r);',
     '[DllImport("user32.dll")] public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr dpi);',
     '[DllImport("user32.dll")] public static extern int GetSystemMetrics(int n);',
     '[DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h,IntPtr after,int x,int y,int w,int ht,int flags);',
     '[DllImport("user32.dll")] public static extern IntPtr GetThreadDesktop(uint n);',
     '[DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();',
     '[DllImport("user32.dll",SetLastError=true)] public static extern IntPtr OpenInputDesktop(uint n, bool inherit, uint access);',
     '[DllImport("user32.dll")] public static extern bool CloseDesktop(IntPtr d);',
     '[DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern bool GetUserObjectInformation(IntPtr h,int i,System.Text.StringBuilder s,int n,out int needed);',
     'static string DesktopName(IntPtr h){ int len; var s=new System.Text.StringBuilder(512); return h!=IntPtr.Zero && GetUserObjectInformation(h,2,s,1024,out len)?s.ToString():null; }',
     'public static void Run(long frame, uint pid) {',
     ' IntPtr h=new IntPtr(frame); uint actual; if(GetWindowThreadProcessId(h,out actual)==0 || actual!=pid) throw new Exception("target gone");',
     ' SetThreadDpiAwarenessContext(new IntPtr(-4));',
     ' var current=GetThreadDesktop(GetCurrentThreadId());var input=OpenInputDesktop(0,false,1);',
     ' var a=DesktopName(current);var b=DesktopName(input);Console.WriteLine("currentKnown={0} inputAccessible={1} sameInputDesktop={2}",a!=null,b!=null,a!=null&&a==b);if(input!=IntPtr.Zero)CloseDesktop(input);',
     ' for(int i=0;i<3;i++){',
     '  if(i==1) SetWindowPos(h,new IntPtr(-1),0,0,0,0,0x33);',
     '  if(i==2) SetWindowPos(h,new IntPtr(-1),Math.Max(0,GetSystemMetrics(0)-860),100,0,0,0x31);',
     '  System.Threading.Thread.Sleep(300);Rect r; GetWindowRect(h,out r);',
     '  int hits=0,none=0;for(int x=1;x<6;x++)for(int y=1;y<6;y++){',
     '   var hit=WindowFromPoint(new Point{x=r.l+(r.r-r.l)*x/6,y=r.t+(r.b-r.t)*y/6});',
     '   if(GetAncestor(hit,2)==h)hits++; if(hit==IntPtr.Zero)none++;',
     '  }',
     '  Console.WriteLine("Own window topmost={0} inViewport={1} visibleSamples={2}/25 noWindow={3}/25",(GetWindowLong(h,-20)&8)!=0,r.l>=0&&r.t>=0&&r.r<=GetSystemMetrics(0)&&r.b<=GetSystemMetrics(1),hits,none);',
     ' }',
     '} }',
     "'@",
     '[ProbeOwn]::Run('+target.hwnd+','+target.pid+')'
    ].join('\n')
    const ps=path.join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe')
    const child=spawnSync(ps,['-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(program,'utf16le').toString('base64')],{windowsHide:true,timeout:10000,encoding:'utf8'})
    console.log(child.stdout,child.status)
    await sleep(200)
    const view=await bridge.observe(target,false)
    const point=await bridge.point(target,view.version,view.controls.find(c=>c.label==='Save draft').key)
    console.log('owned button visible',point.visible)
  }finally{bridge.close();own.close()}
}
run().catch(e=>{console.log(e.message);process.exitCode=1})
