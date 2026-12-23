// The same manners for a page over a tab and for a sign-in window: what a site may open, where it may go, what it may ask.
using System;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;

namespace Solby.Cinema {
  static class Manners {
    public static void Teach(object id, CoreWebView2Environment env, CoreWebView2 web, bool secret, IntPtr owner, Pane over) {
      var s = web.Settings;
      s.IsStatusBarEnabled = false;
      s.AreHostObjectsAllowed = false;
      s.IsWebMessageEnabled = false;
      s.IsPasswordAutosaveEnabled = false;
      s.IsGeneralAutofillEnabled = false;
      s.AreDevToolsEnabled = Rules.Debug;
      if (Directory.Exists(Rules.Downloads)) web.Profile.DefaultDownloadFolderPath = Rules.Downloads;

      string going = null;
      web.NavigationStarting += (a, e) => {
        var net = e.Uri.StartsWith("http:", StringComparison.OrdinalIgnoreCase) || e.Uri.StartsWith("https:", StringComparison.OrdinalIgnoreCase);
        if (!net) { if (!e.Uri.StartsWith("about:blank", StringComparison.OrdinalIgnoreCase)) e.Cancel = true; return; }
        // Wherever a page leads in its own window, it stays there: a bank or a sign-in would lose its way in another one. Solby looks at every address (film.js url).
        going = e.Uri;
      };

      web.NewWindowRequested += async (a, e) => {
        if (!e.IsUserInitiated) { e.Handled = true; return; } // nobody clicked
        // A new window with an address is a tab of Solby. A small one, an empty one that the page will fill, or one for signing in or paying
        // is a real window, tied to the page that opened it.
        var tab = !e.WindowFeatures.HasSize && !string.IsNullOrEmpty(e.Uri) && !e.Uri.StartsWith("about:blank", StringComparison.OrdinalIgnoreCase) && !Rules.Pays(e.Uri);
        if (tab) { e.Handled = true; Pipe.Say("new", id, "url", e.Uri); return; }
        using (e.GetDeferral()) {
          e.Handled = true; // first: whatever goes wrong below, no window of the engine's own
          var from = From(web, e);
          var w = new Popup(id, owner, over, secret, e.WindowFeatures, from);
          try { e.NewWindow = await w.Start(env); } catch (Exception x) { w.Dispose(); Pipe.Say("trouble", id, "text", x.GetType().Name + ": " + x.Message); }
        }
      };

      // A bad certificate: no "continue anyway" that Solby would know nothing about and mark with a lock. Its own page explains and offers a way.
      web.ServerCertificateErrorDetected += (a, e) => {
        e.Action = CoreWebView2ServerCertificateErrorAction.Cancel;
        if (web == over.Web && Uri.TryCreate(going, UriKind.Absolute, out var x) && Uri.TryCreate(e.RequestUri, UriKind.Absolute, out var y) && x.Host == y.Host) Pipe.Say("cert", id, "error", e.ErrorStatus.ToString(), "url", going);
      };
      // Other programs are not started from here.
      web.LaunchingExternalUriScheme += (a, e) => e.Cancel = true;
      // Programs go through Solby, which asks about them. Other files stay here: this engine has the sign-in they need.
      web.DownloadStarting += (a, e) => {
        if (!Rules.Risky.Contains(Path.GetExtension(e.ResultFilePath).TrimStart('.').ToLowerInvariant())) return;
        e.Cancel = true;
        e.Handled = true;
        Pipe.Say("file", id, "url", e.DownloadOperation.Uri);
      };

      web.PermissionRequested += (a, e) => {
        e.State = e.PermissionKind == CoreWebView2PermissionKind.Autoplay ? CoreWebView2PermissionState.Allow : CoreWebView2PermissionState.Deny;
        e.Handled = true;
      };
    }

    public static string Host(string url) => Uri.TryCreate(url, UriKind.Absolute, out var u) && u.Host != "" ? u.Host : null;
    // Who opened the window: the frame that did it, an advertisement inside the page included; an engine too old to tell names the page.
    static string From(CoreWebView2 web, CoreWebView2NewWindowRequestedEventArgs e) {
      try { var h = Host(e.OriginalSourceFrameInfo?.Source); if (h != null) return h; } catch (Exception) { }
      return Host(web.Source) ?? "about:blank";
    }
  }

  sealed class Popup : Form {
    static readonly Dictionary<int, Popup> All = new Dictionary<int, Popup>();
    static int count;
    readonly int n = ++count;
    readonly object id;
    readonly IntPtr owner;
    readonly bool secret;
    readonly Pane over;
    readonly string from; // the site that opened it
    CoreWebView2Controller ctl;

    public static void Shut(int which) { if (All.TryGetValue(which, out var w)) w.Close(); }

    public Popup(object id, IntPtr owner, Pane over, bool secret, CoreWebView2WindowFeatures f, string from) {
      this.id = id; this.owner = owner; this.over = over; this.secret = secret; this.from = from;
      All[n] = this;
      over.Windows.Add(this);
      Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
      Text = Called(null);
      ShowInTaskbar = false;
      BackColor = Color.White;
      AutoScaleMode = AutoScaleMode.None;
      StartPosition = FormStartPosition.Manual;
      Win.SetWindowLongPtr(Handle, Win.GWLP_HWNDPARENT, over.Handle); // above the page that opened it: beside it, one click on the page would bury it
      var scale = Win.GetDpiForWindow(owner) / 96.0;
      var area = Screen.FromHandle(owner).WorkingArea;
      var o = new Win.RECT();
      Win.GetWindowRect(owner, ref o);
      var w = f.HasSize ? Math.Max(f.Width, 320) : 520;
      var h = f.HasSize ? Math.Max(f.Height, 240) : 680;
      ClientSize = new Size(Math.Min((int)(w * scale), area.Width - 40), Math.Min((int)(h * scale), area.Height - 60));
      // In the middle of Solby, whole on the screen: a page may not hide its window.
      Left = Math.Max(area.Left, Math.Min((o.L + o.R - Width) / 2, area.Right - Width));
      Top = Math.Max(area.Top, Math.Min((o.T + o.B - Height) / 2, area.Bottom - Height));
    }

    // Never just "Solby": the title says where the person is, and an empty page is written by the one that opened it.
    string Called(string url) => (Manners.Host(url) ?? "\u2190 " + from) + " \u2014 Solby";

    public async Task<CoreWebView2> Start(CoreWebView2Environment env) {
      var o = env.CreateCoreWebView2ControllerOptions();
      o.IsInPrivateModeEnabled = secret;
      ctl = await env.CreateCoreWebView2ControllerAsync(Handle, o);
      if (IsDisposed || over.IsDisposed) { ctl.Close(); ctl = null; throw new ObjectDisposedException("page"); } // the tab was closed meanwhile
      var web = ctl.CoreWebView2;
      Manners.Teach(id, env, web, secret, owner, over);
      web.SourceChanged += (a, e) => { Text = Called(web.Source); Pipe.Say("window", id, "n", n, "url", web.Source); };
      web.WindowCloseRequested += (a, e) => Close();
      ctl.Bounds = ClientRectangle;
      Show();
      ctl.MoveFocus(CoreWebView2MoveFocusReason.Programmatic);
      return web;
    }

    protected override void OnResize(EventArgs e) { base.OnResize(e); if (ctl != null && ClientSize.Width > 0) ctl.Bounds = ClientRectangle; }
    protected override void OnMove(EventArgs e) { base.OnMove(e); ctl?.NotifyParentWindowPositionChanged(); }
    protected override void OnGotFocus(EventArgs e) { base.OnGotFocus(e); try { ctl?.MoveFocus(CoreWebView2MoveFocusReason.Programmatic); } catch (Exception) { } }
    protected override void Dispose(bool all) {
      if (all) { All.Remove(n); over.Windows.Remove(this); if (ctl != null) { ctl.Close(); ctl = null; } }
      base.Dispose(all);
    }
  }
}
