'use strict';
// Passwords as a person meets them: offered after a sign-in, suggested under the field, made by Solby, kept in a list.
module.exports = async ({ C, S, base, step, ok, until, shell, over, page, wait }) => {
  const open = async (p, title, o) => { const t = C.addTab(Object.assign({ url: base + p }, o)); await until(() => !t.loading && t.title === title); await wait(300); return t; };
  const click = async (sel, t) => {
    const p = await page('(()=>{const r=document.querySelector(' + JSON.stringify(sel) + ').getBoundingClientRect();return {x:Math.round(r.left+10),y:Math.round(r.top+r.height/2)}})()', t);
    for (const type of ['mouseDown', 'mouseUp']) t.view.webContents.sendInputEvent({ type, x: p.x, y: p.y, button: 'left', clickCount: 1 });
  };
  const caret = async (id, t) => { for (let i = 0; i < 20 && !(await page('document.activeElement.id===' + JSON.stringify(id), t)); i++) { await click('#' + id, t); await wait(120); } };
  const type = async (id, text, t) => { await caret(id, t); for (const c of text) t.view.webContents.sendInputEvent({ type: 'char', keyCode: c }); await until(async () => (await page('document.getElementById(' + JSON.stringify(id) + ').value', t)) === text); };
  const kind = () => (C.computeLayer() || {}).kind;
  const press = async (v) => { const b = 'document.querySelector("[data-a=pw][data-v^=\\"' + v + '\\"]")'; await until(() => over('!!' + b)); await over(b + '.click()'); };
  const origin = base;
  const V = () => C.vault;

  await step('p01-save', async () => {
    ok(V().state === 'ready' && !V().list().length, 'the vault is open and empty', V().state);
    const t = await open('/login', 'Login');
    ok(!S.pwCard && (await shell('document.getElementById("key").hidden')), 'nothing is offered where nothing is saved');
    await type('u', 'anna@example.com', t);
    await type('p', 'wrong-one', t);
    await click('#go', t);
    ok(await until(() => t.title === 'Login again'), 'a wrong password brings the form back');
    await wait(1800);
    ok(kind() !== 'pwsave', 'and nobody offers to save it', kind());
    await type('u', 'anna@example.com', t);
    await type('p', 'Tallinn-77-sea', t);
    await click('#go', t);
    ok(await until(() => t.title === 'Welcome'), 'the right one lets in');
    ok(await until(() => kind() === 'pwsave'), 'then Solby offers to save it', kind());
    ok(await until(() => over('document.getElementById("pwuser") && document.getElementById("pwuser").value').then((x) => x === 'anna@example.com')), 'with the name from the form');
    const leak = JSON.stringify([C.snapshot(), C.computeLayer()]);
    ok(!leak.includes('Tallinn-77-sea'), 'the password itself is not in the state of the frame');
    await press('peek');
    ok(await until(() => over('document.getElementById("pwpass").textContent').then((x) => x === 'Tallinn-77-sea')), 'the eye shows it');
  });

  await step('p02-saved', async () => {
    await press('save');
    ok(await until(() => V().list().length === 1), 'one press saves it');
    const x = V().list()[0];
    ok(x.user === 'anna@example.com' && V().secret(x.id) === 'Tallinn-77-sea' && x.origin === origin, 'name, password and address are right', x);
    const file = require('fs').readFileSync(require('path').join(require('electron').app.getPath('userData'), 'passwords.dat'), 'utf8');
    ok(!file.includes('Tallinn') && !file.includes('anna'), 'the file on disk is sealed');
  }, 300);

  await step('p03-suggest', async () => {
    const t = await open('/login', 'Login');
    ok((await page('document.getElementById("p").value', t)) === '', 'a page gets nothing by itself');
    ok(await until(() => shell('!document.getElementById("key").hidden')), 'the key appears in the address bar');
    await click('#u', t);
    ok(await until(() => S.pwCard && kind() === 'pw' && S.overlayOn), 'a click into the field shows the saved name', kind());
    ok(!JSON.stringify([C.snapshot(), C.computeLayer()]).includes('Tallinn-77-sea'), 'and not the password');
    const b = await page('(()=>{const r=document.getElementById("u").getBoundingClientRect();return {x:r.left,y:r.bottom}})()', t);
    const v = t.view.getBounds(), o = C.overlay.getBounds();
    ok(Math.abs(o.y + 5 - (v.y + b.y + 4)) < 3 && Math.abs(o.x + 28 - (v.x + b.x)) < 3, 'right under the field', [o, v, b]);
  });

  await step('p04-fill', async () => {
    const t = C.activeTab();
    C.handleKey({ type: 'keyDown', key: 'ArrowDown', code: 'ArrowDown' }, 'page');
    ok(await until(() => over('document.activeElement.dataset.v || ""').then((x) => x.startsWith('pick:'))), 'the arrow walks into the list');
    await press('pick:');
    ok(await until(async () => (await page('document.getElementById("p").value', t)) === 'Tallinn-77-sea' && (await page('document.getElementById("u").value', t)) === 'anna@example.com'), 'a choice fills both fields');
    ok(await until(() => !S.pwCard) && (await wait(600), !S.pwCard), 'and the list goes away');
    await click('#go', t);
    ok(await until(() => t.title === 'Welcome'), 'the site accepts it');
    await wait(1600);
    ok(kind() !== 'pwsave' && V().list().length === 1 && V().list()[0].uses >= 1, 'a known password is not asked about again', [kind(), V().list()[0].uses]);
  });

  await step('p05-change', async () => {
    const t = await open('/login', 'Login');
    await type('u', 'anna@example.com', t);
    await type('p', 'Narva-88-river', t);
    await click('#go', t);
    ok(await until(() => kind() === 'pwsave'), 'another password for the same name is asked about');
    ok(await until(() => over('document.querySelector("[data-v=save]").textContent').then((x) => x === C.t('Update'))), 'as an update');
    await press('save');
    ok(await until(() => V().secret(V().list()[0].id) === 'Narva-88-river') && V().list().length === 1, 'which replaces the old one');
  }, 300);

  await step('p06-strong', async () => {
    const t = await open('/signup', 'Sign up');
    await type('u', 'boris@example.com', t);
    await click('#p', t);
    ok(await until(() => S.pwCard && S.pwCard.pass), 'a sign-up field gets a strong password offered');
    const pass = S.pwCard.pass;
    ok(pass.length >= 14, 'long enough', pass.length);
    await until(() => over('!!document.querySelector("[data-v=make]")'));
    await press('make');
    ok(await until(async () => (await page('document.getElementById("p").value', t)) === pass && (await page('document.getElementById("p2").value', t)) === pass), 'it goes into both fields');
    ok(V().list().some((x) => V().secret(x.id) === pass), 'and is saved at once, before the site has it');
    await click('#go', t);
    ok(await until(() => t.title === 'Welcome') && await until(() => V().list().some((x) => x.user === 'boris@example.com' && V().secret(x.id) === pass)), 'the name joins it after the sign-up', V().list());
  });

  await step('p07-app', async () => {
    const t = await open('/spa', 'App');
    await type('u', 'clara', t);
    await type('p', 'Vilsandi-5', t);
    await click('#go', t);
    ok(await until(() => t.title === 'Inside') && await until(() => kind() === 'pwsave'), 'a page without a form and without a reload is noticed too', kind());
    await press('never');
    ok(await until(() => V().never(origin)) && !V().list().some((x) => x.user === 'clara'), '"never here" is remembered');
    V().neverRemove(origin);
  }, 300);

  await step('p08-stranger', async () => {
    const other = base.replace('localhost', '127.0.0.1');
    const t = C.addTab({ url: other + '/login' });
    await until(() => !t.loading && t.title === 'Login');
    await click('#u', t);
    await wait(600);
    ok(!S.pwCard && !(C.pwKey(t)), 'another address gets no suggestion');
    const id = V().list().find((x) => x.user === 'anna@example.com').id;
    C.pwFromCard({ act: 'pick', id });
    await wait(300);
    ok((await page('document.getElementById("p").value', t)) === '', 'and no password even if asked to');
    const priv = await open('/login', 'Login', { private: true });
    await type('u', 'dora@example.com', priv);
    await type('p', 'Secret-123', priv);
    await click('#go', priv);
    await until(() => priv.title === 'Welcome');
    await wait(1500);
    ok(kind() !== 'pwsave' && !V().list().some((x) => x.user === 'dora@example.com'), 'private tabs never offer to save');
    C.closeTab(priv.id, true);
  }, 300);

  await step('p09-key', async () => {
    const t = await open('/login', 'Login');
    await until(() => shell('!document.getElementById("key").hidden'));
    await shell('document.getElementById("key").click()');
    ok(await until(() => S.pop && S.pop.kind === 'keys'), 'the key opens the list for this site');
    await until(() => over('!!document.querySelector("[data-v^=\'pick:\']")'));
    ok(t && true, 'open');
  });

  await step('p10-page', async () => {
    C.closePop();
    C.openPage('passwords');
    ok(await until(() => C.activeTab().url.startsWith('solby://passwords') && !C.activeTab().loading), 'the page of passwords opens');
    ok(await until(() => page('document.body.innerText').then((x) => x.includes('anna@example.com') && x.includes('boris@example.com'))), 'and lists them');
    ok(!(await page('document.documentElement.outerHTML')).includes('Narva-88-river'), 'without the passwords in it');
    const tap = (sel) => page('(()=>{const el=document.querySelector(' + JSON.stringify(sel) + ');el.click();return 1})()');
    await tap('.acc .go');
    ok(await until(() => page('!!document.querySelector(".deep [data-do=show]")')), 'a press opens an account');
    await tap('.deep [data-do=show]');
    ok(await until(() => page('document.querySelector(".deep").innerText').then((x) => x.includes('Narva-88-river'))), 'the eye shows its password');
    await tap('.deep [data-do=edit]');
    ok(await until(() => page('!!document.querySelector("form.deep")')), 'it can be changed');
    await page('(()=>{const f=document.querySelector("form.deep");f.elements.note.value="winter";f.requestSubmit();return 1})()');
    ok(await until(() => V().list().some((x) => x.note === 'winter')) && V().list().length === 2, 'and the change is saved');
    await until(() => page('!!document.querySelector(".deep [data-do=remove]")'));
    await tap('.deep [data-do=remove]');
    ok(await until(() => V().list().length === 1 && S.toastRun), 'it can be deleted');
    S.toastRun();
    ok(await until(() => V().list().length === 2 && page('document.querySelectorAll(".acc").length').then((n) => n === 2)), 'and taken back');
  });

  await step('p11-place', async () => {
    const t = await open('/low', 'Low');
    await click('#p', t);
    ok(await until(() => kind() === 'pw' && S.overlayOn), 'a field near the bottom gets its list too');
    await wait(250);
    const r = await page('(()=>{const r=document.getElementById("p").getBoundingClientRect();return {top:r.top,bottom:r.bottom}})()', t);
    const v = t.view.getBounds(), o = C.overlay.getBounds();
    ok(o.y + o.height - 28 <= v.y + r.top + 1 || o.y + 5 >= v.y + r.bottom, 'which does not cover the field', [o, v.y + r.top, v.y + r.bottom]);
    C.handleKey({ type: 'keyDown', key: 'Escape', code: 'Escape' }, 'page');
    ok(await until(() => !S.pwCard), 'Esc closes it');
    C.zoom(1);
    await wait(700);
    await click('#u', t);
    // sendInputEvent counts in window pixels, so on a zoomed page the click is made by hand.
    await page('document.getElementById("u").blur()', t);
    await wait(700);
    await page('document.getElementById("u").focus()', t);
    ok(await until(() => S.pwCard && S.pwCard.at), 'a zoomed page is measured too');
    const z = t.view.webContents.getZoomFactor();
    const u = await page('(()=>{const r=document.getElementById("u").getBoundingClientRect();return {x:r.left,w:r.width}})()', t);
    ok(z > 1 && Math.abs(S.pwCard.at.x - (v.x + u.x * z)) < 2 && Math.abs(S.pwCard.at.w - u.w * z) < 2, 'at the right place', [z, S.pwCard.at, u]);
    C.zoom(0);
    C.closeTab(t.id, true);
  });

  await step('p12-frame', async () => {
    const t = await open('/framed', 'Framed');
    const f = t.view.webContents.mainFrame.frames[0];
    ok(await until(() => shell('!document.getElementById("key").hidden')), 'a sign-in inside a frame is seen');
    await shell('document.getElementById("key").click()');
    await until(() => S.pop && S.pop.kind === 'keys');
    await press('pick:');
    ok(await until(() => f.executeJavaScript('document.getElementById("p").value').then((x) => x.length > 5)), 'and filled in from the key');
    C.closeTab(t.id, true);
  }, 300);

  await step('p13-change', async () => {
    const t = await open('/change', 'Change');
    const anna = V().list().find((x) => x.user === 'anna@example.com');
    const boris = V().secret(V().list().find((x) => x.user === 'boris@example.com').id);
    await type('o', V().secret(anna.id), t);
    await type('p', 'Hiiumaa-9-light', t);
    await type('p2', 'Hiiumaa-9-light', t);
    await click('#go', t);
    ok(await until(() => kind() === 'pwsave'), 'a changed password is noticed');
    ok(await until(() => over('document.getElementById("pwuser").value').then((x) => x === 'anna@example.com')), 'the old one tells whose it is');
    await press('save');
    ok(await until(() => V().secret(anna.id) === 'Hiiumaa-9-light') && V().list().some((x) => V().secret(x.id) === boris), 'only that account changes');
    C.closeTab(t.id, true);
  }, 300);

  await step('p14-window', async () => {
    const { BrowserWindow } = require('electron');
    const t = await open('/window', 'Window');
    const n = BrowserWindow.getAllWindows().length;
    for (let i = 0; i < 20 && BrowserWindow.getAllWindows().length === n; i++) { await click('#b', t); await wait(250); }
    const pw = BrowserWindow.getAllWindows().find((w) => w !== C.win && !w.isDestroyed());
    ok(pw && await until(() => pw.webContents.executeJavaScript('document.title').then((x) => x === 'Pop login')), 'a site opens a sign-in window');
    const js = (s) => pw.webContents.executeJavaScript(s, true);
    for (const [id, text] of [['u', 'eva@example.com'], ['p', 'Saaremaa-12']]) {
      await js('document.getElementById("' + id + '").focus()');
      pw.webContents.focus();
      for (const c of text) pw.webContents.sendInputEvent({ type: 'char', keyCode: c });
      await until(() => js('document.getElementById("' + id + '").value').then((x) => x === text));
    }
    for (const type of ['keyDown', 'char', 'keyUp']) pw.webContents.sendInputEvent({ type, keyCode: 'Return' });
    ok(await until(() => pw.isDestroyed()), 'which closes itself after the sign-in');
    ok(await until(() => kind() === 'pwsave') && C.pwSaveCard(C.activeTab()).user === 'eva@example.com', 'the question comes in the main window', [kind(), C.pwSaveCard(C.activeTab())]);
    await press('later');
    ok(await until(() => kind() !== 'pwsave') && !V().list().some((x) => x.user === 'eva@example.com'), '"not now" saves nothing');
  }, 300);

  await step('p15-guards', async () => {
    const id = V().list()[0].id;
    ok(V().find('http://localhost:1/').length === 0 && V().find(base + '/x').length > 0, 'another port of this computer is another place');
    const e = await C.pwPage.ask.pwSave(null, { id, url: 'evil.example', user: 'anna@example.com' });
    ok(e.ok && V().get(id).origin === 'https://evil.example', 'an address can be edited');
    await C.pwPage.ask.pwSave(null, { id, url: base, user: 'anna@example.com' });
    ok(!(await C.pwPage.ask.pwSave(null, { url: 'x y', user: 'a', pass: 'b' })).ok && (await C.pwPage.ask.pwSave(null, { url: base, user: 'ANNA@example.com', pass: 'b' })).why === 'twin', 'nonsense and doubles are refused');
    // The network is a stand-in: one of the passwords is in the list of leaks.
    const crypto = require('crypto');
    const asked = [];
    const bad = crypto.createHash('sha1').update(V().secret(id)).digest('hex').toUpperCase();
    C.pwFetch = async (u) => { asked.push(u); return { ok: true, text: async () => '0000000000000000000000000000000000A:3\r\n' + bad.slice(5) + ':42\r\n' }; };
    const r = await C.pwPage.ask.pwCheck();
    ok(r.leaked === 1 && V().get(id).leaked && asked.every((u) => /\/range\/[0-9A-F]{5}$/.test(u)), 'a leaked password is found, only five signs of its fingerprint are sent', [r, asked]);
    C.pwFetch = null;
  }, 0);

  const named = (h) => base.replace('localhost', h + '.solby-test.com');
  await step('p16-neighbours', async () => {
    V().put({ origin: named('www'), user: 'nora@example.com', pass: 'Kihnu-31-boat' });
    const t = C.addTab({ url: named('game') + '/login' });
    ok(await until(() => !t.loading && t.title === 'Login'), 'a neighbour address opens', [t.url, t.title, t.error]);
    await page('document.getElementById("u").focus()', t);
    await wait(700);
    ok(!S.pwCard, 'a page that takes the caret by itself does not bring up accounts of another address');
    await click('#u', t);
    ok(await until(() => S.pwCard && S.pwCard.items.length === 1 && S.pwCard.items[0].host === 'www.solby-test.com'), 'after a click they are there, with their address', S.pwCard);
    C.closeTab(t.id, true);
  }, 300);

  await step('p17-same-form', async () => {
    const t = C.addTab({ url: named('game') + '/' });
    await until(() => !t.loading && t.title === 'Tallinn winter notes');
    await page('new Promise((r)=>{const f=document.createElement("iframe");f.id="f";f.style.cssText="width:420px;height:420px";f.src="' + named('www') + '/login";f.onload=()=>r(1);document.body.prepend(f)})', t);
    ok(await until(() => shell('!document.getElementById("key").hidden')), 'the key speaks of the form in the frame');
    await shell('document.getElementById("key").click()');
    ok(await until(() => S.pop && S.pop.kind === 'keys' && S.pop.data.host === 'www.solby-test.com'), 'and names it', S.pop && S.pop.data);
    await page('document.body.insertAdjacentHTML("afterbegin","<form><input id=tu type=email autocomplete=username><input id=tp type=password><button>Sign in</button></form>");1', t);
    await wait(900);
    await press('pick:');
    const f = t.view.webContents.mainFrame.frames[0];
    ok(await until(() => f.executeJavaScript('document.getElementById("p").value').then((x) => x === 'Kihnu-31-boat')) && (await page('document.getElementById("tp").value', t)) === '', 'a form that the page adds meanwhile gets nothing');
    C.closeTab(t.id, true);
  }, 300);

  await step('p18-frame-save', async () => {
    const t = await open('/framed', 'Framed');
    const f = () => t.view.webContents.mainFrame.frames[0];
    for (const [id, text] of [['u', 'ivan@example.com'], ['p', 'Muhu-44-wind']]) {
      await f().executeJavaScript('document.getElementById("' + id + '").focus()');
      t.view.webContents.focus();
      for (const c of text) t.view.webContents.sendInputEvent({ type: 'char', keyCode: c });
      await until(() => f().executeJavaScript('document.getElementById("' + id + '").value').then((x) => x === text));
    }
    for (const type of ['keyDown', 'char', 'keyUp']) t.view.webContents.sendInputEvent({ type, keyCode: 'Return' });
    ok(await until(() => f().executeJavaScript('document.title').then((x) => x === 'Welcome')), 'a sign-in inside a frame goes through');
    ok(await until(() => kind() === 'pwsave'), 'and is asked about like any other', kind());
    await press('later');
    C.closeTab(t.id, true);
  }, 300);

  await step('p19-roof', async () => {
    const t = await open('/', 'Tallinn winter notes');
    await page('document.body.insertAdjacentHTML("afterbegin","<form><input id=big type=password autocomplete=new-password style=\\"position:fixed;left:200px;top:46px;width:500px;height:"+(innerHeight-60)+"px\\"></form>");1', t);
    await wait(500);
    await click('#big', t);
    ok(await until(() => S.pwCard && S.overlayOn), 'a huge field gets its card');
    await wait(300);
    ok(C.overlay.getBounds().y + 5 >= t.view.getBounds().y, 'which never climbs over the address bar', [C.overlay.getBounds(), t.view.getBounds()]);
    C.closeTab(t.id, true);
  }, 300);

  // ---------- nothing that works is ever lost ----------
  await step('p20-refused', async () => {
    const o = named('shop');
    const go = async (p, title) => { const t = C.addTab({ url: o + p }); await until(() => !t.loading && t.title === title); await wait(300); return t; };
    V().put({ origin: o, user: 'anna@example.com', pass: 'Works-1' });
    const mine = () => V().find(o + '/').map((x) => x.user + '|' + V().secret(x.id)).sort();
    // The sign-up page knows the e-mail already and refuses; Solby had made the password.
    let t = await go('/refuse', 'Refuse');
    await type('u', 'anna@example.com', t);
    await click('#p', t);
    await until(() => S.pwCard && S.pwCard.pass);
    await press('make');
    await until(async () => (await page('document.getElementById("p").value', t)).length > 13);
    await click('#go', t);
    ok(await until(() => t.title === 'Refuse again'), 'a site refuses a sign-up');
    await wait(1800);
    ok(mine().includes('anna@example.com|Works-1') && kind() !== 'pwsave', 'the password that works stays, and nobody asks', [mine(), kind()]);
    ok(V().list().some((x) => !x.user && x.origin === o), 'the new one waits apart, without a name');
    C.closeTab(t.id, true);
    // The site agrees. It may also be another way of saying no, so one question comes before the old one goes.
    t = await go('/signup', 'Sign up');
    await type('u', 'anna@example.com', t);
    await click('#p', t);
    await until(() => S.pwCard && S.pwCard.pass);
    const pass = S.pwCard.pass;
    await press('make');
    await until(async () => (await page('document.getElementById("p").value', t)) === pass);
    await click('#go', t);
    ok(await until(() => kind() === 'pwsave') && mine().includes('anna@example.com|Works-1'), 'a second sign-up with a known name asks before it replaces anything', [mine(), kind()]);
    await press('save');
    ok(await until(() => mine().includes('anna@example.com|' + pass)) && !mine().includes('|' + pass), 'then the new one takes its place, without a double', mine());
    ok(await until(() => S.toastRun), 'with a way back');
    S.toastRun();
    ok(await until(() => mine().includes('anna@example.com|Works-1')), 'that works');
    C.closeTab(t.id, true);
  }, 300);

  await step('p21-forgot', async () => {
    const t = await open('/spa-wrong', 'App wrong');
    await type('u', 'clara', t);
    await type('p', 'mistyped', t);
    await click('#go', t);
    await wait(1200);
    await wait(800);
    await click('#lost', t);
    ok(await until(() => t.title === 'Second page'), 'after a wrong password the person goes to "Forgot it?"');
    await wait(1800);
    ok(kind() !== 'pwsave', 'and is not asked to save the wrong one', kind());
    C.closeTab(t.id, true);
  }, 300);

  await step('p22-edited', async () => {
    const t = await open('/signup', 'Sign up');
    await type('u', 'fiona@example.com', t);
    await click('#p', t);
    await until(() => S.pwCard && S.pwCard.pass);
    const pass = S.pwCard.pass;
    await press('make');
    await until(async () => (await page('document.getElementById("p2").value', t)) === pass);
    await wait(300);
    for (const id of ['p', 'p2']) { await page('(()=>{const e=document.getElementById("' + id + '");e.focus();e.setSelectionRange(99,99)})()', t); t.view.webContents.focus(); t.view.webContents.sendInputEvent({ type: 'char', keyCode: '#' }); await until(async () => (await page('document.getElementById("' + id + '").value', t)) === pass + '#'); }
    await click('#go', t);
    ok(await until(() => V().list().some((x) => x.user === 'fiona@example.com' && V().secret(x.id) === pass + '#')) && !V().list().some((x) => V().secret(x.id) === pass), 'a sign added to the strong password by hand is saved with it', V().list().filter((x) => x.user === 'fiona@example.com' || !x.user));
    C.closeTab(t.id, true);
  }, 300);

  await step('p23-short', async () => {
    const t = await open('/short', 'Short');
    await click('#p', t);
    await until(() => S.pwCard && S.pwCard.pass);
    await press('make');
    ok(await until(async () => { const v = await page('document.getElementById("p").value', t); return v.length === 16 && V().list().some((x) => V().secret(x.id) === v); }), 'when a page cuts the password, Solby keeps what the page has');
    C.closeTab(t.id, true);
  }, 0);

  await step('p24-pictures', async () => {
    // The site shows its icon in the tab; after a sign-in with a known password the small picture is in the vault.
    const t = await open('/iconed', 'Iconed');
    const id = V().find(base + '/')[0].id;
    await until(() => t.favicon);
    await until(() => shell('!document.getElementById("key").hidden'));
    await shell('document.getElementById("key").click()');
    await until(() => S.pop && S.pop.kind === 'keys');
    await press('pick:');
    ok(await until(() => /^data:image\/png/.test(V().icon(base) || '')), 'the picture of a site is kept with its password', [t.favicon, id]);
    C.closeTab(t.id, true);
    C.openPage('passwords');
    ok(await until(() => page('[...document.querySelectorAll(".acc img")].some((x) => x.src.startsWith("data:")) && ![...document.images].some((x) => /^http/.test(x.src))')), 'and the page of passwords shows it without asking the network');
  });

  // ---------- everyday life ----------
  await step('p25-order', async () => {
    const o = named('two');
    V().put({ origin: o, user: 'boris@x.ee', pass: 'Boris-1' });
    await wait(20);
    V().put({ origin: o, user: 'anna@x.ee', pass: 'Anna-1' });
    const t = C.addTab({ url: o + '/login' });
    await until(() => !t.loading && t.title === 'Login');
    await type('u', 'boris@x.ee', t);
    await click('#p', t);
    ok(await until(() => S.pwCard && S.pwCard.items.length > 1) && S.pwCard.items[0].user === 'boris@x.ee', 'on the password step the account already named comes first', S.pwCard && S.pwCard.items);
    C.closeTab(t.id, true);
  }, 300);

  await step('p26-in-place', async () => {
    const o = named('app');
    V().put({ origin: o, user: 'greta', pass: 'Old-one-1' });
    let t = C.addTab({ url: o + '/spa-change' });
    await until(() => !t.loading && t.title === 'Settings of an app');
    await wait(400);
    await type('o', 'Old-one-1', t);
    await type('p', 'New-one-22', t);
    await type('p2', 'New-one-22', t);
    await click('#go', t);
    ok(await until(() => kind() === 'pwsave') && C.pwSaveCard(t).user === 'greta', 'a form that stays but took the new password is noticed', kind());
    await press('save');
    await until(() => V().find(o + '/').some((x) => V().secret(x.id) === 'New-one-22'));
    C.closeTab(t.id, true);
    // A wrong password in an app that changes its view without loading anything.
    t = C.addTab({ url: o + '/spa-lost' });
    await until(() => !t.loading && t.title === 'App lost');
    await wait(400);
    await type('u', 'greta', t);
    await type('p', 'mistyped', t);
    await click('#go', t);
    await wait(1500);
    await click('#lost', t);
    await until(() => page('document.title', t).then((x) => x === 'Reset'));
    await wait(1800);
    ok(kind() !== 'pwsave', 'and a wrong one is not offered after "Forgot it?" inside the app', kind());
    C.closeTab(t.id, true);
  }, 300);

  await step('p27-find-bar', async () => {
    const t = await open('/login', 'Login');
    C.handleKey({ type: 'keyDown', key: 'f', code: 'KeyF', control: true }, 'page');
    await until(() => S.pop && S.pop.kind === 'find' && S.overlayOn);
    await wait(300);
    t.view.webContents.focus(); // a real press takes the keyboard from the bar, an event sent by a test does not
    await click('#u', t);
    ok(await until(() => kind() === 'pw'), 'the list shows with the find bar open', kind());
    C.handleKey({ type: 'keyDown', key: 'Escape', code: 'Escape' }, 'page');
    ok(await until(() => kind() === 'find'), 'and the bar comes back after it', kind());
    C.closePop();
    C.closeTab(t.id, true);
  }, 0);

  await step('p28-stays', async () => {
    // A sign-in and a sign-up on one page: the refused sign-up must not touch the account that works.
    const o = named('woo');
    V().put({ origin: o, user: 'anna@example.com', pass: 'Works-2' });
    let t = C.addTab({ url: o + '/both' });
    await until(() => !t.loading && t.title === 'Both');
    await wait(400);
    await type('u2', 'anna@example.com', t);
    await click('#p2', t);
    await until(() => S.pwCard && S.pwCard.pass);
    await press('make');
    await until(async () => (await page('document.getElementById("p2").value', t)).length > 13);
    await click('#go2', t);
    await until(() => t.title === 'Both again');
    await wait(1800);
    ok(kind() !== 'pwsave' && V().find(o + '/').some((x) => x.user === 'anna@example.com' && V().secret(x.id) === 'Works-2'), 'side by side: a refused sign-up leaves the account alone', kind());
    C.closeTab(t.id, true);
    // A list of users in a home server: two people, two strong passwords, no form and no page load.
    t = C.addTab({ url: named('nas') + '/users' });
    await until(() => !t.loading && t.title === 'Users');
    await wait(400);
    const made = [];
    for (const who of ['anna', 'boris']) {
      await type('u', who, t);
      await click('#p', t);
      ok(await until(() => S.pwCard && S.pwCard.pass), 'a strong password for ' + who);
      await press('make');
      await until(async () => { const v = await page('document.getElementById("p").value', t); if (v.length > 13 && !made.includes(v)) { made.push(v); return true; } return false; });
      await click('#add', t);
      await until(async () => (await page('document.getElementById("p").value', t)) === '');
      await wait(300);
    }
    ok(made.length === 2 && made.every((p) => V().list().some((x) => V().secret(x.id) === p)), 'both are kept', [made.length, V().find(named('nas') + '/').length]);
    C.closeTab(t.id, true);
  }, 300);

  await step('p29-impatient', async () => {
    const t = await open('/spa-slow', 'App slow');
    await type('u', 'hanna', t);
    await type('p', 'Ruhnu-88-sea', t);
    await click('#go', t);
    await wait(700);
    await click('#go', t);
    ok(await until(() => t.title === 'Inside'), 'a second press while the site is thinking');
    ok(await until(() => kind() === 'pwsave'), 'does not lose the question', kind());
    await press('later');
    C.closeTab(t.id, true);
  }, 0);

  await step('p30-refusals', async () => {
    // Changing or making a password with Solby's own strong one. Whatever the site answers, the one that works must not vanish.
    let n = 0;
    const go = async (path, title, change) => {
      const o = named('r' + (++n)), old = 'Works-9' + n;
      const id = V().change(() => V().add({ origin: o, user: 'anna@example.com', pass: old })); // an entry of its own: the neighbours have the same name
      const t = C.addTab({ url: o + path });
      await until(() => !t.loading && t.title === title);
      await wait(400);
      await type(change ? 'o' : 'u', change ? old : 'anna@example.com', t);
      await click('#p', t);
      await until(() => S.pwCard && S.pwCard.pass);
      const pass = S.pwCard.pass;
      await press('make');
      await until(async () => (await page('document.getElementById("p").value', t)) === pass);
      S.toast = S.toastRun = null;
      await click('#go', t);
      return { t, id, pass, old, stays: () => V().secret(id) === old, now: () => V().secret(id), note: () => V().get(id).note };
    };
    let x = await go('/join-known', 'Join known');
    await until(() => x.t.title === 'Known');
    await wait(1800);
    ok(x.stays(), 'known e-mail, answered with the sign-in page: the old one stays');
    C.closeTab(x.t.id, true);
    x = await go('/join-err', 'Join err');
    await until(() => x.t.title === 'Sorry');
    ok(await until(() => kind() === 'pwsave') && x.stays(), 'answered with a message only: a question, and the old one stays');
    C.closeTab(x.t.id, true);
    x = await go('/spa-saving', 'App saving', true);
    await wait(4200);
    ok(x.stays(), 'an app that hides the form and refuses later: the old one stays');
    C.closeTab(x.t.id, true);
    x = await go('/spa-change', 'Settings of an app', true);
    ok(await until(() => kind() === 'pwsave') && x.stays(), 'an app that empties its fields: a question, and the old one stays');
    C.closeTab(x.t.id, true);
    // "Did not work, go back" looks like success. Even after "Update" the old one is there, and the person's own note stays as it was.
    x = await go('/change-err', 'Change err', true);
    V().edit(x.id, { note: 'Codes:\n\n1111' });
    ok(await until(() => kind() === 'pwsave') && x.stays(), 'a message instead of the form: a question, and the old one stays', kind());
    await press('save');
    ok(await until(() => x.now() === x.pass) && x.note().includes(x.old) && x.note().endsWith('Codes:\n\n1111'), 'after "Update" the old one is in the note, above what the person wrote', x.note());
    await until(() => S.toastRun);
    S.toastRun();
    ok(await until(() => x.stays()) && x.note() === 'Codes:\n\n1111' && V().list().some((y) => V().secret(y.id) === x.pass), 'Undo brings it back and does not throw the new one away', x.note());
    C.closeTab(x.t.id, true);
    // The form came back with an error, and the person leaves. Then the same once more: the first password must still be somewhere.
    x = await go('/change-again', 'Change it', true);
    ok(await until(() => x.t.title === 'Change it again'), 'the form comes back with an error');
    await wait(1800);
    ok(x.stays() && kind() !== 'pwsave', 'nobody asks yet', kind());
    await click('#home', x.t);
    ok(await until(() => kind() === 'pwsave') && x.stays(), 'leaving brings the question, and nothing is replaced before the answer', kind());
    await press('save');
    await until(() => x.now() === x.pass);
    V().edit(x.id, { pass: 'Second-1' });
    C.go(x.t, new URL(x.t.url).origin + '/change-again');
    await until(() => !x.t.loading && x.t.title === 'Change it');
    await wait(400);
    await type('o', 'Second-1', x.t);
    await type('p', 'Third-1', x.t);
    await type('p2', 'Third-1', x.t);
    await click('#go', x.t);
    await until(() => x.t.title === 'Change it again');
    await wait(1200);
    await click('#home', x.t);
    await until(() => kind() === 'pwsave');
    await press('save');
    ok(await until(() => x.now() === 'Third-1') && x.note().includes(x.old) && x.note().includes('Second-1'), 'two changes in a row keep both old ones', x.note());
    C.closeTab(x.t.id, true);
  }, 0);

  await step('p31-game', async () => {
    const o = named('play');
    V().put({ origin: o, user: 'gamer', pass: 'Gamer-pass-1' });
    const t = C.addTab({ url: o + '/game' });
    await until(() => !t.loading && t.title === 'Game');
    await wait(400);
    const id = V().find(o + '/').find((x) => x.exact).id;
    await click('#play', t);
    ok(await until(() => S.pwCard && S.pwCard.items.every((x) => !x.host)), 'a page that takes the caret itself gets the list, but no accounts of its neighbours', S.pwCard && S.pwCard.items);
    C.pwFromCard({ act: 'pick', id, keys: true });
    await wait(500);
    ok((await page('u.value+p.value', t)) === '', 'and an Enter pressed in a hurry gives it nothing');
    C.handleKey({ type: 'keyDown', key: 'Escape', code: 'Escape' }, 'page');
    await until(() => !S.pwCard);
    await wait(1100);
    await click('#u', t);
    await until(() => S.pwCard);
    C.pwFromCard({ act: 'pick', id, keys: true });
    ok(await until(async () => (await page('p.value', t)) === 'Gamer-pass-1'), 'in a field the person came to, arrow and Enter work at once');
    C.closeTab(t.id, true);
  }, 0);

  await step('p32-find-typing', async () => {
    const t = await open('/login', 'Login');
    const find = () => C.handleKey({ type: 'keyDown', key: 'f', code: 'KeyF', control: true }, 'page');
    find();
    await until(() => S.pop && S.pop.kind === 'find' && S.overlayOn);
    await wait(300);
    t.view.webContents.focus();
    await click('#u', t);
    await until(() => kind() === 'pw');
    for (const c of 'zoltan') { t.view.webContents.sendInputEvent({ type: 'char', keyCode: c }); await wait(110); }
    ok((await page('u.value', t)) === 'zoltan', 'typing goes on while the list gives way to the find bar', await page('u.value', t));
    C.closePop();
    await page('u.value=""', t);
    await click('#p', t);
    await wait(300);
    await click('#u', t);
    ok(await until(() => kind() === 'pw' && S.overlayOn), 'the list is open');
    find();
    ok(await until(() => kind() === 'find' && C.overlay.webContents.isFocused()) && (await until(() => over('document.activeElement.localName').then((x) => x === 'input'))), 'Ctrl+F still opens the bar and takes the keyboard', kind());
    C.closePop();
    C.closeTab(t.id, true);
  }, 0);

  await step('p33-twins', async () => {
    // Two accounts of one site with the same password.
    const o = named('twins');
    const add = (user) => V().change(() => V().add({ origin: o, user, pass: 'Same-1', used: C.now() }));
    const boris = add('boris@x.ee'), anna = add('anna@x.ee');
    const go = async (path, title) => {
      const t = C.addTab({ url: o + path });
      await until(() => !t.loading && t.title === title);
      await wait(400);
      await type('o', 'Same-1', t);
      await click('#p', t);
      await until(() => S.pwCard && S.pwCard.pass);
      const pass = S.pwCard.pass;
      await press('make');
      await until(async () => (await page('document.getElementById("p").value', t)) === pass);
      await click('#go', t);
      await until(() => kind() === 'pwsave');
      return { t, pass };
    };
    let x = await go('/change', 'Change');
    ok(C.pwSaveCard(x.t).user === '', 'nothing tells whose password was changed: the name is left to the person', C.pwSaveCard(x.t));
    await press('save');
    await until(() => kind() !== 'pwsave');
    ok(V().secret(boris) === 'Same-1' && V().secret(anna) === 'Same-1', 'and a blind press changes neither');
    C.closeTab(x.t.id, true);
    x = await go('/change-named', 'Change named');
    ok(C.pwSaveCard(x.t).user === 'boris@x.ee', 'with a name in the form it is that account', C.pwSaveCard(x.t));
    await press('save');
    ok(await until(() => V().secret(boris) === x.pass) && V().secret(anna) === 'Same-1', 'and only that one changes');
    C.closeTab(x.t.id, true);
  }, 0);

  await step('p34-interrupted', async () => {
    // A message or a new window size in the middle of a word.
    const t = await open('/login', 'Login');
    await type('u', 'zoe@example.com', t);
    await type('p', 'Zoe-pass-1', t);
    await click('#go', t);
    await until(() => kind() === 'pwsave' && S.overlayOn);
    await wait(400);
    ok(await until(() => { if (C.overlay.webContents.isFocused()) return over('document.getElementById("pwuser").focus(), document.activeElement.id === "pwuser"'); C.overlay.webContents.focus(); return false; }), 'the name in the card can be corrected');
    const letters = async (s) => { for (const c of s) { C.overlay.webContents.sendInputEvent({ type: 'char', keyCode: c }); await wait(40); } };
    await over('document.getElementById("pwuser").select()');
    await letters('zoe');
    C.toast('Downloaded', 'i-key');
    await wait(300);
    const [w, h] = C.win.getSize();
    C.win.setSize(w - 60, h - 40);
    await wait(500);
    await letters('2');
    ok(await until(() => over('document.getElementById("pwuser").value').then((x) => x === 'zoe2')), 'the name being written outlives a message and a new window size', await over('(document.getElementById("pwuser")||{}).value'));
    await press('save');
    ok(await until(() => V().list().some((x) => x.user === 'zoe2')), 'and is saved as written');
    C.handleKey({ type: 'keyDown', key: 'f', code: 'KeyF', control: true }, 'page');
    await until(() => kind() === 'find' && S.overlayOn && C.overlay.webContents.isFocused());
    await wait(300);
    await letters('wel');
    C.win.setSize(w, h);
    await wait(500);
    await letters('come');
    ok(await until(() => over('document.querySelector(".findbox input").value').then((x) => x === 'welcome')), 'so does a word in the find bar');
    C.closePop();
    C.closeTab(t.id, true);
  }, 0);
};
