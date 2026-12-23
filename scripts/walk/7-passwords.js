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
  });
};
