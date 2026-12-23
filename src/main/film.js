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
const tldts = require('tldts');
const guard = require('./guard');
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
const NAMES = { 9: 'Tab', 27: 'Escape', 37: 'ArrowLeft', 39: 'ArrowRight', 33: 'PageUp', 34: 'PageDown', 36: 'Home', 46: 'Delete', 96: '0', 107: '+', 109: '-', 115: 'F4', 117: 'F6', 122: 'F11', 187: '=', 188: ',', 189: '-' };

const under = (h, list) => list.find((x) => h === x || h.endsWith('.' + x)) || '';
const place = (url) => (/^https:/i.test(url || '') ? C.hostOf(url) : '');
// On free hosting (github.io, blogspot.com) every name is somebody else's: only that one is added.
const key = (h) => under(h, SITES) || tldts.getDomain(h, { allowPrivateDomains: true }) || h;

let help = null;     // the running program: { child, tell(), ready }
let state = '';      // '' = fine, 'missing' = no engine of Edge on this computer
let seq = 0;
let rest = null;
let away = 0;        // the film that had the keyboard when the person left for another program
let box = null;      // the card on screen: { key, x, y, w, h, r }

const doubted = new Set(); // no trusted certificate, and the person wants to go there: Solby's own engine asks and marks it (until Solby closes)
const CERT = { CertificateCommonNameIsIncorrect: -200, CertificateExpired: -201, CertificateRevoked: -206, CertificateIsInvalid: -202 };

const TEST = !app.isPackaged && process.env.SOLBY_FILM_HELPER; // a stand-in for the checks (scripts/fake-cinema.js)
const exe = () => TEST || path.join(app.isPackaged ? process.resourcesPath : path.join(C.SRC, '..', 'out'), 'cinema', 'solby-cinema.exe');
let have = null;
const able = () => { if (have === null) { try { have = (process.platform === 'win32' || !!TEST) && fs.existsSync(exe()); } catch (e) { have = false; } } return have; };
const folder = () => path.join(app.getPath('userData'), 'Cinema');
const later = () => folder() + '.delete'; // the sign-ins were to go, but Windows still held the files

// The dark page under a film carries the film's address, so Back, Forward and waking up lead to the film again (tabs.js arrived).
const SHEET = 'solby://film/#';
const sheetOf = (url) => SHEET + encodeURIComponent(url);
function behind(at) { if (!String(at || '').startsWith(SHEET)) return ''; try { const u = decodeURIComponent(at.slice(SHEET.length)); return place(u) ? u : ''; } catch (e) { return ''; } }

// Should this address be shown by the engine of Edge?
function wants(url, t) {
  const h = place(url);
  const D = C.settings.data;
  if (!h || !able() || doubted.has(h)) return false;
  if (h === 'accounts.spotify.com') { // signing in for the player happens where the player is; "sign in with Spotify" on another site stays with that site
    const u = new URL(url);
    if (!/^\/([\w-]+\/)?login\/?$/i.test(u.pathname)) return false;
    const to = u.searchParams.get('continue') || (u.search ? '' : 'https://open.spotify.com/');
    return place(to) === 'open.spotify.com' && wants(to, t);
  }
  if (t && t.private) { if (under(h, S.priv.filmOff)) return false; if (under(h, S.priv.filmOn)) return true; }
  return !!(D.film && !under(h, D.filmOff) && (under(h, SITES) || under(h, D.filmOn)));
}

// ---------- the program ----------
function helper() {
  clearTimeout(rest);
  if (help) return help;
  if (fs.existsSync(later())) { try { fs.rmSync(folder(), { recursive: true, force: true }); fs.unlinkSync(later()); } catch (e) { /* still in use; the next start tries again */ } }
  // Settings of the engine left in the environment by some other program would win over ours: another folder, an open debugging port.
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CORE)?WEBVIEW2_/i.test(k)));
  const child = TEST ? spawn(process.env.SOLBY_FILM_NODE || 'node', [TEST], { stdio: ['pipe', 'pipe', 'ignore'], env }) : spawn(exe(), [], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true, cwd: path.dirname(exe()), env });
  const me = { child, tell: (m) => { try { child.stdin.write(JSON.stringify(m) + '\n'); } catch (e) { /* it has just ended */ } } };
  help = me;
  child.stdin.on('error', () => {});
  child.on('error', () => gone(me));
  child.on('exit', () => gone(me));
  readline.createInterface({ input: child.stdout }).on('line', (l) => { let m; try { m = JSON.parse(l); } catch (e) { return; } if (help === me) hear(m); });
  me.tell({ c: 'start', data: folder(), lang: C.lang, keys: KEYS, stay: stay(), risky: guard.RISKY, downloads: C.downloadDir() });
  return me;
}
const stay = () => SITES.concat(STAY, C.settings.data.filmOn, S.priv.filmOn);
const rules = () => { if (help) help.tell({ c: 'stay', stay: stay() }); };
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
  t.want = null;
  t.audible = false;
  if (t.view) t.failedHttps = t.view.webContents.getURL(); // the page under the film leaves the history, like any address that failed
  if (t.id === S.active) C.fail(t, 'crashed', '', url); else { t.url = url; C.destroyView(t); t.parked = true; C.broadcast(); } // it opens again when it is looked at
  if (help && !mine().length) stop(); // an engine that fell over is not used again: the next film starts a new program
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
  if (t.film) {
    t.film.url = url;
    t.loading = !state;
    // The bar shows it without a lock until it is there; with no page in the window yet there is nothing to mix it up with.
    if (state || !t.film.came) t.url = url; else t.want = url;
    if (state) C.refreshPages(); else tell(t, 'go', { url });
    C.broadcast();
    return;
  }
  const wc = t.view.webContents;
  // First the page under it: the one before may ask to stay (unsaved text). The film starts when that page has arrived.
  if (!behind(wc.getURL())) {
    const now = wc.getURL();
    if (t.url === url) t.failedHttps = now; // the same address, another engine: one place in the history
    if (now && !C.isInternal(now) && now !== 'about:blank') t.want = url; else t.url = url;
    wc.loadURL(sheetOf(url)).catch(() => {});
    C.broadcast();
    return;
  }
  if (C.hostOf(t.url) !== C.hostOf(url)) { t.title = C.hostOf(url); t.favicon = null; t.iconKept = false; } // not the name and the icon of the page before
  t.film = { id: ++seq, url, back: false, fwd: false, sent: '', came: false };
  t.url = url;
  t.nav = null;
  t.loading = !state;
  t.cameAt = C.now();
  t.ads = 0; t.trk = 0; t.popups = null; t.odd = false; t.badCert = false; t.media = {}; t.dirty = false; t.capture = false;
  if (!t.title || C.isInternal(t.title)) t.title = C.hostOf(url);
  t.view.setBackgroundColor('#0B0A12');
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
  C.applyVolume(t); // its own volume and zoom, not those of the page before
  const z = (!t.private && C.settings.data.zooms[C.hostOf(t.film.url)]) || 0;
  t.zoom = Math.round(100 * Math.pow(1.2, z));
  if (z) tell(t, 'zoom', { by: Math.pow(1.2, z) });
}
const owner = () => { const b = C.win.getNativeWindowHandle(); return b.length >= 8 ? Number(b.readBigUInt64LE(0)) : b.readUInt32LE(0); };

// Another page, sleep, closing: the film's window goes, the tab is an ordinary one again.
function leave(t) {
  if (!t.film) return;
  tell(t, 'close');
  if (S.filmFocus === t.film.id) S.filmFocus = 0;
  t.film = null;
  t.want = null;
  t.audible = false;
  idle();
}

// The person decides for a site: with the engine of Edge or as an ordinary page.
function choose(t, yes) {
  const D = C.settings.data;
  const h = place(t.url);
  if (!h) return;
  const k = key(h);
  const P = t.private ? S.priv : D; // nothing a private tab decides is written down
  const drop = (list) => list.filter((x) => x !== k && !under(h, [x]));
  P.filmOn = drop(P.filmOn);
  P.filmOff = drop(P.filmOff);
  if (yes && !t.private) D.film = true;
  if (wants(t.url, t) !== yes) (yes ? P.filmOn : P.filmOff).push(k);
  if (!t.private) C.settings.save();
  rules();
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
  return { esc: S.fullscreen, x: b.x, y: b.y, w: b.width, h: b.height, radius: S.fullscreen ? 0 : 11, show: true, holes }; // one less than the page below: a window's corner has no soft edge, and its dark ground would show as dots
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
// A film that has taken the whole screen would hide it, so it goes back into its tab.
function release() {
  if (!S.filmFocus || !C.alive(C.win)) return;
  const t = mine().find((x) => x.film.id === S.filmFocus);
  if (t && t.film.full) tell(t, 'unfull');
  C.win.focus();
}

// Solby's window is in front again. how: 1 = Alt+Tab or the taskbar, 2 = a click into it, and that click decides where the keyboard goes (WM_ACTIVATE).
function back(how) {
  if (!how) return;
  const id = away;
  away = 0;
  if (how === 1 && id) setTimeout(() => { const t = C.activeTab(); if (t && t.film && t.film.id === id && !S.pop && focused()) tell(t, 'focus'); }, 150); // by then a window that was minimised has its film back
}

function pressed(t, m) {
  const k = NAMES[m.vk] || String.fromCharCode(m.vk >= 97 && m.vk <= 105 ? m.vk - 48 : m.vk).toLowerCase();
  const code = /^[a-z]$/.test(k) ? 'Key' + k.toUpperCase() : /^\d$/.test(k) ? 'Digit' + k : k;
  const was = S.active;
  if (t.film.full && k === 'F11') { tell(t, 'unfull'); return; }
  C.handleKey({ type: 'keyDown', key: k, code, control: !!m.c, shift: !!m.s, alt: !!m.a, meta: false }, 'page');
  if (S.active === was || !C.alive(C.win)) return;
  release();
  C.win.focus(); // the new tab gets the keyboard, not the film it left; after Ctrl+W no film is left to ask
  const n = C.activeTab();
  if (n && n.film) C.focusPage(); else if (n && n.url !== C.HOME && C.wcOf(n)) C.wcOf(n).focus();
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
  if (m.e === 'failed' && state === 'missing') return; // the page under the film says what to do
  if (m.e === 'trouble') { console.error('[film]', m.text); return; }
  const t = mine().find((x) => x.film.id === m.id);
  const act = t && Object.prototype.hasOwnProperty.call(TOLD, m.e) && TOLD[m.e];
  if (act && act(t, t.film, m) !== false) C.broadcast();
}

// One entry for everything the program can say about a page; false = nothing changed on screen.
const TOLD = {
  opened(t) { if (t.id === S.active && !S.pop) C.focusPage(); return false; },
  url(t, f, m) {
    const u = String(m.url || '');
    const web = /^https?:/i.test(u);
    if (!web && !f.came) return false; // the window is only being made
    f.came = true;
    t.want = null;
    // An empty page has no address of its own, and another window may have written it: never leave the last site's name over it.
    if (!web) { clearTimeout(t.stay); t.url = 'about:blank'; t.title = t.url; t.favicon = null; t.iconKept = true; return true; }
    if (u === t.url) return true;
    if (C.hostOf(u) !== C.hostOf(t.url)) { t.iconKept = false; t.favicon = null; }
    const v = C.verdict(u, t);
    if (v) { C.block(t, u, v); return true; } // scripts, redirects and adverts lead here past the checks of an ordinary tab
    t.odd = !!guard.check(u, []);
    f.url = t.url = u;
    t.cameAt = C.now();
    remember(t);
    return true;
  },
  title(t, f, m) {
    if (!m.text || m.text === t.title || t.url === 'about:blank') return false;
    t.title = String(m.text).slice(0, 500);
    if (!t.private && C.now() - (t.cameAt || 0) < 15000) C.hist.title(t.url, t.title); // later ones are the song that plays, not the page
    return true;
  },
  icon(t, f, m) {
    if (t.url === 'about:blank') return false;
    t.favicon = C.liveIcon(String(m.url || ''));
    if (t.favicon && !t.private && !t.iconKept) { t.iconKept = true; C.hist.favicon(t.url, C.smallIcon(t.favicon)); C.favs.icon(t.url, t.favicon); }
    return true;
  },
  history(t, f, m) { f.back = !!m.back; f.fwd = !!m.forward; C.nav(t); return true; },
  loading(t, f, m) {
    t.loading = !!m.on;
    if (m.on) return true;
    if (CERT[m.error]) { C.fail(t, CERT[m.error], '', m.url || f.url); return true; } // Solby's own page says what is wrong
    if (t.want) { t.want = null; f.url = t.url; } // cancelled: the old page is still there
    if (m.ok && !f.met) { f.met = true; t.cameAt = C.now(); remember(t, true); greet(t); }
    return true;
  },
  sound(t, f, m) { t.audible = !!m.on; t.seen = C.now(); return true; },
  // Say who took the screen, so a page can't pass itself off as Solby or Windows.
  full(t, f, m) { f.full = !!m.on; if (f.full && t.id === S.active) C.toast(C.t('{host} is full screen. Esc to exit', { host: C.hostOf(t.url) }), 'i-full'); return true; },
  zoom(t, f, m) { t.zoom = Math.round(m.by * 100); return true; },
  focus(t, f, m) {
    if (!m.on) {
      if (S.filmFocus !== f.id) return false;
      S.filmFocus = 0;
      setTimeout(() => { if (t.film === f && C.alive(C.win) && !focused()) away = f.id; }, 150);
      return true;
    }
    S.filmFocus = f.id;
    away = 0;
    t.seen = C.now();
    if (C.alive(C.win)) C.win.webContents.send('page-focus');
    if (S.pop) C.closePop();
    if (S.split && t.id !== S.active && C.splitPair() && C.splitPair().includes(t)) C.activate(t);
    return true;
  },
  key(t, f, m) { pressed(t, m); return false; },
  new(t, f, m) { if (/^https?:/i.test(m.url || '')) C.addTab({ url: m.url }, { after: t }); return false; },
  file(t, f, m) { if (/^https?:/i.test(m.url || '')) (t.private ? C.privateSession() : C.ses).downloadURL(m.url); return false; },
  // A sign-in window went somewhere: the same check as for a page.
  window(t, f, m) {
    const v = C.verdict(m.url, t);
    if (!v) return false;
    tell(t, 'shut', { n: m.n });
    C.toast(v.brand ? C.t('Solby stopped a page that pretends to be {brand}: {host}', { brand: v.brand, host: v.host }) : C.t('Solby stopped a dangerous page: {host}', { host: v.host }), 'i-alert');
    return false;
  },
  closed(t) { t.film = null; C.closeTab(t.id, true); idle(); return false; },
  gone(t) { tell(t, 'close'); broke(t); return false; },
  failed(t, f, m) { console.error('[film]', m.text); tell(t, 'close'); broke(t); return false; }
};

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
  let ok = false;
  for (let i = 0; i < 20 && !ok; i++) { try { await fs.promises.rm(folder(), { recursive: true, force: true }); ok = true; } catch (e) { await new Promise((r) => setTimeout(r, 250)); } }
  if (!ok) { try { fs.writeFileSync(later(), ''); } catch (e) { /* said below anyway */ } }
  for (const t of had) if (S.tabs.includes(t) && t.film) begin(t);
  return ok || !fs.existsSync(later()); // begin() may have managed it
}

// History and saved copies: the engine keeps its own.
function clear(w, since) {
  if ((!w.history && !w.cache) || !able() || !fs.existsSync(folder())) return;
  helper().tell({ c: 'clear', history: !!w.history, cache: !!w.cache, since });
  idle();
}

const info = (t) => ({ state, host: C.hostOf(t.url).replace(/^www\./, '') });
function act(t, what) {
  if (!t || !t.film) return;
  if (what === 'engine') C.addTab({ url: 'https://developer.microsoft.com/microsoft-edge/webview2/consumer/' }, { after: t });
  else if (what === 'plain') choose(t, false);
  else if (what === 'again') { state = ''; stop().then(() => { mine().forEach((x) => { x.loading = true; begin(x); }); C.refreshPages(); C.broadcast(); }); }
}

// What Solby can do with an ordinary page and not with this one.
function cannot(t) {
  if (!t || !t.film) return false;
  C.toast(C.t('This page belongs to the engine of Edge: Solby can’t do that here'), 'i-info');
  return true;
}

app.on('will-quit', () => { const h = help; help = null; if (h) { h.child.stdin.end(); } });

C.film = { able, wants, behind, sheetOf, rules, doubt: (h) => doubted.add(h), open, leave, choose, sync, card, tell, focused, release, back, stop, wipe, clear, info, act, cannot };
