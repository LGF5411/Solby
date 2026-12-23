'use strict';
// Tabs: open, close, move, pin, spaces, two pages side by side, sleep, and what each page may do to its tab.
const { WebContentsView, BrowserWindow, app, screen } = require('electron');
const os = require('os');
const C = require('./ctx');
const guard = require('./guard');
const signin = require('./signin');
const { SPACES } = require('./settings');
const { S } = C;

const inSpace = (t) => t.pinned || t.space === C.settings.data.space;
const shown = () => S.tabs.filter(inSpace);

const PAGE_TITLES = { today: 'New tab', settings: 'Settings', history: 'History', favourites: 'Favourites', passwords: 'Passwords' };
const pageTitle = (u) => C.t(PAGE_TITLES[C.hostOf(u)] || 'New tab');

// ---------- saved session ----------
function save() {
  if (!S.ready) return;
  const list = S.tabs.filter((t) => !t.private);
  C.saved.data.tabs = list.map((t) => ({
    url: t.url, title: t.title, favicon: C.smallIcon(t.favicon), pinned: t.pinned, space: t.space, opened: t.opened, seen: t.seen
  }));
  C.saved.data.active = Math.max(0, list.findIndex((t) => t.id === S.active));
  const by = {};
  SPACES.forEach((id) => { const i = list.findIndex((t) => t.id === S.lastBy[id]); if (i >= 0) by[id] = i; });
  C.saved.data.lastBy = by;
  C.saved.save();
}

const saveSoon = C.debounce(save, 5000);

function restoreSession() {
  const D = C.settings.data;
  const list = (C.saved.data.tabs || []).filter((x) => x && typeof x.url === 'string');
  if (!list.length) {
    addTab({ url: C.LOBBY_URL, title: 'Lobby', pinned: true }, { activate: false });
    addTab({ url: C.HOME });
    return;
  }
  const keep = D.startup === 'newtab' ? list.filter((x) => x.pinned) : list;
  const made = keep.map((x) => addTab({ url: x.url, title: x.title, favicon: x.favicon, pinned: x.pinned, space: SPACES.includes(x.space) ? x.space : 'home', opened: x.opened, seen: x.seen }, { activate: false }));
  made.forEach((t) => { t.parked = true; });
  if (D.startup === 'newtab') {
    // Yesterday's pages are not lost: they wait where rested tabs wait.
    const items = list.filter((x) => !x.pinned && /^https?:/i.test(x.url)).map((x, i) => ({ id: 'y' + i + '-' + C.now(), title: x.title, url: x.url, favicon: x.favicon, space: x.space, at: C.now() }));
    C.saved.data.yesterday = items.concat(C.saved.data.yesterday).slice(0, 300);
    addTab({ url: C.HOME });
    return;
  }
  for (const [id, i] of Object.entries(C.saved.data.lastBy || {})) if (made[i]) S.lastBy[id] = made[i].id;
  const pick = made[Math.min(C.saved.data.active || 0, made.length - 1)];
  if (pick && inSpace(pick)) select(pick.id);
  else { const own = shown(); if (own.length) select(own[own.length - 1].id); else addTab({ url: C.HOME }); }
}

// ---------- open ----------
function addTab(o, opt = {}) {
  const from = opt.after || null;
  const t = {
    id: S.next++, url: o.url || C.HOME, title: o.title || '', favicon: o.favicon || null, pinned: !!o.pinned && !o.private,
    private: !!(o.private || (from && from.private && o.private !== false)), space: o.space || (from && !from.pinned ? from.space : C.settings.data.space),
    opened: o.opened || C.now(), seen: o.seen || C.now(), view: null, loading: false, audible: false, ads: 0, trk: 0, media: {}
  };
  if (o.nav) t.nav = o.nav;
  if (o.typed) t.typedFirst = true;
  if (!t.title) t.title = C.isInternal(t.url) ? '' : C.hostOf(t.url) || (opt.want && C.hostOf(opt.want)) || t.url;
  let idx = S.tabs.length;
  if (t.pinned) idx = S.tabs.filter((x) => x.pinned).length;
  else if (Number.isInteger(opt.index)) idx = Math.max(S.tabs.filter((x) => x.pinned).length, Math.min(opt.index, S.tabs.length));
  else if (from) {
    const i = S.tabs.indexOf(from);
    if (i >= 0) {
      let j = Math.max(i + 1, S.tabs.filter((x) => x.pinned).length);
      while (j < S.tabs.length && S.tabs[j].opener === from.id) j++;
      idx = j;
      t.opener = from.id;
    }
  }
  S.tabs.splice(idx, 0, t);
  if (opt.given) { newView(t, opt.given); t.given = true; t.want = opt.want && opt.want !== 'about:blank' ? opt.want : null; }
  if (opt.activate !== false) {
    if (from) t.back = from.id; // closing it right away returns here
    select(t.id);
  } else if (from) ensure(t); // opened in the background by a click: load it now
  save();
  C.broadcast();
  return t;
}

// Before a page paints: its own colour for Solby's pages, white for sites (a page without a background expects white).
const paper = (t) => (C.film.wants(t.url, t) ? '#0B0A12' : C.isInternal(t.url) && C.sky(C.now()).phase === 'night' ? '#18142E' : '#FFFFFF');

// given: a page that another page opened (window.open, target=_blank); it keeps its opener and its posted form.
function newView(t, given) {
  const ses = t.private ? C.privateSession() : C.ses;
  const view = given ? new WebContentsView({ webContents: given.webContents, webPreferences: given.webPreferences }) : new WebContentsView({ webPreferences: { session: ses, focusOnNavigation: false, sandbox: true, contextIsolation: true, nodeIntegration: false, nodeIntegrationInSubFrames: true, spellcheck: true, plugins: true, safeDialogs: true, safeDialogsMessage: C.t('Stop this page from showing messages') } });
  view.setBackgroundColor(paper(t));
  t.view = view;
  t.wcId = view.webContents.id;
  C.byWc.set(t.wcId, t);
  wire(t, view.webContents);
  return view;
}

// A tab gets its page only when it is looked at; a slept one comes back with its history and scroll place.
function ensure(t) {
  if (C.wcOf(t)) return t.view;
  if (t.view) destroyView(t);
  const nav = t.nav;
  t.nav = null;
  t.parked = false;
  newView(t);
  const film = C.film.wants(t.url, t);
  const last = nav && nav.entries && nav.entries[nav.index];
  if (last && !!C.film.behind(last.url) === film && !t.blocked && !t.error && !C.verdict(t.url, t)) {
    C.applySignin(t.view.webContents, t.url);
    // A film wakes up where it was, not at its first address.
    const entries = film ? nav.entries.map((x) => (x === last ? { url: C.film.sheetOf(t.url), title: '' } : x)) : nav.entries;
    t.view.webContents.navigationHistory.restore({ entries, index: nav.index }).catch(() => {});
  } else { const first = t.typedFirst; t.typedFirst = false; go(t, t.url, first); }
  return t.view;
}

// typed: written by hand without http:// or https://, so http may answer if https doesn't.
function go(t, url, typed) {
  if (!url) return;
  t.typed = typed ? { url, at: C.now() } : null;
  if (!C.wcOf(t)) { t.url = url; t.nav = null; t.typedFirst = !!typed; ensure(t); return; }
  const v = C.verdict(url, t);
  if (v) { block(t, url, v); return; }
  if (C.film.wants(url, t)) { C.film.open(t, url); return; }
  if (t.film && !C.film.wants(t.url, t)) t.failedHttps = t.view.webContents.getURL(); // no film any more: nothing to come back to
  C.film.leave(t);
  t.blocked = null;
  t.error = null;
  const now = t.view.webContents.getURL();
  if (now && !C.isInternal(now) && now !== 'about:blank') t.want = url; else t.url = url;
  t.parked = false;
  C.applySignin(t.view.webContents, url);
  t.view.webContents.loadURL(url).catch(() => {});
  C.broadcast();
}

function block(t, url, v) {
  C.film.leave(t);
  t.blocked = v;
  t.url = url;
  t.title = C.t('Stopped') + ': ' + v.host;
  t.favicon = null;
  if (t.view) t.view.webContents.loadURL('solby://blocked/').catch(() => {});
  if (t.id === S.active && S.pop) C.closePop();
  save();
  C.broadcast();
}

function fail(t, code, desc, url) {
  C.film.leave(t);
  t.want = null;
  t.error = { code, desc, url };
  t.url = url;
  t.loading = false;
  const wc = C.wcOf(t);
  if (wc) wc.loadURL('solby://error/').catch(() => {});
  C.broadcast();
}

// ---------- what a page may do ----------
// Did the person click or press something in this page just now? (Mouse and keys below, page:touch for frames inside the page.)
const touched = (t) => !!t && C.now() - (t.touch || 0) < 5000;

// Addresses a page may open by itself. Never Solby's pages, never files (a web link to file:// also leaks the Windows login).
function mayOpen(wc, url) {
  if (/^(https?|blob):/i.test(url) || /^about:blank/i.test(url) || !url) return true;
  return /^file:/i.test(url) && /^file:/i.test(wc.getURL());
}

function askLeave(wc) {
  const { dialog } = require('electron');
  return dialog.showMessageBoxSync(BrowserWindow.fromWebContents(wc) || C.win, {
    type: 'question', buttons: [C.t('Leave'), C.t('Stay')], defaultId: 1, cancelId: 1, noLink: true, title: 'Solby',
    message: C.t('Leave this page?'), detail: C.t('Changes you made may not be saved.')
  }) === 0;
}

// ---------- what a page tells its tab ----------
function wire(t, wc) {
  const id = wc.id;
  wc.setWindowOpenHandler((d) => {
    if (!mayOpen(wc, d.url)) {
      // steam:, mailto: and the like in a new window: ask in this tab, as for an ordinary link.
      if (touched(t) && /^[a-z][a-z0-9+.-]*:/i.test(d.url) && !/^(file|data|javascript|solby|chrome|devtools|view-source|about|filesystem):/i.test(d.url)) wc.executeJavaScript('location.href=' + JSON.stringify(d.url), true).catch(() => {});
      return { action: 'deny' };
    }
    const free = C.listOf(t, 'popHosts').includes(C.siteOf(t.url));
    if (!touched(t) && !free) {
      // Nobody clicked: the page opens windows by itself. They wait behind a small mark in the address bar.
      if (/^https?:/i.test(d.url)) { t.popups = (t.popups || []).concat(d.url).slice(-20); C.broadcast(); }
      return { action: 'deny' };
    }
    if (!free) t.touch = 0; // one click, one window
    if (d.disposition === 'new-window') return { action: 'allow', outlivesOpener: true, overrideBrowserWindowOptions: popupOptions() };
    const opt = { activate: d.disposition !== 'background-tab', after: t };
    if (C.film.wants(d.url, t)) { addTab({ url: d.url }, opt); return { action: 'deny' }; }
    // The new page belongs to its opener until something really loads, so the tab starts as an empty one.
    return { action: 'allow', outlivesOpener: true, createWindow: (o) => { C.applySignin(o.webContents, d.url); return addTab({ url: 'about:blank' }, Object.assign(opt, { given: o, want: d.url })).view.webContents; } };
  });
  wc.once('destroyed', () => { // the page closed itself (window.close)
    if (S.ending || !t.view || t.wcId !== id) return;
    const v = t.view;
    t.view = null;
    C.byWc.delete(id);
    if (C.alive(C.win) && C.win.contentView.children.includes(v)) C.win.contentView.removeChildView(v);
    if (t.left) { t.parked = true; t.left(true); return; } // Solby is closing: the tab stays in the saved session
    if (S.tabs.includes(t)) closeTab(t.id, true);
    C.pwInherit(t);
  });
  wc.on('before-mouse-event', (_e, m) => { if (m.type === 'mouseDown') { t.touch = C.now(); if (S.pop && S.pop.kind === 'find') S.pop.seen = true; } });
  // The page asks to stay ("unsaved changes"): the person decides.
  wc.on('will-prevent-unload', (e) => {
    if (askLeave(wc)) { e.preventDefault(); return; }
    t.want = null;
    t.closing = false;
    t.failedHttps = '';
    if (t.left) t.left(false);
    C.broadcast();
  });
  wc.on('did-create-window', (pw) => wirePopup(pw, t));
  // A web page may not walk into Solby's own pages or into files on this computer.
  const fence = (e, url) => { if (/^(solby|file):/i.test(url) && !/^(solby|file):/i.test(wc.getURL())) e.preventDefault(); };
  // A link to Netflix and the like: the same tab, another engine (film.js).
  // hop: a page that led on by itself, without a click (short links do), is not a place to come back to.
  const film = (e, hop) => { if (e.isMainFrame !== false && !e.defaultPrevented && C.film.wants(e.url, t)) { e.preventDefault(); setImmediate(() => { if (C.wcOf(t) !== wc) return; if (hop) t.failedHttps = wc.getURL(); go(t, e.url); }); } };
  wc.on('will-navigate', (e) => { fence(e, e.url); film(e, !(t.touch >= t.cameAt)); });
  wc.on('will-redirect', (e) => { if (e.isMainFrame && /^(solby|file):/i.test(e.url)) e.preventDefault(); else film(e); }); // only sites redirect, whatever is on the screen now
  wc.on('focus', () => { if (C.alive(C.win)) C.win.webContents.send('page-focus'); if (S.split && t.id !== S.active && C.splitPair() && C.splitPair().includes(t)) activate(t); });
  wc.on('did-start-loading', () => { if (t.film) return; t.loading = true; C.broadcast(); });
  wc.on('did-stop-loading', () => {
    if (t.film) return;
    // The new address was a file or opened another program: the page under the film is still here, so the film comes back.
    const at = !t.blocked && !t.error && !wc.isLoadingMainFrame() && C.film.behind(wc.getURL());
    if (at && C.film.wants(at, t)) { go(t, at); return; }
    t.loading = false; t.want = null; nav(t); C.broadcast(); });
  C.watchSignin(wc);
  wc.on('did-navigate', (_e, url) => {
    // Only now is the old page gone. (A link that turns into a download or opens an app changes nothing.)
    t.ads = 0; t.trk = 0; t.limited = false; t.dirty = false; t.capture = false; t.media = {}; t.popups = null; t.came = true; t.typedIn = null; t.iconKept = false;
    dropPerms(t.id);
    arrived(t, url, false); if (signin.isRejected(url)) C.signinRefused(wc, url); });
  wc.on('did-navigate-in-page', (_e, url, isMain) => { if (isMain) arrived(t, url, true); });
  wc.on('page-title-updated', (_e, title) => {
    if (t.blocked || C.isInternal(wc.getURL())) return;
    if (t.title === title) return;
    t.title = title;
    if (!t.private && C.now() - (t.cameAt || 0) < 15000) C.hist.title(t.url, title); // later changes are "(1) New message", not the page's name
    saveSoon();
    C.broadcast();
  });
  wc.on('page-favicon-updated', (_e, list) => {
    if (t.blocked || C.isInternal(wc.getURL())) return;
    t.favicon = C.liveIcon((list || [])[0]);
    // The first icon of a page is its face; later ones are counters and animations, not worth writing down.
    if (t.favicon && !t.private && !t.iconKept) { t.iconKept = true; C.hist.favicon(t.url, C.smallIcon(t.favicon)); C.favs.icon(t.url, t.favicon); }
    saveSoon();
    C.broadcast();
  });
  wc.on('audio-state-changed', (e) => { if (t.film) return; t.audible = !!e.audible; t.seen = C.now(); C.broadcast(); });
  wc.on('did-fail-load', (_e, code, desc, url, isMain) => {
    if (!isMain || t.blocked || C.isInternal(url)) return;
    if (t.restarting === url) { t.restarting = ''; return; } // starting again under Google's sign-in name (session.js)
    if (code === -3) return; // stopped or replaced by a newer address; did-stop-loading puts the bar right
    if (C.httpFallback(t, wc, code, url)) return;
    fail(t, code, desc || 'The page did not answer', url);
  });
  wc.on('render-process-gone', (_e, d) => {
    if (d.reason === 'clean-exit') return;
    t.media = {};
    t.audible = false;
    // A sleeping or hidden tab that died is simply asleep; it reloads when it is opened.
    if (t.id !== S.active && !C.isInternal(t.url)) { destroyView(t); t.parked = true; C.broadcast(); return; }
    setTimeout(() => { if (t.view) fail(t, d.reason, '', t.url); }, 50);
  });
  wc.on('enter-html-full-screen', () => { if (t.id === S.active) C.setFullscreen(true, C.hostOf(t.url)); });
  wc.on('leave-html-full-screen', () => { if (t.id === S.active && !S.f11) C.setFullscreen(false); });
  wc.on('context-menu', (_e, p) => C.pageMenu(t, wc, p));
  wc.on('found-in-page', (_e, r) => { if (S.find && S.find.tabId === t.id) { S.find.at = r.activeMatchOrdinal; S.find.of = r.matches; C.broadcast(); } });
  wc.on('before-input-event', (e, i) => { if (i.type === 'keyDown') t.touch = C.now(); if (C.handleKey(i, 'page')) e.preventDefault(); });
  wc.on('zoom-changed', (_e, dir) => C.zoom(dir === 'in' ? 0.5 : -0.5));
}

// Solby's warning pages must not trap the Back button: the failed address before them, and the warning itself
// once a real page follows, leave the tab's history.
function cleanPast(t, url) {
  const wc = C.wcOf(t);
  const h = wc && wc.navigationHistory;
  if (!h) return;
  try {
    const warn = /^solby:\/\/(blocked|error)/;
    for (let i = h.getActiveIndex(); i > 0; i--) {
      const prev = h.getEntryAtIndex(i - 1).url;
      const failed = prev === t.failedHttps || (warn.test(url) && t.error && prev === t.error.url); // https didn't answer and http did: one page, one entry
      if (!failed && !warn.test(prev)) break;
      h.removeEntryAtIndex(i - 1);
    }
  } catch (e) { /* history changed meanwhile */ }
  t.failedHttps = '';
}

function arrived(t, url, inPage) {
  if (!inPage) cleanPast(t, url);
  if (t.upgrade) t.upgrade.open = false;
  if (/^solby:\/\/(blocked|error)/.test(url)) { t.want = null; nav(t); C.broadcast(); return; }
  const at = C.film.behind(url);
  if (at) { // the page under a film: whoever led here, a link, Back or waking up, the film starts now
    t.want = null;
    t.error = null;
    t.blocked = null;
    if (!t.film) go(t, at);
    if (!t.film) t.failedHttps = url; // no film any more: an ordinary page takes its place
    nav(t);
    C.broadcast();
    return;
  }
  if (!inPage) C.film.leave(t); // two addresses at once: the last one wins
  const changedSite = C.hostOf(url) !== C.hostOf(t.url);
  const moved = t.url !== url;
  t.url = url;
  t.want = null;
  t.blocked = null;
  if (!inPage) {
    t.error = null;
    // Allowed by the person, or below their level of warning: a mark stays by the address.
    t.odd = !!guard.check(url, []);
    t.badCert = /^https:/i.test(url) && S.certOk.has(new URL(url).host);
    if (changedSite) t.favicon = null;
    if (C.isInternal(url)) t.title = '';
    else if (moved || !t.title) t.title = C.hostOf(url) || url; // until the page says its own
    if (t.view) t.view.setBackgroundColor(paper(t));
    t.cameAt = C.now();
  }
  t.typed = null;
  clearTimeout(t.stay);
  if (/^https?:/i.test(url) && !t.private) {
    if (!inPage) C.hist.visit(url, '', t.pinned ? '' : t.space);
    // Maps and players rewrite their address all the time; only one that stays for a while is a place worth remembering.
    else if (moved) t.stay = setTimeout(() => { if (t.url === url && S.tabs.includes(t)) C.hist.visit(url, t.title, t.pinned ? '' : t.space, true); }, 3000);
  }
  if (changedSite || !inPage) { C.applyVolume(t); applyZoom(t); }
  nav(t);
  save();
  C.broadcast();
}

function applyZoom(t) {
  const wc = C.wcOf(t);
  if (!wc || t.film) return;
  const z = (!t.private && C.settings.data.zooms[C.hostOf(t.url)]) || 0;
  if (wc.getZoomLevel() !== z) wc.setZoomLevel(z);
  t.zoom = Math.round(wc.getZoomFactor() * 100);
}

function nav(t) {
  const wc = C.wcOf(t);
  const h = wc && wc.navigationHistory;
  const f = t.film || {};
  t.canBack = !!(f.back || (h && h.canGoBack()));
  t.canFwd = !!(f.fwd || (h && h.canGoForward()));
}

function dropPerms(id) {
  const mine = S.perms.filter((p) => p.tabId === id);
  if (!mine.length) return;
  S.perms = S.perms.filter((p) => p.tabId !== id);
  mine.forEach((p) => { try { p.cb(false); } catch (e) { /* the page is gone */ } });
}

// ---------- choose ----------
function select(id) {
  const t = C.tabById(id);
  if (!t || !C.alive(C.win)) return;
  if (!inSpace(t)) { const D = C.settings.data; if (D.space !== t.space) { D.space = t.space; C.settings.save(); } }
  const prev = C.activeTab();
  if (prev && prev !== t) {
    if (S.fullscreen) { C.exitPageFullscreen(); C.setFullscreen(false); }
    if (prev.back && prev.id !== t.id) prev.back = null;
    prev.seen = C.now();
    const pair = C.splitPair();
    if (!(pair && pair.includes(t))) C.leaving(prev);
  }
  S.active = t.id;
  t.seen = C.now();
  if (!t.pinned) S.lastBy[t.space] = t.id;
  if (t.url === C.HOME && !S.fullscreen) C.focusOmni('', true); // before the page exists, so not a letter typed right after Ctrl+T is lost
  ensure(t);
  C.arriving(t);
  C.attach();
  if (S.match.on && prev && prev !== t) rest1(prev); // looked at during a match: back to sleep
  if (t.slept) wake(t);
  S.pop = null;
  if (S.find) C.stopFind();
  if (t.url === C.HOME) C.focusOmni('', true); else C.focusPage();
  save();
  C.broadcast();
}

// The other half of the screen was clicked: it becomes the active one, nothing moves.
function activate(t) {
  S.active = t.id;
  t.seen = C.now();
  if (!t.pinned) S.lastBy[t.space] = t.id;
  if (S.find) C.stopFind();
  if (S.pop) S.pop = null;
  save();
  C.broadcast();
}

function setSpace(id) {
  const D = C.settings.data;
  if (!SPACES.includes(id) || D.space === id) return;
  S.fromSpace = D.space;
  D.space = id;
  C.settings.save();
  const last = C.tabById(S.lastBy[id]);
  const own = S.tabs.filter((t) => !t.pinned && t.space === id);
  const pick = last && last.space === id && !last.pinned ? last : own[own.length - 1];
  if (pick) select(pick.id); else addTab({ url: C.HOME, space: id });
  S.fromSpace = '';
  C.broadcast();
}

// ---------- close ----------
// Where the tab has been, to bring it back later. A page that was written by another page can't be fetched again.
function pastOf(t) {
  const wc = C.wcOf(t);
  if (!wc || t.blocked || t.error || !/^(https?|file|solby):/i.test(t.url)) return null;
  try { return { entries: wc.navigationHistory.getAllEntries(), index: wc.navigationHistory.getActiveIndex() }; } catch (e) { return null; }
}

// Before Solby closes: pages with typed text get their question. False = the person wants to stay.
async function mayLeaveAll() {
  for (const t of S.tabs.filter((x) => x.dirty && !x.slept && C.wcOf(x))) {
    const nav = pastOf(t);
    const gone = await new Promise((done) => {
      t.left = done;
      const wc = C.wcOf(t);
      wc.close({ waitForBeforeUnload: true });
      setTimeout(() => done(true), 4000);
    });
    t.left = null;
    t.nav = nav;
    if (!gone) { select(t.id); return false; }
  }
  return true;
}

function closeTab(id, sure) {
  const i = S.tabs.findIndex((t) => t.id === id);
  if (i < 0) return;
  const t = S.tabs[i];
  const live = C.wcOf(t);
  // Something was typed here: the page may ask "leave without saving?" first; it closes itself if the answer is yes.
  if (!sure && live && t.dirty && !t.slept && !t.blocked && !t.error) {
    if (t.closing) return;
    t.closing = true;
    t.nav = pastOf(t);
    live.close({ waitForBeforeUnload: true });
    setTimeout(() => { if (t.closing && S.tabs.includes(t) && C.wcOf(t) === live) closeTab(id, true); }, 5000); // the page hangs
    return;
  }
  const row = shown();
  const at = row.indexOf(t);
  if (!t.private && !C.isInternal(t.url) && t.url) {
    const past = pastOf(t) || t.nav || null;
    S.closed.unshift({ tab: { url: t.url, title: t.title, favicon: t.favicon, pinned: t.pinned, space: t.space, nav: past }, index: i });
    S.closed.length = Math.min(S.closed.length, 25);
    C.saved.data.closed.unshift({ url: t.url, title: t.title, favicon: C.smallIcon(t.favicon), space: t.space });
    C.saved.data.closed = C.saved.data.closed.slice(0, 25);
  }
  if (S.active === id && S.fullscreen) C.setFullscreen(false);
  const pair = S.split && (S.split.a === id || S.split.b === id);
  const partner = pair ? C.tabById(S.split.a === id ? S.split.b : S.split.a) : null;
  if (pair) S.split = null;
  S.tabs.splice(i, 1);
  dropPerms(id);
  destroyView(t);
  if (S.active === id) {
    S.active = null;
    const next = partner || C.tabById(t.back) || row[at + 1] && !row[at + 1].pinned && row[at + 1] || row[at - 1] || row[at + 1];
    if (next) select(next.id); else addTab({ url: C.HOME });
  }
  else if (pair) C.attach(); // the other half takes the whole place
  if (t.private && !S.tabs.some((x) => x.private)) C.forgetPrivate();
  save();
  C.broadcast();
}

function destroyView(t) {
  C.film.leave(t);
  if (!t.view) return;
  const v = t.view;
  t.view = null;
  t.slept = false;
  t.media = {};
  t.audible = false;
  t.came = false;
  t.given = false;
  C.byWc.delete(t.wcId);
  if (C.alive(C.win) && C.win.contentView.children.includes(v)) C.win.contentView.removeChildView(v);
  try { v.webContents.close(); } catch (e) { /* already gone */ }
}

function closeMany(ids) { ids.forEach((id) => { if (id !== S.active) closeTab(id); }); if (ids.includes(S.active)) closeTab(S.active); }

function reopenClosed() {
  const c = S.closed.shift();
  const old = C.saved.data.closed.shift();
  if (c) addTab(c.tab, { index: c.index });
  else if (old) addTab(old);
}

// ---------- arrange ----------
function togglePin(id) {
  const t = C.tabById(id);
  if (!t || t.private) return;
  S.tabs.splice(S.tabs.indexOf(t), 1);
  t.pinned = !t.pinned;
  if (!t.pinned) t.space = C.settings.data.space;
  S.tabs.splice(S.tabs.filter((x) => x.pinned).length, 0, t);
  save();
  C.broadcast();
}

// to: position among the tabs of the same kind (pinned or not) that are on the strip.
function moveTab(id, to) {
  const t = C.tabById(id);
  if (!t || !Number.isInteger(to)) return;
  const peers = shown().filter((x) => x.pinned === t.pinned && x !== t);
  const before = peers[Math.max(0, to)] || null;
  S.tabs.splice(S.tabs.indexOf(t), 1);
  if (before) S.tabs.splice(S.tabs.indexOf(before), 0, t);
  else { const last = peers[peers.length - 1]; S.tabs.splice(last ? S.tabs.indexOf(last) + 1 : t.pinned ? 0 : S.tabs.filter((x) => x.pinned).length, 0, t); }
  delete t.opener;
  save();
  C.broadcast();
}

function sendToSpace(id, space) {
  const t = C.tabById(id);
  if (!t || t.pinned || !SPACES.includes(space) || t.space === space) return;
  const pair = S.split && (S.split.a === id || S.split.b === id);
  if (pair) S.split = null;
  const row = shown();
  const at = row.indexOf(t);
  t.space = space;
  S.lastBy[space] = t.id;
  if (S.active === id) { const next = row[at + 1] || row[at - 1]; if (next) select(next.id); else addTab({ url: C.HOME }); } else if (pair) C.attach();
  save();
  C.toast(C.t('Moved to “{space}”', { space: C.t(C.SPACE_NAMES[space]) }), 'i-check', { label: C.t('Go there'), run: () => select(id) });
}

function duplicate(id) {
  const t = C.tabById(id);
  if (!t) return;
  addTab({ url: t.url, title: t.title, favicon: t.favicon, private: t.private, nav: pastOf(t) }, { after: t });
}

function cycle(dir) {
  const row = shown();
  if (!row.length) return;
  const i = row.findIndex((t) => t.id === S.active);
  select(row[(i + dir + row.length) % row.length].id);
}

function nth(n) {
  const row = shown();
  const t = n === 9 ? row[row.length - 1] : row[n - 1];
  if (t) select(t.id);
}

// ---------- side by side ----------
function splitPair() {
  if (!S.split) return null;
  const a = C.tabById(S.split.a), b = C.tabById(S.split.b);
  if (!a || !b || !inSpace(a) || !inSpace(b)) return null;
  return S.active === a.id || S.active === b.id ? [a, b] : null;
}

function split(id) {
  const t = C.activeTab();
  if (!t) return;
  if (id == null || id === t.id) {
    if (splitPair()) { S.split = null; C.attach(); C.broadcast(); return; }
    // The tab used just before this one is the likely partner; without one, a new tab.
    const other = shown().filter((x) => x !== t && !x.pinned && x.private === t.private).sort((a, b) => b.seen - a.seen)[0];
    const made = other || addTab({ url: C.HOME, private: t.private }, { activate: false, after: t });
    S.split = { a: t.id, b: made.id, at: 0.5 };
  } else {
    if (!C.tabById(id)) return;
    S.split = { a: t.id, b: id, at: 0.5 };
  }
  ensure(C.tabById(S.split.b));
  const b = C.tabById(S.split.b);
  if (b.slept) wake(b);
  b.seen = C.now();
  C.attach();
  C.broadcast();
}

function splitAt(x) {
  if (!S.split || typeof x !== 'number' || !Number.isFinite(x)) return;
  S.split.at = Math.max(0.2, Math.min(0.8, x));
  C.layout();
  C.broadcast();
}

// ---------- rest, sleep, memory ----------
// Tabs unopened for 2 h 30 min fade; at 04:00 they rest in "Yesterday".
function maybeRest() {
  const D = C.settings.data;
  const cur = C.activeTab();
  const inView = splitPair() || [cur];
  if (C.film.focused()) inView.forEach((t) => { if (t) t.seen = C.now(); }); // being read right now
  if (!D.rest) return;
  const b = new Date();
  b.setHours(4, 0, 0, 0);
  let boundary = b.getTime();
  if (C.now() < boundary) boundary -= 86400000;
  if (D.lastRest >= boundary) return;
  D.lastRest = C.now();
  C.settings.save();
  const tired = S.tabs.filter((t) => !t.pinned && t.id !== S.active && !busyTab(t) && C.now() - t.seen >= C.FADE && !C.isInternal(t.url));
  if (!tired.length) return;
  const items = tired.map((t) => ({ id: 'y' + t.id + '-' + C.now(), title: t.title, url: t.url, favicon: C.smallIcon(t.favicon), space: t.space, at: C.now() }));
  C.saved.data.yesterday = items.concat(C.saved.data.yesterday).slice(0, 300);
  tired.forEach((t) => { S.tabs.splice(S.tabs.indexOf(t), 1); destroyView(t); });
  save();
  C.broadcast();
}

function restoreYesterday(yid) {
  const y = C.saved.data.yesterday.find((x) => x.id === yid);
  if (!y) return;
  C.saved.data.yesterday = C.saved.data.yesterday.filter((x) => x !== y);
  addTab({ url: y.url, title: y.title, favicon: y.favicon, space: SPACES.includes(y.space) ? y.space : undefined });
}

// All of them come back asleep, each to its own space; only the first one of this space opens.
function restoreAllYesterday() {
  const list = C.saved.data.yesterday;
  C.saved.data.yesterday = [];
  const made = list.map((y) => addTab({ url: y.url, title: y.title, favicon: y.favicon, space: SPACES.includes(y.space) ? y.space : undefined }, { activate: false }));
  made.forEach((t) => { t.parked = true; });
  const first = made.find(inSpace);
  if (first) select(first.id);
}

// Something is going on in this tab, or it could not be brought back: leave it alone. Sound, calls, typed text,
// Lobby's voice, a download, a page written by another page, the one next to the active one.
function busyTab(t) {
  if (t.audible || t.dirty || t.private || !/^(https?|file|solby|view-source):/i.test(t.url)) return true;
  if (t.capture && C.now() - Math.max(t.seen, t.capture) < 2 * 3600000) return true; // a silent call; after two quiet hours it is over
  const pair = splitPair();
  if (pair && pair.includes(t)) return true;
  if (C.hostOf(t.url) === C.LOBBY_HOST || C.settings.data.neverSleep.includes(C.siteOf(t.url))) return true;
  if (Object.values(t.media).some((m) => m.playing || m.pip)) return true;
  return S.downloads.some((d) => d.item && d.from === t.id);
}

// May this tab's page be let go?
function canPark(t) {
  const wc = C.wcOf(t);
  return !!wc && t.id !== S.active && !t.loading && !busyTab(t) && !wc.isDevToolsOpened() && !wc.isBeingCaptured();
}

// Close the page but keep the tab: title, icon, back history and scroll place stay; memory returns to the computer.
function park(t) {
  const wc = C.wcOf(t);
  if (!wc) return false;
  t.nav = C.isInternal(t.url) ? null : pastOf(t);
  destroyView(t);
  t.parked = true;
  return true;
}

// kilobytes per process id
function memoryByPid() {
  const by = new Map();
  try { app.getAppMetrics().forEach((p) => by.set(p.pid, p.memory.privateBytes || p.memory.workingSetSize || 0)); } catch (e) { /* not available */ }
  return by;
}

function memoryList() {
  const by = memoryByPid();
  const pids = new Map();
  S.tabs.forEach((t) => { const wc = C.wcOf(t); if (wc) { const pid = wc.getOSProcessId(); pids.set(pid, (pids.get(pid) || 0) + 1); } });
  const tabs = S.tabs.map((t) => {
    const wc = C.wcOf(t);
    const pid = wc ? wc.getOSProcessId() : 0;
    return { id: t.id, title: t.title || pageTitle(t.url), favicon: t.favicon, host: C.hostOf(t.url), internal: C.isInternal(t.url), mb: wc ? Math.round((by.get(pid) || 0) / 1024 / (pids.get(pid) || 1)) : 0, can: canPark(t), asleep: !wc, active: t.id === S.active };
  });
  let total = 0;
  by.forEach((kb) => { total += kb; });
  return { total: Math.round(total / 1024), computer: Math.round(os.totalmem() / 1048576), free: Math.round(os.freemem() / 1048576), tabs: tabs.sort((a, b) => b.mb - a.mb) };
}

function tidy() {
  const D = C.settings.data;
  let hit = false;
  if (D.sleepOn && !S.match.on) {
    for (const t of S.tabs) {
      const after = D.spaces[t.space].sleep;
      if (after && C.now() - t.seen > after * 60000 && canPark(t)) hit = park(t) || hit;
    }
  }
  // The computer itself is running out: give back what was not used for ten minutes.
  if (D.sleepOn && os.freemem() < os.totalmem() * 0.08) for (const t of S.tabs) if (C.now() - t.seen > 600000 && canPark(t)) hit = park(t) || hit;
  if (D.memLimit) {
    let over = memoryList().total - D.memLimit;
    if (over > 0) {
      const by = memoryByPid();
      for (const t of S.tabs.filter(canPark).sort((a, b) => a.seen - b.seen)) {
        if (over <= 0) break;
        over -= (by.get(t.view.webContents.getOSProcessId()) || 0) / 1024;
        hit = park(t) || hit;
      }
    }
  }
  if (hit) C.broadcast();
}

// The page keeps the state after the debugger lets go, so it is attached only for a moment.
async function lifecycle(wc, state) {
  if (wc.isDestroyed() || wc.isDevToolsOpened()) return;
  try {
    if (!wc.debugger.isAttached()) wc.debugger.attach('1.3');
    await wc.debugger.sendCommand('Page.setWebLifecycleState', { state });
  } catch (e) { /* the page is going away */ }
  try { if (!wc.isDestroyed() && wc.debugger.isAttached()) wc.debugger.detach(); } catch (e) { /* already detached */ }
}

// During a match a tab that must stay loaded is frozen instead.
async function freeze(t) {
  const wc = C.wcOf(t);
  if (!wc) return;
  t.slept = true;
  await lifecycle(wc, 'frozen');
  if (!t.slept) { await lifecycle(wc, 'active'); return; } // opened meanwhile
  // Tabs of one site can share a process: it steps back only when nobody in it is awake.
  try {
    const pid = wc.getOSProcessId();
    const awake = S.tabs.some((x) => x !== t && !x.slept && C.wcOf(x) && C.wcOf(x).getOSProcessId() === pid);
    if (!awake) { if (!S.nice.has(pid)) S.nice.set(pid, os.getPriority(pid)); os.setPriority(pid, os.constants.priority.PRIORITY_LOW); }
  } catch (e) { /* not allowed */ }
}

async function wake(t) {
  if (!t.slept) return;
  t.slept = false;
  const wc = C.wcOf(t);
  if (!wc) return;
  // Chromium keeps hidden tabs below normal by itself: put back what was there.
  try { const pid = wc.getOSProcessId(); if (S.nice.has(pid)) { os.setPriority(pid, t.id === S.active ? os.constants.priority.PRIORITY_NORMAL : S.nice.get(pid)); S.nice.delete(pid); } } catch (e) { /* not allowed */ }
  await lifecycle(wc, 'active');
  // "frozen" also hid the page, and "active" doesn't show it again: nudge the view, or its animations stay dead.
  if (t.id === S.active && t.view) { t.view.setVisible(false); t.view.setVisible(true); }
  C.broadcast();
}

// ---------- match mode ----------
// One tab steps aside for the game: unloaded when nothing is lost by it, frozen otherwise. Sound, calls and Lobby go on.
async function rest1(t) {
  if (!t.view || t.audible || t.capture || t.private || C.hostOf(t.url) === C.LOBBY_HOST) return;
  if (Object.values(t.media).some((m) => m.playing || m.pip)) return;
  const pair = splitPair();
  if (pair && pair.includes(t)) return;
  // A page left a moment ago has not written down its scroll place yet, so it is frozen first.
  const idle = C.now() - t.seen;
  const unload = canPark(t) && idle > 5000 && (C.settings.data.matchDeep || idle > 600000 || os.freemem() < os.totalmem() * 0.25);
  if (unload) park(t); else await freeze(t);
  if (S.match.on && !S.match.slept.includes(t.id)) S.match.slept.push(t.id);
}

async function enterMatch(reason) {
  if (S.match.on) return;
  const sum = () => { let kb = 0; memoryByPid().forEach((v) => { kb += v; }); return kb; };
  const before = sum();
  S.match = { on: true, reason, start: C.now(), ads: 0, trk: 0, slept: [], dl: 0, freed: 0 };
  const mine = S.match;
  S.pop = null;
  S.summary = null;
  C.broadcast();
  const seen = C.alive(C.win) && C.win.isVisible() && !C.win.isMinimized(); // the page in view may be a guide on the second monitor
  for (const t of [...S.tabs]) {
    if (!S.match.on || S.match !== mine) return;
    if (t.id === S.active && seen) continue;
    await rest1(t);
  }
  S.downloads.forEach((d) => { if (d.item && d.state === 'progressing') { d.item.pause(); d.byMatch = true; mine.dl++; } });
  setTimeout(() => { if (S.match === mine) { mine.freed = Math.max(0, before - sum()); C.broadcast(); } }, 2500);
  C.broadcast();
}

async function exitMatch() {
  if (!S.match.on) return;
  const m = S.match;
  S.match = { on: false };
  for (const t of S.tabs) await wake(t);
  S.downloads.forEach((d) => { if (d.item && d.byMatch) { d.item.resume(); d.byMatch = false; } });
  S.summary = { mins: Math.max(1, Math.round((C.now() - m.start) / 60000)), slept: m.slept.length, freedMB: Math.round(m.freed / 1024), ads: m.ads, trk: m.trk, dl: m.dl };
  C.broadcast();
}

// ---------- popups ----------
// Every key a page could set through window.open's features and use to look like Windows or Solby is fixed here.
function popupOptions() {
  return {
    minWidth: 320, minHeight: 240, maxWidth: 0, maxHeight: 0, movable: true, resizable: true, frame: true, show: true, alwaysOnTop: false, kiosk: false, fullscreen: false, simpleFullscreen: false, transparent: false, opacity: 1,
    skipTaskbar: false, closable: true, minimizable: true, focusable: true, modal: false, titleBarStyle: 'default', type: undefined, hasShadow: true,
    autoHideMenuBar: true, backgroundColor: '#FFFFFF', title: 'Solby', icon: undefined,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, nodeIntegrationInSubFrames: true, safeDialogs: true, safeDialogsMessage: C.t('Stop this page from showing messages') }
  };
}

// Sign-in popups keep window.opener; their title always shows the real host.
function wirePopup(pw, t) {
  pw.setMenuBarVisibility(false);
  C.popups.set(pw.webContents.id, { tab: t, touch: () => { touch = C.now(); } });
  const pid = pw.webContents.id;
  pw.webContents.once('destroyed', () => C.popups.delete(pid));
  const b = pw.getBounds();
  const a = screen.getDisplayMatching(C.alive(C.win) ? C.win.getBounds() : b).workArea; // a page may not hide its window beyond the edge
  if (b.x < a.x || b.y < a.y || b.x + b.width > a.x + a.width || b.y + b.height > a.y + a.height) { const w = Math.min(b.width, a.width), h = Math.min(b.height, a.height); pw.setBounds({ width: w, height: h, x: Math.round(a.x + (a.width - w) / 2), y: Math.round(a.y + (a.height - h) / 2) }); }
  const wc = pw.webContents;
  const title = () => { if (!pw.isDestroyed()) pw.setTitle((C.hostOf(wc.getURL()) || C.t('Window of {host}', { host: C.hostOf(t.url) })) + ' — Solby'); };
  title();
  wc.on('will-prevent-unload', (e) => { if (askLeave(wc)) e.preventDefault(); });
  let touch = C.now();
  wc.on('before-mouse-event', (_e, m) => { if (m.type === 'mouseDown') touch = C.now(); });
  wc.on('did-navigate', (_e, url) => { title(); if (signin.isRejected(url)) C.signinRefused(wc, url); });
  C.watchSignin(wc);
  wc.on('page-title-updated', (e) => { e.preventDefault(); title(); });
  const fence = (e) => { if (/^(solby|file):/i.test(e.url)) e.preventDefault(); };
  wc.on('will-navigate', fence);
  wc.on('will-redirect', (e) => { if (e.isMainFrame) fence(e); });
  wc.on('did-create-window', (p2) => wirePopup(p2, t));
  wc.setWindowOpenHandler((d) => {
    if (!mayOpen(wc, d.url) || C.now() - touch > 5000) return { action: 'deny' };
    touch = 0;
    if (d.disposition === 'new-window') return { action: 'allow', outlivesOpener: true, overrideBrowserWindowOptions: popupOptions() };
    if (/^https?:/i.test(d.url)) addTab({ url: d.url, private: t.private }, { after: S.tabs.includes(t) ? t : undefined });
    return { action: 'deny' };
  });
  wc.on('before-input-event', (e, i) => {
    if (i.type !== 'keyDown') return;
    touch = C.now();
    const k = C.keyOf(i);
    if (i.control && !i.alt && k === 'w') { e.preventDefault(); pw.close(); }
    else if (k === 'f5' || (i.control && !i.alt && k === 'r')) { e.preventDefault(); wc.reload(); }
  });
}

const popupOf = (wc) => { const w = BrowserWindow.fromWebContents(wc); return w && w !== C.win ? w : null; };

Object.assign(C, {
  inSpace, shown, pageTitle, saveTabs: save, restoreSession, addTab, ensure, go, block, fail, select, setSpace, closeTab, closeMany, reopenClosed, togglePin, moveTab,
  sendToSpace, duplicate, cycle, nth, splitPair, split, splitAt, maybeRest, restoreYesterday, restoreAllYesterday, mayLeaveAll, park, canPark, memoryList, tidy, freeze, wake, enterMatch, exitMatch,
  applyZoom, nav, activate, popupOf, destroyView, touched, mayOpen,
  SPACE_NAMES: { home: 'Home', work: 'Work', cinema: 'Cinema', play: 'Play' }
});
