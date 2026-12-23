'use strict';
// Protected films (Netflix, Spotify): everything around the engine of Edge, with a stand-in for the engine itself.
const fs = require('fs');
module.exports = async ({ C, S, base, step, ok, until, shell, over, page, wait }) => {
  const LOG = process.env.SOLBY_FILM_LOG;
  const said = () => { try { return fs.readFileSync(LOG, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch (e) { return []; } };
  const last = (c, t) => said().filter((m) => m.c === c && (!t || m.id === t.film.id)).pop();
  const say = (t, m) => C.film.tell(t, 'say', { m });
  const NET = 'https://www.netflix.com/browse';
  const press = (sel) => over('document.querySelector(' + JSON.stringify(sel) + ').click()');
  let n;

  await step('f01-open', async () => {
    ok(C.film.wants(NET) && C.film.wants('https://open.spotify.com/') && !C.film.wants('https://www.spotify.com/') && !C.film.wants('http://www.netflix.com/') && !C.film.wants('https://notnetflix.com/') && !C.film.wants('https://netflix.com.evil.test/'), 'only the real addresses, only encrypted');
    n = C.addTab({ url: NET });
    ok(await until(() => n.film && n.title === 'Film of www.netflix.com' && !n.loading), 'Netflix opens with the other engine', [n.title, n.loading]);
    const o = last('open'), b = n.view.getBounds();
    ok(o.url === NET && o.owner > 0 && o.private === false && last('start').data.endsWith('Cinema'), 'it is told what, where and in which window', o);
    ok(await until(() => { const r = said().filter((m) => m.w).pop(); return r.x === b.x && r.y === b.y && r.w === b.width && r.h === b.height && r.show; }), 'exactly over the page area', [said().pop(), b]);
    ok((await until(() => shell('document.getElementById("bar").textContent').then((x) => x.includes('netflix.com')))) && (await shell('document.getElementById("quiet").hidden')), 'the address bar shows the real address, and no shield');
    ok(await until(() => C.hist.page('netflix', 0, 10).items.length === 1), 'it is in the history');
    ok(await until(() => S.toast && /Edge/.test(S.toast.text)), 'why there is a new sign-in is said once');
    S.toast = null;
    C.broadcast();
  });

  await step('f02-cards', async () => {
    await until(() => !S.overlayOn);
    ok(await until(() => !(said().filter((m) => m.w).pop().holes || []).length), 'nothing is cut out when no card is open');
    C.openPop('menu', S.anchors.menu);
    ok(await until(() => { const r = said().filter((m) => m.w).pop(); return r.holes.length && r.holes[0].w > 200 && r.holes[0].h > 200; }), 'a card shows through the film', said().filter((m) => m.w).pop());
    await wait(500); // the card has finished growing
    const h = said().filter((m) => m.w).pop().holes[0];
    const r = await over('(()=>{const b=document.getElementById("box").getBoundingClientRect();return [b.left,b.top,b.width,b.height].map(Math.round)})()');
    ok(Math.abs(h.x - r[0]) < 2 && Math.abs(h.y - r[1]) < 2 && Math.abs(h.w - r[2]) < 2 && Math.abs(h.h - r[3]) < 2, 'the hole is where the card is', [h, r]);
    say(n, { e: 'focus', on: true });
    ok(await until(() => !S.pop) && await until(() => !said().filter((m) => m.w).pop().holes.length), 'a click on the film closes the card and the hole');
    C.toast('A few words', 'i-check');
    ok(await until(() => { const x = said().filter((m) => m.w).pop().holes; return x.length && x[0].h < 90; }), 'a short message shows too');
    S.toast = null;
    C.broadcast();
  });

  await step('f03-tabs', async () => {
    const t = C.addTab({ url: base + '/two' });
    ok(await until(() => last('rect', n) && last('rect', n).show === false), 'another tab hides the film');
    C.select(n.id);
    ok(await until(() => last('rect', n).show === true) && await until(() => last('focus', n)), 'coming back shows it and gives it the keyboard');
    C.split(t.id);
    const w = n.view.getBounds().width;
    ok(await until(() => last('rect', n).w === w && w < 800), 'side by side it takes its half', [last('rect', n), w]);
    C.split();
    C.closeTab(t.id, true);
  });

  await step('f04-keys', async () => {
    const count = S.tabs.length;
    say(n, { e: 'key', vk: 84, c: true });
    ok(await until(() => S.tabs.length === count + 1 && S.active !== n.id), 'Ctrl+T over a film opens a tab');
    C.closeTab(S.active, true);
    C.select(n.id);
    say(n, { e: 'key', vk: 77, c: true });
    ok(await until(() => last('mute', n) && last('mute', n).on === true) && C.volOf(n).vol === 0, 'Ctrl+M mutes it');
    say(n, { e: 'key', vk: 77, c: true });
    ok(await until(() => last('mute', n).on === false), 'and once more brings the sound back');
    say(n, { e: 'key', vk: 187, c: true });
    ok(await until(() => last('zoom', n) && last('zoom', n).by > 1), 'zoom');
    say(n, { e: 'sound', on: true });
    ok(await until(() => n.audible) && !C.canPark(n), 'the tab knows that it plays, and does not fall asleep');
    say(n, { e: 'sound', on: false });
    say(n, { e: 'history', back: true, forward: false });
    ok(await until(() => n.canBack && !n.canFwd), 'back is offered');
    await shell('document.getElementById("back").click()');
    ok(await until(() => last('back', n)), 'and goes back');
  });

  await step('f05-links', async () => {
    say(n, { e: 'new', url: base + '/two' });
    ok(await until(() => C.activeTab().url === base + '/two' && !C.activeTab().film), 'a link to another site opens as a tab of Solby');
    const t = C.activeTab();
    say(n, { e: 'new', url: 'file:///etc/passwd' });
    say(n, { e: 'new', url: 'solby://settings/' });
    await wait(300);
    ok(C.activeTab() === t, 'but never a file or a page of Solby');
    await until(() => !t.loading);
    await page('location.href="https://www.netflix.com/title/1"', t).catch(() => {});
    ok(await until(() => t.film && t.url === 'https://www.netflix.com/title/1'), 'a link to Netflix on an ordinary page changes the engine in the same tab', [t.url, !!t.film]);
    C.go(t, base + '/two');
    ok(await until(() => !t.film && t.title === 'Second page') && said().some((m) => m.c === 'close'), 'and an ordinary address changes it back', [t.title]);
    t.touch = C.now();
    const count = S.tabs.length;
    await page('window.open("https://open.spotify.com/")', t).catch(() => {});
    ok(await until(() => S.tabs.length === count + 1 && C.activeTab().film && C.hostOf(C.activeTab().url) === 'open.spotify.com'), 'a new tab with Spotify');
    C.closeTab(S.active, true);
    C.closeTab(t.id, true);
  });

  await step('f06-choice', async () => {
    const t = C.addTab({ url: 'https://films.solby-test.com/' });
    await until(() => t.error);
    t.error = null;
    ok(!t.film, 'an unknown site is an ordinary page');
    C.film.choose(t, true);
    ok(await until(() => t.film) && C.settings.data.filmOn.includes('solby-test.com') && await until(() => said().some((m) => m.c === 'stay' && m.stay.includes('solby-test.com'))), 'until the person says otherwise', C.settings.data.filmOn);
    await until(() => t.film.met && S.filmFocus === t.film.id); // the film takes the keyboard when it opens, and that closes a card
    C.openPop('site', S.anchors.site);
    ok(await until(() => over('document.getElementById("box").textContent').then((x) => /Edge/.test(x))), 'the card behind the lock says who shows the page');
    await press('[data-a=film]');
    ok(await until(() => !t.film) && !C.settings.data.filmOn.length, 'and takes it back');
    C.closeTab(t.id, true);
    C.changeSetting('film', false);
    ok(await until(() => !n.film) && !C.film.wants(NET), 'switched off in the settings, open films become pages');
    C.changeSetting('film', true);
    ok(await until(() => n.film), 'and back');
    C.select(n.id);
  });

  await step('f07-crash', async () => {
    C.film.tell(n, 'die');
    ok(await until(() => n.error && !n.film), 'the engine ended: the tab says so', n.error);
    ok(await until(() => page('document.getElementById("title").textContent', n).then((x) => x.length > 5)), 'in words');
    await page('document.getElementById("retry").click()', n);
    ok(await until(() => n.film && !n.loading && n.url.startsWith('https://www.netflix.com')), 'and "Try again" brings it back');
  });

  await step('f08-rest', async () => {
    const p = C.addTab({ url: 'https://open.spotify.com/secret', private: true });
    ok(await until(() => p.film && !p.loading) && last('open').private === true && !JSON.stringify(C.hist.page('secret', 0, 10)).includes('secret'), 'a private tab stays private');
    const id = p.film.id;
    C.closeTab(p.id, true);
    ok(await until(() => said().some((m) => m.c === 'close' && m.id === id)), 'closing the tab ends its film');
    C.addTab({ url: base + '/two' });
    n.seen = 0;
    ok(C.canPark(n) && C.park(n) && !n.film, 'a forgotten film falls asleep');
    C.saveTabs();
    ok(C.saved.data.tabs.some((x) => x.url.startsWith('https://www.netflix.com')), 'and is in the saved session under its own address');
    C.select(n.id);
    ok(await until(() => n.film && !n.loading), 'and wakes up');
    say(n, { e: 'closed' });
    ok(await until(() => !S.tabs.includes(n)), 'a page that closes itself closes its tab');
  });

  await step('f09-wipe', async () => {
    n = C.addTab({ url: NET });
    await until(() => n.film && !n.loading);
    const f = require('path').join(require('electron').app.getPath('userData'), 'Cinema', 'profile');
    ok(fs.existsSync(f), 'the films keep their own cookies');
    const opened = said().filter((m) => m.c === 'open').length;
    fs.writeFileSync(f, 'signed in');
    await C.clearData({ cookies: true });
    ok(await until(() => said().filter((m) => m.c === 'open').length === opened + 1) && fs.readFileSync(f, 'utf8') === 'x', '"Clear cookies" clears them too, and the film opens anew');
  });

  await step('f10-missing', async () => {
    fs.writeFileSync(LOG + '.missing', '');
    await C.film.stop();
    C.film.act(n, 'again');
    ok(await until(() => page('!document.getElementById("box").hidden', n)), 'without the engine the tab explains what to do');
    ok((await page('document.getElementById("engine").textContent', n)).includes('Microsoft'), 'and where to get it');
    fs.unlinkSync(LOG + '.missing');
    await page('document.getElementById("again").click()', n);
    ok(await until(() => page('document.getElementById("box").hidden', n)) && await until(() => n.film && !n.loading), 'after that it works');
    C.closeTab(n.id, true);
  });
};
