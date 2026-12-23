'use strict';
// Protected films and music. Chromium as Solby gets it has no key for them, so Netflix, Spotify and the like are shown by the
// engine of Edge that Windows brings along and keeps up to date. A small program (cinema/) puts that page in a window without
// a frame right over the page area; the tab, the address bar and everything else stay Solby's. Under it the tab holds
// solby://film/, which is seen only when there is something to say. The film's page never touches Solby's own session.
const { app } = require('electron');
const { spawn } = require('child_process');
const readline = require('readline');
const path = require('path');
const fs = require('fs');
const C = require('./ctx');
const { S } = C;

// These open this way by themselves; any other site can be added by hand (the card behind the lock).
const SITES = ['netflix.com', 'open.spotify.com', 'disneyplus.com', 'primevideo.com', 'hbomax.com', 'max.com', 'tv.apple.com', 'music.apple.com', 'listen.tidal.com', 'skyshowtime.com', 'viaplay.com',
  'go3.tv', 'go3.ee', 'go3.lv', 'go3.lt', 'paramountplus.com', 'hulu.com', 'peacocktv.com', 'crunchyroll.com', 'dazn.com', 'mubi.com', 'megogo.net', 'sweet.tv'];
// Where signing in and paying lead: these stay with the film. A link to any other site opens as a tab of Solby.
const STAY = ['spotify.com', 'apple.com', 'tidal.com', 'accounts.google.com', 'accounts.youtube.com', 'facebook.com', 'login.live.com', 'login.microsoftonline.com', 'appleid.apple.com', 'paypal.com', 'sso.crunchyroll.com',
  'amazon.com', 'amazon.co.uk', 'amazon.de', 'amazon.fr', 'amazon.it', 'amazon.es', 'amazon.nl', 'amazon.pl', 'amazon.se'];
// Solby's shortcuts, as "modifiers:key code of Windows". Everything else, copying and finding included, belongs to the page.
const vk = (s) => [...s].map((x) => x.charCodeAt(0));
const KEYS = [].concat(
  vk('TNWLKEDHJM123456789').map((k) => 'c:' + k), ['c:188', 'c:115', 'c:9', 'c:33', 'c:34', 'c:187', 'c:189', 'c:107', 'c:109', 'c:48', 'c:96'], [97, 98, 99, 100, 101, 102, 103, 104, 105].map((k) => 'c:' + k),
  vk('TNPMOBEY').map((k) => 'cs:' + k), ['cs:9', 'cs:33', 'cs:34', 'cs:46', 'cs:187'], ['a:68', 'a:36', 'a:49', 'a:50', 'a:51', 'a:52'], [':117', ':122', 's:27']);
const NAMES = { 9: 'Tab', 27: 'Escape', 33: 'PageUp', 34: 'PageDown', 36: 'Home', 46: 'Delete', 96: '0', 107: '+', 109: '-', 115: 'F4', 117: 'F6', 122: 'F11', 187: '=', 188: ',', 189: '-' };

const under = (h, list) => list.find((x) => h === x || h.endsWith('.' + x)) || '';
const place = (url) => (/^https:/i.test(url || '') ? C.hostOf(url) : '');
const key = (h) => under(h, SITES) || C.siteOf('https://' + h) || h;

let help = null;     // the running program: { child, tell(), ready }
let state = '';      // '' = fine, 'missing' = no engine of Edge on this computer
let seq = 0;
let rest = null;
let box = null;      // the card on screen: { key, x, y, w, h, r }

const TEST = !app.isPackaged && process.env.SOLBY_FILM_HELPER; // a stand-in for the checks (scripts/fake-cinema.js)
const exe = () => TEST || path.join(app.isPackaged ? process.resourcesPath : path.join(C.SRC, '..', 'out'), 'cinema', 'solby-cinema.exe');
let have = null;
const able = () => { if (have === null) { try { have = (process.platform === 'win32' || !!TEST) && fs.existsSync(exe()); } catch (e) { have = false; } } return have; };
const folder = () => path.join(app.getPath('userData'), 'Cinema');

// Should this address be shown by the engine of Edge?
function wants(url) {
  const h = place(url);
  const D = C.settings.data;
  if (!h || !D.film || !able() || under(h, D.filmOff)) return false;
  return !!(under(h, SITES) || under(h, D.filmOn));
}

// ---------- the program ----------
function helper() {
  clearTimeout(rest);
  if (help) return help;
  const child = TEST ? spawn(process.env.SOLBY_FILM_NODE || 'node', [TEST], { stdio: ['pipe', 'pipe', 'ignore'] }) : spawn(exe(), [], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true, cwd: path.dirname(exe()) });
  const me = { child, tell: (m) => { try { child.stdin.write(JSON.stringify(m) + '\n'); } catch (e) { /* it has just ended */ } } };
  help = me;
  child.stdin.on('error', () => {});
  child.on('error', () => gone(me));
  child.on('exit', () => gone(me));
  readline.createInterface({ input: child.stdout }).on('line', (l) => { let m; try { m = JSON.parse(l); } catch (e) { return; } if (help === me) hear(m); });
  me.tell({ c: 'start', data: folder(), lang: C.lang, keys: KEYS, stay: stay() });
  return me;
}
const stay = () => SITES.concat(STAY, C.settings.data.filmOn);
const mine = () => S.tabs.filter((t) => t.film);
const tell = (t, c, more) => { if (help && t.film) help.tell(Object.assign({ c, id: t.film.id }, more)); };

// It ended by itself: the tabs say so and can be opened again.
function gone(who) {
  if (help !== who) return;
  help = null;
  S.filmFocus = 0;
  if (S.ending) return;
  mine().forEach((t) => broke(t));
}
function broke(t) {
  const url = t.film.url;
  t.film = null;
  t.audible = false;
  if (t.id === S.active) C.fail(t, 'crashed', '', url); else { t.url = url; C.destroyView(t); t.parked = true; C.broadcast(); } // it opens again when it is looked at
}

// Without a film for a minute the program goes: it gives its memory back, and the next one starts with the newest engine.
function idle() {
  clearTimeout(rest);
  if (help && !mine().length) rest = setTimeout(() => { if (help && !mine().length) stop(); }, 60000);
}
function stop() {
  clearTimeout(rest);
  const h = help;
  help = null;
  S.filmFocus = 0;
  if (!h) return Promise.resolve();
  return new Promise((done) => {
    h.child.once('exit', done);
    h.child.stdin.end();
    setTimeout(() => { try { h.child.kill(); } catch (e) { /* gone */ } done(); }, 3000);
  });
}

// ---------- a tab ----------
function open(t, url) {
  t.blocked = null;
  t.error = null;
  t.want = null;
  t.parked = false;
  if (t.film) { t.film.url = t.url = url; t.loading = true; tell(t, 'go', { url }); C.broadcast(); return; }
  t.film = { id: ++seq, url, back: false, fwd: false, sent: '' };
  t.url = url;
  t.nav = null;
  t.loading = true;
  t.ads = 0; t.trk = 0; t.popups = null; t.odd = false; t.badCert = false; t.media = {}; t.dirty = false; t.capture = false;
  if (!t.title || C.isInternal(t.title)) t.title = C.hostOf(url);
  t.view.setBackgroundColor('#0B0A12');
  t.view.webContents.loadURL('solby://film/').catch(() => {});
  C.nav(t);
  if (!state) begin(t);
  C.saveTabs();
  C.broadcast();
}

function begin(t) {
  const h = helper();
  const at = where(t);
  t.film.sent = JSON.stringify(at);
  h.tell(Object.assign({ c: 'open', id: t.film.id, owner: owner(), url: t.film.url, private: !!t.private }, at));
  if (C.volOf(t).vol === 0) tell(t, 'mute', { on: true });
}
const owner = () => { const b = C.win.getNativeWindowHandle(); return b.length >= 8 ? Number(b.readBigUInt64LE(0)) : b.readUInt32LE(0); };

// Another page, sleep, closing: the film's window goes, the tab is an ordinary one again.
function leave(t) {
  if (!t.film) return;
  tell(t, 'close');
  if (S.filmFocus === t.film.id) S.filmFocus = 0;
  t.film = null;
  t.audible = false;
  idle();
}

// The person decides for a site: with the engine of Edge or as an ordinary page.
function choose(t, yes) {
  const D = C.settings.data;
  const h = place(t.url);
  if (!h) return;
  const k = key(h);
  const drop = (list) => list.filter((x) => x !== k && x !== h);
  D.filmOn = drop(D.filmOn);
  D.filmOff = drop(D.filmOff);
  if (yes && !under(h, SITES)) D.filmOn.push(k);
  if (!yes && under(h, SITES)) D.filmOff.push(k);
  if (yes) D.film = true;
  C.settings.save();
  if (help) help.tell({ c: 'stay', stay: stay() });
  S.pageKey = '';
  C.go(t, t.url);
}

// ---------- where it lies ----------
function where(t) {
  const on = !!t.view && C.alive(C.win) && C.win.contentView.children.includes(t.view);
  if (!on) return { show: false };
  const b = t.view.getBounds();
  const holes = [];
  if (S.overlayOn && box && box.key === S.layerKey) {
    holes.push({ x: box.x, y: box.y, w: box.w, h: box.h, r: box.r });
    if (box.stem) holes.push({ x: box.x + box.stem - 9, y: box.y - 9, w: 18, h: 10, r: 0 });
  }
  return { x: b.x, y: b.y, w: b.width, h: b.height, radius: S.fullscreen ? 0 : 11, show: true, holes }; // one less than the page below: a window's corner has no soft edge, and its dark ground would show as dots
}
// Called whenever pages or cards move; only what changed is said.
function sync() {
  if (!help) return;
  for (const t of S.tabs) {
    if (!t.film) continue;
    const at = where(t);
    const s = JSON.stringify(at);
    if (s !== t.film.sent) { t.film.sent = s; tell(t, 'rect', at); }
  }
}
function card(r) { box = r; sync(); }

// ---------- the keyboard ----------
const focused = () => C.alive(C.win) && (C.win.isFocused() || !!S.filmFocus);
// Solby's own card or address bar is about to take the keys: its window has to be in front first.
function release() { if (S.filmFocus && C.alive(C.win)) C.win.focus(); }

function pressed(t, m) {
  const k = NAMES[m.vk] || String.fromCharCode(m.vk >= 97 && m.vk <= 105 ? m.vk - 48 : m.vk).toLowerCase();
  const code = /^[a-z]$/.test(k) ? 'Key' + k.toUpperCase() : /^\d$/.test(k) ? 'Digit' + k : k;
  const was = S.active;
  C.handleKey({ type: 'keyDown', key: k, code, control: !!m.c, shift: !!m.s, alt: !!m.a, meta: false }, 'page');
  if (S.active !== was) release(); // the new tab gets the keyboard, not the film it left
}

// ---------- what the film's page tells ----------
function hear(m) {
  if (m.e === 'value') { if (C.film.value) C.film.value(m); return; } // only in the checks
  if (m.e === 'hello') {
    if (m.engine) return;
    state = 'missing';
    mine().forEach((t) => { t.loading = false; });
    C.refreshPages();
    C.broadcast();
    return;
  }
  const t = mine().find((x) => x.film.id === m.id);
  if (!t) return;
  const f = t.film;
  if (m.e === 'opened') { if (t.id === S.active && !S.pop) C.focusPage(); return; }
  if (m.e === 'url') {
    if (!/^https?:/i.test(m.url || '') || m.url === t.url) return;
    if (C.hostOf(m.url) !== C.hostOf(t.url)) t.iconKept = false;
    f.url = t.url = m.url;
    remember(t);
  } else if (m.e === 'title') {
    if (!m.text || m.text === t.title) return;
    t.title = String(m.text).slice(0, 500);
    if (!t.private) C.hist.title(t.url, t.title);
  } else if (m.e === 'icon') {
    t.favicon = C.liveIcon(String(m.url || ''));
    if (t.favicon && !t.private && !t.iconKept) { t.iconKept = true; C.hist.favicon(t.url, C.smallIcon(t.favicon)); C.favs.icon(t.url, t.favicon); }
  } else if (m.e === 'history') { f.back = !!m.back; f.fwd = !!m.forward; C.nav(t); } else if (m.e === 'loading') {
    t.loading = !!m.on;
    if (!m.on && m.ok) { if (!f.met) { f.met = true; remember(t, true); greet(t); } }
  } else if (m.e === 'sound') { t.audible = !!m.on; t.seen = C.now(); } else if (m.e === 'full') f.full = !!m.on;
  else if (m.e === 'zoom') { t.zoom = Math.round(m.by * 100); } else if (m.e === 'focus') {
    if (m.on) { S.filmFocus = f.id; t.seen = C.now(); if (C.alive(C.win)) C.win.webContents.send('page-focus'); if (S.pop) C.closePop(); if (S.split && t.id !== S.active && C.splitPair() && C.splitPair().includes(t)) C.activate(t); } else if (S.filmFocus === f.id) S.filmFocus = 0;
  } else if (m.e === 'key') { pressed(t, m); return; } else if (m.e === 'new') { if (/^https?:/i.test(m.url || '')) C.addTab({ url: m.url }, { after: t }); return; } else if (m.e === 'closed') { t.film = null; C.closeTab(t.id, true); return; } else if (m.e === 'gone' || m.e === 'failed') {
    if (m.e === 'failed') console.error('[film]', m.text);
    tell(t, 'close');
    broke(t);
    return;
  } else return;
  C.broadcast();
}

// Into the history like any other page: at once when it opens, later addresses only if they stay for a while.
function remember(t, now) {
  clearTimeout(t.stay);
  C.saveTabs();
  if (t.private) return;
  const url = t.url;
  const put = (again) => { if (S.tabs.includes(t) && t.url === url) C.hist.visit(url, t.title, t.pinned ? '' : t.space, again); };
  if (now) put(false); else t.stay = setTimeout(() => put(true), 3000);
}

// Said once: why there is a sign-in page although the person is signed in everywhere else.
function greet(t) {
  if (C.settings.data.filmTold || t.id !== S.active) return;
  C.settings.data.filmTold = true;
  C.settings.save();
  C.toast(C.t('{host} is shown by the engine of Edge, which can play protected video. Sign in here once', { host: C.hostOf(t.url).replace(/^www\./, '') }), 'i-film', { label: C.t('More'), run: () => C.openPage('settings', 'search') });
}

// "Cookies and site data" means these sites too. The program has to end first: its engine holds the files.
async function wipe() {
  const had = mine();
  await stop();
  for (let i = 0; i < 20; i++) { try { await fs.promises.rm(folder(), { recursive: true, force: true }); break; } catch (e) { await new Promise((r) => setTimeout(r, 250)); } }
  for (const t of had) if (S.tabs.includes(t) && t.film) begin(t);
}

const info = (t) => ({ state, host: C.hostOf(t.url).replace(/^www\./, '') });
function act(t, what) {
  if (!t || !t.film) return;
  if (what === 'engine') C.addTab({ url: 'https://developer.microsoft.com/microsoft-edge/webview2/consumer/' }, { after: t });
  else if (what === 'plain') choose(t, false);
  else if (what === 'again') { state = ''; stop().then(() => { if (S.tabs.includes(t) && t.film) { t.loading = true; begin(t); C.refreshPages(); C.broadcast(); } }); }
}

// What Solby can do with an ordinary page and not with this one.
function cannot(t) {
  if (!t || !t.film) return false;
  C.toast(C.t('This page belongs to the engine of Edge: Solby can’t do that here'), 'i-info');
  return true;
}

app.on('will-quit', () => { const h = help; help = null; if (h) { h.child.stdin.end(); } });

C.film = { able, wants, open, leave, choose, sync, card, tell, focused, release, stop, wipe, info, act, cannot };
