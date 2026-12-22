'use strict';
// Privacy, downloads, permissions, sound, the address bar and settings: things that must really happen.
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

  await step('b06-private', async () => {
    const before = C.hist.by.size;
    const t = await open('/long', '', { private: true });
    await until(() => /very long/.test(t.title));
    ok(C.hist.by.size === before, 'a private tab leaves no history');
    await page('document.cookie="secret=1;max-age=9999";localStorage.x=1', t);
    ok((await C.ses.cookies.get({ name: 'secret' })).length === 0, 'its cookies stay in its own memory');
    C.saveTabs();
    ok(!JSON.stringify(C.saved.data).includes('/long'), 'it is not in the saved session');
    C.closeTab(t.id);
    ok(!S.closed.some((x) => x.tab.url.endsWith('/long')), 'and cannot be reopened');
    await wait(300);
    ok((await C.priv.cookies.get({})).length === 0, 'after the last private tab its cookies are gone');
  }, 0);

  await step('b07-downloads', async () => {
    const t = await open('/two', 'Second page');
    t.view.webContents.downloadURL(base + '/notes.txt');
    ok(await until(() => dl().includes('notes.txt')), 'an ordinary file just downloads', dl());
    t.view.webContents.downloadURL(base + '/notes.txt');
    ok(await until(() => dl().includes('notes (1).txt')), 'a second one gets its own name', dl());
    t.view.webContents.downloadURL(base + '/photo.jpg.exe');
    ok(await until(() => S.downloads.some((d) => d.state === 'asking' && d.fetched === 'completed')), 'a disguised program waits for an answer');
    ok(!dl().includes('photo.jpg.exe'), 'and is not in the folder yet', dl());
    ok(await until(() => over('/скрывает|hides/.test(document.body.innerText)')), 'the card says what it is');
    C.dlAct({ action: 'keep', id: S.downloads.find((d) => d.state === 'asking').id });
    ok(await until(() => dl().includes('photo.jpg.exe')), 'after "Keep" it is there', dl());
    t.view.webContents.downloadURL(base + '/setup.exe');
    ok(await until(() => S.downloads.some((d) => d.state === 'asking')), 'a program without a click asks too');
    C.dlAct({ action: 'discard', id: S.downloads.find((d) => d.state === 'asking').id });
    await wait(300);
    ok(!fs.readdirSync(C.settings.data.dlDir).some((f) => /setup|solby-hold/.test(f)), 'after "Delete" nothing is left', fs.readdirSync(C.settings.data.dlDir));
    const tab = C.addTab({ url: base + '/notes.txt' });
    ok(await until(() => !S.tabs.includes(tab)), 'a tab opened only for a file closes itself');
  }, 0);

  await step('b08-permission', async () => {
    const t = await open('/ask', 'Asks');
    ok(await until(() => S.perms.length === 1), 'a site asks to show notifications');
    C.answerPerm({ id: S.perms[0].id, allow: true, remember: true });
    ok(await until(() => t.title === 'answer granted'), 'and gets the answer', t.title);
    ok(await page('Notification.permission', t) === 'granted', 'the site can see that it was allowed');
    C.settings.data.spaces.home.hush = true;
    ok(await page('Notification.permission', t) !== 'granted', 'a quiet space holds notifications back');
    C.settings.data.spaces.home.hush = false;
  }, 0);

  await step('b08b-share', async () => {
    const t = await open('/two', 'Second page');
    page('window.r="";navigator.mediaDevices.getDisplayMedia({video:true}).then(s=>{window.r="got "+s.getVideoTracks()[0].getSettings().displaySurface;s.getTracks().forEach(x=>x.stop())},e=>{window.r="no "+e.name})', t).catch(() => {});
    ok(await until(() => S.perms.some((p) => p.kind === 'screen' && p.shots.length)), 'sharing the screen offers windows and screens');
    ok(await until(() => over('document.querySelectorAll(".shotb").length')), 'with pictures');
    let p = S.perms.find((x) => x.kind === 'screen');
    C.answerPerm({ id: p.id, allow: true, shot: p.shots.find((s) => s.screen).id });
    ok(await until(() => page('window.r', t).then((r) => r.startsWith('got'))), 'the chosen one is shared, with one question', [await page('window.r', t), S.perms.length]);
    page('window.r="";navigator.mediaDevices.getUserMedia({video:{mandatory:{chromeMediaSource:"desktop"}}}).then(()=>{window.r="got"},e=>{window.r="no "+e.name})', t).catch(() => {});
    await until(() => S.perms.some((x) => x.kind === 'screen') || page('window.r', t), 2500);
    p = S.perms.find((x) => x.kind === 'screen');
    ok((await page('window.r', t)) !== 'got', 'the old way of filming the screen gets nothing without a question', await page('window.r', t));
    if (p) C.answerPerm({ id: p.id, allow: false });
  }, 0);

  await step('b09-volume', async () => {
    const t = await open('/two', 'Second page');
    C.setVolume(t, { vol: 0 });
    ok(t.view.webContents.isAudioMuted() && C.volOf(t).vol === 0, 'volume 0 mutes the tab without "remember"');
    C.setVolume(t, { vol: 250 });
    ok(C.volOf(t).vol === 250 && !t.view.webContents.isAudioMuted(), 'and 250% stays 250%', C.volOf(t));
  }, 0);

  await step('b10-media', async () => {
    const t = await open('/media', 'Film');
    ok(await until(() => Object.values(t.media).some((m) => m.playing && m.video), 9000), 'a playing video is noticed', t.media);
    const r = await C.pip(t, true);
    ok(r === 'on', 'picture in picture opens', r);
    ok(await until(() => Object.values(t.media).some((m) => m.pip)), 'and Solby knows it');
    await C.pip(t, false);
    await C.playPause(t);
    ok(await until(() => Object.values(t.media).every((m) => !m.playing)), 'pause from the browser works', t.media);
    C.closeTab(t.id);
  }, 0);

  await step('b13-address', async () => {
    C.addTab({ url: C.HOME });
    ok(await until(() => shell('document.activeElement.id==="q" && document.hasFocus()'), 3000), 'a new tab puts the cursor into the address bar');
    await shell('(()=>{const q=document.getElementById("q");q.value="weather tallinn";q.dispatchEvent(new Event("input"))})()');
    await until(() => S.pop && S.pop.kind === 'suggest');
    ok(S.pop.data.items[S.pop.data.hi].kind === 'search', 'Enter on plain words searches', S.pop.data.items[S.pop.data.hi]);
    C.focusPage();
    const t = S.tabs.find((x) => x.url.endsWith('/two'));
    C.select(t.id);
    ok(await until(() => shell('document.getElementById("show").innerText').then((x) => x.includes('/two')), 3000), 'after switching tabs the bar shows the address of the page on screen', await shell('[document.getElementById("show").innerText,document.getElementById("q").value]'));
  }, 0);

  await step('b14-settings', async () => {
    C.changeSetting('lang', 'en');
    ok(await until(() => shell('document.getElementById("menubtn").title').then((x) => x === 'Menu')), 'the language changes at once');
    C.changeSetting('lang', 'ru');
    ok(!C.changeSetting('density', 'huge') && !C.changeSetting('perms', {}), 'a wrong value is refused');
    const t = await open('/two', 'Second page');
    ok(await page('typeof window.solbyPage', t) === 'undefined', 'a website has no access to Solby');
    ok(await page('fetch("solby://settings/").then(()=>"read",()=>"no")', t) === 'no', 'and cannot read its pages');
    await page('location.href="solby://settings/"', t).catch(() => {});
    await wait(500);
    ok(t.view.webContents.getURL().endsWith('/two'), 'or walk into them', t.view.webContents.getURL());
  }, 0);

  await step('b15-screenshot', async () => {
    app.setPath('pictures', app.getPath('userData'));
    await C.screenshot();
    ok(fs.existsSync(path.join(app.getPath('userData'), 'Solby')) && fs.readdirSync(path.join(app.getPath('userData'), 'Solby')).length === 1, 'a screenshot is saved');
    ok((await require('electron').clipboard.read()).some((i) => i.types.includes('image/png')), 'and copied');
  }, 0);

};
