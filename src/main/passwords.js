'use strict';
// Passwords: suggests a saved one under the field, offers to save after a sign-in, makes strong ones, keeps the list.
// vault.js keeps the file, preload/forms.js looks at the fields, the cards are drawn by the overlay.
// A page never gets a password by itself: one goes out only to the exact frame the person chose it for, and only if
// that frame's address (as the browser sees it, not as the page says) is allowed to have it.
const { ipcMain, BrowserWindow, Menu, clipboard, dialog, app, net, session, safeStorage, powerMonitor } = require('electron');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const C = require('./ctx');
const hello = require('./hello');
const { Vault, generate, strength, parseCsv, toCsv, decode, originOf } = require('./vault');
const { S } = C;

const FORGET = 5 * 60000; // a password that was typed but neither saved nor refused
const FOLD = 45000; // the "Save?" card steps aside into the key in the address bar
const TRUST = 5 * 60000; // Windows recognised the person: no second question for a while
const CLIP = 60000;
const CALM = 400; // a press this soon after the list appeared was meant for something else

let V = null;
let at = null; // the field in use: { t, f, origin, wc, pop, key, kind, rect, text, filled, by, off, max }
let shown = 0; // since when the list is where it is
let mute = { key: '', until: 0 }; // no card under this field for a while: just filled or closed with Esc
let seq = 0;

const str = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
const num = (v) => (Number.isFinite(v) ? v : 0);
const on = (key) => C.settings.data[key] !== false;
const usable = () => V && V.state !== 'off';
const bag = (t) => t.pw || (t.pw = { forms: new Map(), name: null, left: null, made: null, used: null });

// ---------- who is talking ----------
const wired = new WeakSet();
function who(e) {
  const f = e.senderFrame;
  const origin = f && /^https?:\/\//.test(f.origin || '') ? f.origin : '';
  const p = C.popups.get(e.sender.id);
  const t = p ? p.tab : C.byWc.get(e.sender.id);
  if (!origin || !t || !S.tabs.includes(t)) return null;
  if (!wired.has(e.sender)) wire(e.sender, t);
  return { t, f, origin, wc: e.sender, pop: p ? BrowserWindow.fromWebContents(e.sender) : null, key: e.sender.id + ':' + f.processId + ':' + f.routingId };
}
const gone = (f) => { try { return f.isDestroyed() || f.detached; } catch (e) { return true; } };

function wire(wc, t) {
  wired.add(wc);
  const id = wc.id + ':';
  const clear = () => {
    const l = bag(t).left;
    if (l && l.wc === wc) l.moved = true;
    for (const k of bag(t).forms.keys()) if (k.startsWith(id)) bag(t).forms.delete(k);
    if (at && at.wc === wc) drop();
    later(t);
  };
  wc.on('did-start-navigation', (d) => { if (d.isMainFrame && !d.isSameDocument && again(bag(t), bag(t).left)) wentOn(t); });
  wc.on('did-navigate', clear);
  wc.on('did-stop-loading', () => later(t));
  // The frame object lives on when its page changes, and a page without fields says nothing: its old state must go.
  wc.on('did-frame-navigate', (_e, _url, _code, _text, main, pid, rid) => {
    if (main) return;
    for (const [k, x] of bag(t).forms) if (k.startsWith(id) && (gone(x.f) || (x.f.processId === pid && x.f.routingId === rid))) bag(t).forms.delete(k);
    if (at && at.wc === wc && at.f.parent && (gone(at.f) || (at.f.processId === pid && at.f.routingId === rid))) drop();
    later(t);
  });
  // A frame does not notice when the page around it scrolls.
  wc.on('before-mouse-event', (_e, m) => { if (m.type === 'mouseWheel' && at && at.wc === wc && at.f.parent) drop(); });
  wc.once('destroyed', clear); // a sign-in window that did its job
}

// The person let this site in although its certificate was wrong: it may be somebody else.
const doubted = (origin) => { try { return S.certOk.has(new URL(origin).host); } catch (e) { return false; } };

// ---------- the card under a field ----------
// Where the field is in Solby's window. Frames inside a page know their place only after a mouse press.
function spot(a) {
  const z = a.wc.getZoomFactor();
  const r = { x: a.rect.x * z, y: a.rect.y * z, w: a.rect.w * z, h: a.rect.h * z };
  const b = a.t.view.getBounds();
  if (!a.f.parent) { r.x += b.x; r.y += b.y; } else if (a.off) { const c = C.win.getContentBounds(); r.x += a.off.x - c.x; r.y += a.off.y - c.y; } else return null;
  return r.x + r.w > b.x && r.x < b.x + b.width && r.y + r.h > b.y && r.y < b.y + b.height ? r : null;
}

function choices(a) {
  if (!on('fillPass')) return [];
  if (a.kind === 'user' && a.joins) return []; // a new account wants a new name
  const typed = a.kind === 'user' ? a.text.trim().toLowerCase() : '';
  // A page can put the caret into its field by itself. Then only its own accounts show; those of a neighbour address (www. for
  // game. of one site) wait for a click or a key, or a game with "arrows and Enter" would get a password for nothing.
  const all = V.find(a.origin + '/').filter((x) => x.exact || a.hand);
  let list = all.filter((x) => !typed || x.user.toLowerCase().includes(typed));
  // On the password step the account already named on the page comes first, or arrow and Enter would send another one's.
  const step = bag(a.t).name, known = step && C.now() - step.at < 10 * 60000 && step.site === C.siteOf(a.origin) ? step.user : '';
  const mine = (a.kind === 'user' ? '' : a.user || known).trim().toLowerCase();
  if (mine) list = list.filter((x) => x.user.toLowerCase() === mine).concat(list.filter((x) => x.user.toLowerCase() !== mine));
  // The name is already there in full: nothing to suggest, unless the person clicks into the field to choose another.
  if (typed && a.by !== 'click' && list.some((x) => x.user.toLowerCase() === typed)) return [];
  return typed && a.by === 'click' && list.some((x) => x.user.toLowerCase() === typed) ? all : list;
}

function card(a) {
  if (!a || a.t.id !== S.active || a.t.blocked || a.t.error) return null;
  if (mute.key === a.key && C.now() < mute.until) return null;
  if (a.kind !== 'user' && a.filled) return null;
  const make = a.kind === 'new' && a.by !== 'page' && on('savePass') && !a.t.private;
  const items = choices(a);
  if (!items.length && !make) return null;
  const old = S.pwCard;
  const pass = !make ? '' : old && old.pass && old.key === a.key && old.max === a.max ? old.pass : generate({ max: a.max });
  const host = C.hostOf(a.origin);
  return {
    key: a.key, tabId: a.t.id, max: a.max, at: spot(a), top: a.t.view.getBounds().y, pass, fake: doubted(a.origin), open: /^http:/.test(a.origin) && !/^(localhost|127\.)/.test(host),
    // A frame that is not of this very address says whose it is, and every account says where it was saved if that was elsewhere.
    host: a.f.parent && (C.siteOf(a.origin) !== C.siteOf(a.t.url) || items.some((x) => !x.exact)) ? host : '',
    items: items.slice(0, 20).map((x) => ({ id: x.id, user: x.user, host: x.exact ? '' : C.hostOf(x.origin) }))
  };
}

function offer() {
  if (at && at.pop) { if (S.pwCard) { S.pwCard = null; C.broadcast(); } popMenu(at); return; }
  const next = card(at);
  if (JSON.stringify(next) === JSON.stringify(S.pwCard || null)) return;
  // A page could slide its field so that the list lands under a hurried mouse.
  if (next && !(S.pwCard && next.at && S.pwCard.at && Math.abs(next.at.x - S.pwCard.at.x) + Math.abs(next.at.y - S.pwCard.at.y) < 8)) shown = C.now();
  S.pwCard = next;
  C.broadcast();
}

function drop() {
  at = null;
  if (S.pwCard) { S.pwCard = null; C.broadcast(); }
}

// Esc, or a choice made: this field stays quiet until the person leaves it or clicks into it again.
function dismiss(ms) {
  if (at) mute = { key: at.key, until: ms ? C.now() + ms : Infinity };
  if (S.pwCard) { S.pwCard = null; C.broadcast(); }
}

// A small sign-in window has no overlay of Solby's; there a click into an empty field opens a system menu.
function popMenu(a) {
  if (a.by !== 'click' || a.text || a.filled || !C.alive(a.pop) || a.f.parent) return;
  const items = choices(a);
  if (!items.length) return;
  const z = a.wc.getZoomFactor();
  Menu.buildFromTemplate(items.slice(0, 20).map((x) => ({ label: x.user || C.t('No name'), sublabel: x.exact ? undefined : C.hostOf(x.origin), click: () => fill(a, x.id) })).concat([{ type: 'separator' }, { label: C.t('All passwords'), click: () => { C.win.focus(); C.openPage('passwords'); } }]))
    .popup({ window: a.pop, x: Math.round(a.rect.x * z), y: Math.round((a.rect.y + a.rect.h) * z) + 2 });
}

// The one place where a saved password leaves for a page.
function fill(w, id) {
  const x = V.find(w.origin + '/').find((y) => y.id === id);
  if (!x || gone(w.f) || w.f.origin !== w.origin) return false;
  w.f.send('pw:fill', { origin: w.origin, user: x.user || null, pass: V.secret(id) });
  bag(w.t).used = { id, origin: w.origin };
  mute = { key: w.key, until: C.now() + 1500 };
  S.pwCard = null;
  if (!w.pop) C.focusPage();
  C.broadcast();
  return true;
}

// A new password is written down before the site gets it: whatever happens to the page, it is not lost.
function make() {
  const c = S.pwCard, a = at;
  if (!c || !c.pass || !a || c.key !== a.key || gone(a.f) || a.f.origin !== a.origin) return;
  // An entry of its own: put() could take a nameless one, an old router for example, for the same account.
  // One taken out of its field by hand gives its entry to the next; otherwise it may belong to an account just made (a list
  // of users in a home server): one entry too many is better than one lost.
  const it = bag(a.t).made, again0 = it && it.free && it.origin === a.origin && V.get(it.id);
  try { bag(a.t).made = { id: again0 ? V.edit(it.id, { pass: c.pass }) && it.id : V.change(() => V.add({ origin: a.origin, pass: c.pass })), origin: a.origin, pass: c.pass, sent: false, at: C.now() }; } catch (e) { failed(); return; }
  a.f.send('pw:new', { origin: a.origin, pass: c.pass });
  dismiss(1500);
  C.focusPage();
  C.toast(C.t('Strong password is in place and saved'), 'i-key');
}

const failed = () => C.toast(C.t('The password could not be saved'), 'i-alert');
// The disk may be full or the file held by somebody: then nothing has changed, and the person hears about it.
function tried(fn) { let r = null; try { r = fn(); } catch (e) { failed(); } C.refreshPages(); return r; }

// ---------- after a sign-in ----------
// What was sent waits until the site lets the person in: a wrong password is not worth keeping, and one that the site has
// not accepted must never take the place of one that works.
function sent(w, m) {
  const pass = str(m.pass, 10000), old = str(m.old, 10000);
  const b = bag(w.t);
  if (!pass || w.t.private || !usable()) return;
  const all = V.find(w.origin + '/');
  // Whose password is it? The name in the form, or the owner of the old password, or the name from the step before.
  const typed = str(m.user, 400).trim();
  const owner = old && !typed ? all.filter((x) => V.secret(x.id) === old) : [];
  const recent = b.name && C.now() - b.name.at < 10 * 60000 && b.name.site === C.siteOf(w.origin) ? b.name.user : '';
  const user = typed || (owner.length === 1 ? owner[0].user : '') || recent;
  if (typed) b.name = null;
  // A strong password from Solby is in the vault already, without a name. The person may have added a sign the site wants.
  const it = b.made && b.made.origin === w.origin && V.get(b.made.id) ? b.made : null;
  // As long as it has no name (not sent yet, or refused for a known account) it can still change; not when it is the old one now.
  const open = it && m.fresh && old !== it.pass && C.now() - it.at < 10 * 60000 && !V.get(it.id).user;
  const made = it && (it.pass === pass || open) ? it : null;
  const own = all.filter((x) => x.exact && !(made && x.id === made.id));
  const named = own.filter((x) => x.user);
  // The account whose password this is: for certain by the old password or the name, or as a guess when there is only one.
  // The name goes first: two accounts can share the old password, and then without a name nobody knows whose it is.
  const twin = made && user ? V.twin(w.origin, user, made.id) : null, held = old ? own.filter((x) => V.secret(x.id) === old) : [];
  const sure = made && (own.find((x) => x.id === twin) || (held.length === 1 && held[0]));
  const prev = sure || (made && !user && (held[0] || (named.length === 1 && named[0])));
  if (made) {
    try {
      if (made.pass !== pass) { V.edit(made.id, { pass }); made.pass = pass; }
      made.sent = true;
      // A new account: now its name is known. (Sent again with a corrected name, it comes here once more.)
      if (!prev) { if (user) V.edit(made.id, { user }); b.left = null; C.refreshPages(); C.broadcast(); return; }
    } catch (e) { failed(); return; }
  }
  const is = V.look({ origin: w.origin, user: user || (prev && (sure || held.length < 2) ? prev.user : ''), pass, old });
  if (!is) return;
  if (is.kind === 'same' && !prev) { try { V.put({ origin: w.origin, user, pass }); } catch (e) { /* only the date of use, or a name that was missing */ } b.left = null; C.broadcast(); return; }
  if (!sure && (!on('savePass') || V.never(w.origin))) return;
  const names = own.map((x) => x.user);
  b.left = {
    id: ++seq, origin: w.origin, pass, old, at: C.now(), state: 'wait', wc: w.wc, fresh: !!m.fresh, change: !!m.fresh && (!!old || !typed), made: made ? made.id : 0,
    user: user || (prev ? (sure || held.length < 2 ? prev.user : '') : is.id ? V.get(is.id).user : '') || (names.length === 1 ? names[0] : '')
  };
  later(w.t);
}

function later(t) {
  if (!t.pw || !t.pw.left) return;
  clearTimeout(t.pw.timer);
  t.pw.timer = setTimeout(() => judge(t), 900);
}

// The same sort of form as the one that was sent, still there or back again: the site did not let the person in.
// A form for changing the password, or a field that came filled in (Wi-Fi in a router), stands behind the sign-in.
// Neither does a form for a new password that emptied itself without a new page: it took it.
const again = (b, x) => !!x && [...b.forms.values()].some((f) => f.pass && !f.set && (f.both || f.fresh === x.fresh) && !(x.fresh && f.empty && !x.moved) && f.wc === x.wc && C.siteOf(f.origin) === C.siteOf(x.origin));

// The form was still there after the answer, and the person has just gone on by hand ("Forgot the password?"): it was refused.
function wentOn(t) { const l = t.pw && t.pw.left; if (l && l.state === 'wait' && !l.change && (t.touch || 0) > l.at + 400 && C.now() - t.touch < 1200) l.state = 'no'; }

// The one before may be the only one that works, even after "Update": it stays in the note, and so do those before it.
const kept = (was, note) => C.t('Previous password') + ': ' + was + (note ? '\n' + note : '');

// state: wait → ask (the card) → folded (only the key in the address bar); no: refused, most likely.
function judge(t) {
  const b = t.pw;
  const left = b && b.left;
  if (!left || !S.tabs.includes(t)) return;
  const age = C.now() - left.at;
  if (age > FORGET && left.state !== 'ask') { b.left = null; C.broadcast(); return; }
  if (left.state === 'wait') {
    if (t.loading && age < 20000) { later(t); return; }
    for (const [k, x] of b.forms) if (gone(x.f)) b.forms.delete(k);
    // A form for changing the password often stays, with "Saved" over it: then the question comes when the person leaves.
    // Nothing on the page proves that the site took it ("Too long, go back" looks the same), so the one that works is never replaced without a question.
    if (again(b, left)) { if (left.moved && !left.change) left.state = 'no'; } else { left.state = 'ask'; left.shown = 0; }
  }
  // The clock runs only while the card can be seen.
  if (left.state === 'ask' && !left.shown) { if (t.id === S.active) left.shown = C.now(); } else if (left.state === 'ask' && C.now() - left.shown > FOLD && !C.overlay.webContents.isFocused()) left.state = 'folded';
  C.broadcast();
  clearTimeout(b.timer);
  b.timer = setTimeout(() => judge(t), left.state === 'wait' ? 5000 : 15000);
}

const asking = (t) => (t && t.pw && t.pw.left && t.pw.left.state === 'ask' ? t.pw.left : null);

function saveCard(t) {
  const x = asking(t);
  if (!x) return null;
  // known: names whose password this one would replace.
  const is = V.look({ origin: x.origin, user: x.user, pass: x.pass, old: x.old });
  const known = V.find(x.origin + '/').filter((y) => y.id !== x.made && (y.exact || (is && is.id === y.id)));
  return { id: x.id, host: C.hostOf(x.origin), user: x.user, known: known.map((y) => y.user), open: /^http:/.test(x.origin) };
}

function decide(d) {
  const t = C.activeTab();
  const x = t && t.pw && t.pw.left;
  if (!x || x.id !== d.id) return;
  C.focusPage(); // out of the card first: a message does not cover a card that is being written in, and this one may be about a failure
  if (d.act === 'save') {
    const user = str(d.user, 400).trim();
    try {
      const what = { origin: x.origin, user, pass: x.pass, old: x.old };
      const is = V.look(what), was = is.kind === 'changed' ? V.secret(is.id) : '', note = was ? V.get(is.id).note : '';
      if (was) what.note = kept(was, note); // "Update" pressed after a refusal, or over a code, must not cost the one that works
      const r = V.put(what);
      const spare = x.made && r.id !== x.made ? V.remove(x.made) : null; // only once the password is safe under its name
      face(t, x.origin);
      if (was) C.toast(C.t('Password updated'), 'i-key', { label: C.t('Undo'), run: () => tried(() => { V.edit(r.id, { pass: was, note }); if (spare) V.restore(spare); }) });
      else C.toast(C.t('Password saved'), 'i-key', { label: C.t('Show all'), run: () => C.openPage('passwords') });
    } catch (e) { failed(); return; }
  } else if (d.act === 'never') {
    if (!tried(() => V.neverAdd(x.origin))) return;
    C.toast(C.t('Solby will not ask about passwords on {host}', { host: C.hostOf(x.origin) }), 'i-key', { label: C.t('Undo'), run: () => tried(() => V.neverRemove(x.origin)) });
  }
  t.pw.left = null;
  C.refreshPages();
  C.broadcast();
}

// ---------- the key in the address bar ----------
function keyInfo(t) {
  const b = t && t.pw;
  if (!b || !usable() || t.blocked || t.error) return null;
  if (b.left && (/ask|folded/.test(b.left.state) || (b.left.change && C.now() - b.left.at > 2500))) return { ask: true, n: 0 };
  const f = formOf(t);
  const n = f && on('fillPass') ? V.find(f.origin + '/').length : 0;
  return n || (b.left && C.now() - b.left.at > 2500) ? { ask: false, n } : null; // a refused password can still be saved by hand
}

// The page's own form first, then the frames in it.
function formOf(t) {
  const list = t && t.pw ? [...t.pw.forms.values()].filter((x) => !gone(x.f) && (x.pass || x.user)) : [];
  return list.find((x) => !x.f.parent && x.pass) || list.find((x) => x.pass) || list.find((x) => !x.f.parent) || list[0] || null;
}

let keysFor = null; // the very form the open list speaks of
function openKeys() {
  const t = C.activeTab();
  if (!t || !t.pw) return;
  const x = t.pw.left;
  if (x && x.state === 'ask') { x.state = 'folded'; C.focusPage(); C.broadcast(); return; }
  if (x && ((keyInfo(t) || {}).ask || !(keyInfo(t) || {}).n)) { t.pw.left.state = 'ask'; t.pw.left.shown = C.now(); S.pop = null; later(t); C.broadcast(); return; }
  const f = formOf(t);
  if (!f) return;
  keysFor = f;
  C.openPop('keys', S.anchors.key, { host: C.hostOf(f.origin), fake: doubted(f.origin), open: /^http:/.test(f.origin) && !/^(localhost|127\.)/.test(C.hostOf(f.origin)), items: V.find(f.origin + '/').slice(0, 50).map((x) => ({ id: x.id, user: x.user, host: x.exact ? '' : C.hostOf(x.origin) })) });
}

function fromCard(d) {
  if (!d || !usable()) return;
  const t = C.activeTab();
  if (d.act === 'keys') openKeys();
  else if (d.act === 'save' || d.act === 'never' || d.act === 'later') decide(d);
  else if (d.act === 'peek') peek(asking(t), d.id);
  else if (d.act === 'make') make();
  else if (d.act === 'again') { if (S.pwCard && at) { S.pwCard = Object.assign({}, S.pwCard, { pass: generate({ max: at.max }) }); C.broadcast(); } }
  else if (d.act === 'all') { S.pwCard = null; C.openPage('passwords'); }
  else if (d.act === 'pick') {
    const inPop = S.pop && S.pop.kind === 'keys';
    if (!inPop && C.now() - shown < CALM && !(d.keys && at && at.hand)) return; // arrow and Enter in a field the person came to are no accident
    const w = inPop ? keysFor : at && S.pwCard && at.key === S.pwCard.key ? at : null;
    if (inPop) S.pop = null;
    if (!w || !fill(w, Number(d.id))) C.broadcast();
  } else if (d.act === 'copy') copy(Number(d.id), 'pass').then((ok) => { if (ok) { C.closePop(); C.toast(C.t('Password copied. Solby will wipe it from the clipboard in a minute'), 'i-copy'); } });
}

// What the person has just typed shows at once; what Solby filled in shows only to its owner, as on the page of passwords.
async function peek(x, id) {
  if (!x || x.id !== id) return;
  if (V.find(x.origin + '/').some((y) => V.secret(y.id) === x.pass) && !(await itsMe())) return;
  C.overlay.webContents.send('pw-peek', { id: x.id, pass: x.pass });
}

// The right-click menu of a field.
function menuItems(t, wc, p) {
  if (!usable() || !p.isEditable || !/^input-(password|text|email|telephone|number|url)$/.test(p.formControlType || '') || !p.frame) return [];
  const origin = /^https?:\/\//.test(p.frame.origin || '') ? p.frame.origin : '';
  if (!origin) return [];
  const w = { t, f: p.frame, origin, wc, pop: null, key: wc.id + ':' + p.frame.processId + ':' + p.frame.routingId };
  const list = V.find(origin + '/').slice(0, 20);
  const secret = p.formControlType === 'input-password';
  if (!list.length && !secret) return [];
  const out = [];
  if (list.length) out.push({ label: C.t('Fill in a saved password'), submenu: list.map((x) => ({ label: x.user || C.t('No name'), sublabel: x.exact ? undefined : C.hostOf(x.origin), click: () => fill(w, x.id) })) });
  if (secret && !t.private) out.push({ label: C.t('Make a strong password'), click: () => { at = Object.assign({ kind: 'new', rect: { x: p.x, y: p.y, w: 1, h: 1 }, text: '', filled: false, by: 'click', off: null, max: at && at.key === w.key ? at.max : 0 }, w); S.pwCard = { key: w.key, pass: generate({ max: at.max }) }; make(); } });
  out.push({ label: C.t('All passwords'), click: () => C.openPage('passwords') }, { type: 'separator' });
  return out;
}

// ---------- who is at the computer ----------
let openUntil = 0;
async function itsMe() {
  if (C.now() < openUntil) return true;
  const r = await hello.ask(C.win, C.t('Solby wants to be sure it is you'));
  if (r === 'no') return false;
  if (r === 'ok') openUntil = C.now() + TRUST;
  return true; // 'none': no face, finger or PIN is set up. The person is signed in to Windows, and that has to be enough
}
const lock = () => { openUntil = 0; };

// ---------- clipboard ----------
let clip = null; // { text, seq, timer }
async function copy(id, what) {
  const x = V.get(id);
  if (!x) return false;
  if (what === 'user') { await clipboard.writeText(x.user); return true; }
  if (!(await itsMe())) return false;
  const text = V.secret(id);
  if (!hello.copySecret(text)) await clipboard.writeText(text);
  if (clip) clearTimeout(clip.timer);
  clip = { text, seq: hello.clipboardSeq(), timer: setTimeout(wipeClip, CLIP) };
  return true;
}
// Only what Solby put there: something copied since then stays.
async function wipeClip() {
  const c = clip;
  clip = null;
  if (!c) return;
  clearTimeout(c.timer);
  if (c.seq ? hello.clipboardSeq() === c.seq : (await Promise.resolve(clipboard.readText()).catch(() => '')) === c.text) clipboard.clear();
}

// ---------- the page solby://passwords ----------
// The page must not ask the sites for their icons: whoever runs the network would see all of the person's accounts in one burst.
// So a small picture is kept in the sealed file, taken while the person is on the site anyway.
const DRAW = (src) => `new Promise((done)=>{const i=new Image();i.onload=()=>{const c=document.createElement('canvas');c.width=c.height=32;c.getContext('2d').drawImage(i,0,0,32,32);done(c.toDataURL())};i.onerror=()=>done('');i.src=${JSON.stringify(src)}})`;
const small = async (type, bytes) => {
  if (bytes.length > 300000 || !C.overlay) return '';
  const kind = (/^image\/[\w.+-]+/.exec(type || '') || ['image/x-icon'])[0];
  const png = await C.overlay.webContents.executeJavaScript(DRAW('data:' + kind + ';base64,' + bytes.toString('base64'))).catch(() => '');
  return png.length < 12000 ? png : '';
};
async function face(t, origin) {
  const f = t.favicon;
  if (!f || t.private || V.icon(origin) || C.siteOf(t.url) !== C.siteOf(origin)) return;
  try {
    const r = /^(https?|data):/i.test(f) && await C.ses.fetch(f, { signal: AbortSignal.timeout(8000) });
    const png = r && r.ok && await small(r.headers.get('content-type'), Buffer.from(await r.arrayBuffer()));
    if (png && V.setIcons({ [origin]: png })) C.refreshPages();
  } catch (e) { /* a letter will do */ }
}
// Passwords brought from another browser: what the browser still remembers of their sites' icons, without asking the network.
const cached = (url, ses) => new Promise((done) => {
  try {
    const q = net.request({ url, session: ses, cache: 'only-if-cached', credentials: 'omit' });
    q.on('response', (r) => { const b = []; r.on('data', (d) => b.push(d)); r.on('end', () => done(r.statusCode === 200 ? { type: String(r.headers['content-type'] || ''), bytes: Buffer.concat(b) } : null)); r.on('error', () => done(null)); });
    q.on('error', () => done(null));
    q.end();
  } catch (e) { done(null); }
});
let looked = 0; // how many entries the last search was made for
async function faces() {
  const bare = V.list().filter((x) => !V.icon(x.origin));
  if (!bare.length || looked === V.list().length) return;
  looked = V.list().length;
  const by = new Map();
  for (const x of C.hist.by.values()) if (/^https?:/i.test(x.f || '')) by.set(C.hostOf(x.u).replace(/^www\./, ''), x.f);
  const got = {};
  for (const x of bare.slice(0, 200)) {
    const url = by.get(C.hostOf(x.origin).replace(/^www\./, ''));
    const r = url && (await cached(url, session.defaultSession) || await cached(url, C.ses)); // the tab strip loads icons in the first one
    const png = r && await small(r.type, r.bytes);
    if (png) got[x.origin] = png;
  }
  if (Object.keys(got).length && V.setIcons(got)) C.refreshPages();
}

// Passwords that did not open here were put aside with a date: the newest such file, or ''.
function aside() { try { return fs.readdirSync(app.getPath('userData')).filter((f) => /^passwords\.dat.*\.lost-/.test(f)).sort().pop() || ''; } catch (e) { return ''; } }

async function pwList() {
  const h = V.health();
  const weak = new Set(h.weak);
  const mates = new Map();
  setTimeout(faces, 300);
  h.reused.forEach((g) => g.forEach((id) => mates.set(id, g.length - 1)));
  return {
    state: V.state, aside: V.state === 'ready' && !!aside() && aside() !== C.settings.data.pwAside, save: on('savePass'), fill: on('fillPass'), hello: (await hello.available()) === 'yes', checked: C.settings.data.pwChecked || 0, never: V.nevers(),
    items: V.list().map((x) => { const host = C.hostOf(x.origin); return { id: x.id, origin: x.origin, host, user: x.user, noted: !!x.note, icon: V.icon(x.origin), made: x.made, changed: x.changed, used: x.used, uses: x.uses, weak: weak.has(x.id), reused: mates.get(x.id) || 0, leaked: !!x.leaked }; })
  };
}

async function pwSave(d) {
  if (!d) return { ok: false, why: 'empty' };
  const origin = originOf(str(d.url, 2000)); // '192.168.1.1' is http, 'example.com' is https
  if (!origin) return { ok: false, why: 'address' };
  const user = str(d.user, 400).trim(), pass = str(d.pass, 10000), note = str(d.note, 100000), id = Number(d.id) || 0;
  if (!id && !pass) return { ok: false, why: 'empty' };
  if (V.twin(origin, user, id)) return { ok: false, why: 'twin' };
  // Someone who may change the address could also send the password to a site of their own.
  if (id && !(await itsMe())) return { ok: false, why: 'denied' };
  try {
    if (id) return { ok: V.edit(id, Object.assign({ origin, user, note }, pass ? { pass } : {})), id, kind: 'changed' };
    // A double was ruled out above, so this is an entry of its own, whatever its neighbours hold.
    return { ok: true, id: V.change(() => V.add({ origin, user, pass, note })), kind: 'new' };
  } catch (e) { return { ok: false, why: 'disk' }; }
}

function pwRemove(id) {
  const token = tried(() => V.remove(Number(id)));
  if (token) removed(token);
}
function removed(token) {
  C.toast(C.t('Password deleted'), 'i-trash', { label: C.t('Undo'), run: () => { if (tried(() => V.restore(token)) === null) setTimeout(() => removed(token), 3000); } }); // not written down: offered once more
}

let brought = ''; // the file the last import came from: it holds every password in the open
async function pwImport() {
  const r = await dialog.showOpenDialog(C.win, { properties: ['openFile'], filters: [{ name: 'CSV', extensions: ['csv', 'txt', 'tsv'] }] });
  if (r.canceled || !r.filePaths[0]) return null;
  try {
    if ((await fs.promises.stat(r.filePaths[0])).size > 60 * 1048576) return { error: true };
    const got = parseCsv(decode(await fs.promises.readFile(r.filePaths[0])));
    if (!got.rows.length) return { error: true };
    const done = V.importRows(got.rows);
    brought = r.filePaths[0];
    C.refreshPages();
    // left: passwords of phone apps and Wi-Fi, codes: keys of one-time codes. They are only in the file, so it is not offered for deletion lightly.
    return Object.assign(done, { skipped: done.skipped + got.skipped, only: got.left + got.codes, kind: got.kind, file: path.basename(brought) });
  } catch (e) {
    console.error('[passwords] import', e.code || e.name);
    if (!/^(disk|seal|off)$/.test(e.code)) return { error: true };
    failed(); // the file was fine, but nothing could be written down
    return null;
  }
}
async function pwImportDone(yes) {
  const f = brought;
  brought = '';
  if (!yes || !f) return false;
  return fs.promises.unlink(f).then(() => true, () => false); // past the bin on purpose: the bin keeps files for weeks
}

async function pwExport() {
  if (!(await itsMe())) return false;
  const r = await dialog.showSaveDialog(C.win, { defaultPath: path.join(app.getPath('documents'), 'solby-passwords.csv'), filters: [{ name: 'CSV', extensions: ['csv'] }] });
  if (r.canceled || !r.filePath) return null;
  // Under another name first: a file cut short by a full disk must not look like a whole one.
  const tmp = r.filePath + '.part';
  try { await fs.promises.writeFile(tmp, toCsv(V.all()), { mode: 0o600 }); await fs.promises.rename(tmp, r.filePath); return true; } catch (e) {
    fs.promises.unlink(tmp).catch(() => {});
    C.toast(C.t('The file could not be written'), 'i-alert');
    return false;
  }
}

// Only the first five characters of a fingerprint leave the computer; the answer lists hundreds, the match is found here.
async function pwCheck() {
  const sums = new Map(); // fingerprint → ids
  const was = new Map(V.list().map((x) => [x.id, x.changed]));
  for (const x of V.list()) { const h = crypto.createHash('sha1').update(V.secret(x.id), 'utf8').digest('hex').toUpperCase(); sums.set(h, (sums.get(h) || []).concat(x.id)); }
  const heads = [...new Set([...sums.keys()].map((h) => h.slice(0, 5)))];
  const found = {}, want = heads.length;
  let ok = 0;
  const get = C.pwFetch || ((u) => C.priv0().fetch(u, { headers: { 'Add-Padding': 'true' }, signal: AbortSignal.timeout(12000) }));
  const worker = async () => {
    for (let p = heads.pop(); p; p = heads.pop()) {
      try {
        const u = 'https://api.pwnedpasswords.com/range/' + p;
        let r = await get(u).catch(() => null);
        if (!r || !r.ok) { await new Promise((go) => setTimeout(go, 1500)); r = await get(u); } // once more: they ask to slow down sometimes
        if (!r.ok) continue;
        ok++;
        const bad = new Set((await r.text()).split('\n').map((l) => l.trim().split(':')).filter((l) => +l[1] > 0).map((l) => l[0]));
        for (const [h, ids] of sums) if (h.startsWith(p)) ids.forEach((id) => { found[id] = bad.has(h.slice(5)); });
      } catch (e) { /* no network: the next one will tell the same */ }
    }
  };
  if (!sums.size) return { leaked: 0, weak: 0, reused: 0 };
  await Promise.all(Array.from({ length: 6 }, worker));
  for (const x of V.list()) if (x.changed !== was.get(x.id)) delete found[x.id]; // changed while the answers were on their way
  tried(() => V.setLeaked(found));
  if (ok < want) return null; // what was found stays marked, but "all is well" would be untrue
  C.settings.data.pwChecked = C.now();
  C.settings.save();
  C.refreshPages();
  const h = V.health();
  return { leaked: V.list().filter((x) => x.leaked).length, weak: h.weak.length, reused: h.reused.reduce((a, g) => a + g.length, 0) };
}

const PAGE = {
  ask: {
    pwList,
    // The note comes with the password: people keep recovery codes there.
    pwShow: async (_t, id) => { const x = V.get(Number(id)); return x && (await itsMe()) ? { pass: V.secret(x.id), note: x.note || '' } : null; },
    pwCopy: (_t, d) => (d ? copy(Number(d.id), d.what === 'user' ? 'user' : 'pass') : false),
    pwSave: async (_t, d) => { const r = await pwSave(d); if (r.ok) C.refreshPages(); return r; },
    pwMake: (_t, d) => generate({ max: num(d && d.max) }),
    pwImport, pwImportDone: (_t, yes) => pwImportDone(yes === true), pwExport, pwCheck,
    pwWipe: async () => (await itsMe()) && tried(() => { V.wipe(); return true; }) === true
  },
  tell: {
    bringPasswords: () => C.openPage('passwords', 'bring'),
    pwRemove: (_t, id) => pwRemove(id),
    pwNeverRemove: (_t, o) => tried(() => V.neverRemove(String(o))),
    pwAside: () => { C.settings.data.pwAside = aside(); C.settings.save(); C.refreshPages(); }
  }
};

// ---------- start ----------
function setupPasswords() {
  // Windows keeps the key with the person's Windows account (DPAPI). A development copy on Linux has no such place.
  if (process.env.SOLBY_DEV && process.platform === 'linux') safeStorage.setUsePlainTextEncryption(true);
  V = new Vault({
    file: path.join(app.getPath('userData'), 'passwords.dat'), now: C.now,
    seal: { ready: () => safeStorage.isEncryptionAvailable(), lock: (s) => safeStorage.encryptString(s), open: (b) => safeStorage.decryptString(b) }
  });
  V.load();
  if (V.fromCopy) { try { V.save(); } catch (e) { /* the copy is still there for the next start */ } }
  C.vault = V;

  const hear = (channel, fn) => ipcMain.on(channel, (e, m) => {
    if (!usable()) return;
    const w = who(e);
    if (!w) return;
    try { fn(w, m && typeof m === 'object' ? m : {}); } catch (err) { console.error('[passwords]', channel, err.name); } // never the message: it could quote what was typed
  });
  hear('pw:state', (w, m) => {
    const f = bag(w.t).forms, l = bag(w.t).left, was = again(bag(w.t), l);
    if (m.pass || m.user) f.set(w.key, { t: w.t, f: w.f, origin: w.origin, wc: w.wc, pop: w.pop, key: w.key, pass: !!m.pass, user: !!m.user, fresh: !!m.fresh, set: !!m.set, empty: !!m.empty, both: !!m.both }); else f.delete(w.key);
    if (was && !m.empty && !again(bag(w.t), l)) wentOn(w.t); // "Forgot it?" inside a page that never reloads
    // The form came back with an error after a moment of "Signing in…": it was refused after all.
    if (l && l.state === 'ask' && !l.change && C.now() - (l.shown || C.now()) < 15000 && again(bag(w.t), l) && !C.overlay.webContents.isFocused()) l.state = 'no';
    later(w.t);
    C.broadcast();
  });
  hear('pw:focus', (w, m) => {
    const r = m.rect || {};
    if (!/^(user|pass|new)$/.test(m.kind)) return;
    at = Object.assign(w, {
      kind: m.kind, rect: { x: num(r.x), y: num(r.y), w: num(r.w), h: num(r.h) }, text: str(m.text, 200), user: str(m.user, 200), filled: !!m.filled, by: str(m.by, 8), hand: !!m.hand, joins: !!m.joins, max: Math.max(0, num(m.max)),
      off: m.off && Number.isFinite(m.off.x) && Number.isFinite(m.off.y) ? { x: m.off.x, y: m.off.y } : null
    });
    // Closed with Esc or just filled, but now it is another field or another press.
    if (!m.again && (m.by !== 'page' || mute.until !== Infinity)) mute = { key: '', until: 0 };
    offer();
  });
  hear('pw:blur', (w, m) => {
    if (!at || at.key !== w.key) return;
    at.left = true;
    at.away = !!m.away;
    // away: the whole page lost the keyboard, perhaps to the card itself, so look again in a moment.
    if (!m.away && S.pwCard) { S.pwCard = null; C.broadcast(); }
    setTimeout(settle, m.away ? 180 : 450);
  });
  hear('pw:name', (w, m) => { const user = str(m.user, 400).trim(); if (user) bag(w.t).name = { user, site: C.siteOf(w.origin), at: C.now() }; });
  hear('pw:submit', sent);
  // The same once more: an impatient second press while the site is still thinking.
  hear('pw:again', (w) => { const l = bag(w.t).left; if (l && l.wc === w.wc) { l.at = C.now(); if (l.state === 'no' && !l.moved) l.state = 'wait'; } });
  hear('pw:unmade', (w) => { const x = bag(w.t).made; if (x && x.origin === w.origin && !x.sent) x.free = true; });
  // The page cut the strong password down to what it allows: that is the password now.
  hear('pw:cut', (w, m) => { const x = bag(w.t).made; if (x && x.origin === w.origin && m.length > 0 && m.length < x.pass.length) { x.pass = x.pass.slice(0, m.length); tried(() => V.edit(x.id, { pass: x.pass })); } });
  hear('pw:filled', (w, m) => { const u = bag(w.t).used; if (u && m.pass && u.origin === w.origin && !w.t.private) { V.touch(u.id); face(w.t, w.origin); } }); // private tabs leave no date behind

  powerMonitor.on('lock-screen', lock);
  powerMonitor.on('suspend', lock);
  app.on('will-quit', () => { if (clip && clip.seq && hello.clipboardSeq() === clip.seq) clipboard.clear(); });
}

function settle() {
  if (!at || !at.left || (C.overlay && C.overlay.webContents.isFocused())) return;
  if (mute.key === at.key && !at.away) mute = { key: '', until: 0 }; // another tab or window is not another field
  drop();
}

Object.assign(C, {
  setupPasswords, pwKey: keyInfo, pwSaveCard: saveCard, pwDismiss: () => dismiss(), pwFold: () => { const x = asking(C.activeTab()); if (x) { x.state = 'folded'; C.focusPage(); C.broadcast(); } },
  // A sign-in tab that closed itself leaves its question to the tab the person comes back to.
  pwInherit(t) { const l = t.pw && t.pw.left, to = C.activeTab(); if (l && to && !to.private && !bag(to).left) { if (l.state === 'ask') l.state = 'wait'; bag(to).left = l; later(to); } },
  pwSettle: () => setTimeout(settle, 180), pwSeen: () => { shown = C.now(); }, pwFromCard: fromCard, pwMenu: menuItems, pwPage: PAGE, pwStrength: strength
});
