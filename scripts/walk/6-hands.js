'use strict';
// The interface under real hands: slow clicks, narrow windows, tabs at the side, cards that must stay in view.
// Night after night, in windows of any size, the moon must not cover the words.
const MOON = `(()=>{const real=Date.now,bad=[],start=real();let seen=0;
for(let h=0;h<24;h+=0.5){Date.now=()=>start+h*3600000;dispatchEvent(new Event('resize'));
const s=document.getElementById('sun');if(!s.classList.contains('moon'))continue;seen++;
const st=document.getElementById('stage'),x=parseFloat(s.style.left)/100*st.offsetWidth,y=parseFloat(s.style.top)/100*st.offsetHeight;
for(const id of ['date','clock','meta']){const e=document.getElementById(id);if(!e.offsetHeight)continue;
if(x+12>e.offsetLeft&&x-12<e.offsetLeft+e.offsetWidth&&y+12>e.offsetTop&&y-12<e.offsetTop+e.offsetHeight)bad.push([h,id,Math.round(x),Math.round(y)])}
if(y<12)bad.push([h,'top',Math.round(y)])}
Date.now=real;dispatchEvent(new Event('resize'));return seen<8?['only '+seen+' moons']:bad})()`;

module.exports = async ({ C, S, base, step, ok, until, shell, over, page, wait }) => {
  const open = async (p, title) => { const t = C.addTab({ url: base + p }); await until(() => !t.loading && t.title === title); return t; };
  const box = () => over('(()=>{const b=document.getElementById("box");if(!b)return null;const r=b.getBoundingClientRect();return {top:r.top,bottom:r.bottom,left:r.left,right:r.right}})()');
  const inside = async () => { const b = await box(); const v = C.overlay.getBounds(); return !!b && v.y + b.bottom <= S.winSize.h && v.y + b.top >= 0 && v.x + b.right <= S.winSize.w + 1; };
  const type = (text) => shell('(()=>{const q=document.getElementById("q");q.focus();q.value=' + JSON.stringify(text) + ';q.dispatchEvent(new Event("input"))})()');

  await step('h01-slow-click', async () => {
    await open('/two', 'Second page');
    C.focusOmni();
    await wait(150);
    await type(base.replace('http://', '') + '/long');
    ok(await until(() => S.pop && S.pop.kind === 'suggest' && S.overlayOn), 'the list opens');
    await wait(200);
    const r = await over('(()=>{const r=document.querySelector(".sugg").getBoundingClientRect();return {x:Math.round(r.left+40),y:Math.round(r.top+12)}})()');
    C.overlay.webContents.sendInputEvent({ type: 'mouseDown', x: r.x, y: r.y, button: 'left', clickCount: 1 });
    await wait(700);
    C.overlay.webContents.sendInputEvent({ type: 'mouseUp', x: r.x, y: r.y, button: 'left', clickCount: 1 });
    ok(await until(() => /very long/.test(C.activeTab().title)), 'an unhurried click on a suggestion opens it', C.activeTab().title);
  }, 0);

  await step('h02-typing-stays', async () => {
    C.focusOmni();
    await wait(150);
    await type('half an addr');
    await shell('document.getElementById("menubtn").click()');
    ok(await until(() => S.pop && S.pop.kind === 'menu'), 'the menu opens over a half-typed address');
    C.closePop();
    await wait(300);
    ok(await shell('document.getElementById("q").value') === 'half an addr', 'and the text is still there after it', await shell('document.getElementById("q").value'));
    C.focusPage();
    await wait(200);
    ok(await shell('document.getElementById("q").value') !== 'half an addr', 'a click into the page ends the typing');
  }, 0);

  await step('h03-side', async () => {
    C.changeSetting('tabs', 'side');
    C.saved.data.yesterday = Array.from({ length: 9 }, (_, i) => ({ id: 'y' + i, title: 'Page ' + i, url: base + '/two?' + i, at: Date.now() }));
    C.broadcast();
    await until(() => S.sheet.x > 150);
    await wait(300);
    C.openPop('y', S.anchors.y);
    await wait(500);
    ok(await inside(), 'Yesterday opened from the bottom of the side column stays in the window', [await box(), S.winSize]);
    C.closePop();
    await wait(200);
    const t = C.activeTab();
    await shell('solby.send("tab:menu",{id:' + t.id + ',at:{x:60,y:innerHeight-40,w:1,h:1}})');
    await wait(500);
    ok(S.pop && S.pop.kind === 'ctx' && await inside(), 'so does the menu of a low tab', [await box(), S.winSize]);
    C.closePop();
  }, 0);

  await step('h04-narrow', async () => {
    const was = C.win.getBounds();
    C.win.setBounds({ width: 690, height: 620 });
    await wait(700);
    const m = await shell('({omni:document.getElementById("omni").offsetWidth,over:document.getElementById("bar").scrollWidth-document.getElementById("bar").clientWidth})');
    ok(m.omni >= 150 && m.over <= 0, 'half a screen with side tabs still has an address bar', m);
    C.openPop('menu', S.anchors.menu);
    await wait(500);
    C.win.setBounds({ width: was.width, height: was.height });
    await wait(700);
    const b = await box();
    const mid = S.anchors.menu.x + S.anchors.menu.w / 2;
    ok(b && b.left < mid && b.right > mid && b.right <= S.winSize.w, 'an open card follows its button when the window grows', [b, S.anchors.menu]);
    C.closePop();
    C.changeSetting('tabs', 'top');
    await wait(300);
  }, 300);

  await step('h05-find-steps-aside', async () => {
    const t = await open('/two', 'Second page');
    S.find = { tabId: t.id, text: 'Two', at: 0, of: 0 };
    S.pop = { kind: 'find', mode: 'float', key: 'find1', anchor: null, data: {} };
    C.broadcast();
    page('Notification.requestPermission()', t).catch(() => {});
    ok(await until(() => C.computeLayer() && C.computeLayer().kind === 'perm'), 'a question is not hidden by the find bar');
    C.answerPerm({ id: S.perms[0].id, allow: false });
    ok(await until(() => C.computeLayer() && C.computeLayer().kind === 'find'), 'which comes back after the answer');
    C.closePop();
  }, 0);

  await step('h06-dark-at-once', async () => {
    const t = C.activeTab();
    C.changeSetting('darkPages', 'dark');
    ok(await until(() => page('matchMedia("(prefers-color-scheme:dark)").matches', t), 1500), 'the dark version of sites switches at once');
    C.changeSetting('darkPages', 'light');
  }, 0);

  await step('h07-favourites', async () => {
    const [a, b, c] = ['a', 'b', 'c'].map((x) => C.favs.add({ t: x, u: 'https://' + x + '.example/' }));
    C.favs.edit(a.id, { t: 'a', p: 0 });
    C.removeFav(b.id);
    S.toastRun();
    ok(C.favs.children(0).map((x) => x.t).join('') === 'abc', '"Done" and "Undo" keep the order', C.favs.children(0).map((x) => x.t));
    void c;
    C.openPage('settings', 'privacy');
    await until(() => page('!!document.querySelector("[data-clear=cookies]")'));
    await page('document.querySelector("[data-clear=cookies]").checked=true');
    C.refreshPages();
    C.changeSetting('danger', false);
    await wait(500);
    ok(await page('document.querySelector("[data-clear=cookies]").checked'), 'a tick in the settings survives a refresh');
    C.changeSetting('danger', true);
  }, 0);

  await step('h90-moon', async () => {
    C.changeSetting('skyPick', 'auto');
    const b = C.win.getBounds();
    const t = C.addTab({ url: C.HOME });
    await until(() => !t.loading);
    const bad = [];
    for (const [w, h] of [[1024, 720], [700, 560], [1340, 840]]) {
      C.win.setBounds({ x: 0, y: 0, width: w, height: h });
      await wait(500);
      const r = await page(MOON, t);
      if (r.length) bad.push([w, h, r]);
    }
    ok(!bad.length, 'the moon never covers the date or the clock', bad);
    C.win.setBounds(b);
  }, 0);
};
