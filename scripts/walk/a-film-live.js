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
  C.film.value = (m) => got.set(m.n, m.json);
  let n = 0;
  const js = async (t, code) => { // waits for promises too
    const k = ++n;
    C.film.tell(t, 'call', { n: k, method: 'Runtime.evaluate', json: JSON.stringify({ expression: code, awaitPromise: true, returnByValue: true, userGesture: true }) });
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
  C.closePop();
  await C.film.stop();
  ok((await ps('@(Get-Process solby-cinema -ErrorAction SilentlyContinue).Count')) === '0', 'the program ends when it is told to');
};
