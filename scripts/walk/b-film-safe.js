'use strict';
// Protected films: what a hostile page, a slow engine or an unlucky moment could do. Each step is a defect that once was there.
const fs = require('fs');
const path = require('path');
module.exports = async ({ C, S, base, step, ok, until, shell, page, wait }) => {
  const LOG = process.env.SOLBY_FILM_LOG;
  const said = () => { try { return fs.readFileSync(LOG, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch (e) { return []; } };
  const say = (t, m) => C.film.tell(t, 'say', { m });
  const last = (c, t) => said().filter((m) => m.c === c && (!t || m.id === t.film.id)).pop();
  const count = (c) => said().filter((m) => m.c === c).length;
  const bar = () => shell('document.getElementById("show").textContent + " " + document.getElementById("siteicon").getAttribute("href")');
  const film = async (url, o, opt) => { const t = C.addTab(Object.assign({ url }, o), opt); await until(() => t.film && t.film.met && !t.loading); return t; };
  const NET = 'https://www.netflix.com/browse';
  C.settings.data.filmTold = true;
  let n;

  await step('s01-address', async () => {
    n = await film(NET);
    ok(await until(() => bar().then((x) => x.includes('netflix.com') && x.includes('#i-lock'))), 'Netflix with its lock', await bar());
    say(n, { e: 'url', url: 'https://www.mybank.example/login' });
    say(n, { e: 'url', url: 'about:blank' });
    say(n, { e: 'title', text: 'My bank' });
    ok(await until(() => bar().then((x) => !x.includes('mybank') && !/#i-lock$/.test(x))) && n.title !== 'My bank', 'an empty page never keeps the name and the lock of the last site', [await bar(), n.title]);
    C.go(n, NET);
    ok(await until(() => bar().then((x) => x.includes('netflix.com') && x.includes('#i-lock'))), 'the next real one shows itself again', await bar());
    say(n, { e: 'url', url: 'https://free-films.example/' });
    await until(() => n.url.includes('free-films'));
    n.want = 'https://www.netflix.com/hold'; // on its way, not there yet
    C.broadcast();
    ok(await until(() => bar().then((x) => x.includes('netflix.com/hold') && !/#i-lock$/.test(x))), 'an address on its way has no lock', await bar());
    say(n, { e: 'loading', on: false, ok: false, error: 'OperationCanceled' });
    ok(await until(() => bar().then((x) => x.includes('free-films.example'))) && !n.want, 'and when it never arrives, the bar says where the page really is', await bar());
  });

  await step('s02-fakes', async () => {
    const t = await film(NET);
    say(t, { e: 'url', url: 'https://netflix-login.com/' });
    ok(await until(() => t.blocked && !t.film), 'a fake reached by a redirect is stopped like in any tab', t.url);
    C.closeTab(t.id, true);
    C.select(n.id);
    C.go(n, NET);
    await until(() => n.url === NET);
    say(n, { e: 'window', n: 7, url: 'https://accounts.google.com/x' });
    say(n, { e: 'window', n: 8, url: 'https://netflix-login.com/' });
    ok(await until(() => said().some((m) => m.c === 'shut' && m.n === 8)) && !said().some((m) => m.c === 'shut' && m.n === 7), 'a sign-in window on a fake is closed, a real one stays');
  });

  await step('s03-full', async () => {
    S.toast = null;
    C.broadcast();
    say(n, { e: 'full', on: true });
    ok(await until(() => S.toast && S.toast.text.includes('netflix.com')) && await until(() => (last('rect', n).holes || []).length), 'full screen says who took the screen, and the words show through');
    say(n, { e: 'key', vk: 122 });
    ok(await until(() => count('unfull') > 0) && !S.fullscreen, 'F11 then ends it instead of going deeper');
    say(n, { e: 'full', on: false });
    S.toast = null;
    C.broadcast();
    C.toggleF11();
    ok(await until(() => last('rect', n).esc === true), 'in F11 the film knows that Esc is for Solby');
    say(n, { e: 'key', vk: 27 });
    ok(await until(() => !S.fullscreen), 'and Esc ends it');
  });

  await step('s04-back', async () => {
    const t = C.addTab({ url: base + '/two' });
    await until(() => !t.loading && t.title === 'Second page');
    t.touch = Date.now();
    await page('location.href="https://www.netflix.com/title/1"', t).catch(() => {});
    await until(() => t.film && t.film.met);
    ok(await until(() => t.canBack), 'behind Netflix lies the page that led to it');
    const push = async (id) => { await until(() => shell('!document.getElementById("' + id + '").disabled')); await shell('document.getElementById("' + id + '").click()'); };
    await push('back');
    ok(await until(() => !t.film && t.title === 'Second page' && t.url === base + '/two'), 'Back returns to it', [t.url, t.title]);
    ok(await until(() => t.canFwd), 'and forward is offered');
    await push('fwd');
    ok(await until(() => t.film && t.url === 'https://www.netflix.com/title/1'), 'Forward opens the film again', t.url);
    C.closeTab(t.id, true);
  });

  await step('s05-stay', async () => {
    const { dialog } = require('electron');
    const real = dialog.showMessageBoxSync;
    const t = C.addTab({ url: base + '/unload' });
    await until(() => !t.loading && t.title === 'Unload');
    const opens = count('open');
    let asked = 0;
    dialog.showMessageBoxSync = () => { asked++; return 1; };
    // A click that comes before the page has drawn itself is lost, so again until the letters are there: only then the page may ask.
    ok(await until(async () => {
      for (const type of ['mouseDown', 'mouseUp']) t.view.webContents.sendInputEvent({ type, x: 40, y: 20, button: 'left', clickCount: 1 });
      await wait(150);
      if (!(await page('document.activeElement.id === "i"', t))) return false;
      for (const c of 'typed') t.view.webContents.sendInputEvent({ type: 'char', keyCode: c });
      await wait(250);
      return (await page('document.getElementById("i").value', t)).length > 4;
    }), 'text is typed');
    await until(() => t.dirty);
    C.go(t, NET);
    await wait(900);
    ok(asked === 1 && !t.film && t.url === base + '/unload' && t.title === 'Unload' && count('open') === opens, '"Stay" keeps the page with the typed text, and no film was started', [asked, t.url, t.title, count('open') - opens]);
    dialog.showMessageBoxSync = () => 0;
    C.go(t, NET);
    ok(await until(() => t.film && t.film.met), '"Leave" opens it');
    dialog.showMessageBoxSync = real;
    C.closeTab(t.id, true);
  });

  await step('s06-private', async () => {
    const p = C.addTab({ url: 'https://secret.solby-test.com/', private: true });
    await until(() => p.error, 9000);
    p.error = null;
    C.film.choose(p, true);
    ok(await until(() => p.film) && !C.settings.data.filmOn.length && S.priv.filmOn.length === 1, 'what a private tab chooses is not written down', [C.settings.data.filmOn, S.priv.filmOn]);
    C.addTab({ url: base + '/two' });
    C.closeTab(p.id, true);
    ok(await until(() => !S.priv.filmOn.length) && !C.film.wants('https://secret.solby-test.com/', { private: true }), 'and is forgotten with the last one');
    for (const [h, want] of [['https://kino.github.io/', 'kino.github.io'], ['https://www.films.co.uk/', 'films.co.uk']]) {
      const t = { url: h, id: -1 };
      const go = C.go;
      C.go = () => {};
      C.film.choose(t, true);
      ok(C.settings.data.filmOn.join() === want, 'adding ' + h + ' adds only ' + want, C.settings.data.filmOn);
      C.film.choose(t, false);
      C.go = go;
      ok(!C.settings.data.filmOn.length, 'and it goes again', C.settings.data.filmOn);
    }
  });

  await step('s07-certificate', async () => {
    C.settings.data.filmOn = ['solby-test.com'];
    const t = await film('https://films.solby-test.com/x');
    say(t, { e: 'loading', on: false, ok: false, error: 'CertificateExpired', url: 'https://films.solby-test.com/x' });
    ok(await until(() => t.error && t.error.code === -201 && !t.film), 'a bad certificate is explained by Solby', t.error);
    await until(() => t.view.webContents.getURL().startsWith('solby://error'));
    const opens = count('open');
    await until(() => page('!document.getElementById("more").hidden', t));
    await page('document.getElementById("go").click()', t);
    await wait(700);
    ok(count('open') === opens && !t.film, '"Open anyway" goes through Solby’s own engine, not in a circle');
    C.settings.data.filmOn = [];
    C.closeTab(t.id, true);
  });

  await step('s08-sound', async () => {
    C.select(n.id);
    C.toggleMute(n);
    await until(() => last('mute', n).on === true);
    C.film.tell(n, 'die');
    await until(() => n.error);
    C.go(n, NET);
    ok(await until(() => n.film && n.film.met) && last('mute', n) && last('mute', n).on === true, 'a muted site stays muted when its film starts anew');
    C.toggleMute(n);
    C.zoom(0.5);
    ok(await until(() => C.settings.data.zooms['www.netflix.com'] > 0), 'its zoom is remembered');
    C.zoom(0);
    say(n, { e: 'title', text: 'A film' });
    await until(() => n.title === 'A film');
    n.cameAt = 0;
    say(n, { e: 'title', text: 'A song that plays' });
    await until(() => n.title === 'A song that plays');
    ok(!JSON.stringify(C.hist.page('song that plays', 0, 5)).includes('song'), 'the history keeps the name of the page, not of the last song');
  });

  await step('s09-shutdown', async () => {
    say(n, { e: 'gone', kind: 'WindowsShutDown' });
    ok(await until(() => !n.film) && S.tabs.includes(n), 'Windows shutting down does not close the tab');
    C.saveTabs();
    ok(C.saved.data.tabs.some((x) => x.url.startsWith('https://www.netflix.com')), 'and it is in the saved session');
    C.go(n, NET);
    ok(await until(() => n.film && n.film.met), 'a new program shows it again');
  });

  await step('s10-files', async () => {
    const real = C.ses.downloadURL, got = [];
    C.ses.downloadURL = (u) => got.push(u);
    say(n, { e: 'file', url: base + '/setup.exe' });
    say(n, { e: 'file', url: 'file:///c:/x.exe' });
    ok(await until(() => got.length) && got.length === 1, 'a program from a film page goes through Solby', got);
    C.ses.downloadURL = real;
    await C.clearData({ history: true, cache: true, range: 'all' });
    ok(await until(() => count('clear') === 1), 'clearing the history reaches the other engine too');
    const rm = fs.promises.rm;
    fs.promises.rm = async (p, o) => { if (String(p).endsWith('Cinema')) throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' }); return rm(p, o); };
    const f = path.join(require('electron').app.getPath('userData'), 'Cinema', 'profile');
    fs.writeFileSync(f, 'signed in');
    await C.clearData({ cookies: true });
    fs.promises.rm = rm;
    ok(await until(() => fs.existsSync(f) && fs.readFileSync(f, 'utf8') === 'x'), 'cookies that were in use go at the next start');
  });

  await step('s11-missing', async () => {
    fs.writeFileSync(LOG + '.missing', '');
    await C.film.stop();
    C.go(n, base + '/two');
    await until(() => !n.film && !n.loading);
    C.go(n, NET);
    ok(await until(() => page('location.host + document.getElementById("box").hidden', n).then((x) => x === 'filmfalse')) && !n.error, 'without the engine the first words are what to install, not "stopped working"', n.error);
    const two = C.addTab({ url: 'https://open.spotify.com/' });
    ok(await until(() => two.film && !two.loading), 'a second one does not load for ever');
    fs.unlinkSync(LOG + '.missing');
    await until(() => page('!!document.getElementById("again")', two));
    await page('document.getElementById("again").click()', two);
    ok(await until(() => two.film && two.film.met) && await until(() => n.film && n.film.met), '"Try again" brings back both');
    C.closeTab(two.id, true);
    C.closeTab(n.id, true);
  });
};
