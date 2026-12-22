'use strict';
// Tabs, windows, sleep, spaces and match mode: things that must really happen.
const fs = require('fs');
const path = require('path');
module.exports = async ({ C, S, app, base, step, ok, until, shell, over, page, key, wait, T }) => {
  const dl = () => fs.readdirSync(C.settings.data.dlDir).filter((f) => !f.startsWith('.'));
  // A real press of the mouse, so Solby sees that a person did it.
  const click = async (id, t) => {
    const p = await page('(()=>{const r=document.getElementById("' + id + '").getBoundingClientRect();return {x:Math.round(r.left+8),y:Math.round(r.top+r.height/2)}})()', t);
    const wc = t.view.webContents;
    for (const type of ['mouseDown', 'mouseUp']) wc.sendInputEvent({ type, x: p.x, y: p.y, button: 'left', clickCount: 1 });
  };
  const open = async (p, title, o) => { const t = C.addTab(Object.assign({ url: base + p }, o)); await until(() => !t.loading && (title ? t.title === title : t.view && t.view.webContents.getURL().endsWith(p))); return t; };

  await step('b01-tabs', async () => {
    const a = await open('/', 'Tallinn winter notes');
    const b = await open('/two', 'Second page');
    C.moveTab(b.id, 0);
    ok(C.shown().filter((t) => !t.pinned)[0] === b, 'a dragged tab stays where it was dropped', T(C.shown()));
    C.select(a.id);
    await click('l', a);
    ok(await until(() => S.tabs.filter((t) => t.url.endsWith('/two')).length === 2), 'a link to a new tab opens a tab');
    const c = C.activeTab();
    ok(await until(() => c.title === 'Second page'), 'and that tab loads');
    C.closeTab(c.id);
    ok(C.activeTab() === a, 'closing it returns to the page it came from', C.activeTab().title);
    C.reopenClosed();
    ok(await until(() => C.activeTab().url.endsWith('/two') && C.activeTab() !== b), 'a closed tab comes back');
    key('w', ['ctrl']);
    const count = S.tabs.length;
    key('ц', ['ctrl'], 'KeyW');
    ok(S.tabs.length === count - 1 && C.win && !C.win.isDestroyed(), 'Ctrl+W on a Russian layout closes one tab, not the browser');
  }, 0);

  await step('b02-close-itself', async () => {
    const n = S.tabs.length;
    const t = C.addTab({ url: base + '/closer' });
    ok(await until(() => !S.tabs.includes(t)), 'a page that closes itself closes its tab');
    ok(S.tabs.length === n, 'and nothing else');
    C.addTab({ url: C.HOME });
    ok(await until(() => shell('document.querySelectorAll(".tab").length').then((x) => x === C.shown().filter((y) => !y.pinned).length)), 'the frame still draws after that');
  }, 0);

  await step('b03-popups', async () => {
    const t = await open('/pop', 'Pops');
    ok(await until(() => t.popups && t.popups.length === 1), 'a window nobody asked for waits behind a mark');
    ok(await until(() => shell('!document.getElementById("pops").hidden')), 'the mark is shown');
  }, 0);

  await step('b04-sleep', async () => {
    const t = await open('/', 'Tallinn winter notes');
    await page('scrollTo(0, 900); history.pushState(1, "", "/?x=1")', t);
    await wait(500);
    C.addTab({ url: C.HOME });
    ok(C.canPark(t) && C.park(t) && !t.view, 'an unused tab falls asleep');
    C.select(t.id);
    ok(await until(() => t.view && !t.loading && t.canBack), 'it wakes with its history');
    ok(await until(() => page('Math.round(scrollY)', t).then((y) => y > 800), 4000), 'and at the same place on the page');
    await page('document.getElementById("i").focus()', t);
    t.view.webContents.focus();
    t.view.webContents.sendInputEvent({ type: 'char', keyCode: 'a' });
    ok(await until(() => t.dirty), 'typed text is noticed');
    C.addTab({ url: C.HOME });
    ok(!C.canPark(t), 'and such a tab is not put to sleep');
  }, 0);

  await step('b05-error-back', async () => {
    const t = await open('/two', 'Second page');
    C.go(t, 'https://nowhere.solby.invalid/');
    ok(await until(() => t.error && t.view.webContents.getURL().startsWith('solby://error')), 'an address that fails shows the error page');
    await wait(400);
    t.view.webContents.navigationHistory.goBack();
    ok(await until(() => t.title === 'Second page' && t.url.endsWith('/two') && !t.error), 'Back leaves the error page', [t.title, t.url]);
  }, 0);

  await step('b11-spaces', async () => {
    const home = C.activeTab();
    C.setSpace('work');
    ok(C.activeTab() !== home && C.activeTab().space === 'work' && C.shown().filter((t) => !t.pinned).length === 1, 'a space starts with its own tab');
    const w = await open('/two', 'Second page');
    C.setSpace('home');
    ok(C.activeTab() === home && !C.shown().includes(w), 'back home everything is as it was');
    C.sendToSpace(w.id, 'home');
    ok(C.shown().includes(w), 'a tab can be moved to another space');
  }, 0);

  await step('b12-match', async () => {
    const t = await open('/', 'Tallinn winter notes');
    const other = await open('/two', 'Second page');
    C.changeSetting('matchDeep', true);
    t.seen -= 6000;
    await C.enterMatch('manual');
    ok(!t.view && other.view && !other.slept, 'in a match hidden tabs unload, the one in view stays alive');
    await C.exitMatch();
    ok(await page('document.visibilityState', other) === 'visible', 'after it the page is alive and visible');
    C.changeSetting('matchDeep', false);
    C.select(t.id);
    await until(() => !t.loading);
    C.select(other.id);
    await C.enterMatch('manual');
    ok(t.slept && t.view, 'without unloading a tab freezes');
    await C.exitMatch();
    C.select(t.id);
    ok(await until(() => page('new Promise(r=>requestAnimationFrame(()=>r(document.visibilityState)))', t).then((v) => v === 'visible')), 'and moves again when opened');
    S.summary = null;
  }, 0);

  await step('b16-fullscreen', async () => {
    const t = await open('/two', 'Second page');
    await page('document.documentElement.requestFullscreen()', t);
    ok(await until(() => S.fullscreen), 'a page goes full screen');
    ok(S.toast && /localhost/.test(S.toast.text), 'and Solby says who did it', S.toast);
    C.addTab({ url: C.HOME });
    ok(await until(() => !S.fullscreen && !C.win.isFullScreen()), 'opening another tab leaves full screen');
  }, 0);
};
