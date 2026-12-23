'use strict';
// The same with the real engine, a real keyboard and a real mouse: only on Windows, and only when cinema/ was built (out/cinema).
const { execFile } = require('child_process');
const { screen } = require('electron');
module.exports = async ({ C, S, step, ok, until, shell, over, wait }) => {
  if (process.platform !== 'win32' || !C.film.able()) return;
  const ps = (code) => new Promise((done) => execFile('powershell.exe', ['-NoProfile', '-Command', code], (e, out) => done(String(out || e || '').trim())));
  const keys = (s) => ps("Add-Type -AssemblyName System.Windows.Forms;[System.Windows.Forms.SendKeys]::SendWait('" + s + "')");
  const click = (x, y) => { const p = screen.dipToScreenPoint({ x: Math.round(x), y: Math.round(y) }); return ps("Add-Type -Name U -Namespace W -MemberDefinition '[DllImport(\"user32.dll\")]public static extern bool SetCursorPos(int x,int y);[DllImport(\"user32.dll\")]public static extern void mouse_event(uint f,uint x,uint y,uint d,System.IntPtr e);';[W.U]::SetCursorPos(" + p.x + ',' + p.y + ');Start-Sleep -m 80;[W.U]::mouse_event(2,0,0,0,[IntPtr]::Zero);[W.U]::mouse_event(4,0,0,0,[IntPtr]::Zero)'); };
  const got = new Map();
  const heard = [];
  C.film.heard = (m) => { if (m.e === 'value') got.set(m.n, m.json); else heard.push(m); };
  let n = 0;
  const js = async (t, code, quiet) => { // waits for promises too; quiet: not as if a person had clicked
    const k = ++n;
    C.film.tell(t, 'call', { n: k, method: 'Runtime.evaluate', json: JSON.stringify({ expression: code, awaitPromise: true, returnByValue: true, userGesture: !quiet }) });
    await until(() => got.has(k), 8000);
    const r = JSON.parse(got.get(k) || '{"result":{}}');
    return r.exceptionDetails ? 'threw ' + JSON.stringify(r.exceptionDetails).slice(0, 300) : r.result.value;
  };
  const middle = (t) => { const b = t.view.getBounds(), c = C.win.getContentBounds(); return [c.x + b.x + b.width / 2, c.y + b.y + b.height / 2, c.x + b.x + 60, c.y + b.y + b.height - 40]; };
  let t;

  await step('l1-plays', async () => {
    C.settings.data.filmOn = ['castlabs.github.io'];
    C.settings.data.filmTold = true;
    t = C.addTab({ url: 'https://castlabs.github.io/wv-vmp-lab/' });
    ok(await until(() => t.film && !t.loading && t.title === 'Widevine VMP Lab', 30000), 'a page of the engine of Edge in a tab', [t.title, t.error, t.loading]);
    ok(await until(() => S.filmFocus === t.film.id, 5000), 'it has the keyboard');
    await js(t, "[...document.querySelectorAll('button')].find(b=>/load content/i.test(b.textContent)).click()");
    await wait(3000);
    await js(t, 'document.querySelector("video").play().catch(e=>e.name)');
    ok(await until(async () => (await js(t, 'document.querySelector("video").currentTime')) > 2, 25000), 'protected video plays');
    ok(/SOFTWARE_VERIFIED/.test(await js(t, 'document.body.innerText')), 'as in a browser that can be trusted');
  });

  await step('l2-card', async () => {
    C.openPop('menu', S.anchors.menu);
    ok(await until(() => over('!!document.getElementById("box")')), 'the menu of Solby over the film');
    await wait(700);
  }, 300);

  await step('l3-mouse', async () => {
    const m = middle(t);
    await click(m[2], m[3]);
    ok(await until(() => !S.pop, 4000), 'a click on the film closes the menu');
    ok(await until(() => S.filmFocus === t.film.id, 4000), 'and the film has the keyboard again');
  }, 300);

  await step('l4-keys', async () => {
    const count = S.tabs.length;
    await keys('^t');
    ok(await until(() => S.tabs.length === count + 1, 5000), 'Ctrl+T pressed over the film opens a tab', S.tabs.length);
    ok(await until(() => C.win.isFocused() && !S.filmFocus, 4000), 'the keyboard goes to Solby', [C.win.isFocused(), S.filmFocus]);
    await keys('tallinn');
    ok(await until(() => shell('document.activeElement.value').then((x) => x === 'tallinn'), 4000), 'and what is typed lands in the address bar', await shell('document.activeElement.value'));
    await keys('{ESC}');
    await keys('^w');
    ok(await until(() => S.active === t.id && S.filmFocus === t.film.id, 6000), 'closing it brings the film back, with the keyboard', [S.active === t.id, S.filmFocus]);
  }, 300);

  await step('l5-full', async () => {
    const r = await js(t, 'document.querySelector("video").requestFullscreen().then(()=>"yes",e=>String(e))');
    ok(await until(() => t.film.full, 5000), 'full screen', r);
    await wait(900);
  }, 200);
  await step('l6-back', async () => {
    await keys('{ESC}');
    ok(await until(() => t.film.full === false, 5000), 'Esc ends it');
    C.closeTab(t.id, true);
  }, 300);

  for (const [name, url, re] of [['l7-netflix', 'https://www.netflix.com/', /Netflix/], ['l8-spotify', 'https://open.spotify.com/', /Spotify/]]) {
    await step(name, async () => {
      const x = C.addTab({ url });
      ok(await until(() => x.film && !x.loading && re.test(x.title), 40000), url + ' opens', [x.title, x.error]);
      ok(await until(() => S.filmFocus === x.film.id, 5000), 'with the keyboard', [S.filmFocus, C.win.isFocused(), S.pop && S.pop.kind, await shell('document.hasFocus()+" "+document.activeElement.id')]);
      ok(await until(() => shell('document.getElementById("bar").querySelector("input").value').then((v) => v.includes(C.hostOf(url).replace('www.', '')))), 'and its own address in the bar', await shell('document.getElementById("bar").querySelector("input").value'));
      await wait(3500);
      if (name === 'l8-spotify') { C.openPop('site', S.anchors.site); await wait(900); }
    }, 200);
  }
  // ---------- what only a real Windows can answer ----------
  const u32 = require('koffi').load('user32.dll'), dwm = require('koffi').load('dwmapi.dll'), gdi = require('koffi').load('gdi32.dll');
  const W = {
    top: u32.func('int64_t __stdcall GetTopWindow(int64_t h)'), next: u32.func('int64_t __stdcall GetWindow(int64_t h, uint32_t how)'), pid: u32.func('uint32_t __stdcall GetWindowThreadProcessId(int64_t h, _Out_ uint32_t *pid)'),
    seen: u32.func('int __stdcall IsWindowVisible(int64_t h)'), text: u32.func('int __stdcall GetWindowTextW(int64_t h, _Out_ uint16_t *s, int n)'), rect: u32.func('int __stdcall GetWindowRect(int64_t h, _Out_ int32_t *r)'),
    at: u32.func('int64_t __stdcall WindowFromPoint(int64_t p)'), root: u32.func('int64_t __stdcall GetAncestor(int64_t h, uint32_t how)'), send: u32.func('int64_t __stdcall SendMessageW(int64_t h, uint32_t m, int64_t w, int64_t l)'),
    key: u32.func('void __stdcall keybd_event(uint8_t vk, uint8_t scan, uint32_t f, uint64_t x)'), dc: u32.func('int64_t __stdcall GetDC(int64_t h)'), pixel: gdi.func('uint32_t __stdcall GetPixel(int64_t dc, int x, int y)'),
    cloak: dwm.func('int32_t __stdcall DwmGetWindowAttribute(int64_t h, uint32_t what, _Out_ int32_t *v, uint32_t n)')
  };
  const wins = (pid) => { const all = []; for (let h = W.top(0); h; h = W.next(h, 2)) { const p = [0]; W.pid(h, p); if ((pid && p[0] !== pid) || !W.seen(h)) continue; const b = new Uint16Array(300), r = [0, 0, 0, 0]; const n = W.text(h, b, 300); W.rect(h, r); all.push({ h, pid: p[0], title: String.fromCharCode(...b.slice(0, n)), r }); } return all; }; // front to back
  const under = (x, y) => { const p = screen.dipToScreenPoint({ x: Math.round(x), y: Math.round(y) }); return Number(W.root(W.at(BigInt(p.x) & 0xffffffffn | BigInt(p.y) << 32n), 2)); };
  const chord = async (...vk) => { vk.forEach((k) => W.key(k, 0, 0, 0)); await wait(60); vk.reverse().forEach((k) => W.key(k, 0, 2, 0)); await wait(900); };
  const engine = async () => +(await ps('(Get-Process solby-cinema).Id')) || 0;
  const LAB = 'https://castlabs.github.io/wv-vmp-lab/';
  let pid = 0;
  const pane = () => { const m = middle(t); return under(m[0], m[1]); };

  await step('m1-ready', async () => {
    await ps('(New-Object -ComObject Shell.Application).MinimizeAll();Start-Sleep 1'); // the console of the runner and its messages
    C.win.restore();
    C.win.focus();
    t = C.addTab({ url: LAB });
    ok(await until(() => t.film && !t.loading && S.filmFocus === t.film.id, 30000), 'a film again');
    pid = await engine();
    await js(t, 'window.hits=[];addEventListener("keydown",e=>hits.push(e.key));1');
  });
  await step('m2-window', async () => { // must be the first window with a frame that this program shows
    await js(t, 'window.w=window.open("https://castlabs.github.io/","p","width=480,height=420");1');
    ok(await until(() => wins(pid).some((w) => w.title.startsWith('castlabs.github.io')), 15000), 'the first sign-in window is on the screen', wins(pid));
    const m = middle(t);
    await click(m[2], m[3]);
    await wait(500);
    const l = wins(pid);
    ok(l.findIndex((w) => w.title) < l.findIndex((w) => Number(w.h) === under(m[2], m[3])), 'a click on the page does not bury it', l);
    await js(t, 'window.w.close();window.e=window.open("","q","width=320,height=240");1');
    ok(await until(() => wins(pid).some((w) => w.title && w.title !== 'Solby'), 6000), 'an empty window is not called just "Solby"', wins(pid));
    await js(t, 'window.e.close();1');
  });
  await step('m3-away-and-back', async () => {
    await js(t, 'hits.length=0;1');
    await ps('Start-Process notepad;Start-Sleep 2');
    ok(await until(() => !S.filmFocus, 5000), 'another program has the keyboard');
    await keys('%{TAB}');
    await wait(900);
    await keys('x');
    ok(await until(async () => (await js(t, 'hits.join()')).includes('x'), 4000), 'after Alt+Tab back the film hears the keys again', [S.filmFocus, C.win.isFocused(), await js(t, 'hits.join()')]);
    await ps('Stop-Process -Name notepad -Force');
    await wait(500);
    await click(...middle(t).slice(2));
  });
  await step('m4-moved', async () => {
    await js(t, 'document.body.innerHTML="<select id=s style=\\"position:fixed;left:40px;top:40px;width:200px\\"><option>one<option>two<option>three</select>";1');
    const b = C.win.getBounds();
    C.win.unmaximize();
    C.win.setBounds({ x: b.x + 120, y: b.y + 60, width: Math.min(b.width, 900), height: 600 });
    await wait(600);
    C.win.setPosition(C.win.getPosition()[0] - 90, C.win.getPosition()[1] - 40); // moved, not resized
    await wait(600);
    const c = C.win.getContentBounds(), v = t.view.getBounds(), before = new Set(wins(0).map((w) => String(w.h)));
    await click(c.x + v.x + 100, c.y + v.y + 50);
    await wait(700);
    const p = screen.dipToScreenPoint({ x: c.x + v.x + 40, y: c.y + v.y + 40 }), list = wins(0).filter((w) => !before.has(String(w.h)));
    ok(list.some((w) => Math.abs(w.r[0] - p.x) < 24 && w.r[1] >= p.y - 200 && w.r[1] < p.y + 80), 'a list opens under its field after the window was moved', [p, list]);
    await keys('{ESC}');
    C.win.setBounds(b);
  });
  await step('m5-taskbar', async () => {
    await js(t, 'document.body.requestFullscreen().then(()=>1,e=>String(e))');
    ok(await until(() => t.film.full, 5000), 'full screen');
    await wait(900);
    const d = screen.getDisplayMatching(C.win.getBounds()).bounds, h = pane();
    ok(under(d.x + d.width / 2, d.y + d.height - 8) === h && under(d.x + 20, d.y + d.height - 8) === h, 'the film lies over the taskbar too', wins(0).slice(0, 5));
    await keys('{ESC}');
    await until(() => !t.film.full, 5000);
  });
  await step('m6-hidden', async () => {
    const h = pane();
    C.win.minimize();
    ok(await until(() => !wins(pid).some((w) => Number(w.h) === h), 3000), 'minimised with Solby');
    C.win.restore();
    ok(await until(() => pane() === h, 4000), 'and back in its place');
    await chord(0x5B, 0x44); // Win+D
    ok(!wins(pid).some((w) => Number(w.h) === h), 'Win+D hides it');
    await chord(0x5B, 0x44);
    ok(await until(() => pane() === h, 4000), 'and shows it');
    await chord(0x5B, 0x11, 0x44); // a new desktop
    const v = [0];
    W.cloak(h, 14, v, 4);
    ok(v[0] !== 0 || !wins(pid).some((w) => Number(w.h) === h), 'it stays on its own desktop', v);
    await chord(0x5B, 0x11, 0x73); // close that desktop
  });
  await step('m7-snap', async () => {
    await click(...middle(t).slice(2));
    const b = C.win.getBounds();
    C.win.setBounds({ x: 40, y: 20, width: 900, height: 620 });
    await wait(500);
    await click(...middle(t).slice(2));
    await chord(0x5B, 0x26); // Win+Up
    ok(await until(() => C.win.isMaximized(), 2500), 'Win+Up makes Solby fill the screen while the film has the keyboard', [C.win.getBounds(), C.win.isMaximized()]);
    await chord(0x1B);
    C.win.unmaximize();
    C.win.setBounds(b);
  });
  await step('m8-alt-f4', async () => {
    let n = 0;
    const stop = (e) => { n++; e.preventDefault(); };
    C.win.prependListener('close', stop);
    await click(...middle(t).slice(2));
    await keys('%{F4}');
    ok(await until(() => n === 1, 3000) && t.film && S.tabs.includes(t), 'Alt+F4 over the film closes Solby, not the tab', [n, !!t.film]);
    C.win.off('close', stop);
  });
  await step('m9-ground', async () => {
    C.film.tell(t, 'go', { url: 'about:blank' });
    await wait(1500);
    const m = middle(t), p = screen.dipToScreenPoint({ x: Math.round(m[0]), y: Math.round(m[1]) });
    ok(W.pixel(W.dc(0), p.x, p.y) === 0xffffff, 'a page without a ground of its own is white, not black', W.pixel(W.dc(0), p.x, p.y).toString(16));
    C.go(t, LAB);
    await until(() => !t.loading, 20000);
  });
  await step('ma-engine-died', async () => {
    await ps('Get-CimInstance Win32_Process -Filter "ParentProcessId=' + pid + '" | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }');
    ok(await until(() => t.error, 8000), 'the tab says that it stopped', t.error);
    C.go(t, LAB);
    ok(await until(() => t.film && !t.loading && t.title === 'Widevine VMP Lab', 30000), 'and works again at once', [t.error, t.title]);
    pid = await engine();
  });
  await step('mb-shutdown', async () => {
    const h = pane();
    W.send(h, 0x11, 0, 0); // WM_QUERYENDSESSION, WM_ENDSESSION: Windows is shutting down
    W.send(h, 0x16, 1, 0);
    await wait(1200);
    ok(S.tabs.includes(t), 'shutting Windows down does not close the tab');
    C.closeTab(t.id, true);
  });
  await step('mc-private', async () => {
    const a = C.addTab({ url: LAB, private: true });
    await until(() => a.film && !a.loading && a.title === 'Widevine VMP Lab', 30000);
    await js(a, 'document.cookie="k=1;max-age=9999";localStorage.k=1');
    C.closeTab(a.id, true);
    await wait(1500);
    const b = C.addTab({ url: LAB, private: true });
    await until(() => b.film && !b.loading && b.title === 'Widevine VMP Lab', 30000);
    ok((await js(b, 'document.cookie+"|"+(localStorage.k||"")')) === '|', 'nothing of a private film is left after its last tab');
    C.closeTab(b.id, true);
  });
  await step('md-certificate', async () => {
    C.settings.data.filmOn = ['castlabs.github.io', 'badssl.com'];
    const a = C.addTab({ url: 'https://expired.badssl.com/' });
    ok(await until(() => a.error && a.error.code === -201 && !a.film, 30000), 'a bad certificate is explained by Solby, not clicked through', [a.error, !!a.film, a.title, heard.slice(-6)]);
    C.closeTab(a.id, true);
  });
  await step('me-outside', async () => { // a payment or a sign-in may lead anywhere and has to find its way back; a new window is a tab of Solby
    const a = C.addTab({ url: LAB });
    await until(() => a.film && !a.loading && a.title === 'Widevine VMP Lab', 30000);
    const count = S.tabs.length;
    await js(a, 'location.href="https://example.com/";1');
    ok(await until(() => a.film && a.url.startsWith('https://example.com'), 15000), 'a page that leads on stays in the film window', a.url);
    C.film.tell(a, 'reload');
    await wait(2500);
    ok(a.film && a.url.startsWith('https://example.com') && S.tabs.length === count, 'reload there does not throw it out', [a.url, S.tabs.length]);
    await js(a, 'window.open("https://example.org/");1');
    ok(await until(() => S.tabs.length === count + 1 && C.activeTab().url.startsWith('https://example.org') && !C.activeTab().film, 8000), 'a new window is a tab of Solby', C.activeTab().url);
    C.closeTab(S.active, true);
    C.select(a.id);
    await js(a, 'window.w=window.open("");w.document.write("<h1>hi</h1>");1');
    ok(await until(() => wins(0).some((w) => /example\.com — Solby/.test(w.title)), 6000), 'an empty one is a window that says who opened it', wins(0).slice(0, 6).map((w) => w.title));
    await js(a, 'w.close();1');
    C.closeTab(a.id, true);
  });
  C.closePop();
  await C.film.stop();
  ok((await ps('@(Get-Process solby-cinema -ErrorAction SilentlyContinue).Count')) === '0', 'the program ends when it is told to');
};
