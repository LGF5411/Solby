'use strict';
// Checks src/preload/forms.js in a real browser on pages written the way real ones are (scripts/forms/*.html): what it tells
// about the fields, how it fills them, what it takes for a sign-in, and that it is silent everywhere else.
// Alone:          electron scripts/forms/run.js [--no-sandbox] [part of a case's name | cost]
// From the walk:  await require('../forms/run')({ ok })   → uses windows and a session of its own
const { app, BrowserWindow, ipcMain, session } = require('electron');
const fs = require('fs');
const http = require('http');
const path = require('path');

const PRELOAD = path.join(__dirname, '..', '..', 'src', 'preload', 'forms.js');
const CHANNELS = ['pw:state', 'pw:focus', 'pw:blur', 'pw:submit', 'pw:name', 'pw:filled', 'pw:again', 'pw:cut', 'pw:unmade'];
const WHO = 'anna@example.com', PASS = 'S3cret!pass';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 2500) => { for (const end = Date.now() + ms; Date.now() < end;) { const r = await fn(); if (r) return r; await wait(20); } return null; };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// "a >>> b": b inside the open shadow root of a.
const FIND = `const find = (sel) => sel.split(' >>> ').reduce((n, s, i) => (i ? n.shadowRoot : n).querySelector(s), document);`;

const serve = () => new Promise((done) => {
  const srv = http.createServer((q, r) => {
    const name = q.url.split('?')[0].slice(1) || 'classic.html';
    r.setHeader('content-type', 'text/html; charset=utf-8');
    if (name === 'api') { let body = ''; q.on('data', (d) => { body += d; }); q.on('end', () => { r.statusCode = /wrong/.test(body) ? 401 : 200; setTimeout(() => r.end('{}'), 60); }); return; }
    if (name === 'slow') return setTimeout(() => r.end('<title>Done</title>done'), 700);
    if (name === 'heavy') return r.end(HEAVY);
    const file = path.join(__dirname, path.basename(name));
    r.end(/\.html$/.test(name) && fs.existsSync(file) ? fs.readFileSync(file) : '<!doctype html><title>Done</title>done');
  });
  srv.listen(0, '127.0.0.1', () => done(srv));
});

// ---------- one window with hands ----------
async function lane({ base, other, ses, sandbox = true }) {
  const win = new BrowserWindow({ width: 1000, height: 700, webPreferences: { session: ses, sandbox, contextIsolation: true, nodeIntegrationInSubFrames: true, backgroundThrottling: false } });
  const wc = win.webContents;
  const heard = [];
  const hear = CHANNELS.map((name) => { const fn = (e, data) => { if (e.sender === wc) heard.push({ name, data, frame: e.senderFrame, origin: e.senderFrame && e.senderFrame.origin }); }; ipcMain.on(name, fn); return [name, fn]; });
  await wc.loadURL('about:blank');
  wc.debugger.attach('1.3');
  // Several windows work side by side; each believes that it has the keyboard.
  await wc.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });

  const L = { wc, win, heard, base, other, forget: () => { heard.length = 0; } };
  const frameOf = (sel) => (sel.includes(' | ') ? wc.mainFrame.frames[0] : wc.mainFrame);
  const inFrame = (sel) => sel.split(' | ').pop();
  L.js = (code) => wc.mainFrame.executeJavaScript(code, false);
  L.at = (sel, code) => frameOf(sel).executeJavaScript('(()=>{' + FIND + 'const el=find(' + JSON.stringify(inFrame(sel)) + ');return ' + code + '})()', false);
  L.val = (sel) => L.at(sel, 'el.value');
  L.rect = (sel) => L.at(sel, '(({x,y,width,height})=>({x,y,w:width,h:height}))(el.getBoundingClientRect())');
  const spot = async (sel) => {
    const r = await L.rect(sel);
    const f = sel.includes(' | ') ? await L.rect(sel.split(' | ')[0]) : { x: 0, y: 0 };
    return { x: Math.round((f.x + r.x + Math.min(r.w / 2, 40)) * wc.getZoomFactor()), y: Math.round((f.y + r.y + r.h / 2) * wc.getZoomFactor()) };
  };
  // sendInputEvent does not reach a frame of another site; the debugger's own input does.
  const foreign = (sel) => sel.includes(' | ') && L.cross;
  L.click = async (sel, more) => {
    const p = Object.assign(await spot(sel), more);
    if (foreign(sel)) for (const type of ['mousePressed', 'mouseReleased']) await wc.debugger.sendCommand('Input.dispatchMouseEvent', { type, x: p.x, y: p.y, button: 'left', clickCount: 1 });
    else for (const type of ['mouseDown', 'mouseUp']) wc.sendInputEvent({ type, x: p.x, y: p.y, button: 'left', clickCount: 1 });
    await wait(40);
  };
  L.type = async (text) => {
    for (const c of text) { if (L.cross) await wc.debugger.sendCommand('Input.dispatchKeyEvent', { type: 'char', text: c }); else for (const type of /[a-z0-9]/i.test(c) ? ['keyDown', 'char', 'keyUp'] : ['char']) wc.sendInputEvent({ type, keyCode: c }); }
    await wait(40);
  };
  L.press = async (key) => {
    const vk = { Tab: 9, Enter: 13, Down: 40 }[key];
    if (L.cross) { const o = { key: key === 'Down' ? 'ArrowDown' : key, windowsVirtualKeyCode: vk }; await wc.debugger.sendCommand('Input.dispatchKeyEvent', Object.assign({ type: 'keyDown' }, o, key === 'Enter' ? { text: '\r' } : {})); await wc.debugger.sendCommand('Input.dispatchKeyEvent', Object.assign({ type: 'keyUp' }, o)); } else for (const type of key === 'Enter' ? ['keyDown', 'char', 'keyUp'] : ['keyDown', 'keyUp']) wc.sendInputEvent({ type, keyCode: key });
    await wait(40);
  };
  L.open = async (page, o = {}) => {
    L.cross = !!o.cross;
    wc.once('did-navigate', L.forget); // from here on the new page speaks
    await wc.loadURL((o.base || base) + '/' + page).catch(() => {});
    await until(() => heard.some((m) => m.name === 'pw:state'), o.quiet ? 600 : 1500);
    // A click that comes before the page has drawn itself is lost.
    await L.js('new Promise((r)=>requestAnimationFrame(()=>requestAnimationFrame(r)))');
  };
  L.all = (name) => heard.filter((m) => m.name === name).map((m) => m.data);
  L.last = (name) => L.all(name).pop();
  L.wait = (name, fn = () => true, ms) => until(() => { const m = heard.filter((x) => x.name === name).pop(); return m && fn(m.data) && m.data; }, ms);
  L.order = async (channel, m, frame) => { heard.splice(0, heard.length, ...heard.filter((x) => x.name !== 'pw:filled')); (frame || L.frame || wc.mainFrame).send(channel, Object.assign({ origin: new URL((frame || L.frame || wc.mainFrame).url).origin }, m)); return L.wait('pw:filled'); };
  L.write = async (sel, text) => { await L.click(sel); await L.type(text); };
  L.end = () => { hear.forEach(([name, fn]) => ipcMain.removeListener(name, fn)); if (!win.isDestroyed()) win.destroy(); };
  return L;
}

// ---------- the cases ----------
const LOGIN = { pass: true, user: true, fresh: false }, JOIN = { pass: true, user: false, fresh: true };

// Most sign-ins: is it seen, does the name field open with the right place, does it fill, is the sign-in told once.
const plain = (page, o = {}) => async (L, ok) => {
  const f = Object.assign({ u: '#u', p: '#p', go: '#go', user: WHO, state: LOGIN, page: page + '.html' }, o);
  const start = async () => { await L.open(f.page, f); if (f.before) await f.before(L); };
  await start();
  ok(await L.wait('pw:state', (s) => same(s, f.state)), 'the fields are seen', L.last('pw:state'));
  await L.click(f.u);
  const m = await L.wait('pw:focus');
  const r = await L.rect(f.u);
  ok(m && m.kind === 'user' && m.by === 'click' && m.again === false && Math.abs(m.rect.x - r.x) < 1 && Math.abs(m.rect.y - r.y) < 1 && Math.abs(m.rect.w - r.w) < 1, 'a click into the name field tells its place', [m, r]);
  L.frame = L.heard.filter((x) => x.name === 'pw:focus').pop()?.frame;
  const done = await L.order('pw:fill', { user: f.user, pass: PASS });
  ok(same(done, { user: true, pass: true }) && await L.val(f.u) === f.user && await L.val(f.p) === PASS, 'both fields fill', [done, await L.val(f.u), await L.val(f.p)]);
  if (f.filled) await f.filled(L, ok);
  L.forget();
  if (f.enter) { await L.click(f.p); await L.press('Enter'); } else await L.click(f.go);
  let s = await L.wait('pw:submit');
  ok(same(s, { user: f.user, pass: PASS, old: '', fresh: false }), 'signing in with a filled password is noticed', s);

  await start();
  if (f.clean) await f.clean(L);
  await L.write(f.u, f.user);
  await L.click(f.p);
  const k = await L.wait('pw:focus', (x) => x.kind !== 'user');
  ok(k && k.kind === 'pass' && k.text === '' && k.filled === false, 'the password field is told apart', k);
  await L.type(PASS);
  L.forget();
  if (f.enter) await L.press('Enter'); else await L.click(f.go);
  s = await L.wait('pw:submit');
  await wait(f.linger || 350);
  const all = L.all('pw:submit');
  ok(all.length === 1 && same(s, { user: f.user, pass: PASS, old: '', fresh: false }), 'a typed sign-in is told, once', all);
  if (f.gone) ok(await L.wait('pw:state', (x) => !x.pass), 'and that the fields went away', L.last('pw:state'));
};
const quiet = (page, clicks) => async (L, ok) => {
  await L.open(page + '.html', { quiet: true });
  for (const [sel, text] of clicks) { await L.write(sel, text); }
  await wait(150);
  if (await L.js('!!document.querySelector("#go")')) await L.click('#go');
  await wait(400);
  ok(!L.heard.length, 'not a word', L.heard.map((m) => [m.name, m.data]));
};

const CASES = {
  classic: plain('classic', { u: '#email', p: '#password' }),
  'classic by Enter': plain('classic', { u: '#email', p: '#password', enter: true }),
  'classic, not a sign-in': async (L, ok) => {
    await L.open('classic.html');
    await L.write('#email', WHO); await L.write('#password', PASS);
    await L.click('#forgot');
    await wait(500);
    ok(!L.all('pw:submit').length, '"Forgot your password?" with a typed password is not a sign-in', L.all('pw:submit'));
    await L.open('classic.html');
    await L.write('#password', PASS);
    await L.click('#go');
    await wait(400);
    ok(!L.all('pw:submit').length, 'the browser stops a form with an empty required field: nothing is told', L.all('pw:submit'));
    await L.write('#email', WHO);
    await L.press('Enter');
    ok(await L.wait('pw:submit', (s) => s.user === WHO && s.pass === PASS), 'completed and sent, it is');
  },
  react: plain('react', {
    gone: true, filled: async (L, ok) => {
      const s = await L.js('({state, changes, off: document.getElementById("go").disabled, tracked: document.getElementById("p")._valueTracker.getValue()})');
      ok(s.state.login === WHO && s.state.secret === PASS && !s.off && s.tracked === PASS, 'React\'s own state has both values and wakes the button', s);
      const naive = await L.js('(()=>{const p=document.getElementById("p");p.value="naive";p.dispatchEvent(new Event("input",{bubbles:true}));return p.value})()');
      ok(naive === PASS, 'while a value set the simple way is thrown out, as in the real React', naive);
    }
  }),
  google: async (L, ok) => {
    await L.open('google.html');
    ok(same(L.last('pw:state'), { pass: false, user: true, fresh: false }), 'step one asks for a name only; its hidden password field does not count', L.last('pw:state'));
    const f = await L.wait('pw:focus');
    ok(f && f.kind === 'user' && f.by === 'page', 'the page put the caret there itself', f);
    const done = await L.order('pw:fill', { user: WHO, pass: PASS });
    ok(same(done, { user: true, pass: false }) && await L.val('[name=hiddenPassword]') === '', 'the hidden password field gets nothing', [done, await L.val('[name=hiddenPassword]')]);
    await L.click('#next');
    ok(same(await L.wait('pw:name'), { user: WHO }), 'the name is told');
    ok(await L.wait('pw:state', (s) => s.pass), 'step two asks for the password');
    ok(await L.wait('pw:focus', (m) => m.kind === 'pass' && m.by === 'page'), 'and has the caret', L.last('pw:focus'));
    await L.type(PASS);
    await L.click('#showit'); // a tick, not a button that sends
    await wait(100);
    ok(!L.all('pw:submit').length, 'a tick beside the field is not a sign-in');
    await L.click('#next2');
    await wait(500);
    ok(same(L.all('pw:submit'), [{ user: WHO, pass: PASS, old: '', fresh: false }]), 'the sign-in is told once, with the name from the hidden field', L.all('pw:submit'));
    ok(L.all('pw:name').length === 1, 'and the name was told once', L.all('pw:name'));
  },
  microsoft: async (L, ok) => {
    await L.open('microsoft.html');
    ok(same(L.last('pw:state'), { pass: false, user: true, fresh: false }), 'the password field that waits outside does not count', L.last('pw:state'));
    await L.write('#i0116', WHO);
    await L.press('Enter');
    ok(same(await L.wait('pw:name'), { user: WHO }), 'the name is told');
    ok(await L.wait('pw:focus', (m) => m.kind === 'pass'), 'after the slide the password field is told');
    const r = await L.rect('#i0118');
    ok(await until(() => { const m = L.last('pw:focus'); return m.kind === 'pass' && Math.abs(m.rect.x - r.x) < 1; }), 'at the place where the slide ended', [L.last('pw:focus'), r]);
    const done = await L.order('pw:fill', { user: null, pass: PASS });
    ok(done && done.pass && await L.val('#i0118') === PASS, 'it fills', done);
    await L.click('#idSIButton9b');
    await wait(400);
    ok(same(L.all('pw:submit'), [{ user: WHO, pass: PASS, old: '', fresh: false }]) && L.all('pw:name').length === 1, 'the sign-in carries the name of step one', [L.all('pw:submit'), L.all('pw:name')]);
  },
  'two pages': async (L, ok) => {
    await L.open('host-step.html');
    ok(same(L.last('pw:state'), { pass: false, user: true, fresh: false }), 'a name field on a page of its own is seen', L.last('pw:state'));
    await L.write('#u', WHO);
    await L.click('#go');
    ok(same(await L.wait('pw:name'), { user: WHO }), 'the name arrives although the page leaves');
    ok(await L.wait('pw:state', (s) => s.pass), 'the next page asks for the password');
    await L.write('#p', PASS);
    await L.click('#go');
    ok(same(await L.wait('pw:submit'), { user: '', pass: PASS, old: '', fresh: false }), 'which comes without a name: the main process remembers it', L.last('pw:submit'));
  },
  'sign up in two steps': async (L, ok) => {
    await L.open('join-step.html', { quiet: true });
    await L.write('#u', WHO);
    await wait(150);
    ok(!L.heard.length, 'nothing to offer on the first step', L.heard.map((m) => [m.name, m.data]));
    await L.click('#go');
    ok(same(await L.wait('pw:name'), { user: WHO }), 'but the name is told');
    ok(same(await L.wait('pw:state', (s) => s.pass), JOIN), 'then a new password is asked', L.last('pw:state'));
    await L.write('#p', PASS); await L.click('#go');
    ok(same(await L.wait('pw:submit'), { user: WHO, pass: PASS, old: '', fresh: true }), 'and told with the name of step one', L.last('pw:submit'));
  },
  steam: plain('steam', { user: 'anna_the_cat', gone: true }),
  discord: async (L, ok) => {
    await plain('discord', { u: '#uid_32', p: '#uid_34', gone: true })(L, ok);
    await L.open('discord.html');
    await L.write('#uid_32', WHO); await L.write('#uid_34', PASS);
    for (const x of ['#join', '#hub', '#cant', '#forgot']) await L.click(x);
    await wait(300);
    ok(!L.all('pw:submit').length, '"Register", "Continue with GitHub", "Can’t log in?" beside a filled sign-in are not a sign-in', L.all('pw:submit'));
  },
  dialog: async (L, ok) => {
    const opened = async (X) => { await X.click('#open'); await X.wait('pw:state', (s) => s.pass); await wait(300); };
    await plain('dialog', { quiet: true, before: opened, gone: true })(L, ok);
    await L.open('dialog.html', { quiet: true });
    ok(!L.heard.length, 'before the click: silence', L.heard);
    await opened(L);
    ok(L.last('pw:focus') && L.last('pw:focus').by === 'page', 'the window took the caret itself', L.last('pw:focus'));
    await L.write('#u', WHO); await L.write('#p', PASS);
    await L.click('#x');
    ok(await L.wait('pw:state', (s) => !s.pass), 'closed with ×');
    await wait(200);
    ok(!L.all('pw:submit').length && L.heard.some((m) => m.name === 'pw:blur'), 'closing the window is not a sign-in', L.all('pw:submit'));
  },
  popover: async (L, ok) => {
    const opened = async (X) => { await X.click('#open'); await X.wait('pw:state', (s) => s.pass); };
    await plain('popover', { quiet: true, before: opened, user: 'anna' })(L, ok);
    await L.open('popover.html', { quiet: true });
    ok(!L.heard.length, 'hidden: silence', L.heard);
    await opened(L);
    await L.write('#u', WHO); await L.write('#p', PASS);
    await L.click('#blank');
    ok(await L.wait('pw:state', (s) => !s.pass), 'a click beside it closes it');
    await wait(200);
    ok(!L.all('pw:submit').length, 'which is not a sign-in', L.all('pw:submit'));
    await L.js('document.getElementById("box").classList.add("open")');
    ok(await L.wait('pw:state', (s) => s.pass), 'opened by the page itself, without a click, it is seen too');
    await L.open('popover.html?soft', { quiet: true });
    ok(!L.heard.length, 'invisible: silence', L.heard);
    await L.click('#open');
    ok(await L.wait('pw:state', (s) => s.pass), 'made visible by a click it is seen');
  },
  'frame of the same site': plain('frame', { u: '#in | #email', p: '#in | #password', go: '#in | #go' }),
  'frame of another site': async (L, ok) => {
    await plain('frame', { page: 'frame.html?from=' + L.other, cross: true, u: '#in | #email', p: '#in | #password', go: '#in | #go' })(L, ok);
    await L.open('frame.html?from=' + L.other, { cross: true });
    await L.click('#in | #email');
    const m = await L.wait('pw:focus');
    const f = await L.rect('#in');
    ok(m && m.off && Number.isFinite(m.off.x), 'it tells where the frame starts on the screen', [m && m.off, f, L.win.getContentBounds()]);
    ok(m && L.heard.filter((x) => x.name === 'pw:focus').pop().frame.origin === L.other, 'and the message comes from the frame', m);
    await L.click('#outer');
    ok(await L.wait('pw:blur'), 'the caret leaves the frame');
  },
  shadow: plain('shadow', { u: 'my-login >>> #u >>> #in', p: 'my-login >>> #p >>> #in', go: 'my-login >>> #go', user: 'anna', gone: true }),
  'shadow fields in a form': plain('shadow-fields', { u: '#u >>> input', p: '#p >>> input', user: 'anna', gone: true }),
  'shadow form': plain('shadow-form', { u: '#host >>> #u', p: '#host >>> #p', go: '#host >>> #go', user: 'anna', quiet: true, before: async (L) => { await L.click('#host >>> #p'); await L.wait('pw:state'); } }),
  'closed shadow': async (L, ok) => {
    await L.open('closed.html', { quiet: true });
    await L.click('#host'); await L.type('anna');
    ok(!L.heard.length, 'out of reach, and quiet about it', L.heard);
  },
  'sign up': async (L, ok) => {
    await L.open('signup.html');
    ok(same(L.last('pw:state'), JOIN), 'seen as a new account', L.last('pw:state'));
    await L.click('#fname');
    await wait(150);
    ok(!L.all('pw:focus').length, 'the first name is no login name', L.all('pw:focus'));
    await L.write('#u', WHO);
    await L.click('#p');
    const m = await L.wait('pw:focus', (x) => x.kind !== 'user');
    ok(m && m.kind === 'new' && m.max === 24, 'asks for a new password no longer than both fields take', m);
    const done = await L.order('pw:new', { pass: 'Fresh-Snow-42-Tallinn' });
    ok(done && done.pass && await L.val('#p') === 'Fresh-Snow-42-Tallinn' && await L.val('#p2') === 'Fresh-Snow-42-Tallinn', 'a new password goes into the field and its repeat', done);
    await L.click('#terms');
    await L.click('#go');
    await wait(300);
    ok(same(L.all('pw:submit'), [{ user: WHO, pass: 'Fresh-Snow-42-Tallinn', old: '', fresh: true }]), 'the new account is told once', L.all('pw:submit'));
    await L.open('signup.html');
    await L.write('#u', WHO); await L.write('#p', PASS); await L.write('#p2', PASS + 'x');
    await L.click('#go');
    await wait(300);
    ok(!L.all('pw:submit').length, 'two different passwords: nothing to remember yet', L.all('pw:submit'));
  },
  'sign up once': async (L, ok) => {
    await L.open('signup-once.html');
    ok(same(L.last('pw:state'), JOIN), 'seen as a new account', L.last('pw:state'));
    await L.write('#u', WHO);
    await L.press('Tab');
    const m = await L.wait('pw:focus', (x) => x.kind === 'new');
    ok(m && m.by === 'key', 'reached with Tab', m);
    ok(same(await L.order('pw:fill', { user: WHO, pass: PASS }), { user: true, pass: true }), 'an account that the person picks right there is still put in');
    await L.click('#in');
    await wait(150);
    ok(!L.all('pw:submit').length, '"Log in" on a sign-up page is not the button', L.all('pw:submit'));
    await L.click('#go');
    ok(same(await L.wait('pw:submit'), { user: WHO, pass: PASS, old: '', fresh: true }), 'an unknown button is believed once the form is gone', L.all('pw:submit'));
  },
  'change with hints': async (L, ok) => {
    await L.open('change-hints.html');
    ok(L.last('pw:state').pass && L.last('pw:state').fresh, 'seen as a change', L.last('pw:state'));
    await L.click('#old');
    ok(await L.wait('pw:focus', (m) => m.kind === 'pass'), 'the current password may be filled', L.last('pw:focus'));
    ok((await L.order('pw:fill', { user: WHO, pass: PASS })).pass && await L.val('#new') === '' && await L.val('#rep') === '', 'only the current one is');
    await L.click('#new');
    ok(await L.wait('pw:focus', (m) => m.kind === 'new'), 'the next asks for a new one', L.last('pw:focus'));
    await L.order('pw:new', { pass: 'Brand-New-9' });
    ok(await L.val('#old') === PASS && await L.val('#new') === 'Brand-New-9' && await L.val('#rep') === 'Brand-New-9', 'a new one does not touch the current one');
    await L.click('#go');
    ok(same(await L.wait('pw:submit'), { user: WHO, pass: 'Brand-New-9', old: PASS, fresh: true }), 'the change is told with both', L.last('pw:submit'));
  },
  'change without hints': async (L, ok) => {
    await L.open('change-plain.html');
    ok(L.last('pw:state').fresh, 'seen as a change', L.last('pw:state'));
    await L.write('#old', PASS); await L.write('#new', 'Brand-New-9'); await L.write('#rep', 'Brand-New-9');
    ok(L.all('pw:focus').some((m) => m.kind === 'pass') && L.last('pw:focus').kind === 'new', 'the kinds are right', L.all('pw:focus').map((m) => m.kind));
    await L.click('#go');
    ok(same(await L.wait('pw:submit'), { user: '', pass: 'Brand-New-9', old: PASS, fresh: true }), 'the change is told', L.last('pw:submit'));
  },
  'show password': async (L, ok) => {
    await L.open('show.html');
    await L.write('#u', WHO); await L.write('#p', 'S3cret');
    await L.click('#eye');
    await wait(100);
    ok(!L.all('pw:submit').length, '"Show" is not a sign-in');
    await L.click('#p', {}); await L.press('Down');
    ok(await L.wait('pw:focus', (m) => m.kind === 'pass' && m.text === '' && m.filled), 'shown as plain text it is still a password, and its text stays here', L.last('pw:focus'));
    await L.js('document.getElementById("p").setSelectionRange(99, 99)');
    await L.type('!pass');
    ok(!JSON.stringify(L.heard.filter((m) => m.name === 'pw:focus').map((m) => m.data)).includes('S3cret'), 'no message about the caret has it');
    await L.click('#go');
    await wait(300);
    ok(same(L.all('pw:submit'), [{ user: WHO, pass: PASS, old: '', fresh: false }]), 'told once, complete', L.all('pw:submit'));
  },
  'show password by another field': async (L, ok) => {
    await L.open('swap.html');
    await L.write('#u', WHO); await L.write('#p', 'S3cret');
    await L.click('#eye');
    await wait(400);
    await L.click('#p');
    ok(await L.wait('pw:focus', (m) => m.kind === 'pass' && m.text === ''), 'the plain field that came instead is still the password', L.last('pw:focus'));
    await L.js('document.getElementById("p").setSelectionRange(99, 99)');
    await L.type('!pass');
    await L.click('#go');
    ok(same(await L.wait('pw:submit'), { user: WHO, pass: PASS, old: '', fresh: false }), 'and is told complete', L.last('pw:submit'));
  },
  wordpress: plain('wordpress', { u: '#user_login', p: '#user_pass', go: '#wp-submit', user: 'admin' }),
  'login that creates a session': plain('session'),
  'a frame that sends the whole page away': async (L, ok) => {
    await L.open('frame.html?page=inner-top.html');
    await L.write('#in | #u', 'anna'); await L.write('#in | #p', PASS);
    L.forget();
    await L.click('#in | #k1');
    ok(!L.all('pw:submit').length, 'the nameless button alone says nothing', L.all('pw:submit'));
    ok(same(await L.wait('pw:submit'), { user: 'anna', pass: PASS, old: '', fresh: false }), 'the last message of a leaving frame arrives', L.heard);
    ok(L.heard.find((m) => m.name === 'pw:submit')?.origin === L.base, 'and still says whose it is', L.heard.map((m) => [m.name, m.origin]));
  },
  'a div for a button': plain('div-button', { user: 'anna' }),
  'a nameless link sends by script': async (L, ok) => {
    await plain('link-button', { user: 'anna', go: '#k1', linger: 1000 })(L, ok);
    await L.open('link-button.html');
    await L.write('#u', 'anna'); await L.write('#p', PASS);
    await L.click('#blank');
    await L.click('#other');
    await wait(400);
    ok(!L.all('pw:submit').length, 'leaving by another link is not a sign-in', L.all('pw:submit'));
  },
  'Enter without a form': plain('enter', { user: 'anna', enter: true, gone: true }),
  'wrong password': async (L, ok) => {
    await L.open('wrong.html');
    await L.write('#u', WHO); await L.write('#p', 'wrong');
    await L.click('#go');
    ok(await L.wait('pw:submit', (s) => s.pass === 'wrong'), 'the first try is told');
    await until(() => L.val('#p').then((v) => v === ''));
    ok(L.last('pw:state').pass, 'the fields stay', L.last('pw:state'));
    await L.click('#go');
    await wait(150);
    ok(L.all('pw:submit').length === 1, 'an emptied field is no try', L.all('pw:submit'));
    await L.write('#p', PASS); await L.press('Enter');
    ok(await L.wait('pw:submit', (s) => s.pass === PASS && s.user === WHO), 'the second try is told', L.all('pw:submit'));
    ok(await L.wait('pw:state', (x) => !x.pass) && L.all('pw:submit').length === 2, 'once, and then the form is gone', [L.all('pw:submit'), L.last('pw:state')]);
  },
  'both forms': async (L, ok) => {
    await plain('both', { state: Object.assign({}, LOGIN, { both: true }) })(L, ok);
    await L.open('both.html');
    await L.click('#p2');
    ok(await L.wait('pw:focus', (m) => m.kind === 'new'), 'the other password is a new one', L.last('pw:focus'));
    await L.order('pw:new', { pass: 'Brand-New-9' });
    ok(await L.val('#p3') === 'Brand-New-9' && await L.val('#p') === '', 'and stays in its own form');
    await L.write('#u2', WHO);
    await L.click('#go2');
    ok(same(await L.wait('pw:submit'), { user: WHO, pass: 'Brand-New-9', old: '', fresh: true }), 'the sign-up is told as such', L.last('pw:submit'));
  },
  'both in one form': async (L, ok) => {
    await plain('one-form', { state: Object.assign({}, LOGIN, { both: true }) })(L, ok);
    await L.open('one-form.html');
    await L.write('#p', 'half-typed'); await L.write('#u2', WHO);
    await L.click('#p2'); await L.wait('pw:focus', (m) => m.kind === 'new');
    await L.order('pw:new', { pass: 'Brand-New-9' });
    await L.click('#go2');
    await wait(250);
    ok(same(L.all('pw:submit'), [{ user: WHO, pass: 'Brand-New-9', old: '', fresh: true }]), 'each button sends its own half', L.all('pw:submit'));
  },
  neighbours: async (L, ok) => {
    await plain('neighbours', { user: 'anna' })(L, ok);
    await L.open('neighbours.html');
    await L.write('#q', 'boots'); await L.write('#news', WHO);
    await wait(200);
    ok(!L.all('pw:focus').length, 'the search and the newsletter are not login names', L.all('pw:focus'));
    await L.write('#u', 'anna'); await L.write('#p', PASS);
    await L.click('#find');
    await wait(300);
    ok(!L.all('pw:submit').length, '"Search" in the same form is not a sign-in', L.all('pw:submit'));
  },
  news: quiet('news', [['#q', 'boots'], ['#u', WHO], ['#u2', WHO]]),
  card: quiet('card', [['#n', '4111'], ['#cvc', '123'], ['#cvc2', '1234']]),
  codes: quiet('codes', [['#boxes input', '1'], ['#otp', '123456'], ['#sms', '123456'], ['#lone', '482913'], ['#six', '482913']]),
  // The password of some portals is called a code, and it is the only secret beside the name.
  'access code': plain('access-code'),
  'code beside an e-mail': async (L, ok) => {
    await L.open('code-mail.html', { quiet: true });
    for (const x of ['#c', '#d', '#e']) { await L.write(x, '482913'); await wait(100); }
    await L.click('#go');
    await wait(400);
    ok(!L.all('pw:submit').length && !L.all('pw:focus').some((m) => m.kind !== 'user'), 'a code from a message is no password, whatever stands beside it', L.heard.map((m) => [m.name, m.data]));
  },
  'field named parentNode': plain('parent-node'),
  'password and code in one form': async (L, ok) => {
    await L.open('code-beside.html');
    await L.write('#u', WHO); await L.write('#p', PASS); await L.write('#c', '482913');
    await L.click('#go');
    ok(same(await L.wait('pw:submit'), { user: WHO, pass: PASS, old: '', fresh: false }), 'the password is told, not the code', L.last('pw:submit'));
  },
  pin: async (L, ok) => {
    await L.open('pin.html', { quiet: true });
    await L.write('#u', '1234567'); await L.write('#p', '1234');
    await L.click('#go');
    await wait(300);
    ok(!L.all('pw:submit').length && !L.all('pw:focus').some((m) => m.kind !== 'user') && !L.all('pw:state').some((s) => s.pass), 'a PIN is not a password', L.heard.map((m) => [m.name, m.data]));
  },
  admin: async (L, ok) => {
    await L.open('admin.html');
    ok(L.last('pw:state').fresh, 'somebody else\'s password is a new one', L.last('pw:state'));
    await L.click('#p');
    ok(await L.wait('pw:focus', (m) => m.kind === 'new'), 'so no accounts are offered', L.last('pw:focus'));
  },
  'bank in Ukrainian': async (L, ok) => {
    await plain('bank-ua', { user: '+380670000000', gone: true, clean: (X) => X.js('document.getElementById("u").value=""') })(L, ok);
    await L.open('bank-ua.html');
    await L.write('#p', PASS);
    await L.click('#forgot');
    await wait(200);
    ok(!L.all('pw:submit').length, '"Забули пароль?" is not the button', L.all('pw:submit'));
  },
  'bank in Estonian': plain('bank-et', { user: '12345678' }),
  'forum in Russian': plain('forum-ru', { user: 'anna' }),
  'locked name': async (L, ok) => {
    await L.open('locked.html');
    await L.click('#p');
    await L.wait('pw:focus');
    ok(same(await L.order('pw:fill', { user: 'other@example.com', pass: PASS }), { user: false, pass: true }) && await L.val('#u') === WHO, 'the name can\'t be changed, the password can');
    await L.click('#go');
    ok(same(await L.wait('pw:submit'), { user: WHO, pass: PASS, old: '', fresh: false }), 'the locked name is told', L.last('pw:submit'));
  },
  'name after the password': plain('after', { user: 'admin' }),
  traps: async (L, ok) => {
    await plain('traps', { page: 'traps.html' })(L, ok);
    await L.open('traps.html');
    ok(same(await L.order('pw:fill', { user: WHO, pass: PASS }), { user: true, pass: true }) && await L.val('#p') === PASS, 'an order with no caret anywhere finds the form that can be seen');
    const v = await L.js('["far","clear","dot","cut","ghost"].map((x) => document.getElementById(x).value)');
    ok(v.every((x) => x === ''), 'no trap gets anything', v);
  },
  lure: async (L, ok) => {
    for (const [page, what] of [['lure.html', 'cut away'], ['lure.html?far', 'three screens below']]) {
      await L.open(page);
      await L.click('#u'); await L.wait('pw:focus');
      const done = await L.order('pw:fill', { user: WHO, pass: PASS });
      ok(done && done.user && !done.pass && await L.val('#p') === '', 'the person sees one field, so one field fills; the other is ' + what, [done, await L.val('#p')]);
    }
  },
  'autocomplete off': plain('off', { user: 'anna' }),
  captcha: plain('captcha', { linger: 2500 }),
  scramble: plain('scramble', { user: 'anna' }),
  rewrite: plain('rewrite', { user: 'anna', quiet: true, before: (L) => L.wait('pw:state', (s) => s.pass) }),
  clobber: plain('clobber', { user: 'anna' }),
  keyup: plain('keyup', { user: 'anna', filled: async (L, ok) => { await L.click('#p'); const s = await L.js('({off:document.getElementById("go").disabled,seen})'); ok(!s.off && s.seen.includes('keyup') && s.seen.includes('change anna') && s.seen.includes('blur'), 'the old page heard all it waits for', s); } }),
  'scrolling and zoom': async (L, ok) => {
    await L.open('scroll.html');
    await L.click('#u');
    ok(await L.wait('pw:focus'), 'told');
    await L.type('a rather long name that does not fit');
    await wait(250);
    ok(!L.all('pw:blur').length && L.last('pw:focus').text.endsWith('not fit') && L.last('pw:focus').again, 'typing in a short field scrolls only the field itself', [L.all('pw:blur'), L.last('pw:focus')]);
    L.forget();
    await L.js('document.getElementById("feed").scrollTop = 300');
    await wait(300);
    ok(!L.heard.length, 'another box may scroll', L.heard.map((m) => [m.name, m.data]));
    for (const [what, code] of [['its own box', 'document.getElementById("pane").scrollTop = 60'], ['the page', 'scrollTo(0, 120)']]) {
      L.forget();
      await L.js(code);
      const m = await L.wait('pw:focus');
      const r = await L.rect('#u');
      ok(L.heard[0].name === 'pw:blur' && m && m.again && Math.abs(m.rect.y - r.y) < 1, 'when ' + what + ' scrolls the card goes and comes back in the right place', [L.heard.map((x) => x.name), m, r]);
    }
    L.forget();
    await L.js('scrollTo(0, 2500)');
    await wait(400);
    ok(same(L.heard.map((m) => m.name), ['pw:blur']), 'scrolled out of sight it stays away', L.heard.map((m) => m.name));
    await L.js('scrollTo(0, 0)');
    await L.wait('pw:focus');
    L.forget();
    L.wc.setZoomFactor(1.5);
    const m = await L.wait('pw:focus');
    const r = await L.rect('#u');
    ok(m && Math.abs(m.rect.x - r.x) < 1 && Math.abs(m.rect.y - r.y) < 1, 'after a zoom the place is in the page\'s own px', [m, r]);
    await L.click('#p');
    ok(await L.wait('pw:focus', (x) => x.kind === 'pass' && x.by === 'click'), 'and clicks are still recognised', L.last('pw:focus'));
    L.wc.setZoomFactor(1);
  },
  'how the caret came': async (L, ok) => {
    await L.open('classic.html');
    await L.js('document.getElementById("email").focus()');
    ok(await L.wait('pw:focus', (m) => m.by === 'page' && !m.again), 'a script', L.last('pw:focus'));
    await L.press('Down');
    ok(await L.wait('pw:focus', (m) => m.by === 'key' && !m.hand && !m.again), 'the arrow down in it, which does not make it the choice of the person', L.last('pw:focus'));
    await L.press('Tab');
    ok(await L.wait('pw:focus', (m) => m.by === 'key' && m.hand && m.kind === 'pass'), 'Tab', L.last('pw:focus'));
    await L.click('#email');
    ok(await L.wait('pw:focus', (m) => m.by === 'click' && m.hand && m.kind === 'user'), 'a click', L.last('pw:focus'));
    L.forget();
    await L.click('#email');
    ok(await L.wait('pw:focus', (m) => m.by === 'click' && !m.again), 'a second click into the same field', L.last('pw:focus'));
    await L.click('[for=password]');
    ok(await L.wait('pw:focus', (m) => m.by === 'click' && m.kind === 'pass'), 'a click on its label', L.last('pw:focus'));
    await L.click('h1');
    ok(await L.wait('pw:blur'), 'gone');
    ok(L.all('pw:focus').every((m) => m.off === null), 'a page of its own has no frame offset');
  },
  'orders for others': async (L, ok) => {
    await L.open('classic.html');
    await L.click('#email'); await L.wait('pw:focus');
    const done = await L.order('pw:fill', { origin: 'https://bank.example', user: WHO, pass: PASS });
    ok(same(done, { user: false, pass: false }) && await L.val('#password') === '', 'an order for another address is refused', done);
    await L.click('#email');
    await L.order('pw:fill', { user: WHO, pass: PASS });
    ok(await L.js('document.activeElement.id') === 'email', 'filling does not move the caret');
    await L.click('#password'); await L.wait('pw:focus', (m) => m.kind === 'pass');
    await L.order('pw:fill', { user: WHO, pass: PASS });
    ok(same(await L.js('[document.activeElement.id, document.activeElement.selectionStart]'), ['password', PASS.length]), 'in the password field the caret stands at the end');
    ok(!L.all('pw:submit').length && /classic/.test(L.wc.getURL()), 'and nothing is sent by itself');
  },
  'asked from the menu of a field': async (L, ok) => {
    await L.open('pin.html', { quiet: true });
    await L.click('#p');
    ok(same(await L.order('pw:fill', { user: WHO, pass: PASS }), { user: false, pass: true }) && await L.val('#p') === PASS, 'a field that was not taken for a password gets one if the person says so');
    await L.open('classic.html');
    await L.click('#password'); await L.wait('pw:focus');
    ok((await L.order('pw:new', { pass: 'Brand-New-9' })).pass && await L.val('#password') === 'Brand-New-9' && await L.val('#email') === '', 'a new password goes into the field where it was asked for');
    await L.open('news.html', { quiet: true });
    await L.click('#q');
    ok(same(await L.order('pw:fill', { user: WHO, pass: PASS }), { user: true, pass: false }) && await L.val('#q') === WHO, 'a plain field gets the name, never the password', await L.val('#q'));
    await L.open('neighbours.html');
    await L.click('#q');
    await L.order('pw:fill', { user: 'anna', pass: PASS });
    ok(await L.val('#q') === '' && await L.val('#u') === 'anna' && await L.val('#p') === PASS, 'with the caret in the search field the sign-in form is still the one to fill');
  },
  hostile: async (L, ok) => {
    await L.open('hostile.html');
    L.forget();
    await L.js('fake()');
    await wait(500);
    ok(!L.all('pw:submit').length, 'events and values made by the page are not a sign-in', L.all('pw:submit'));
    await L.click('#go');
    await wait(200);
    ok(!L.all('pw:submit').length, 'not even when the person presses the button: nobody typed that password', L.all('pw:submit'));
    await L.write('#chat', 'see you at eight');
    await L.js('turn()');
    await L.click('#send');
    await wait(400);
    ok(!JSON.stringify(L.heard.map((m) => m.data)).includes('eight'), 'a chat line does not become a password', L.heard.map((m) => [m.name, m.data]));
  },
  'plain http': async (L, ok) => {
    if (!L.plainHttp) return;
    await L.open('classic.html', { base: L.plainHttp });
    ok(await L.js('location.protocol + isSecureContext') === 'http:false', 'an address without protection', await L.js('location.href + isSecureContext'));
    await L.click('#email');
    ok(await L.wait('pw:focus'), 'its fields are told');
    ok(same(await L.order('pw:fill', { user: WHO, pass: PASS }), { user: true, pass: true }), 'what was saved for it is filled there (which one that is, the vault decides)');
  }
};

// ---------- the price ----------
// 10 000 elements that change sixty times a second, without a single login field.
const HEAVY = '<!doctype html><meta charset="utf-8"><title>Heavy</title><style>.r{display:flex}</style><div id="top"></div>' + '<div class="r"><span>12:00</span><b>Anna</b><p>Hello</p></div>'.repeat(2500)
  + '<script>window.ticks=0;const rows=[...document.querySelectorAll(".r")];const tick=()=>{ticks++;for(let i=0;i<20;i++){const r=rows[(ticks*20+i)%rows.length];const n=document.createElement("p");n.textContent="Hello "+ticks;r.replaceChild(n,r.lastChild)}requestAnimationFrame(tick)};tick()</script>';
async function cost({ base, say }) {
  const spare = session.fromPartition('forms-cost'), loaded = session.fromPartition('forms-cost-with');
  loaded.registerPreloadScript({ type: 'frame', id: 'forms', filePath: PRELOAD });
  const measure = async (withForms, page) => {
    const ses = withForms ? loaded : spare;
    const L = await lane({ base, ses });
    await L.wc.loadURL(base + '/' + page);
    await L.wc.debugger.sendCommand('Performance.enable');
    await wait(1500);
    const metrics = async () => Object.fromEntries((await L.wc.debugger.sendCommand('Performance.getMetrics')).metrics.map((m) => [m.name, m.value]));
    const a = await metrics(), t0 = await L.js('ticks');
    await wait(5000);
    const b = await metrics(), t1 = await L.js('ticks');
    L.end();
    const s = b.Timestamp - a.Timestamp;
    const per = (k) => (b[k] - a[k]) * 1000 / s;
    return { fps: (t1 - t0) / s, script: per('ScriptDuration'), task: per('TaskDuration'), style: per('RecalcStyleDuration'), layout: per('LayoutDuration'), layouts: (b.LayoutCount - a.LayoutCount) / s, heap: b.JSHeapUsedSize / 1048576 };
  };
  const rows = [];
  for (const on of [false, true, false, true, false, true]) rows.push([on, await measure(on, 'heavy')]);
  const mean = (on, k) => { const v = rows.filter((r) => r[0] === on).map((r) => r[1][k]); return v.reduce((x, y) => x + y, 0) / v.length; };
  for (const k of Object.keys(rows[0][1])) say(k.padEnd(9) + 'without ' + mean(false, k).toFixed(2).padStart(8) + '   with ' + mean(true, k).toFixed(2).padStart(8) + (k === 'fps' || k === 'layouts' ? '  per second' : k === 'heap' ? '  MB' : '  ms of every second'));
  return { without: mean(false, 'script'), with: mean(true, 'script') };
}

// ---------- running ----------
async function check({ ok, only = '', plainHttp = '', lanes = 3 }) {
  const srv = await serve();
  const port = srv.address().port;
  const ses = session.fromPartition('forms-check');
  ses.registerPreloadScript({ type: 'frame', id: 'forms', filePath: PRELOAD });
  const queue = Object.entries(CASES).filter(([name]) => name.includes(only));
  const fresh = async () => { const L = await lane({ base: 'http://localhost:' + port, other: 'http://127.0.0.1:' + port, ses }); L.plainHttp = plainHttp && 'http://' + plainHttp + ':' + port; return L; };
  const once = async (L, c) => {
    const said = [];
    const say = (cond, what, more) => said.push([!!cond, 'forms, ' + c[0] + ': ' + what, more]);
    L.frame = null;
    // A question to a page that is just leaving is never answered, and a busy computer may skip a click.
    const late = wait(25000).then(() => { throw new Error('took too long'); });
    try { await Promise.race([c[1](L, say), late]); } catch (e) { say(false, 'threw ' + (e && e.stack || e)); }
    late.catch(() => {});
    return said;
  };
  const work = async () => {
    let L = await fresh();
    for (let c = queue.shift(); c; c = queue.shift()) {
      let said = await once(L, c);
      // Twice in a row, in a new window, is a defect; once is the weather.
      if (said.some((x) => !x[0])) { L.end(); L = await fresh(); said = await once(L, c); }
      said.forEach((x) => ok(...x));
    }
    L.end();
  };
  await Promise.all(Array.from({ length: lanes }, work));
  ses.unregisterPreloadScript('forms');
  srv.close();
}

module.exports = check;

// Electron starts its main script with import(), so require.main says nothing here.
if (!module.parent) {
  const only = process.argv.slice(2).filter((a) => !a.startsWith('-') && !/run\.js$/.test(a)).join(' ');
  // A name that is not "this computer", so the browser treats it as an ordinary unprotected site.
  app.commandLine.appendSwitch('host-resolver-rules', 'MAP plain.solby-test.com 127.0.0.1');
  app.commandLine.appendSwitch('proxy-server', 'direct://');
  app.on('window-all-closed', () => {});
  app.whenReady().then(async () => {
    if (only === 'cost') { const srv = await serve(); await cost({ base: 'http://localhost:' + srv.address().port, say: console.log }); return app.exit(0); }
    let bad = 0, sum = 0;
    const ok = (cond, what, more) => { sum++; if (!cond) bad++; console.log((cond ? '  ✓ ' : '  ✗ ') + what + (cond || more === undefined ? '' : '\n      → ' + JSON.stringify(more))); };
    await check({ ok, only, plainHttp: 'plain.solby-test.com' });
    console.log(bad ? bad + ' of ' + sum + ' failed' : 'All ' + sum + ' checks passed');
    app.exit(bad ? 1 : 0);
  });
}
