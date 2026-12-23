// The same manners for a page over a tab and for a sign-in window: what a site may open, where it may go, what it may ask.
using System;
using System.Drawing;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;

namespace Solby.Cinema {
  static class Manners {
    public static void Teach(object id, CoreWebView2Environment env, CoreWebView2 web, bool secret, IntPtr owner) {
      var s = web.Settings;
      s.IsStatusBarEnabled = false;
      s.AreHostObjectsAllowed = false;
      s.IsWebMessageEnabled = false;
      s.IsPasswordAutosaveEnabled = false;
      s.IsGeneralAutofillEnabled = false;
      s.AreDevToolsEnabled = Rules.Debug;

      web.NavigationStarting += (a, e) => {
        var web1 = e.Uri.StartsWith("http:", StringComparison.OrdinalIgnoreCase) || e.Uri.StartsWith("https:", StringComparison.OrdinalIgnoreCase);
        if (!web1) { if (!e.Uri.StartsWith("about:blank", StringComparison.OrdinalIgnoreCase)) e.Cancel = true; return; }
        // A link to another site: that is a page for Solby itself. Sign-in and payment places stay (Rules.Stay).
        if (e.IsUserInitiated && !e.IsRedirected && !Rules.Home(e.Uri)) { e.Cancel = true; Pipe.Say("new", id, "url", e.Uri); }
      };

      web.NewWindowRequested += async (a, e) => {
        if (!e.IsUserInitiated) { e.Handled = true; return; } // nobody clicked
        if (!e.WindowFeatures.HasSize) { e.Handled = true; Pipe.Say("new", id, "url", e.Uri); return; }
        using (e.GetDeferral()) { // a sign-in window: a real one, tied to the page that opened it
          var w = new Popup(id, owner, secret, e.WindowFeatures);
          e.NewWindow = await w.Start(env);
          e.Handled = true;
        }
      };

      web.PermissionRequested += (a, e) => {
        e.State = e.PermissionKind == CoreWebView2PermissionKind.Autoplay ? CoreWebView2PermissionState.Allow : CoreWebView2PermissionState.Deny;
        e.Handled = true;
      };
    }
  }

  sealed class Popup : Form {
    readonly object id;
    readonly IntPtr owner;
    readonly bool secret;
    CoreWebView2Controller ctl;

    public Popup(object id, IntPtr owner, bool secret, CoreWebView2WindowFeatures f) {
      this.id = id; this.owner = owner; this.secret = secret;
      Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
      Text = "Solby";
      ShowInTaskbar = false;
      BackColor = Color.White;
      AutoScaleMode = AutoScaleMode.None;
      StartPosition = FormStartPosition.Manual;
      Win.SetWindowLongPtr(Handle, Win.GWLP_HWNDPARENT, owner);
      var scale = Win.GetDpiForWindow(owner) / 96.0;
      var area = Screen.FromHandle(owner).WorkingArea;
      var o = new Win.RECT();
      Win.GetWindowRect(owner, ref o);
      ClientSize = new Size(Math.Min((int)(Math.Max(f.Width, 320) * scale), area.Width - 40), Math.Min((int)(Math.Max(f.Height, 240) * scale), area.Height - 60));
      // In the middle of Solby, whole on the screen: a page may not hide its window.
      Left = Math.Max(area.Left, Math.Min((o.L + o.R - Width) / 2, area.Right - Width));
      Top = Math.Max(area.Top, Math.Min((o.T + o.B - Height) / 2, area.Bottom - Height));
    }

    public async System.Threading.Tasks.Task<CoreWebView2> Start(CoreWebView2Environment env) {
      var o = env.CreateCoreWebView2ControllerOptions();
      o.IsInPrivateModeEnabled = secret;
      ctl = await env.CreateCoreWebView2ControllerAsync(Handle, o);
      var web = ctl.CoreWebView2;
      Manners.Teach(id, env, web, secret, owner);
      // The title always says where the person really is.
      web.SourceChanged += (a, e) => Text = (Uri.TryCreate(web.Source, UriKind.Absolute, out var u) && u.Host != "" ? u.Host + " — " : "") + "Solby";
      web.WindowCloseRequested += (a, e) => Close();
      ctl.Bounds = ClientRectangle;
      Show();
      ctl.MoveFocus(CoreWebView2MoveFocusReason.Programmatic);
      return web;
    }

    protected override void OnResize(EventArgs e) { base.OnResize(e); if (ctl != null && ClientSize.Width > 0) ctl.Bounds = ClientRectangle; }
    protected override void Dispose(bool all) { if (all && ctl != null) { ctl.Close(); ctl = null; } base.Dispose(all); }
  }
}
