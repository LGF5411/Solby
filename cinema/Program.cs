// Solby Cinema: shows protected films and music (Netflix, Spotify) with the engine of Edge that Windows keeps up to date,
// in a window without a frame that lies exactly over the page area of a Solby tab. It has no life of its own: Solby starts
// it, tells it what to do in lines of JSON on stdin, hears from it on stdout, and it ends when Solby does.
using System;
using System.Collections;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;

namespace Solby.Cinema {
  static class Program {
    [STAThread]
    static void Main() {
      Application.EnableVisualStyles();
      Application.SetUnhandledExceptionMode(UnhandledExceptionMode.CatchException);
      Application.ThreadException += (s, e) => Pipe.Say("trouble", null, "text", e.Exception.GetType().Name + ": " + e.Exception.Message);
      Application.Run(new Hub());
    }
  }

  static class Pipe {
    static readonly Stream Out = Console.OpenStandardOutput();
    static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength = 4000000 };

    public static void Say(string what, object id, params object[] pairs) {
      var m = new Dictionary<string, object> { ["e"] = what };
      if (id != null) m["id"] = id;
      for (int i = 0; i + 1 < pairs.Length; i += 2) m[(string)pairs[i]] = pairs[i + 1];
      var b = Encoding.UTF8.GetBytes(Json.Serialize(m) + "\n");
      lock (Out) { try { Out.Write(b, 0, b.Length); Out.Flush(); } catch (IOException) { } }
    }

    public static Dictionary<string, object> Read(string line) => Json.Deserialize<Dictionary<string, object>>(line);
    public static string[] Strings(object v) => v is IEnumerable list && !(v is string) ? list.OfType<string>().ToArray() : new string[0];
  }

  // What Solby decided for all pages: which keys are its own, and which sites a page may walk to and stay here.
  static class Rules {
    public static readonly bool Debug = Environment.GetEnvironmentVariable("SOLBY_CINEMA_DEBUG") == "1";
    public static HashSet<string> Keys = new HashSet<string>();
    public static string[] Stay = new string[0];
    public static HashSet<string> Risky = new HashSet<string>(); // endings of files that are programs
    public static string Downloads = "";

    public static bool Home(string url) {
      if (!Uri.TryCreate(url, UriKind.Absolute, out var u)) return false;
      if (u.Scheme != "https" && u.Scheme != "http") return false;
      var h = u.Host.ToLowerInvariant();
      return Stay.Any(s => h == s || h.EndsWith("." + s));
    }
  }

  sealed class Hub : ApplicationContext {
    readonly Control ui = new Control();
    readonly Dictionary<string, Pane> panes = new Dictionary<string, Pane>();
    Task<CoreWebView2Environment> env;

    public Hub() {
      ui.CreateControl();
      var handle = ui.Handle; // made here, so that lines from the other thread have somewhere to land
      new Thread(Listen) { IsBackground = true }.Start();
      string version = null;
      try { version = CoreWebView2Environment.GetAvailableBrowserVersionString(); } catch (Exception) { }
      Pipe.Say("hello", null, "engine", version);
    }

    void Listen() {
      using (var r = new StreamReader(Console.OpenStandardInput(), new UTF8Encoding(false))) {
        string line;
        while ((line = r.ReadLine()) != null) { var s = line; ui.BeginInvoke((Action)(() => Obey(s))); }
      }
      ui.BeginInvoke((Action)End); // Solby is gone
      Thread.Sleep(4000); // and nothing may keep this program: an update replaces its files
      Environment.Exit(0);
    }

    void End() { try { foreach (var p in panes.Values.ToArray()) p.Quit(); } finally { ExitThread(); } }

    async void Obey(string line) {
      object id = null;
      string c = null;
      try {
        var m = Pipe.Read(line);
        c = m["c"] as string;
        m.TryGetValue("id", out id);
        var key = Convert.ToString(id);
        if (c == "start") {
          Rules.Keys = new HashSet<string>(Pipe.Strings(m["keys"]));
          Rules.Stay = Pipe.Strings(m["stay"]);
          Rules.Risky = new HashSet<string>(Pipe.Strings(m["risky"]));
          Rules.Downloads = m["downloads"] as string ?? "";
          env = CoreWebView2Environment.CreateAsync(null, (string)m["data"], new CoreWebView2EnvironmentOptions { Language = (string)m["lang"], IsCustomCrashReportingEnabled = true, AreBrowserExtensionsEnabled = false });
          await env;
          Pipe.Say("ready", null);
          return;
        }
        if (c == "clear") { // the engine's own list of visited pages and its saved copies
          var k = await (await env).CreateCoreWebView2ControllerAsync(ui.Handle);
          CoreWebView2BrowsingDataKinds what = 0;
          if ((bool)m["history"]) what |= CoreWebView2BrowsingDataKinds.BrowsingHistory | CoreWebView2BrowsingDataKinds.DownloadHistory;
          if ((bool)m["cache"]) what |= CoreWebView2BrowsingDataKinds.DiskCache;
          var since = Convert.ToDouble(m["since"]);
          if (since > 0) await k.CoreWebView2.Profile.ClearBrowsingDataAsync(what, new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc).AddMilliseconds(since).ToLocalTime(), DateTime.Now);
          else await k.CoreWebView2.Profile.ClearBrowsingDataAsync(what);
          k.Close();
          Pipe.Say("cleared", null);
          return;
        }
        if (c == "stay") { Rules.Stay = Pipe.Strings(m["stay"]); return; }
        if (c == "open") {
          var p = new Pane(id, new IntPtr(Convert.ToInt64(m["owner"])), (bool)m["private"]);
          panes[key] = p;
          // "closed" closes the tab for good, so it is said only when the page itself asked: Windows shutting down closes this window too.
          p.FormClosed += (s, e) => { panes.Remove(key); Pipe.Say(p.ByPage ? "closed" : "gone", id, "kind", e.CloseReason.ToString()); };
          p.Rect(m);
          await p.Start(await env, (string)m["url"]);
          return;
        }
        if (panes.TryGetValue(key, out var pane)) await pane.Obey(c, m);
      } catch (Exception e) { Pipe.Say(c == "open" || c == "start" ? "failed" : "trouble", id, "text", c + ", " + e.GetType().Name + ": " + e.Message); } // a small thing that did not work is no reason to close a film
    }
  }
}
