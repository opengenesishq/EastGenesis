// This worker uses the Windows UI Automation API directly. It never activates a
// window, posts keyboard/mouse messages, reads the clipboard, or captures a monitor.
// Data enters only via a typed JSON pipe. No generated scripts or task text on argv.
export const WINDOWS_WORKER_SOURCE = String.raw`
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
  [DllImport("user32.dll")] static extern IntPtr GetWindowDpiAwarenessContext(IntPtr hwnd);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr hwnd,int attr,out int value,int size);
  public class Target {
    public long hwnd;
    public int pid;
    public string stamp, app, title;
  }
  public class Request {
    public string op, key, text, version;
    public string[] scopes;
    public bool locate;
    public int self;
    public Target target;
  }
  public class Item {
    public string key, scope, label, role, state;
    public int x,y,width,height;
    public List<string> actions = new List<string>();
    [ScriptIgnore] public AutomationElement element;
    [ScriptIgnore] public string editGuard;
    [ScriptIgnore] public string toggleState;
    [ScriptIgnore] public bool? selected;
    [ScriptIgnore] public double? scroll;
  }
  public class View {
    public int x,y,width,height;
    public string preview, version;
    public List<Item> controls = new List<Item>();
    public bool truncated;
    [ScriptIgnore] public int visited, documents;
    [ScriptIgnore] public bool sensitive, stateOnly;
    [ScriptIgnore] public List<Rect> fields=new List<Rect>();
    [ScriptIgnore] public Rect? document;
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
      return new Target { hwnd=h.ToInt64(), pid=(int)pid, app=p.ProcessName, title=Clean(title.ToString(),2048),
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
  static void MaskLocalPreview(Graphics g, View view, int width, int height) {
    double sx=(double)width/view.width, sy=(double)height/view.height;
    using(var shade=new SolidBrush(Color.FromArgb(220,228,235))) {
      // A selected browser tab does not confer an interest in tabs, browser
      // controls, the URL bar or the favourites bar above the document.
      if(view.document.HasValue) {
        var r=view.document.Value;
        int x=(int)Math.Ceiling(r.left*sx)+2,y=(int)Math.Ceiling(r.top*sy)+2;
        int right=(int)Math.Floor(r.right*sx)-2,bottom=(int)Math.Floor(r.bottom*sy)-2;
        if(x>=right || y>=bottom) throw new Exception("unsupported");
        g.FillRectangle(shade,0,0,width,y);
        g.FillRectangle(shade,0,bottom,width,height-bottom);
        g.FillRectangle(shade,0,y,x,bottom-y);
        g.FillRectangle(shade,right,y,width-right,bottom-y);
      }
      // Paint before any resampling or JPEG encoding. Pad outwards so glyphs
      // and selection handles do not bleed through at a fractional DPI.
      foreach(var r in view.fields) {
        int x=(int)Math.Floor(r.left*sx)-3,y=(int)Math.Floor(r.top*sy)-3;
        g.FillRectangle(shade,x,y,(int)Math.Ceiling(r.right*sx)-x+3,(int)Math.Ceiling(r.bottom*sy)-y+3);
      }
    }
  }
  static string Frame(IntPtr h, View view) {
    if(view.width>6000 || view.height>4500 || (long)view.width*view.height>18000000) return null;
    IntPtr previous=IntPtr.Zero;
    try {
      // Legacy applications paint in their own logical units, even if our
      // UIA tree and the overlay use physical pixels. Never include unpainted
      // padding in the preview or normalize a point against the wrong size.
      previous=SetThreadDpiAwarenessContext(GetWindowDpiAwarenessContext(h));
      Rect painted;
      if(previous==IntPtr.Zero || !GetWindowRect(h,out painted)) return null;
      int pw=painted.right-painted.left, ph=painted.bottom-painted.top;
      if(pw<1 || ph<1 || pw>6000 || ph>4500 || (long)pw*ph>18000000 ||
        Math.Abs(((double)pw*view.height)/(ph*view.width)-1)>0.02) return null;
      using(var image=new Bitmap(pw,ph,PixelFormat.Format24bppRgb)) {
        using(var g=Graphics.FromImage(image)) {
          var dc=g.GetHdc();
          try { if(!PrintWindow(h,dc,2)) return null; } finally { g.ReleaseHdc(dc); }
          MaskLocalPreview(g,view,pw,ph);
        }
        double scale=Math.Min(1,Math.Min(1350.0/pw,1000.0/ph));
        int w=Math.Max(1,(int)(pw*scale)), ht=Math.Max(1,(int)(ph*scale));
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
    finally {if(previous!=IntPtr.Zero) SetThreadDpiAwarenessContext(previous);}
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
  static readonly Regex Browser = new Regex(@"^(chrome|msedge|firefox|brave|vivaldi|opera|chromium|arc)$",RegexOptions.CultureInvariant|RegexOptions.IgnoreCase);
  static void Walk(AutomationElement parent, View view, int depth, int pid, CacheRequest cache, bool seekDocument) {
    if(depth>26 || view.visited>=480 || view.controls.Count>=100) { view.truncated=true; return; }
    var walker=TreeWalker.ControlViewWalker;
    var e=walker.GetFirstChild(parent,cache);
    while(e!=null) {
      if(++view.visited>480 || view.controls.Count>=100) { view.truncated=true; return; }
      var c=e.Cached;
      string role=c.ControlType.ProgrammaticName.Replace("ControlType.","");
      string name=Clean(c.Name,100);
      string id=c.AutomationId ?? "";
      if (seekDocument) {
        if (c.ProcessId==pid && role!="TitleBar" && role!="Edit" && !c.IsPassword) {
          if (role=="Document" && c.IsEnabled && !c.IsOffscreen && !c.BoundingRectangle.IsEmpty) {
            view.documents++;
            var box=c.BoundingRectangle;
            var doc=new Rect {left=(int)Math.Ceiling(box.Left-view.x),top=(int)Math.Ceiling(box.Top-view.y),
              right=(int)Math.Floor(box.Right-view.x),bottom=(int)Math.Floor(box.Bottom-view.y)};
            if(doc.left<0 || doc.top<0 || doc.right>view.width || doc.bottom>view.height ||
                doc.left>=doc.right || doc.top>=doc.bottom) view.sensitive=true;
            else view.document=doc;
            Walk(e,view,depth+1,pid,cache,false);
          } else if (role!="Document") Walk(e,view,depth+1,pid,cache,true);
        }
      } else if(c.IsPassword || Private.IsMatch(id) || Private.IsMatch(name)) {
        view.sensitive=true;
      } else if(c.ProcessId==pid && role!="TitleBar" && !(view.stateOnly && role=="Edit")) {
        var b=c.BoundingRectangle;
        int l=(int)b.Left-view.x, t=(int)b.Top-view.y, w=(int)b.Width, h=(int)b.Height;
        if(role=="Edit" && !c.IsOffscreen) {
          if(b.IsEmpty || w<=1 || h<=1 || l<0 || t<0 || (long)l+w>view.width || (long)t+h>view.height)
            view.sensitive=true;
          else view.fields.Add(new Rect { left=l,top=t,right=l+w,bottom=t+h });
        }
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
              item.editGuard=guard;
              if(value.Length!=0 && name==Clean(value,100)) item.label="";
              item.actions.Add("set");
              if(String.IsNullOrEmpty(item.label)) item.label="Edit";
            } else item.label="";
          } else if(Has(e,AutomationElement.IsTogglePatternAvailableProperty) && e.TryGetCurrentPattern(TogglePattern.Pattern,out pattern)) {
            item.actions.Add("toggle"); item.state=item.toggleState=((TogglePattern)pattern).Current.ToggleState.ToString();
          } else if(Has(e,AutomationElement.IsSelectionItemPatternAvailableProperty) && e.TryGetCurrentPattern(SelectionItemPattern.Pattern,out pattern)) {
            item.actions.Add("select"); item.selected=((SelectionItemPattern)pattern).Current.IsSelected; item.state=item.selected.Value?"selected":"unselected";
          } else if(Has(e,AutomationElement.IsInvokePatternAvailableProperty)) item.actions.Add("invoke");
          if(Has(e,AutomationElement.IsScrollPatternAvailableProperty) && e.TryGetCurrentPattern(ScrollPattern.Pattern,out pattern) && ((ScrollPattern)pattern).Current.VerticallyScrollable) {
            item.actions.Add("scroll");
            item.scroll=((ScrollPattern)pattern).Current.VerticalScrollPercent;
            if(item.state==null) item.state=item.scroll.Value.ToString("F1",System.Globalization.CultureInfo.InvariantCulture);
          }
          if(item.label.Length>0 && (item.actions.Count!=0 || role=="Text" || role=="Edit" || role=="Hyperlink")) {
            string runtime=String.Join(".",(int[])e.GetCachedPropertyValue(AutomationElement.RuntimeIdProperty));
            // State and edit contents change after a verified action. Keep only
            // the same named UIA element in a user-selected disclosure scope.
            item.scope=Digest(runtime+"|"+id.Length+":"+id+"|"+role+"|"+item.label.Length+":"+item.label+"|"+String.Join(",",item.actions));
            item.key=Digest(runtime+"|"+id+"|"+role+"|"+c.Name+"|"+l+","+t+","+w+","+h+"|"+String.Join(",",item.actions)+"|"+item.state+"|"+item.scroll+"|"+guard);
            view.controls.Add(item);
          }
        }
        // An edit may expose its value again as a descendant Text node.
        if(role!="Edit" && role!="Document") Walk(e,view,depth+1,pid,cache,false);
      }
      e=walker.GetNextSibling(e,cache);
    }
  }
  static View Observe(Request req, bool preview) {
    var h=Require(req);
    Rect r;
    if(!GetWindowRect(h,out r) || r.right<=r.left || r.bottom<=r.top) throw new Exception("target");
    var view=new View {x=r.left, y=r.top,width=r.right-r.left,height=r.bottom-r.top};
    view.stateOnly=req.op=="practice" || (req.op=="checklist" && req.version==null);
    var root=AutomationElement.FromHandle(h);
    if(root.Current.ProcessId!=req.target.pid) throw new Exception("target");
    bool browser=Browser.IsMatch(req.target.app);
    Walk(root,view,0,req.target.pid,Properties(),browser);
    // Chrome can expose its top-level window before its accessibility document.
    // Signal this only before the first frame. An ambiguous, incomplete or
    // changed tree, or a failed post-capture check, is never a warm-up signal.
    if (browser && view.documents!=1) {
      if (preview && req.op=="observe" && view.documents==0 && !view.truncated && !view.sensitive &&
          String.Equals(req.target.app,"chrome",StringComparison.OrdinalIgnoreCase)) {
        Rect checkedBounds;
        if(Require(req)!=h || !GetWindowRect(h,out checkedBounds) || !checkedBounds.Equals(r))
          throw new Exception("changed");
        throw new Exception("browser-pending");
      }
      throw new Exception("unsupported");
    }
    var masks=String.Join(";",view.fields.Select(f=>f.left+","+f.top+","+f.right+","+f.bottom));
    var clip=view.document.HasValue ? view.document.Value.left+","+view.document.Value.top+","+view.document.Value.right+","+view.document.Value.bottom : "";
    view.version=Digest(req.target.stamp+"|"+view.width+"x"+view.height+"|"+view.sensitive+"|"+view.truncated+"|"+masks+"|"+clip+"|"+String.Join(";",view.controls.Select(i=>i.key)));
    if(preview && !view.sensitive && !view.truncated) {
      view.preview=Frame(h,view);
      // Drop the local image if a password field or any other observable
      // change appeared while the application was painting it.
      if(view.preview!=null && Observe(req,false).version!=view.version) throw new Exception("changed");
    }
    Rect now;
    if(Require(req)!=h || !GetWindowRect(h,out now) || !now.Equals(r)) throw new Exception("changed");
    return view;
  }
  // Only one exact non-edit control state crosses this process boundary.
  // Ambiguous matches and incomplete accessibility trees cannot give feedback.
  static string Practice(Request req) {
    var view=Observe(req,false);
    if(view.truncated || view.sensitive || String.IsNullOrEmpty(req.key)) throw new Exception("changed");
    var matches=view.controls.Where(c=>c.scope==req.key).ToList();
    if(matches.Count!=1 || matches[0].actions.Contains("set")) throw new Exception("changed");
    var item=matches[0];
    if(item.toggleState!=null || item.selected.HasValue || item.scroll.HasValue) return item.state;
    throw new Exception("unsupported");
  }
  // Observe all selected states in one pass. Do not render an image, return
  // a control tree or read out an edit value across the process boundary.
  static object Checklist(Request req) {
    if(req.scopes==null || req.scopes.Length<1 || req.scopes.Length>6 ||
        req.scopes.Distinct().Count()!=req.scopes.Length) throw new Exception("unsupported");
    var view=Observe(req,false);
    if(view.sensitive || view.truncated || (req.version!=null && req.version!=view.version))
      throw new Exception("changed");
    var states=new List<string>();
    var cells=new List<object>();
    foreach(string scope in req.scopes) {
      if(String.IsNullOrEmpty(scope)) throw new Exception("unsupported");
      var matches=view.controls.Where(c=>c.scope==scope).ToList();
      if(matches.Count!=1) throw new Exception("changed");
      var item=matches[0];
      if(item.actions.Contains("set") || (item.toggleState==null && !item.selected.HasValue && !item.scroll.HasValue))
        throw new Exception("unsupported");
      states.Add(item.state);
      if(req.locate) {
        // Relative quintiles only; never export a desktop origin, label,
        // pixel buffer, edit values or a fresh control handle.
        int col=(int)(5.0*(item.x+item.width/2.0)/view.width);
        int row=(int)(5.0*(item.y+item.height/2.0)/view.height);
        if(col<0 || row<0 || col>=5 || row>=5) throw new Exception("changed");
        cells.Add(new {column=col,row=row});
      }
    }
    if(req.locate) return new {states=states.ToArray(),positions=cells.ToArray()};
    return states.ToArray();
  }
  static object Action(Request req) {
    var view=Observe(req,false);
    if(req.version!=view.version) throw new Exception("changed");
    var matches=view.controls.Where(x=>x.key==req.key).ToList();
    if(matches.Count!=1) throw new Exception("changed");
    var c=matches[0];
    IntPtr h=Require(req);
    if(req.op=="point") {
      int x=view.x+c.x, y=view.y+c.y;
      var top=GetAncestor(WindowFromPoint(new Point {x=x+c.width/2,y=y+c.height/2}),2);
      uint topPid=0;
      if(top!=IntPtr.Zero) GetWindowThreadProcessId(top,out topPid);
      return new { x=x, y=y, width=c.width, height=c.height, visible=top==h,
        coveredByAssist=topPid==req.self, hiddenDesktop=top==IntPtr.Zero };
    }
    if(!c.actions.Contains(req.op) && !((req.op=="up" || req.op=="down") && c.actions.Contains("scroll"))) throw new Exception("unsupported");
    var e=c.element;
    if(e.Current.IsPassword || !e.Current.IsEnabled || e.Current.IsOffscreen || e.Current.ProcessId!=req.target.pid) throw new Exception("changed");
    // One native mutation only. Chromium may return before accessibility
    // state catches up. Never equate a changed neighbour with a verified edit.
    string expected=req.op=="set" && req.text!=null
      ? Convert.ToBase64String(editStamp.ComputeHash(Encoding.UTF8.GetBytes(req.text))) : null;
    try {
      if(req.op=="invoke") ((InvokePattern)e.GetCurrentPattern(InvokePattern.Pattern)).Invoke();
      else if(req.op=="select") ((SelectionItemPattern)e.GetCurrentPattern(SelectionItemPattern.Pattern)).Select();
      else if(req.op=="toggle") ((TogglePattern)e.GetCurrentPattern(TogglePattern.Pattern)).Toggle();
      else if(req.op=="set") {
        var p=(ValuePattern)e.GetCurrentPattern(ValuePattern.Pattern);
        if(p.Current.IsReadOnly || req.text==null || req.text.Length>2000) throw new Exception("unsupported");
        p.SetValue(req.text);
      } else if(req.op=="up" || req.op=="down") {
        var p=(ScrollPattern)e.GetCurrentPattern(ScrollPattern.Pattern);
        p.Scroll(ScrollAmount.NoAmount,req.op=="up"?ScrollAmount.LargeDecrement:ScrollAmount.LargeIncrement);
      } else throw new Exception("unsupported");
      foreach(int ms in new[]{100,140,240}) {
        System.Threading.Thread.Sleep(ms);
        var after=Observe(req,false);
        if(req.op=="invoke") {
          if(after.version!=view.version) return new {verified="changed",after=after};
          continue;
        }
        var same=after.controls.Where(x=>x.scope==c.scope).ToList();
        if(same.Count!=1) throw new Exception("unconfirmed");
        var latest=same[0];
        if(req.op=="set" && expected!=null && latest.editGuard==expected)
          return new {verified="value",after=after};
        if(req.op=="toggle" && latest.toggleState!=null && c.toggleState!=null && latest.toggleState!=c.toggleState)
          return new {verified="toggle",after=after};
        if(req.op=="select" && latest.selected==true) return new {verified="selected",after=after};
        if(latest.scroll.HasValue && c.scroll.HasValue &&
          (req.op=="down" && latest.scroll.Value>c.scroll.Value || req.op=="up" && latest.scroll.Value<c.scroll.Value))
          return new {verified="scrolled",after=after};
      }
      throw new Exception("unconfirmed");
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
          req.op=="read" ? (object)Observe(req,false) : req.op=="practice" ? (object)Practice(req) :
          req.op=="checklist" ? (object)Checklist(req) : Action(req);
        Console.WriteLine(json.Serialize(new {ok=true, result=result}));
      } catch(Exception e) {
        string code=e.Message;
        if(!new[]{"unconfirmed","unsupported","target","changed","browser-pending"}.Contains(code)) code="unavailable";
        Console.WriteLine(json.Serialize(new {ok=false, error=code}));
      }
      Console.Out.Flush();
    }
  }
}
`
