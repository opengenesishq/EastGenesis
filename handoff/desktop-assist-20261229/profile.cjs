const {spawn}=require("child_process"),{createInterface}=require('node:readline')
const script=String.raw`
using System;
using System.Linq;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Windows.Automation;
using System.Web.Script.Serialization;

public static class EastGenesisAssist {
  static Stopwatch timer=Stopwatch.StartNew();
  static void Tick(string label){Console.Error.WriteLine(label + " " + timer.ElapsedMilliseconds); timer.Restart();}
  [StructLayout(LayoutKind.Sequential)] public struct Rect { public int left, top, right, bottom; }
  [StructLayout(LayoutKind.Sequential)] public struct Point { public int x, y; }
  delegate bool EnumProc(IntPtr hwnd, IntPtr data);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc proc, IntPtr data);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr hwnd);
  [DllImport("user32.dll")] static extern bool IsWindowEnabled(IntPtr hwnd);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr hwnd, StringBuilder str, int n);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr hwnd, StringBuilder str, int n);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr hwnd, out Rect r);
  [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr hwnd, uint flag);
  [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(Point point);
  [DllImport("user32.dll")] static extern bool PrintWindow(IntPtr hwnd, IntPtr dc, uint flags);
  [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr hwnd,int attr,out int value,int size);
  public class Target {
    public long hwnd;
    public int pid;
    public string stamp, app, title;
  }
  public class Request {
    public string op, key, text, version;
    public int self;
    public Target target;
  }
  public class Item {
    public string key, label, role, state;
    public int x,y,width,height;
    public List<string> actions = new List<string>();
    [ScriptIgnore] public AutomationElement element;
  }
  public class View {
    public int x,y,width,height;
    public string preview, version;
    public List<Item> controls = new List<Item>();
    public bool truncated;
    [ScriptIgnore] public int visited;
    [ScriptIgnore] public bool sensitive;
  }
  static readonly Regex Private = new Regex(@"password|passcode|one.time.code|credit.card|card.number|security.code|\bcvc\b|\bcvv\b|\botp\b|api.?key|access.?token|private.?key|client.?secret|secret.?key|密码|口令|验证码|令牌|密钥|银行卡|信用卡|身份证", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
  static readonly Regex GuardedApp = new Regex(@"^(1password|bitwarden|keepass.*|lastpass|dashlane|credentialuibroker|logonui|consent|winlogon|lockapp|passwords|eastgenesis)$", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
  static string Digest(string value) {
    using(var hash = SHA256.Create()) return BitConverter.ToString(hash.ComputeHash(Encoding.UTF8.GetBytes(value))).Replace("-","");
  }
  // Catch a user edit made during approval without serializing the old text
  // or exposing a reusable fingerprint outside this short-lived process.
  static readonly HMACSHA256 editStamp = new HMACSHA256();
  static string Clean(string value, int max) {
    string v=Regex.Replace(value ?? "", @"[\p{Cc}\p{Cf}]+", " ").Trim();
    return v.Length<=max ? v : v.Substring(0,max);
  }
  static Target Identify(IntPtr h, int self) {
    uint pid;
    int cloaked;
    if (h==IntPtr.Zero || !IsWindowVisible(h) || IsIconic(h) || !IsWindowEnabled(h) || GetAncestor(h,2)!=h
      || GetWindowThreadProcessId(h,out pid)==0 || pid==self || pid==0
      || (DwmGetWindowAttribute(h,14,out cloaked,4)==0 && cloaked!=0)) return null;
    var title=new StringBuilder(2048);
    var cls=new StringBuilder(512);
    int count=GetWindowText(h,title,title.Capacity);
    if(count<1 || count==title.Capacity-1 || GetClassName(h,cls,cls.Capacity)<1) return null;
    using(var p=Process.GetProcessById((int)pid)) {
      if(GuardedApp.IsMatch(p.ProcessName) || Private.IsMatch(title.ToString())) return null;
      return new Target { hwnd=h.ToInt64(), pid=(int)pid, app=p.ProcessName, title=Clean(title.ToString(),160),
        stamp=Digest(p.StartTime.ToUniversalTime().Ticks+"|"+pid+"|"+h+"|"+cls+"|"+title) };
    }
  }
  static IntPtr Require(Request req) {
    if(req.target==null) throw new Exception("target");
    var h=new IntPtr(req.target.hwnd);
    var live=Identify(h,req.self);
    if(live==null || live.stamp!=req.target.stamp || live.pid!=req.target.pid) throw new Exception("target");
    return h;
  }
  static object List(Request req) {
    var list=new List<Target>();
    EnumWindows(delegate(IntPtr h,IntPtr unused) {
      try { var target=Identify(h,req.self); if(target!=null) list.Add(target); } catch {}
      return list.Count<128;
    }, IntPtr.Zero);
    return list;
  }
  static string Frame(IntPtr h, View view) {
    if(view.width>6000 || view.height>4500 || (long)view.width*view.height>18000000) return null;
    try {
      using(var image=new Bitmap(view.width,view.height,PixelFormat.Format24bppRgb)) {
        using(var g=Graphics.FromImage(image)) {
          var dc=g.GetHdc();
          try { if(!PrintWindow(h,dc,2)) return null; } finally { g.ReleaseHdc(dc); }
        }
        double scale=Math.Min(1,Math.Min(1350.0/view.width,1000.0/view.height));
        int w=Math.Max(1,(int)(view.width*scale)), ht=Math.Max(1,(int)(view.height*scale));
        using(var small=new Bitmap(image,w,ht)) {
          var first=small.GetPixel(0,0);
          bool varied=false;
          for(int i=0;i<w && !varied;i+=Math.Max(1,w/40))
            for(int j=0;j<ht;j+=Math.Max(1,ht/40)) if(small.GetPixel(i,j)!=first) { varied=true; break; }
          if(!varied) return null;
          using(var bytes=new System.IO.MemoryStream()) {
            small.Save(bytes,ImageFormat.Jpeg);
            return bytes.Length>1600000 ? null : Convert.ToBase64String(bytes.ToArray());
          }
        }
      }
    } catch {return null;}
  }
  // Fetch labels, identifiers and capability bits together. Do not cache value
  // properties. In particular there is no reason to fetch a password's value.
  static CacheRequest Properties() {
    var cache=new CacheRequest();
    cache.TreeScope=TreeScope.Element;
    foreach(var property in new[] {
      AutomationElement.IsPasswordProperty, AutomationElement.IsEnabledProperty,
      AutomationElement.IsOffscreenProperty, AutomationElement.ControlTypeProperty,
      AutomationElement.AutomationIdProperty, AutomationElement.RuntimeIdProperty,
      AutomationElement.ProcessIdProperty, AutomationElement.BoundingRectangleProperty,
      AutomationElement.NameProperty, AutomationElement.IsInvokePatternAvailableProperty,
      AutomationElement.IsValuePatternAvailableProperty, AutomationElement.IsSelectionItemPatternAvailableProperty,
      AutomationElement.IsTogglePatternAvailableProperty, AutomationElement.IsScrollPatternAvailableProperty
    }) cache.Add(property);
    return cache;
  }
  static bool Has(AutomationElement e, AutomationProperty property) {
    return Object.Equals(e.GetCachedPropertyValue(property),true);
  }
  static void Walk(AutomationElement parent, View view, int depth, int pid, CacheRequest cache) {
    if(depth>26 || view.visited>=480 || view.controls.Count>=100) { view.truncated=true; return; }
    var walker=TreeWalker.ControlViewWalker;
    var e=walker.GetFirstChild(parent,cache);
    while(e!=null) {
      if(++view.visited>480 || view.controls.Count>=100) { view.truncated=true; return; }
      var c=e.Cached;Tick("child");
      string role=c.ControlType.ProgrammaticName.Replace("ControlType.","");
      string name=Clean(c.Name,100);
      string id=c.AutomationId ?? "";
      if(c.IsPassword || Private.IsMatch(id) || Private.IsMatch(name)) {
        view.sensitive=true;
      } else if(c.ProcessId==pid && role!="TitleBar") {
        var b=c.BoundingRectangle;Tick("get label");
        int l=(int)b.Left-view.x, t=(int)b.Top-view.y, w=(int)b.Width, h=(int)b.Height;
        if(c.IsEnabled && !c.IsOffscreen && !b.IsEmpty && w>1 && h>1 && l>=0 && t>=0 &&
           (long)l+w<=view.width && (long)t+h<=view.height) {
          var item=new Item { label=name, role=role, x=l, y=t, width=w,height=h, element=e };
          object pattern;
          string guard="";
          if(role=="Edit") {
            // Never export field contents. A stable non-sensitive label identifies a writable field.
            if(Has(e,AutomationElement.IsValuePatternAvailableProperty) && e.TryGetCurrentPattern(ValuePattern.Pattern,out pattern) && !((ValuePattern)pattern).Current.IsReadOnly) {
              var value=((ValuePattern)pattern).Current.Value ?? "";
              guard=Convert.ToBase64String(editStamp.ComputeHash(Encoding.UTF8.GetBytes(value)));
              if(value.Length!=0 && name==Clean(value,100)) item.label="";
              item.actions.Add("set");
              if(String.IsNullOrEmpty(item.label)) item.label="Edit";
            }
          } else if(Has(e,AutomationElement.IsTogglePatternAvailableProperty) && e.TryGetCurrentPattern(TogglePattern.Pattern,out pattern)) {
            item.actions.Add("toggle"); item.state=((TogglePattern)pattern).Current.ToggleState.ToString();
          } else if(Has(e,AutomationElement.IsSelectionItemPatternAvailableProperty) && e.TryGetCurrentPattern(SelectionItemPattern.Pattern,out pattern)) {
            item.actions.Add("select"); item.state=((SelectionItemPattern)pattern).Current.IsSelected?"selected":"unselected";
          } else if(Has(e,AutomationElement.IsInvokePatternAvailableProperty)) item.actions.Add("invoke");
          if(Has(e,AutomationElement.IsScrollPatternAvailableProperty) && e.TryGetCurrentPattern(ScrollPattern.Pattern,out pattern) && ((ScrollPattern)pattern).Current.VerticallyScrollable) {
            item.actions.Add("scroll");
            item.state=((ScrollPattern)pattern).Current.VerticalScrollPercent.ToString("F1",System.Globalization.CultureInfo.InvariantCulture);
          }
          if(item.label.Length>0 && (item.actions.Count!=0 || role=="Text" || role=="Edit" || role=="Hyperlink")) {
            string runtime=String.Join(".",(int[])e.GetCachedPropertyValue(AutomationElement.RuntimeIdProperty));
            item.key=Digest(runtime+"|"+id+"|"+role+"|"+c.Name+"|"+l+","+t+","+w+","+h+"|"+String.Join(",",item.actions)+"|"+item.state+"|"+guard);
            view.controls.Add(item);Tick("added "+item.role+"");
          }
        }
        // An edit may expose its value again as a descendant Text node.
        if(role!="Edit") Walk(e,view,depth+1,pid,cache);
      }
      e=walker.GetNextSibling(e,cache);
    }
  }
  static View Observe(Request req, bool preview) {
    var h=Require(req);Tick("require");Tick("require");
    Rect r;
    if(!GetWindowRect(h,out r) || r.right<=r.left || r.bottom<=r.top) throw new Exception("target");
    var view=new View {x=r.left, y=r.top,width=r.right-r.left,height=r.bottom-r.top};
    var root=AutomationElement.FromHandle(h);Tick("fromHandle");
    if(root.Current.ProcessId!=req.target.pid) throw new Exception("target");
    Walk(root,view,0,req.target.pid,Properties());Tick("walk done");
    view.version=Digest(req.target.stamp+"|"+view.width+"x"+view.height+"|"+String.Join(";",view.controls.Select(i=>i.key)));
    if(preview && !view.sensitive && !view.truncated) view.preview=Frame(h,view);
    Rect now;
    if(Require(req)!=h || !GetWindowRect(h,out now) || !now.Equals(r)) throw new Exception("changed");
    return view;
  }
  static object Action(Request req) {
    var view=Observe(req,false);Tick("observe");
    if(req.version!=view.version) throw new Exception("changed");
    var matches=view.controls.Where(x=>x.key==req.key).ToList();
    if(matches.Count!=1) throw new Exception("changed");
    var c=matches[0];
    IntPtr h=Require(req);
    if(req.op=="point") {
      int x=view.x+c.x, y=view.y+c.y;
      var top=GetAncestor(WindowFromPoint(new Point {x=x+c.width/2,y=y+c.height/2}),2);
      return new { x=x, y=y, width=c.width, height=c.height, visible=top==h };
    }
    if(!c.actions.Contains(req.op) && !((req.op=="up" || req.op=="down") && c.actions.Contains("scroll"))) throw new Exception("unsupported");
    var e=c.element;
    if(e.Current.IsPassword || !e.Current.IsEnabled || e.Current.IsOffscreen || e.Current.ProcessId!=req.target.pid) throw new Exception("changed");
    string verified=null;
    // Once a native call starts it may already have taken effect. A failed read-back
    // must never cause an automatic replay or an alternate input path.
    try {
      if(req.op=="invoke") ((InvokePattern)e.GetCurrentPattern(InvokePattern.Pattern)).Invoke();
      else if(req.op=="select") {
        var p=(SelectionItemPattern)e.GetCurrentPattern(SelectionItemPattern.Pattern);
        p.Select(); if(p.Current.IsSelected) verified="selected";
      } else if(req.op=="toggle") {
        var p=(TogglePattern)e.GetCurrentPattern(TogglePattern.Pattern);
        var before=p.Current.ToggleState;
        p.Toggle(); if(p.Current.ToggleState!=before) verified="toggle";
      } else if(req.op=="set") {
        var p=(ValuePattern)e.GetCurrentPattern(ValuePattern.Pattern);Tick("value");
        if(p.Current.IsReadOnly || req.text==null || req.text.Length>2000) throw new Exception("unsupported");
        p.SetValue(req.text);Tick("write"); if(p.Current.Value==req.text) verified="value";
      } else if(req.op=="up" || req.op=="down") {
        var p=(ScrollPattern)e.GetCurrentPattern(ScrollPattern.Pattern);
        double before=p.Current.VerticalScrollPercent;
        p.Scroll(ScrollAmount.NoAmount,req.op=="up"?ScrollAmount.LargeDecrement:ScrollAmount.LargeIncrement);
        if(p.Current.VerticalScrollPercent!=before) verified="scrolled";
      } else throw new Exception("unsupported");
      System.Threading.Thread.Sleep(100);
      var after=Observe(req,false);Tick("after");
      return new {verified=verified ?? (after.version==view.version?"unconfirmed":"changed"),after=after};
    } catch { throw new Exception("unconfirmed"); }
  }
  public static void Run() {
    try {SetThreadDpiAwarenessContext(new IntPtr(-4));} catch {}
    var json=new JavaScriptSerializer { MaxJsonLength=5000000, RecursionLimit=32 };
    string line;
    while((line=Console.ReadLine())!=null) {
      try {
        var req=json.Deserialize<Request>(line);
        object result=req.op=="list" ? List(req) : req.op=="observe" ? (object)Observe(req,true) :
          req.op=="read" ? (object)Observe(req,false) : Action(req);
        Console.WriteLine(json.Serialize(new {ok=true, result=result}));
      } catch(Exception e) {
        string code=e.Message;
        if(!new[]{"unconfirmed","unsupported","target","changed"}.Contains(code)) code="unavailable";
        Console.WriteLine(json.Serialize(new {ok=false, error=code}));
      }
      Console.Out.Flush();
    }
  }
}
`
const {openFixture}=require('../../scripts/desktop-assist-fixture.cjs')
;(async()=>{
let a=await openFixture()
let child=spawn("powershell.exe",["-NoProfile","-NonInteractive","-Command","$ErrorActionPreference='Stop';[Console]::OutputEncoding=New-Object Text.UTF8Encoding($false);$source=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String([Console]::ReadLine())); Add-Type -TypeDefinition $source -ReferencedAssemblies System.Drawing,System.Web.Extensions,UIAutomationClient,UIAutomationTypes,WindowsBase,System.Core; [EastGenesisAssist]::Run()"],{windowsHide:true})
child.stderr.pipe(process.stderr)
child.stdin.write(Buffer.from(script).toString('base64')+'\n')
let rl=createInterface(child.stdout)
async function call(input){let result=new Promise(rs=>rl.once('line',l=>rs(JSON.parse(l))));child.stdin.write(JSON.stringify(input)+'\n');return (await result).result}
try{
 let target=(await call({op:'list'})).find(t=>t.pid===a.pid)
 let v=await call({op:'read',target})
 await call({op:'set',target,version:v.version,key:v.controls.find(c=>c.role==='Edit').key,text:'hello'})
 await call({op:'read',target})
}finally{child.kill();a.close()}
})()