// One page: a window without a frame, owned by the window of Solby, so it is always right above it and goes away with it.
using System;
using System.Collections;
using System.Collections.Generic;
using System.Drawing;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;

namespace Solby.Cinema {
  sealed class Pane : Form {
    readonly object id;
    readonly IntPtr owner;
    readonly bool secret;
    readonly Win.WinEventProc follow; // kept alive as long as the hook
    IntPtr hook;
    CoreWebView2Controller ctl;
    CoreWebView2 web;
    double x, y, w, h, radius; // where the page area is, in Solby's own pixels
    readonly List<RectangleF> holes = new List<RectangleF>(); // Solby's cards lie here: the window lets them show through
    bool want, full;

    public Pane(object id, IntPtr owner, bool secret) {
      this.id = id; this.owner = owner; this.secret = secret;
      FormBorderStyle = FormBorderStyle.None;
      ShowInTaskbar = false;
      StartPosition = FormStartPosition.Manual;
      BackColor = Color.Black;
      AutoScaleMode = AutoScaleMode.None;
      Win.SetWindowLongPtr(Handle, Win.GWLP_HWNDPARENT, owner);
      follow = (a, b, hwnd, obj, d, e, f) => { if (hwnd == owner && obj == 0) Place(); };
      uint pid, tid = Win.GetWindowThreadProcessId(owner, out pid);
      hook = Win.SetWinEventHook(Win.EVENT_OBJECT_LOCATIONCHANGE, Win.EVENT_OBJECT_LOCATIONCHANGE, IntPtr.Zero, follow, pid, tid, 0);
    }

    protected override bool ShowWithoutActivation => true;
    protected override CreateParams CreateParams { get { var p = base.CreateParams; p.ExStyle |= Win.WS_EX_TOOLWINDOW; return p; } }

    public async Task Start(CoreWebView2Environment env, string url) {
      var o = env.CreateCoreWebView2ControllerOptions();
      o.IsInPrivateModeEnabled = secret;
      ctl = await env.CreateCoreWebView2ControllerAsync(Handle, o);
      ctl.DefaultBackgroundColor = Color.Black;
      web = ctl.CoreWebView2;
      var s = web.Settings;
      s.IsStatusBarEnabled = false;
      s.AreHostObjectsAllowed = false;
      s.IsWebMessageEnabled = false;
      s.IsPasswordAutosaveEnabled = false;
      s.IsGeneralAutofillEnabled = false;
      s.AreDevToolsEnabled = Hub.Debug;
      web.DocumentTitleChanged += (a, e) => Pipe.Say("title", id, "text", web.DocumentTitle);
      web.SourceChanged += (a, e) => Pipe.Say("url", id, "url", web.Source);
      web.HistoryChanged += (a, e) => Pipe.Say("history", id, "back", web.CanGoBack, "forward", web.CanGoForward);
      web.NavigationStarting += (a, e) => Pipe.Say("loading", id, "on", true, "url", e.Uri);
      web.NavigationCompleted += (a, e) => Pipe.Say("loading", id, "on", false, "ok", e.IsSuccess, "error", e.IsSuccess ? null : e.WebErrorStatus.ToString());
      web.FaviconChanged += (a, e) => Pipe.Say("icon", id, "url", web.FaviconUri);
      web.IsDocumentPlayingAudioChanged += (a, e) => Pipe.Say("sound", id, "on", web.IsDocumentPlayingAudio);
      web.ContainsFullScreenElementChanged += (a, e) => { full = web.ContainsFullScreenElement; Place(); Pipe.Say("full", id, "on", full); };
      web.WindowCloseRequested += (a, e) => Close();
      web.ProcessFailed += (a, e) => Pipe.Say("gone", id, "kind", e.ProcessFailedKind.ToString());
      ctl.GotFocus += (a, e) => Pipe.Say("focus", id, "on", true);
      ctl.LostFocus += (a, e) => Pipe.Say("focus", id, "on", false);
      Place();
      web.Navigate(url);
    }

    public async Task Obey(string c, Dictionary<string, object> m) {
      if (c == "rect") Rect(m);
      else if (c == "close") Close();
      else if (web == null) return;
      else if (c == "go") web.Navigate((string)m["url"]);
      else if (c == "back") web.GoBack();
      else if (c == "forward") web.GoForward();
      else if (c == "reload") web.Reload();
      else if (c == "stop") web.Stop();
      else if (c == "mute") web.IsMuted = (bool)m["on"];
      else if (c == "focus") { Win.SetForegroundWindow(Handle); ctl.MoveFocus(CoreWebView2MoveFocusReason.Programmatic); }
      else if (c == "eval" && Hub.Debug) Pipe.Say("value", id, "n", m["n"], "json", await web.ExecuteScriptAsync((string)m["js"]));
      else if (c == "call" && Hub.Debug) Pipe.Say("value", id, "n", m["n"], "json", await web.CallDevToolsProtocolMethodAsync((string)m["method"], (string)m["json"]));
    }

    static double Num(Dictionary<string, object> m, string k) => m.TryGetValue(k, out var v) ? Convert.ToDouble(v) : 0;

    public void Rect(Dictionary<string, object> m) {
      if (m.ContainsKey("w")) { x = Num(m, "x"); y = Num(m, "y"); w = Num(m, "w"); h = Num(m, "h"); radius = Num(m, "radius"); }
      if (m.TryGetValue("holes", out var v) && v is IEnumerable list) {
        holes.Clear();
        foreach (var o in list) if (o is Dictionary<string, object> r) holes.Add(new RectangleF((float)Num(r, "x"), (float)Num(r, "y"), (float)Num(r, "w"), (float)Num(r, "h")));
      }
      if (m.TryGetValue("show", out var on)) want = (bool)on;
      Place();
    }

    void Place() {
      if (IsDisposed) return;
      var scale = Win.GetDpiForWindow(owner) / 96.0;
      Rectangle r;
      if (full) r = Screen.FromHandle(owner).Bounds;
      else {
        var o = new Win.POINT();
        Win.ClientToScreen(owner, ref o);
        r = new Rectangle(o.X + (int)Math.Round(x * scale), o.Y + (int)Math.Round(y * scale), Math.Max(1, (int)Math.Round(w * scale)), Math.Max(1, (int)Math.Round(h * scale)));
      }
      var shown = want && !Win.IsIconic(owner);
      Win.SetWindowPos(Handle, IntPtr.Zero, r.X, r.Y, r.Width, r.Height, Win.SWP_NOZORDER | Win.SWP_NOACTIVATE | (shown ? Win.SWP_SHOWWINDOW : Win.SWP_HIDEWINDOW));
      Shape(r, scale);
      if (ctl == null) return;
      ctl.Bounds = new Rectangle(0, 0, r.Width, r.Height);
      ctl.IsVisible = shown;
    }

    void Shape(Rectangle r, double k) {
      if (full || (holes.Count == 0 && radius <= 0)) { Win.SetWindowRgn(Handle, IntPtr.Zero, true); return; }
      var d = (int)Math.Round(radius * 2 * k);
      var all = Win.CreateRoundRectRgn(0, 0, r.Width + 1, r.Height + 1, d, d);
      foreach (var q in holes) {
        var cut = Win.CreateRectRgn((int)Math.Floor((q.X - x) * k), (int)Math.Floor((q.Y - y) * k), (int)Math.Ceiling((q.Right - x) * k), (int)Math.Ceiling((q.Bottom - y) * k));
        Win.CombineRgn(all, all, cut, Win.RGN_DIFF);
        Win.DeleteObject(cut);
      }
      Win.SetWindowRgn(Handle, all, true); // the system owns the region from here on
    }

    protected override void Dispose(bool all) {
      if (hook != IntPtr.Zero) { Win.UnhookWinEvent(hook); hook = IntPtr.Zero; }
      if (all && ctl != null) { ctl.Close(); ctl = null; web = null; }
      base.Dispose(all);
    }
  }
}
