'use strict';
// Defects found by the review of 0.2: each of them has to stay fixed.
module.exports = async ({ C, S, base, step, ok, until, shell, page, wait }) => {
  const open = async (p, title, o) => { const t = C.addTab(Object.assign({ url: base + p }, o)); await until(() => !t.loading && t.title === title); return t; };
  const click = async (sel, t, button) => {
    const p = await page('(()=>{const r=document.querySelector(' + JSON.stringify(sel) + ').getBoundingClientRect();return {x:Math.round(r.left+8),y:Math.round(r.top+r.height/2)}})()', t);
    for (const type of ['mouseDown', 'mouseUp']) t.view.webContents.sendInputEvent({ type, x: p.x, y: p.y, button: button || 'left', clickCount: 1 });
  };
  const gone = (t) => !S.tabs.includes(t);

  await step('r01-children', async () => {
    const a = await open('/', 'Tallinn winter notes');
    const n = S.tabs.length;
    await click('#l', a, 'middle');
    ok(await until(() => S.tabs.length === n + 1), 'a middle click opens a tab in the background');
    const kid = S.tabs.find((t) => t.opener === a.id);
    ok(await until(() => kid.title === 'Second page') && C.activeTab() === a, 'which loads there');
    C.closeTab(a.id);
    await wait(300);
    ok(!gone(kid) && C.wcOf(kid), 'closing the page it came from leaves it alone');
  }, 0);

  await step('r02-fake-address', async () => {
    const a = await open('/', 'Tallinn winter notes');
    await page('document.body.insertAdjacentHTML("afterbegin","<button id=b style=height:60px>x</button>");document.getElementById("b").onclick=()=>{const w=window.open("https://hang.solby.invalid/bank");w.document.write("<title>Bank</title><h1>Log in</h1>");w.location="solby://settings/"};1', a);
    await click('#b', a);
    ok(await until(() => C.activeTab() !== a), 'a page opens a window and writes into it');
    await wait(700);
    const bar = await shell('({text:document.getElementById("show").innerText,icon:document.getElementById("siteicon").getAttribute("href")})');
    ok(!/hang\.solby/.test(bar.text) && bar.icon !== '#i-lock', 'the bar does not lend it somebody else\'s address', bar);
    ok(!(C.activeTab().view.webContents.getURL() || '').startsWith('solby:'), 'and it cannot walk into the settings', C.activeTab().view.webContents.getURL());
    C.closeTab(C.activeTab().id, true);
  }, 0);

  await step('r03-one-click-one-window', async () => {
    const a = await open('/', 'Tallinn winter notes');
    await page('document.body.insertAdjacentHTML("afterbegin","<button id=b style=height:60px>x</button>");document.getElementById("b").onclick=()=>{for(let i=0;i<4;i++)window.open("/two?"+i)};1', a);
    const n = S.tabs.length;
    await click('#b', a);
    await until(() => a.popups && a.popups.length === 3);
    ok(S.tabs.length === n + 1 && a.popups.length === 3, 'one click opens one window, the rest wait', [S.tabs.length - n, a.popups]);
  }, 0);

  await step('r04-typed-text', async () => {
    const t = await open('/unload', 'Unload');
    // A click that comes before the page has drawn itself is lost, so make sure that the field has the caret.
    for (let i = 0; i < 20 && !(await page('document.activeElement.id === "i"', t)); i++) { await click('#i', t); await wait(150); }
    t.view.webContents.focus();
    t.view.webContents.sendInputEvent({ type: 'char', keyCode: 'a' });
    ok(await until(() => t.dirty), 'text is typed', await page('[document.activeElement.id, document.getElementById("i").value, document.hasFocus()]', t));
    const { dialog } = require('electron');
    const real = dialog.showMessageBoxSync;
    let asked = 0;
    dialog.showMessageBoxSync = () => { asked++; return 1; };
    C.closeTab(t.id);
    ok(await until(() => asked === 1) && !gone(t), 'closing asks, and "Stay" keeps the tab', asked);
    await wait(200);
    ok(!(await C.mayQuit()) && !gone(t) && S.ready, 'closing Solby asks too');
    dialog.showMessageBoxSync = () => { asked++; return 0; };
    C.closeTab(t.id);
    ok(await until(() => gone(t)), '"Leave" closes it');
    dialog.showMessageBoxSync = real;
  }, 0);

  await step('r05-split', async () => {
    const a = await open('/', 'Tallinn winter notes');
    const b = await open('/two', 'Second page');
    C.split(a.id);
    ok(C.splitPair() && a.view.getBounds().width < S.sheet.w / 2 + 1, 'two pages share the sheet');
    C.closeTab(a.id);
    ok(Math.abs(b.view.getBounds().width - S.sheet.w) < 2, 'when one closes the other takes all of it', [b.view.getBounds(), S.sheet]);
  }, 0);

  await step('r06-history-weight', async () => {
    const t = await open('/two', 'Second page');
    await page('for(let i=0;i<60;i++)history.pushState(i,"","/two?n="+i)', t);
    await wait(3600);
    const rows = [...C.hist.by.values()].filter((x) => /two\?n=/.test(x.u));
    ok(rows.length === 1 && rows[0].v === 1 && !rows[0].k, 'a page that changes its address by itself leaves one line and gains no weight', rows.slice(0, 3));
  }, 0);

  await step('r07-rights', async () => {
    const t = await open('/two', 'Second page');
    ok(await page('Notification.permission', t) === 'default', 'a site that was never asked about does not think it is blocked');
    ok(await page('navigator.permissions.query({name:"camera"}).then(s=>s.state)', t) === 'prompt', 'the same for the camera');
    C.settings.data.perms[base + '|notify'] = 'block';
    t.view.webContents.reload();
    await wait(200);
    ok(await until(() => page('Notification.permission', t).then((x) => x === 'denied')), 'a blocked one knows that it is');
  }, 0);

  await step('r08-names', async () => {
    const t = await open('/two', 'Second page');
    t.view.webContents.loadURL(base.replace('http://', 'http://www.paypal.com&id=1:x@') + '/long').catch(() => {});
    ok(await until(() => /very long/.test(t.title)), 'an address with a name in front opens');
    ok(await until(() => shell('document.getElementById("show").innerText').then((x) => x.replace(/\s/g, '').startsWith('http://localhost'))), 'but the bar shows only where it leads', await shell('document.getElementById("show").innerText'));
  }, 0);

  await step('r09-frame-crash', async () => {
    C.win.webContents.forcefullyCrashRenderer();
    await wait(600);
    ok(await until(() => shell('document.querySelectorAll(".tab").length > 0'), 8000), 'if the frame\'s process dies, the frame comes back');
  }, 0);

  await step('r90-private-window', async () => {
    const { BrowserWindow } = require('electron');
    const t = await open('/', 'Tallinn winter notes', { private: true });
    await page('document.body.insertAdjacentHTML("afterbegin","<button id=b style=height:60px>x</button>");document.getElementById("b").onclick=()=>window.open("/two","","width=420,height=320");1', t);
    const n = BrowserWindow.getAllWindows().length;
    for (let i = 0; i < 20 && BrowserWindow.getAllWindows().length === n; i++) { await click('#b', t); await wait(200); }
    ok(BrowserWindow.getAllWindows().length > n, 'a private page opens a window');
    S.tabs.filter((x) => x.private).forEach((x) => C.closeTab(x.id, true));
    ok(await until(() => BrowserWindow.getAllWindows().length === n), 'which closes with the last private tab');
  }, 0);

  await step('r92-frames', async () => {
    const t = await open('/', 'Tallinn winter notes');
    await page('new Promise((r)=>{const f=document.createElement("iframe");f.id="f";f.src="/unload";f.style.cssText="width:400px;height:200px;display:block";f.onload=()=>r(1);document.body.prepend(f)})', t);
    const f = t.view.webContents.mainFrame.frames[0];
    ok(f && /unload/.test(f.url), 'a page holds a frame');
    for (let i = 0; i < 20 && !(await f.executeJavaScript('document.activeElement.id === "i"')); i++) {
      const p = await page('(()=>{const r=document.getElementById("f").getBoundingClientRect();return {x:Math.round(r.left+20),y:Math.round(r.top+20)}})()', t);
      for (const type of ['mouseDown', 'mouseUp']) t.view.webContents.sendInputEvent({ type, x: p.x, y: p.y, button: 'left', clickCount: 1 });
      await wait(150);
    }
    await f.executeJavaScript('window.asked = navigator.mediaDevices ? navigator.mediaDevices.getUserMedia({video:{mandatory:{chromeMediaSource:"desktop"}}}).then(()=>"filmed",(e)=>e.name) : "none"');
    t.view.webContents.focus();
    for (const type of ['keyDown', 'char', 'keyUp']) t.view.webContents.sendInputEvent({ type, keyCode: 'a' });
    ok(await until(() => t.dirty), 'text typed in it is noticed', await f.executeJavaScript('[document.activeElement.id, document.getElementById("i").value]'));
    ok((await f.executeJavaScript('window.asked')) !== 'filmed' && !S.perms.length, 'it cannot film the screen the old way');
    C.closeTab(t.id, true);
  }, 0);

  await step('r91-fields', async () => {
    const t = await open('/', 'Tallinn winter notes');
    await page('document.body.insertAdjacentHTML("afterbegin","<input id=q role=combobox><input id=one><input id=two>");1', t);
    const put = async (id, text) => {
      await page('document.getElementById("' + id + '").focus()', t);
      t.view.webContents.focus();
      if (text) t.view.webContents.sendInputEvent({ type: 'char', keyCode: text }); else { for (const type of ['keyDown', 'keyUp']) t.view.webContents.sendInputEvent({ type, keyCode: 'Backspace' }); }
      await wait(250);
    };
    await put('q', 'a');
    ok((await page('document.getElementById("q").value', t)) === 'a' && !t.dirty, 'words in a search box do not keep a tab awake');
    await put('one', 'a');
    await put('two', 'a');
    ok(await until(() => t.dirty), 'words in a form do');
    await put('two', '');
    ok((await page('document.getElementById("two").value', t)) === '' && t.dirty, 'as long as one field still has them');
    await put('one', '');
    ok(await until(() => !t.dirty), 'and no longer');
    C.closeTab(t.id, true);
  }, 0);
};
