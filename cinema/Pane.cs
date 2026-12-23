// One page: a window without a frame, owned by the window of Solby, so it is always right above it and goes away with it.
using System;
using System.Collections;
using System.Collections.Generic;
using System.Drawing;
using System.Linq;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;

namespace Solby.Cinema {
  sealed class Pane : Form {
    readonly object id;
    readonly IntPtr owner;
    readonly uint ownerPid, ownerThread;
    readonly bool secret;
    readonly Win.WinEventProc follow; // kept alive as long as the hook
    IntPtr hook;
    CoreWebView2Controller ctl;
    CoreWebView2 web;
    double x, y, w, h, radius; // where the page area is, in Solby's own pixels
    struct Hole { public double X, Y, W, H, R; }
    readonly List<Hole> holes = new List<Hole>(); // Solby's cards lie here: the window lets them show through
    bool want, full, leaving;
    string shape = "";

    public Pane(object id, IntPtr owner, bool secret) {
      this.id = id; this.owner = owner; this.secret = secret;
      FormBorderStyle = FormBorderStyle.None;
      ShowInTaskbar = false;
      StartPosition = FormStartPosition.Manual;
      BackColor = Color.Black;
      AutoScaleMode = AutoScaleMode.None;
      Win.SetWindowLongPtr(Handle, Win.GWLP_HWNDPARENT, owner);
      ownerThread = Win.GetWindowThreadProcessId(owner, out ownerPid);
      follow = (a, b, hwnd, obj, d, e, f) => { if (hwnd == owner && obj == 0) Place(); };
      hook = Win.SetWinEventHook(Win.EVENT_OBJECT_LOCATIONCHANGE, Win.EVENT_OBJECT_LOCATIONCHANGE, IntPtr.Zero, follow, ownerPid, ownerThread, 0);
    }

    protected override bool ShowWithoutActivation => true;
    protected override CreateParams CreateParams { get { var p = base.CreateParams; p.ExStyle |= Win.WS_EX_TOOLWINDOW; return p; } }

    public async Task Start(CoreWebView2Environment env, string url) {
      var o = env.CreateCoreWebView2ControllerOptions();
      o.IsInPrivateModeEnabled = secret;
      ctl = await env.CreateCoreWebView2ControllerAsync(Handle, o);
      if (leaving) { ctl.Close(); ctl = null; return; }
      ctl.DefaultBackgroundColor = Color.Black;
      web = ctl.CoreWebView2;
      Manners.Teach(id, env, web, secret, owner);
      web.DocumentTitleChanged += (a, e) => Pipe.Say("title", id, "text", web.DocumentTitle);
      web.SourceChanged += (a, e) => Pipe.Say("url", id, "url", web.Source);
      web.HistoryChanged += (a, e) => Pipe.Say("history", id, "back", web.CanGoBack, "forward", web.CanGoForward);
      web.NavigationStarting += (a, e) => { if (!e.Cancel) Pipe.Say("loading", id, "on", true); };
      web.DOMContentLoaded += (a, e) => Pipe.Say("loading", id, "on", false, "ok", true);
      web.NavigationCompleted += (a, e) => Pipe.Say("loading", id, "on", false, "ok", e.IsSuccess, "error", e.IsSuccess ? null : e.WebErrorStatus.ToString());
      web.FaviconChanged += (a, e) => Pipe.Say("icon", id, "url", web.FaviconUri);
      web.IsDocumentPlayingAudioChanged += (a, e) => Pipe.Say("sound", id, "on", web.IsDocumentPlayingAudio);
      web.ContainsFullScreenElementChanged += (a, e) => { full = web.ContainsFullScreenElement; Place(); Pipe.Say("full", id, "on", full); };
      web.WindowCloseRequested += (a, e) => Quit();
      web.ProcessFailed += (a, e) => { if (e.ProcessFailedKind == CoreWebView2ProcessFailedKind.BrowserProcessExited || e.ProcessFailedKind == CoreWebView2ProcessFailedKind.RenderProcessExited) Pipe.Say("gone", id, "kind", e.ProcessFailedKind.ToString()); };
      ctl.ZoomFactorChanged += (a, e) => Pipe.Say("zoom", id, "by", ctl.ZoomFactor);
      ctl.GotFocus += (a, e) => Pipe.Say("focus", id, "on", true);
      ctl.LostFocus += (a, e) => Pipe.Say("focus", id, "on", false);
      ctl.AcceleratorKeyPressed += Key;
      Place();
      Pipe.Say("opened", id);
      web.Navigate(url);
    }

    // Keys that belong to the browser (a new tab, the address bar) go to Solby; the rest stays with the page.
    void Key(object sender, CoreWebView2AcceleratorKeyPressedEventArgs e) {
      if (e.KeyEventKind != CoreWebView2KeyEventKind.KeyDown && e.KeyEventKind != CoreWebView2KeyEventKind.SystemKeyDown) return;
      bool Down(int k) => (Win.GetKeyState(k) & 0x8000) != 0;
      var c = Down(0x11); var s = Down(0x10); var a = Down(0x12);
      if (!Rules.Keys.Contains((c ? "c" : "") + (s ? "s" : "") + (a ? "a" : "") + ":" + e.VirtualKey)) return;
      e.Handled = true;
      Win.AllowSetForegroundWindow(ownerPid); // Solby may take the keyboard for its address bar
      Pipe.Say("key", id, "vk", e.VirtualKey, "c", c, "s", s, "a", a);
    }

    public async Task Obey(string c, Dictionary<string, object> m) {
      if (c == "rect") { Rect(m); return; }
      if (c == "close") { Quit(); return; }
      if (web == null) return;
      switch (c) {
        case "go": web.Navigate((string)m["url"]); break;
        case "back": web.GoBack(); break;
        case "forward": web.GoForward(); break;
        case "reload": web.Reload(); break;
        case "stop": web.Stop(); break;
        case "mute": web.IsMuted = (bool)m["on"]; break;
        case "zoom": ctl.ZoomFactor = Math.Max(0.25, Math.Min(5, Num(m, "by"))); break;
        case "unfull": await web.ExecuteScriptAsync("document.fullscreenElement&&document.exitFullscreen()"); break;
        case "focus": Focus1(); break;
        case "forget": await Forget((string)m["origin"]); break;
        case "eval": if (Rules.Debug) Pipe.Say("value", id, "n", m["n"], "json", await web.ExecuteScriptAsync((string)m["js"])); break;
        case "call": if (Rules.Debug) Pipe.Say("value", id, "n", m["n"], "json", await web.CallDevToolsProtocolMethodAsync((string)m["method"], (string)m["json"])); break;
      }
    }

    // Windows lets only the program in front hand over the keyboard: for a moment the two share their input.
    void Focus1() {
      var me = Win.GetCurrentThreadId();
      Win.AttachThreadInput(me, ownerThread, true);
      Win.SetForegroundWindow(Handle);
      Win.AttachThreadInput(me, ownerThread, false);
      ctl.MoveFocus(CoreWebView2MoveFocusReason.Programmatic);
    }

    async Task Forget(string origin) {
      await web.CallDevToolsProtocolMethodAsync("Storage.clearDataForOrigin", "{\"origin\":\"" + new Uri(origin).GetLeftPart(UriPartial.Authority) + "\",\"storageTypes\":\"all\"}");
      foreach (var k in await web.CookieManager.GetCookiesAsync(origin)) web.CookieManager.DeleteCookie(k);
      web.Reload();
    }

    static double Num(Dictionary<string, object> m, string k) => m.TryGetValue(k, out var v) && v != null ? Convert.ToDouble(v) : 0;

    public void Rect(Dictionary<string, object> m) {
      if (m.ContainsKey("w")) { x = Num(m, "x"); y = Num(m, "y"); w = Num(m, "w"); h = Num(m, "h"); radius = Num(m, "radius"); }
      if (m.TryGetValue("holes", out var v) && v is IEnumerable list) {
        holes.Clear();
        foreach (var r in list.OfType<Dictionary<string, object>>()) holes.Add(new Hole { X = Num(r, "x"), Y = Num(r, "y"), W = Num(r, "w"), H = Num(r, "h"), R = Num(r, "r") });
      }
      if (m.TryGetValue("show", out var on)) want = (bool)on;
      Place();
    }

    void Place() {
      if (IsDisposed || leaving) return;
      var scale = Win.GetDpiForWindow(owner) / 96.0;
      Rectangle r;
      if (full) r = Screen.FromHandle(owner).Bounds;
      else {
        var o = new Win.POINT();
        Win.ClientToScreen(owner, ref o);
        r = new Rectangle(o.X + (int)Math.Round(x * scale), o.Y + (int)Math.Round(y * scale), Math.Max(1, (int)Math.Round(w * scale)), Math.Max(1, (int)Math.Round(h * scale)));
      }
      var shown = want && ctl != null && !Win.IsIconic(owner);
      if (!shown && !Win.IsIconic(owner)) GiveBack();
      Shape(r, scale);
      Win.SetWindowPos(Handle, IntPtr.Zero, r.X, r.Y, r.Width, r.Height, Win.SWP_NOZORDER | Win.SWP_NOACTIVATE | (shown ? Win.SWP_SHOWWINDOW : Win.SWP_HIDEWINDOW));
      if (ctl == null) return;
      var b = new Rectangle(0, 0, r.Width, r.Height);
      if (ctl.Bounds != b) ctl.Bounds = b;
      if (ctl.IsVisible != shown) ctl.IsVisible = shown;
    }

    void Shape(Rectangle r, double k) {
      var now = full ? "full" : string.Join("|", new[] { r.Width, r.Height, k, radius, x, y }.Concat(holes.SelectMany(q => new[] { q.X, q.Y, q.W, q.H, q.R })));
      if (now == shape) return; // the window only moved
      shape = now;
      if (full || (holes.Count == 0 && radius <= 0)) { Win.SetWindowRgn(Handle, IntPtr.Zero, true); return; }
      IntPtr Round(double l, double t, double w1, double h1, double rad) {
        int L = (int)Math.Round(l * k), T = (int)Math.Round(t * k), R = (int)Math.Round((l + w1) * k), B = (int)Math.Round((t + h1) * k), d = (int)Math.Round(rad * 2 * k);
        return d > 0 ? Win.CreateRoundRectRgn(L, T, R + 1, B + 1, d, d) : Win.CreateRectRgn(L, T, R, B);
      }
      var all = Round(0, 0, r.Width / k, r.Height / k, radius);
      foreach (var q in holes) {
        var cut = Round(q.X - x, q.Y - y, q.W, q.H, q.R);
        Win.CombineRgn(all, all, cut, Win.RGN_DIFF);
        Win.DeleteObject(cut);
      }
      Win.SetWindowRgn(Handle, all, true); // the system owns the region from here on
    }

    // The window with the keyboard is going away: Solby gets it, not whatever program happens to be next.
    void GiveBack() { if (Win.GetForegroundWindow() == Handle) Win.SetForegroundWindow(owner); }

    public void Quit() { if (leaving) return; GiveBack(); leaving = true; Close(); }

    // Alt+F4 over the film means Solby, not this window.
    protected override void OnFormClosing(FormClosingEventArgs e) {
      if (!leaving && e.CloseReason == CloseReason.UserClosing) { e.Cancel = true; Win.PostMessage(owner, Win.WM_CLOSE, IntPtr.Zero, IntPtr.Zero); }
      base.OnFormClosing(e);
    }

    protected override void Dispose(bool all) {
      if (hook != IntPtr.Zero) { Win.UnhookWinEvent(hook); hook = IntPtr.Zero; }
      if (all && ctl != null) { ctl.Close(); ctl = null; web = null; }
      base.Dispose(all);
    }
  }
}
