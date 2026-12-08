'use strict';
// Solby — main process. One window: the sky frame (shell), tabs as WebContentsViews on the sheet,
// and an overlay view on top for everything Solby itself says (it always hangs from the sky).
const { app, BrowserWindow, WebContentsView, webContents, session, ipcMain, Menu, shell, protocol, net, clipboard, desktopCapturer } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { pathToFileURL } = require('url');
const tldts = require('tldts');
const { JsonFile, History } = require('./store');
const sun = require('./sun');
const guard = require('./guard');
const signin = require('./signin');
const tiles = require('./tiles');
const { Quiet } = require('./quiet');
const { GameWatch } = require('./match');

const SRC = path.join(__dirname, '..');
const PARTITION = 'persist:solby';
const HOME = 'solby://today/';
const LOBBY_URL = 'https://app.lobby-voice.online/';
const LOBBY_HOST = 'app.lobby-voice.online';
const FADE = 150 * 60000;
const ENGINES = {
  google: { name: 'Google', url: 'https://www.google.com/search?q=' },
  duckduckgo: { name: 'DuckDuckGo', url: 'https://duckduckgo.com/?q=' },
  bing: { name: 'Bing', url: 'https://www.bing.com/search?q=' }
};
const SMOKE = process.env.SOLBY_SMOKE === '1';
if (process.env.SOLBY_USERDATA) app.setPath('userData', process.env.SOLBY_USERDATA);

protocol.registerSchemesAsPrivileged([{ scheme: 'solby', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);
if (!SMOKE && !app.requestSingleInstanceLock()) app.quit();

let win = null, overlay = null, ses = null, quiet = null, games = null, UA = '';
let settings = null, saved = null, hist = null;
const S = {
  tabs: [], active: null, next: 1, ready: false,
  sheet: null, anchors: {}, winSize: { w: 1360, h: 860 },
  pop: null, perms: [], downloads: [], toast: null, summary: null, find: null,
  match: { on: false }, fullscreen: false,
  layerKey: '', overlayOn: false, overlayReady: false
};
const byWc = new Map();
let permSeq = 0, dlSeq = 0;

// ---------- helpers ----------
const now = () => Date.now();
const tabById = (id) => S.tabs.find((t) => t.id === id) || null;
const activeTab = () => tabById(S.active);
const isInternal = (u) => typeof u === 'string' && u.startsWith('solby:');
const hostOf = (u) => { try { return new URL(u).hostname; } catch (e) { return ''; } };
const originOf = (u) => { try { const o = new URL(u).origin; return o === 'null' ? '' : o; } catch (e) { return ''; } };
const siteOf = (u) => { const h = hostOf(u); return h ? (tldts.getDomain(h) || h) : ''; };
const alive = (w) => w && !w.isDestroyed();
function debounce(fn, ms) { let t = null; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }

function resolveInput(text) {
  const s = String(text || '').trim();
  if (!s) return null;
  if (/^(https?|file|solby):/i.test(s) || /^about:blank$/i.test(s)) return { url: s, search: false };
  if (!/\s/.test(s)) {
    const m = s.match(/^([^/?#:@]+)(:\d+)?([/?#].*)?$/);
    if (m) {
      const host = m[1].toLowerCase();
      if (host === 'localhost' || /^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return { url: 'http://' + s, search: false };
      const p = tldts.parse(host);
      if (p.domain && p.isIcann) return { url: 'https://' + s, search: false };
    }
  }
  const engine = ENGINES[settings.data.search] || ENGINES.google;
  return { url: engine.url + encodeURIComponent(s), search: true };
}

function today() {
  const d = new Date().toDateString();
  if (settings.data.today.date !== d) settings.data.today = { date: d, ads: 0, trk: 0 };
  return settings.data.today;
}

// ---------- stores ----------
function loadStores() {
  settings = new JsonFile('settings.json', {
    search: 'google', skyPick: 'auto', place: 'tallinn', quietOn: true, support: [], allowHosts: [],
    sites: {}, perms: {}, matchAuto: true, rest: true, lastRest: 0, today: { date: '', ads: 0, trk: 0 }
  });
  saved = new JsonFile('session.json', { tabs: null, active: 0, yesterday: [], closed: [], win: { w: 1360, h: 860, max: false } });
  hist = new History();
}

function save() {
  if (!S.ready) return;
  saved.data.tabs = S.tabs.filter((t) => !t.temp).map((t) => ({
    url: t.url, title: t.title, favicon: t.favicon && t.favicon.length < 2048 ? t.favicon : null,
    pinned: t.pinned, opened: t.opened, seen: t.seen
  }));
  saved.data.active = Math.max(0, S.tabs.findIndex((t) => t.id === S.active));
  saved.save();
}

// ---------- window ----------
function createWindow() {
  const w = saved.data.win || {};
  win = new BrowserWindow({
    width: w.w || 1360, height: w.h || 860, x: w.x, y: w.y, minWidth: 760, minHeight: 480,
    frame: false, backgroundColor: '#FCE3DA', show: false, title: 'Solby',
    icon: path.join(SRC, '..', 'build', 'icon.png'),
    webPreferences: { preload: path.join(SRC, 'preload', 'shell.js'), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false }
  });
  if (w.max) win.maximize();
  win.loadFile(path.join(SRC, 'renderer', 'shell.html'));
  win.once('ready-to-show', () => win.show());
  win.webContents.on('did-finish-load', () => broadcast());
  lockDown(win.webContents);
  win.webContents.on('before-input-event', (e, i) => { if (handleKey(i, 'shell')) e.preventDefault(); });
  const keep = debounce(() => {
    if (!alive(win) || win.isFullScreen()) return;
    const b = win.getNormalBounds();
    saved.data.win = { w: b.width, h: b.height, x: b.x, y: b.y, max: win.isMaximized() };
    saved.save();
  }, 500);
  win.on('resize', () => { keep(); layout(); broadcast(); });
  win.on('move', keep);
  win.on('maximize', broadcast);
  win.on('unmaximize', broadcast);
  win.on('leave-full-screen', () => { if (S.fullscreen) { S.fullscreen = false; exitPageFullscreen(); layout(); broadcast(); relayoutShell(); } });
  win.on('focus', () => { const t = activeTab(); if (t && t.slept && !S.match.on) wake(t); });
  win.on('closed', () => { win = null; });

  overlay = new WebContentsView({ webPreferences: { preload: path.join(SRC, 'preload', 'shell.js'), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false } });
  overlay.setBackgroundColor('#00000000');
  overlay.webContents.loadFile(path.join(SRC, 'renderer', 'overlay.html'));
  lockDown(overlay.webContents);
  overlay.webContents.on('before-input-event', (e, i) => { if (handleKey(i, 'overlay')) e.preventDefault(); });
  overlay.webContents.on('did-finish-load', () => { S.overlayReady = true; S.layerKey = ''; broadcast(); });
}

function lockDown(wc) {
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  wc.on('will-navigate', (e) => e.preventDefault());
}

// ---------- tabs ----------
function addTab(o, opt = {}) {
  const t = {
    id: S.next++, url: o.url || HOME, title: o.title || '', favicon: o.favicon || null, pinned: !!o.pinned,
    opened: o.opened || now(), seen: o.seen || now(), view: null, loading: false, audible: false, ads: 0, trk: 0
  };
  if (!t.title) t.title = t.url === HOME ? 'New tab' : hostOf(t.url) || t.url;
  let idx = S.tabs.length;
  if (t.pinned) idx = S.tabs.filter((x) => x.pinned).length;
  else if (opt.after) {
    const i = S.tabs.indexOf(opt.after);
    if (i >= 0) { let j = i + 1; while (j < S.tabs.length && S.tabs[j].opener === opt.after.id) j++; idx = j; t.opener = opt.after.id; }
  }
  S.tabs.splice(idx, 0, t);
  if (opt.activate !== false) select(t.id);
  save();
  broadcast();
  return t;
}

function newView(t) {
  const view = new WebContentsView({ webPreferences: { partition: PARTITION, sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: true, plugins: true } });
  view.setBackgroundColor('#FFFFFF');
  if (typeof view.setBorderRadius === 'function') view.setBorderRadius(12);
  t.view = view;
  t.wcId = view.webContents.id;
  byWc.set(t.wcId, t);
  wire(t, view.webContents);
  return view;
}

function ensure(t) {
  if (!t.view) { newView(t); go(t, t.url); }
  return t.view;
}

function go(t, url) {
  if (!url) return;
  if (!t.view) { t.url = url; ensure(t); return; }
  const v = guard.check(url, settings.data.allowHosts);
  if (v) { block(t, url, v); return; }
  t.blocked = null;
  t.error = null;
  t.url = url;
  applySignin(t.view.webContents, url);
  t.view.webContents.loadURL(url).catch(() => {});
  broadcast();
}

function block(t, url, v) {
  t.blocked = v;
  t.url = url;
  t.title = 'Possible fake — ' + v.host;
  t.favicon = null;
  if (t.view) t.view.webContents.loadURL('solby://blocked/').catch(() => {});
  if (t.id === S.active) closePop();
  save();
  broadcast();
}

function wire(t, wc) {
  wc.setWindowOpenHandler((d) => {
    if (d.disposition === 'new-window') return { action: 'allow', overrideBrowserWindowOptions: popupOptions() };
    addTab({ url: d.url }, { activate: d.disposition !== 'background-tab', after: t });
    return { action: 'deny' };
  });
  wc.on('did-create-window', (pw) => wirePopup(pw));
  wc.on('did-start-loading', () => { t.loading = true; broadcast(); });
  wc.on('did-stop-loading', () => { t.loading = false; nav(t); broadcast(); });
  wc.on('did-start-navigation', (d) => { if (d.isMainFrame && !d.isSameDocument) { t.ads = 0; t.trk = 0; t.limited = false; } });
  watchSignin(wc);
  wc.on('did-navigate', (_e, url) => { arrived(t, url, false); if (signin.isRejected(url)) signinRefused(wc, url); });
  wc.on('did-navigate-in-page', (_e, url, isMain) => { if (isMain) arrived(t, url, true); });
  wc.on('page-title-updated', (_e, title) => {
    if (t.blocked || isInternal(wc.getURL())) return;
    t.title = title;
    hist.title(t.url, title);
    save();
    broadcast();
  });
  wc.on('page-favicon-updated', (_e, list) => { if (!t.blocked) { t.favicon = (list || [])[0] || null; if (t.favicon) hist.favicon(t.url, t.favicon); save(); broadcast(); } });
  wc.on('audio-state-changed', (e) => { t.audible = !!e.audible; broadcast(); });
  wc.on('did-fail-load', (_e, code, desc, url, isMain) => {
    if (!isMain || code === -3 || t.blocked || isInternal(url)) return;
    t.error = { code, desc: desc || 'The page did not answer', url };
    t.url = url;
    wc.loadURL('solby://error/').catch(() => {});
    broadcast();
  });
  wc.on('render-process-gone', (_e, d) => {
    if (d.reason === 'clean-exit') return;
    t.error = { code: d.reason, desc: 'This tab stopped working', url: t.url };
    setTimeout(() => { if (t.view) t.view.webContents.loadURL('solby://error/').catch(() => {}); }, 50);
    broadcast();
  });
  wc.on('enter-html-full-screen', () => setFullscreen(true));
  wc.on('leave-html-full-screen', () => setFullscreen(false));
  wc.on('context-menu', (_e, p) => pageMenu(t, wc, p));
  wc.on('found-in-page', (_e, r) => { if (S.find) { S.find.at = r.activeMatchOrdinal; S.find.of = r.matches; broadcast(); } });
  wc.on('before-input-event', (e, i) => { if (handleKey(i, 'page')) e.preventDefault(); });
  wc.on('zoom-changed', (_e, dir) => zoom(dir === 'in' ? 0.5 : -0.5));
}

function arrived(t, url, inPage) {
  if (url.startsWith('solby://blocked') || url.startsWith('solby://error')) { nav(t); broadcast(); return; }
  const changedSite = hostOf(url) !== hostOf(t.url);
  t.url = url;
  t.blocked = null;
  if (!inPage) t.error = null;
  if (/^https?:/i.test(url)) hist.visit(url, t.title);
  if (changedSite || !inPage) applyVolume(t);
  nav(t);
  save();
  broadcast();
}

function nav(t) {
  const h = t.view && t.view.webContents.navigationHistory;
  t.canBack = !!(h && h.canGoBack());
  t.canFwd = !!(h && h.canGoForward());
}

function select(id) {
  const t = tabById(id);
  if (!t || !alive(win)) return;
  const prev = activeTab();
  if (prev && prev !== t && prev.view) { try { win.contentView.removeChildView(prev.view); } catch (e) { /* not attached */ } }
  S.active = t.id;
  t.seen = now();
  ensure(t);
  win.contentView.addChildView(t.view);
  if (t.slept) wake(t);
  raiseOverlay();
  layout();
  if (S.pop && S.pop.kind !== 'menu') S.pop = null;
  if (S.find) stopFind();
  if (t.url === HOME) focusOmni(); else t.view.webContents.focus();
  save();
  broadcast();
}

function closeTab(id) {
  const i = S.tabs.findIndex((t) => t.id === id);
  if (i < 0) return;
  const t = S.tabs[i];
  if (/^https?:/i.test(t.url || '')) {
    saved.data.closed.unshift({ url: t.url, title: t.title, favicon: t.favicon && t.favicon.length < 2048 ? t.favicon : null });
    saved.data.closed = saved.data.closed.slice(0, 25);
  }
  S.tabs.splice(i, 1);
  S.perms.filter((p) => p.tabId === id).forEach((p) => p.cb(false));
  S.perms = S.perms.filter((p) => p.tabId !== id);
  destroyView(t);
  if (S.active === id) {
    S.active = null;
    const next = S.tabs[i] && !S.tabs[i].pinned ? S.tabs[i] : S.tabs[i - 1] || S.tabs[i];
    if (next) select(next.id); else addTab({ url: HOME });
  }
  save();
  broadcast();
}

function destroyView(t) {
  if (!t.view) return;
  const v = t.view;
  t.view = null;
  byWc.delete(t.wcId);
  try { if (alive(win)) win.contentView.removeChildView(v); } catch (e) { /* ignore */ }
  try { v.webContents.close(); } catch (e) { /* ignore */ }
}

function togglePin(id) {
  const t = tabById(id);
  if (!t) return;
  S.tabs.splice(S.tabs.indexOf(t), 1);
  t.pinned = !t.pinned;
  const pins = S.tabs.filter((x) => x.pinned).length;
  S.tabs.splice(pins, 0, t);
  save();
  broadcast();
}

function newTab(url) {
  const t = addTab({ url: url || HOME });
  if (!url) focusOmni();
  return t;
}

function reopenClosed() {
  const c = saved.data.closed.shift();
  if (c) addTab(c);
}

function cycle(dir) {
  if (!S.tabs.length) return;
  const i = S.tabs.findIndex((t) => t.id === S.active);
  select(S.tabs[(i + dir + S.tabs.length) % S.tabs.length].id);
}

function nth(n) {
  const t = n === 9 ? S.tabs[S.tabs.length - 1] : S.tabs[n - 1];
  if (t) select(t.id);
}

function restore(yid) {
  const y = saved.data.yesterday.find((x) => x.id === yid);
  if (!y) return;
  saved.data.yesterday = saved.data.yesterday.filter((x) => x !== y);
  addTab({ url: y.url, title: y.title, favicon: y.favicon });
}

// Opening from the address bar: a pinned tab keeps its app, other sites open next to it.
function openFromOmni(url) {
  const t = activeTab();
  if (!t || (t.pinned && hostOf(url) !== hostOf(t.url))) { addTab({ url }, { after: t || undefined }); return; }
  go(t, url);
  if (t.view) t.view.webContents.focus();
}

// Tabs unopened for 2 h 30 min fade; at 04:00 they rest in "Yesterday".
function maybeRest() {
  if (!settings.data.rest) return;
  const b = new Date();
  b.setHours(4, 0, 0, 0);
  let boundary = b.getTime();
  if (now() < boundary) boundary -= 86400000;
  if (settings.data.lastRest >= boundary) return;
  settings.data.lastRest = now();
  settings.save();
  const tired = S.tabs.filter((t) => !t.pinned && t.id !== S.active && !t.audible && now() - t.seen >= FADE && !isInternal(t.url));
  if (!tired.length) return;
  const items = tired.map((t) => ({ id: 'y' + t.id + '-' + now(), title: t.title, url: t.url, favicon: t.favicon && t.favicon.length < 2048 ? t.favicon : null, at: now() }));
  saved.data.yesterday = items.concat(saved.data.yesterday).slice(0, 40);
  tired.forEach((t) => { S.tabs.splice(S.tabs.indexOf(t), 1); destroyView(t); });
  save();
  broadcast();
}

function restoreSession() {
  const list = saved.data.tabs;
  if (!list || !list.length) {
    addTab({ url: LOBBY_URL, title: 'Lobby', pinned: true }, { activate: false });
    addTab({ url: HOME });
    return;
  }
  list.forEach((x) => addTab(x, { activate: false }));
  const pick = S.tabs[Math.min(saved.data.active || 0, S.tabs.length - 1)];
  select(pick.id);
}

// ---------- layout, overlay ----------
function layout() {
  if (!alive(win)) return;
  const t = activeTab();
  if (!t || !t.view) return;
  if (S.fullscreen) {
    const [w, h] = win.getContentSize();
    t.view.setBounds({ x: 0, y: 0, width: w, height: h });
    if (t.view.setBorderRadius) t.view.setBorderRadius(0);
    return;
  }
  const r = S.sheet;
  if (!r) return;
  t.view.setBounds({ x: Math.round(r.x), y: Math.round(r.y), width: Math.max(0, Math.round(r.w)), height: Math.max(0, Math.round(r.h)) });
  if (t.view.setBorderRadius) t.view.setBorderRadius(12);
}

function setFullscreen(on) {
  if (!on && !S.fullscreen) return;
  S.fullscreen = on;
  if (alive(win)) win.setFullScreen(on);
  layout();
  broadcast();
  if (!on) relayoutShell();
}

// The frame measures itself only while it is visible; after a full-screen video it was covered,
// so ask it to measure again once the page is back inside the sheet.
function relayoutShell() {
  if (!alive(win)) return;
  [60, 400].forEach((ms) => setTimeout(() => { if (alive(win)) win.webContents.send('relayout'); }, ms));
}

function exitPageFullscreen() {
  const t = activeTab();
  const wc = t && t.view && t.view.webContents;
  if (alive(wc)) wc.executeJavaScript('document.fullscreenElement ? document.exitFullscreen().catch(() => 0) : 0', true).catch(() => {});
}

function raiseOverlay() {
  if (!S.overlayOn || !alive(win)) return;
  try { win.contentView.removeChildView(overlay); } catch (e) { /* ignore */ }
  win.contentView.addChildView(overlay);
}

function overlayAttach(r) {
  if (!alive(win) || !overlay) return;
  overlay.setBounds({ x: Math.round(r.x), y: Math.round(r.y), width: Math.max(1, Math.round(r.w)), height: Math.max(1, Math.round(r.h)) });
  if (!S.overlayOn) { win.contentView.addChildView(overlay); S.overlayOn = true; }
}

function overlayDetach() {
  if (!S.overlayOn) return;
  try { win.contentView.removeChildView(overlay); } catch (e) { /* ignore */ }
  S.overlayOn = false;
}

// One layer at a time. What the user opened wins; then what Solby needs to ask or say.
function computeLayer() {
  if (S.fullscreen) return null;
  if (S.pop) return S.pop;
  const t = activeTab();
  const perm = t && S.perms.find((p) => p.tabId === t.id);
  if (perm) return { kind: 'perm', mode: 'float', key: 'perm' + perm.id, data: { id: perm.id } };
  if (t && t.blocked) return { kind: 'guard', mode: 'float', key: 'guard' + t.id + t.blocked.host };
  const ask = S.downloads.find((d) => d.state === 'asking');
  if (ask) return { kind: 'dlask', mode: 'float', key: 'dlask' + ask.id, data: { id: ask.id } };
  if (S.summary) return { kind: 'summary', mode: 'float', key: 'summary' };
  if (S.match.on) return { kind: 'matchbar', mode: 'float', key: 'matchbar' };
  if (S.toast) return { kind: 'toast', mode: 'float', key: 'toast' + S.toast.id };
  return null;
}

function syncLayer(layer) {
  if (!layer) { overlayDetach(); S.layerKey = ''; return; }
  const key = layer.kind + ':' + (layer.key || '');
  if (key === S.layerKey) return;
  S.layerKey = key;
  if (layer.mode === 'modal') {
    overlayAttach({ x: 0, y: 0, w: S.winSize.w, h: S.winSize.h });
    if (layer.focus !== false) overlay.webContents.focus();
  } else {
    overlayDetach();
  }
}

let bTimer = null;
function broadcast() {
  if (bTimer) return;
  bTimer = setTimeout(() => { bTimer = null; flush(); }, 16);
}

function flush() {
  if (!alive(win)) return;
  const [w, h] = win.getContentSize();
  S.winSize = { w, h };
  const st = snapshot();
  st.layer = computeLayer();
  st.layerKey = st.layer ? st.layer.kind + ':' + (st.layer.key || '') : '';
  win.webContents.send('state', st);
  if (S.overlayReady) overlay.webContents.send('state', st);
  syncLayer(st.layer);
  // Solby's own pages follow the sky too: tell them when the phase, place or Quiet changes.
  const pageKey = [st.sky.phase, st.sky.placeKey, settings.data.rest, settings.data.quietOn, saved.data.yesterday.length].join('|');
  if (pageKey !== S.pageKey) {
    S.pageKey = pageKey;
    S.tabs.forEach((t) => { if (t.view && isInternal(t.view.webContents.getURL())) t.view.webContents.send('solby:refresh'); });
  }
}

function closePop() {
  if (!S.pop) return;
  const was = S.pop.kind;
  S.pop = null;
  if (was === 'find') stopFind();
  const t = activeTab();
  if (t && t.view && was !== 'suggest') t.view.webContents.focus();
  broadcast();
}

function openPop(kind, anchor, data) {
  const MODAL = new Set(['y', 'sky', 'menu', 'quiet', 'vol', 'site', 'dl', 'acct']);
  if (S.pop && S.pop.kind === kind && kind !== 'suggest') { closePop(); return; }
  S.pop = { kind, mode: MODAL.has(kind) ? 'modal' : 'float', key: kind + (kind === 'suggest' || kind === 'find' ? '' : now()), anchor: anchor || null, data: data || {}, focus: kind !== 'suggest' };
  broadcast();
}

function toast(text, icon) {
  S.toast = { id: now(), text, icon: icon || 'i-check' };
  broadcast();
  const id = S.toast.id;
  setTimeout(() => { if (S.toast && S.toast.id === id) { S.toast = null; broadcast(); } }, 2800);
}

function focusOmni(text) {
  if (!alive(win)) return;
  // Send the new state first, so the address bar shows the tab that is active now (empty for a new tab).
  if (bTimer) { clearTimeout(bTimer); bTimer = null; flush(); }
  win.webContents.focus();
  win.webContents.send('focus-omni', text || '');
}

// ---------- Google account (the account button) ----------
// Signed in = Google's session cookie is in Solby. Name, address and photo come from the list of
// signed-in accounts that Chrome reads too; if that list can't be read, the button still shows "signed in".
let acctTimer = null;
function refreshAccount() {
  clearTimeout(acctTimer);
  acctTimer = setTimeout(() => checkAccount().catch(() => {}), 500);
}

async function checkAccount() {
  if (!ses) return;
  const jar = await ses.cookies.get({ domain: 'google.com' }).catch(() => []);
  if (!jar.some((c) => /^(SID|__Secure-1PSID|__Secure-3PSID)$/.test(c.name))) return setAccount(null);
  let info = { name: '', email: '', photo: null, more: 0 };
  try {
    const r = await ses.fetch('https://accounts.google.com/ListAccounts?gpsia=1&source=ChromiumBrowser&json=standard', { credentials: 'include', cache: 'no-store' });
    const j = JSON.parse((await r.text()).replace(/^\)\]\}'\s*/, ''));
    const list = (Array.isArray(j) && Array.isArray(j[1]) ? j[1] : []).filter((a) => Array.isArray(a) && a[3]);
    const a = list[0];
    if (a) {
      const photo = /^https:\/\/[a-z0-9.-]+\.googleusercontent\.com\//i.test(String(a[4] || '')) ? String(a[4]).replace(/=s\d+(-c)?$/, '') + '=s96-c' : null;
      info = { name: String(a[2] || ''), email: String(a[3] || ''), photo, more: Math.max(0, list.length - 1) };
    }
  } catch (e) { /* the button still knows you are signed in */ }
  setAccount(info);
}

function setAccount(a) {
  const key = JSON.stringify(a);
  if (key === S.accountKey) return;
  S.accountKey = key;
  S.account = a;
  broadcast();
}

// ---------- state for the renderers ----------
function volOf(t) {
  const s = settings.data.sites[hostOf(t.url)];
  if (s) return { vol: s.vol, clear: !!s.clear, keep: true };
  return { vol: t.vol == null ? 100 : t.vol, clear: !!t.clear, keep: false };
}

function sky(n) {
  const d = sun.day(n, settings.data.place);
  const pick = settings.data.skyPick;
  const phase = S.match.on ? 'night' : (pick !== 'auto' && sun.PICK_X[pick] != null ? pick : d.phase);
  return {
    phase, pick, place: d.place.name, placeKey: d.key, rise: d.rise, set: d.set,
    sunX: S.match.on ? 50 : (pick !== 'auto' && sun.PICK_X[pick] != null ? sun.PICK_X[pick] : d.sunX),
    daylight: Math.round((d.set - d.rise) / 60000)
  };
}

function pub(t, n) {
  const u = t.url || '';
  const internal = isInternal(u) && !t.blocked && !t.error;
  const v = volOf(t);
  return {
    id: t.id, title: t.title || (internal ? 'New tab' : hostOf(u) || u), url: internal ? '' : u, host: internal ? '' : hostOf(u),
    favicon: t.favicon, pinned: t.pinned, active: t.id === S.active, loading: !!t.loading, audible: !!t.audible,
    vol: v.vol, clear: v.clear, keep: v.keep, limited: !!t.limited,
    fading: !t.pinned && !t.audible && n - t.seen >= FADE, asleep: !!t.slept,
    blocked: t.blocked || null, error: t.error ? { code: String(t.error.code), desc: t.error.desc } : null,
    secure: /^https:/i.test(u) || internal, local: /^file:/i.test(u), internal, ads: t.ads, trk: t.trk,
    canBack: !!t.canBack, canFwd: !!t.canFwd, lobby: hostOf(u) === LOBBY_HOST,
    supported: settings.data.support.includes(siteOf(u)), zoom: t.view ? Math.round(t.view.webContents.getZoomFactor() * 100) : 100
  };
}

function pubDl(d) {
  return { id: d.id, name: d.name, file: d.file, host: hostOf(d.url), total: d.total, got: d.got, state: d.state, risky: d.risky, at: d.at };
}

function snapshot() {
  const n = now();
  const t = activeTab();
  const perm = t && S.perms.find((p) => p.tabId === t.id);
  const day = today();
  return {
    now: n, version: app.getVersion(), platform: process.platform, account: S.account || null,
    tabs: S.tabs.map((x) => pub(x, n)), activeId: S.active,
    yesterday: saved.data.yesterday.map((y) => ({ id: y.id, title: y.title, url: y.url, host: hostOf(y.url), favicon: y.favicon })),
    sky: sky(n), places: Object.keys(sun.PLACES).map((k) => ({ key: k, name: sun.PLACES[k].name })),
    search: settings.data.search, engines: Object.keys(ENGINES).map((k) => ({ key: k, name: ENGINES[k].name })),
    rest: settings.data.rest,
    quiet: { on: settings.data.quietOn, ready: !!(quiet && quiet.blocker), updatedAt: quiet ? quiet.updatedAt : 0, ads: day.ads, trk: day.trk },
    match: { on: S.match.on, auto: settings.data.matchAuto, since: S.match.start || 0, slept: (S.match.slept || []).length, freed: Math.round((S.match.freed || 0) / 1024), watch: !!(games && games.query) },
    summary: S.summary, downloads: S.downloads.slice(0, 12).map(pubDl),
    perm: perm ? { id: perm.id, origin: perm.origin, host: hostOf(perm.origin), kind: perm.kind, external: perm.external || '' } : null,
    sitePerms: t ? sitePerms(t) : [],
    toast: S.toast, find: S.find ? { text: S.find.text, at: S.find.at || 0, of: S.find.of || 0 } : null,
    fullscreen: S.fullscreen, maximized: alive(win) ? win.isMaximized() : false,
    win: S.winSize, anchors: S.anchors, pop: S.pop ? { kind: S.pop.kind } : null
  };
}

function sitePerms(t) {
  const o = originOf(t.url);
  if (!o) return [];
  return Object.keys(settings.data.perms).filter((k) => k.startsWith(o + '|')).map((k) => ({ kind: k.slice(o.length + 1), value: settings.data.perms[k] }));
}

// ---------- address bar suggestions ----------
function suggest(text) {
  const q = String(text || '').trim();
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const out = [];
  const seen = new Set();
  const add = (x) => { if (out.length >= 7 || seen.has(x.url)) return; seen.add(x.url); out.push(x); };
  if (!words.length) {
    S.tabs.filter((t) => t.id !== S.active && !isInternal(t.url)).sort((a, b) => b.seen - a.seen).slice(0, 5)
      .forEach((t) => add({ kind: 'switch', id: t.id, title: t.title, url: t.url, sub: hostOf(t.url), favicon: t.favicon, tag: 'Switch to tab', tagIcon: 'i-arrow' }));
    return out;
  }
  const hit = (s) => { const h = s.toLowerCase(); return words.every((w) => h.includes(w)); };
  const typed = resolveInput(q);
  if (typed && !typed.search) add({ kind: 'url', title: q, url: typed.url, sub: 'Open this address', icon: 'i-globe', tag: 'Open', tagIcon: 'i-arrow' });
  S.tabs.forEach((t) => {
    if (t.id !== S.active && !isInternal(t.url) && hit(t.title + ' ' + t.url)) add({ kind: 'switch', id: t.id, title: t.title, url: t.url, sub: hostOf(t.url), favicon: t.favicon, tag: t.pinned ? 'Pinned' : 'Switch to tab', tagIcon: t.pinned ? 'i-tack' : 'i-arrow' });
  });
  saved.data.yesterday.forEach((y) => { if (hit(y.title + ' ' + y.url)) add({ kind: 'restore', id: y.id, title: y.title, url: y.url, sub: hostOf(y.url), favicon: y.favicon, tag: 'Bring back', tagIcon: 'i-restore' }); });
  hist.search(words, 8).forEach((h) => add({ kind: 'open', title: h.t || hostOf(h.u), url: h.u, sub: hostOf(h.u), icon: 'i-history', tag: 'History', tagIcon: 'i-history' }));
  const engine = ENGINES[settings.data.search] || ENGINES.google;
  add({ kind: 'search', title: 'Search for “' + q + '”', url: 'search:' + q, q, sub: engine.name, icon: 'i-search', tag: 'Search', tagIcon: 'i-search' });
  return out;
}

function pickSuggestion(item) {
  if (!item) return;
  S.pop = null;
  if (item.kind === 'switch') select(item.id);
  else if (item.kind === 'restore') restore(item.id);
  else openFromOmni(item.kind === 'search' ? resolveInput(item.q).url : item.url);
  broadcast();
}

// ---------- volume ----------
function applyVolume(t) {
  if (!t.view) return;
  const site = settings.data.sites[hostOf(t.url)];
  if (!site) { t.vol = 100; t.clear = false; }
  const v = volOf(t);
  const wc = t.view.webContents;
  wc.setAudioMuted(v.vol === 0);
  const msg = { gain: v.vol / 100, clear: v.clear };
  try { wc.mainFrame.framesInSubtree.forEach((f) => { try { f.send('solby:vol', msg); } catch (e) { /* frame gone */ } }); } catch (e) { /* ignore */ }
}

function setVolume(t, o) {
  const host = hostOf(t.url);
  const cur = volOf(t);
  const vol = o.vol != null ? Math.max(0, Math.min(300, Math.round(o.vol / 5) * 5)) : cur.vol;
  const clear = o.clear != null ? !!o.clear : cur.clear;
  const keep = o.keep != null ? !!o.keep : cur.keep;
  t.vol = vol;
  t.clear = clear;
  if (keep && host) settings.data.sites[host] = { vol, clear };
  else delete settings.data.sites[host];
  settings.save();
  applyVolume(t);
  broadcast();
}

// ---------- match mode ----------
async function rendererMemory() {
  try { return app.getAppMetrics().filter((p) => p.type === 'Tab').reduce((a, p) => a + (p.memory.privateBytes || p.memory.workingSetSize || 0), 0); } catch (e) { return 0; }
}

async function sleepTab(t) {
  const wc = t.view.webContents;
  t.slept = true;
  try {
    if (!wc.debugger.isAttached()) wc.debugger.attach('1.3');
    await wc.debugger.sendCommand('Memory.simulatePressureNotification', { level: 'critical' });
    await wc.debugger.sendCommand('Page.setWebLifecycleState', { state: 'frozen' });
  } catch (e) { /* DevTools may own the tab */ }
  try { os.setPriority(wc.getOSProcessId(), os.constants.priority.PRIORITY_LOW); } catch (e) { /* not allowed */ }
}

async function wake(t) {
  if (!t.slept) return;
  t.slept = false;
  if (!t.view) return;
  const wc = t.view.webContents;
  try { await wc.debugger.sendCommand('Page.setWebLifecycleState', { state: 'active' }); wc.debugger.detach(); } catch (e) { /* ignore */ }
  try { os.setPriority(wc.getOSProcessId(), os.constants.priority.PRIORITY_NORMAL); } catch (e) { /* ignore */ }
  broadcast();
}

async function enterMatch(reason) {
  if (S.match.on) return;
  const before = await rendererMemory();
  S.match = { on: true, reason, start: now(), ads: 0, trk: 0, slept: [], dl: 0, freed: 0 };
  S.pop = null;
  broadcast();
  const focused = alive(win) && win.isFocused();
  for (const t of S.tabs) {
    if (!t.view || t.audible || hostOf(t.url) === LOBBY_HOST || (focused && t.id === S.active)) continue;
    await sleepTab(t);
    S.match.slept.push(t.id);
  }
  S.downloads.forEach((d) => { if (d.item && d.state === 'progressing') { d.item.pause(); d.byMatch = true; S.match.dl++; } });
  setTimeout(async () => { if (S.match.on) { S.match.freed = Math.max(0, before - await rendererMemory()); broadcast(); } }, 2500);
  broadcast();
}

async function exitMatch() {
  if (!S.match.on) return;
  const m = S.match;
  S.match = { on: false };
  for (const t of S.tabs) await wake(t);
  S.downloads.forEach((d) => { if (d.item && d.byMatch) { d.item.resume(); d.byMatch = false; } });
  S.summary = { mins: Math.max(1, Math.round((now() - m.start) / 60000)), slept: m.slept.length, freedMB: Math.round(m.freed / 1024), ads: m.ads, trk: m.trk, dl: m.dl };
  broadcast();
}

// ---------- find in page ----------
function openFind() {
  const t = activeTab();
  if (!t || !t.view) return;
  S.find = { tabId: t.id, text: S.find ? S.find.text : '', at: 0, of: 0 };
  S.pop = { kind: 'find', mode: 'float', key: 'find', anchor: null, data: {}, focus: true };
  broadcast();
}

function stopFind() {
  const t = S.find && tabById(S.find.tabId);
  if (t && t.view) t.view.webContents.stopFindInPage('clearSelection');
  S.find = null;
}

// ---------- zoom, keys, menus ----------
function zoom(step) {
  const t = activeTab();
  if (!t || !t.view) return;
  const wc = t.view.webContents;
  wc.setZoomLevel(step === 0 ? 0 : Math.max(-4, Math.min(5, wc.getZoomLevel() + step)));
  toast('Zoom ' + Math.round(wc.getZoomFactor() * 100) + '%', 'i-search');
}

function navAct(a) {
  const t = activeTab();
  if (!t || !t.view) return;
  const wc = t.view.webContents;
  const H = wc.navigationHistory;
  const step = (d) => { const e = H.getEntryAtIndex(H.getActiveIndex() + d); if (e) applySignin(wc, e.url); };
  if (a === 'back' && H.canGoBack()) { step(-1); H.goBack(); }
  else if (a === 'fwd' && H.canGoForward()) { step(1); H.goForward(); }
  else if (a === 'stop') wc.stop();
  else if (a === 'reload' || a === 'hard') {
    if (t.blocked) go(t, t.url);
    else if (t.error) { const u = t.error.url; t.error = null; go(t, u); }
    else if (a === 'hard') wc.reloadIgnoringCache(); else wc.reload();
  }
}

function handleKey(i, from) {
  if (i.type !== 'keyDown') return false;
  const c = i.control || i.meta;
  const k = String(i.key || '').toLowerCase();
  const act = (fn) => { fn(); return true; };
  if (c && !i.shift && !i.alt && k === 't') return act(() => newTab());
  if (c && !i.shift && k === 'w') return act(() => S.active && closeTab(S.active));
  if (c && i.shift && k === 't') return act(reopenClosed);
  if (c && k === 'tab') return act(() => cycle(i.shift ? -1 : 1));
  if (c && !i.shift && !i.alt && /^[1-9]$/.test(i.key)) return act(() => nth(+i.key));
  if ((c && k === 'l') || (i.alt && k === 'd') || k === 'f6') return act(focusOmni);
  if ((c && k === 'r') || k === 'f5') return act(() => navAct(i.shift || c && k === 'f5' ? 'hard' : 'reload'));
  if (i.alt && k === 'arrowleft') return act(() => navAct('back'));
  if (i.alt && k === 'arrowright') return act(() => navAct('fwd'));
  if (c && !i.shift && k === 'f') return act(openFind);
  if (c && (k === '=' || k === '+')) return act(() => zoom(0.5));
  if (c && k === '-') return act(() => zoom(-0.5));
  if (c && k === '0') return act(() => zoom(0));
  if (k === 'f11') return act(() => alive(win) && win.setFullScreen(!win.isFullScreen()));
  if (c && i.shift && k === 'm') return act(() => (S.match.on ? exitMatch() : enterMatch('manual')));
  if (from === 'page' && (k === 'f12' || (c && i.shift && k === 'i'))) return act(() => { const t = activeTab(); if (t && t.view) t.view.webContents.openDevTools({ mode: 'detach' }); });
  if (from === 'page' && c && k === 'p') return act(() => { const t = activeTab(); if (t && t.view) t.view.webContents.print(); });
  if (k === 'escape' && S.fullscreen) return act(() => { exitPageFullscreen(); setFullscreen(false); });
  if (k === 'escape' && S.pop && from !== 'shell') return act(closePop);
  return false;
}

function pageMenu(t, wc, p) {
  const items = [];
  const sep = { type: 'separator' };
  if (p.misspelledWord) {
    (p.dictionarySuggestions || []).slice(0, 4).forEach((s) => items.push({ label: s, click: () => wc.replaceMisspelling(s) }));
    items.push({ label: 'Add to dictionary', click: () => wc.session.addWordToSpellCheckerDictionary(p.misspelledWord) }, sep);
  }
  if (p.linkURL && !p.linkURL.startsWith('javascript:')) {
    items.push({ label: 'Open link in new tab', click: () => addTab({ url: p.linkURL }, { activate: false, after: t }) },
      { label: 'Copy link address', click: () => clipboard.writeText(p.linkURL) }, sep);
  }
  if (p.mediaType === 'image' && p.srcURL) {
    items.push({ label: 'Open image in new tab', click: () => addTab({ url: p.srcURL }, { activate: false, after: t }) },
      { label: 'Copy image', click: () => wc.copyImageAt(p.x, p.y) },
      { label: 'Save image as…', click: () => wc.downloadURL(p.srcURL) }, sep);
  }
  if (p.isEditable) {
    items.push({ role: 'undo' }, { role: 'redo' }, sep, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }, sep);
  } else if (p.selectionText && p.selectionText.trim()) {
    const s = p.selectionText.trim();
    const engine = ENGINES[settings.data.search] || ENGINES.google;
    items.push({ role: 'copy' }, { label: 'Search ' + engine.name + ' for “' + (s.length > 24 ? s.slice(0, 24) + '…' : s) + '”', click: () => addTab({ url: resolveInput(s).url }, { after: t }) }, sep);
  }
  items.push(
    { label: 'Back', enabled: wc.navigationHistory.canGoBack(), click: () => wc.navigationHistory.goBack() },
    { label: 'Forward', enabled: wc.navigationHistory.canGoForward(), click: () => wc.navigationHistory.goForward() },
    { label: 'Reload', click: () => wc.reload() }, sep,
    { label: 'Inspect', click: () => wc.inspectElement(p.x, p.y) }
  );
  Menu.buildFromTemplate(items).popup({ window: win });
}

function popupOptions() {
  return { width: 520, height: 700, autoHideMenuBar: true, backgroundColor: '#FFFFFF', title: 'Solby', webPreferences: { partition: PARTITION, sandbox: true, contextIsolation: true, nodeIntegration: false } };
}

// Sign-in popups keep window.opener; their title always shows the real host.
function wirePopup(pw) {
  pw.setMenuBarVisibility(false);
  const wc = pw.webContents;
  const title = () => { if (!pw.isDestroyed()) pw.setTitle((hostOf(wc.getURL()) || 'Solby') + ' — Solby'); };
  wc.on('did-navigate', (_e, url) => { title(); if (signin.isRejected(url)) signinRefused(wc, url); });
  watchSignin(wc);
  wc.on('page-title-updated', (e) => { e.preventDefault(); title(); });
  wc.setWindowOpenHandler((d) => { addTab({ url: d.url }); return { action: 'deny' }; });
}

// ---------- Google sign-in (see signin.js) ----------
const signinWc = new Map(); // webContents id → 'chromeless' | 'firefox' while it shows Google's sign-in host
const signinMode = () => (settings.data.googleUa === 'firefox' ? 'firefox' : 'chromeless');
const signinUA = (mode) => (mode === 'firefox' ? signin.firefox(process.platform, now()) : signin.chromeless(UA));

// The name a page sees (navigator.userAgent) and the name its requests carry must match.
// Chromium reloads the page when the name changes during a load, so Solby changes it only between loads:
// right before its own loadURL, or by restarting a link or redirect that crosses the sign-in boundary.
function applySignin(wc, url) {
  if (!alive(wc)) return;
  const want = signin.isSignin(url) ? signinUA(signinMode()) : UA;
  if (wc.getUserAgent() !== want) wc.setUserAgent(want);
}

function watchSignin(wc) {
  const underSigninName = () => wc.getUserAgent() !== UA;
  const restart = (e, url) => { e.preventDefault(); setImmediate(() => { if (alive(wc)) { applySignin(wc, url); wc.loadURL(url).catch(() => {}); } }); };
  // Into the sign-in page: links there are plain GETs, so restart them under the sign-in name.
  // Out of it to Google's own services (Gmail, YouTube): plain GETs too, restart them under the usual name.
  // Out of it to any other site: a form may be posting the sign-in result (Sign in with Google), so let it go.
  wc.on('will-navigate', (e) => {
    const into = signin.isSignin(e.url);
    if (into ? !underSigninName() : underSigninName() && signin.isGoogleService(e.url)) restart(e, e.url);
  });
  // Redirects crossing the boundary (Gmail → sign-in, sign-in → Gmail) are GETs: restart them both ways.
  wc.on('will-redirect', (e) => { if (e.isMainFrame && signin.isSignin(e.url) !== underSigninName()) restart(e, e.url); });
  // Requests of the page follow the page that is shown.
  wc.on('did-navigate', (_e, url) => { if (signin.isSignin(url)) signinWc.set(wc.id, signinMode()); else signinWc.delete(wc.id); });
  // A page that left the sign-in host by itself gets the usual name back once it has loaded.
  wc.on('did-stop-loading', () => applySignin(wc, wc.getURL()));
  wc.once('destroyed', () => signinWc.delete(wc.id));
}

// Google showed "Couldn't sign you in": try once more looking like Firefox, then just explain.
function signinRefused(wc, url) {
  if (settings.data.googleUa !== 'firefox') {
    settings.data.googleUa = 'firefox';
    settings.save();
    toast('Google didn’t accept Solby. Trying again in Firefox mode…', 'i-shield');
    const next = signin.retryUrl(url);
    setTimeout(() => { if (alive(wc)) { applySignin(wc, next); wc.loadURL(next); } }, 600);
  } else {
    toast('Google refused this sign-in again. Wait a few minutes and try once more.', 'i-info');
  }
}

// ---------- session: protocol, permissions, downloads, quiet ----------
function setupSession() {
  ses = session.fromPartition(PARTITION);
  UA = signin.reduceUA(app.userAgentFallback);
  ses.setUserAgent(UA);
  ses.cookies.on('changed', (_e, c) => { if (/(^|\.)google\.com$/.test(String(c.domain || '')) && /SID$/.test(c.name)) refreshAccount(); });
  // Google's sign-in host gets the sign-in name in the request headers too (main document and its own requests).
  ses.webRequest.onBeforeSendHeaders({ urls: signin.hookUrls() }, (d, cb) => {
    const mode = d.resourceType === 'mainFrame' ? (signin.isSignin(d.url) ? signinMode() : null) : signinWc.get(d.webContentsId) || null;
    if (!mode) return cb({});
    const h = {};
    for (const [k, v] of Object.entries(d.requestHeaders)) {
      if (/^user-agent$/i.test(k) || (mode === 'firefox' && /^sec-ch-ua/i.test(k))) continue;
      h[k] = v;
    }
    h['User-Agent'] = signinUA(mode);
    cb({ requestHeaders: h });
  });
  try { ses.setSpellCheckerLanguages(['en-US']); } catch (e) { /* no dictionary */ }
  ses.registerPreloadScript({ type: 'frame', id: 'solby-page', filePath: path.join(SRC, 'preload', 'page.js') });

  const PAGES = path.join(SRC, 'pages');
  const ASSETS = path.join(SRC, 'renderer');
  ses.protocol.handle('solby', (req) => {
    const u = new URL(req.url);
    let base = PAGES;
    let rel = u.pathname === '/' ? u.hostname + '.html' : u.pathname.slice(1);
    if (u.hostname === 'assets') base = ASSETS;
    else if (!['today', 'blocked', 'error'].includes(u.hostname)) return new Response('Not found', { status: 404 });
    if (!/^[a-z0-9][a-z0-9._/-]*$/i.test(rel) || rel.includes('..')) return new Response('Not found', { status: 404 });
    const file = path.join(base, rel);
    if (!fs.existsSync(file)) return new Response('Not found', { status: 404 });
    return net.fetch(pathToFileURL(file).toString());
  });

  const ALWAYS = new Set(['fullscreen', 'pointerLock', 'clipboard-sanitized-write', 'mediaKeySystem', 'keyboardLock', 'speaker-selection']);
  const kindOf = (perm, d) => {
    if (perm === 'media') {
      const m = (d && d.mediaTypes) || [];
      return m.includes('video') && m.includes('audio') ? 'camMic' : m.includes('video') ? 'cam' : m.includes('audio') ? 'mic' : null;
    }
    if (perm === 'openExternal') { try { return 'external:' + new URL(d.externalURL).protocol.replace(':', ''); } catch (e) { return null; } }
    return { geolocation: 'geo', notifications: 'notify', 'display-capture': 'screen', midiSysex: 'midi', 'clipboard-read': 'clipboard' }[perm] || null;
  };
  ses.setPermissionRequestHandler((wc, perm, cb, d) => {
    if (ALWAYS.has(perm)) return cb(true);
    const url = (d && d.requestingUrl) || wc.getURL();
    const origin = originOf(url);
    if (!origin || isInternal(url)) return cb(false);
    const kind = kindOf(perm, d);
    if (!kind) return cb(false);
    const prev = settings.data.perms[origin + '|' + kind];
    if (prev) return cb(prev === 'allow');
    const t = byWc.get(wc.id);
    if (!t) return cb(false);
    S.perms.push({ id: ++permSeq, tabId: t.id, origin, kind, cb, external: d && d.externalURL });
    broadcast();
  });
  ses.setPermissionCheckHandler((wc, perm, origin, d) => {
    if (ALWAYS.has(perm)) return true;
    const P = settings.data.perms;
    if (perm === 'media') { const k = d && d.mediaType === 'video' ? 'cam' : 'mic'; return P[origin + '|' + k] === 'allow' || P[origin + '|camMic'] === 'allow'; }
    const kind = kindOf(perm, d || {});
    return !!kind && P[origin + '|' + kind] === 'allow';
  });
  ses.setDisplayMediaRequestHandler((req, cb) => {
    const wc = req.frame ? webContents.fromFrame(req.frame) : null;
    const t = wc && byWc.get(wc.id);
    const origin = originOf(req.securityOrigin || (req.frame && req.frame.url) || '');
    if (!t || !origin) return cb({});
    const share = (ok) => {
      if (!ok) return cb({});
      desktopCapturer.getSources({ types: ['screen'] }).then((s) => cb(s[0] ? { video: s[0], audio: process.platform === 'win32' ? 'loopback' : undefined } : {})).catch(() => cb({}));
    };
    S.perms.push({ id: ++permSeq, tabId: t.id, origin, kind: 'screen', cb: share, once: true });
    broadcast();
  });

  ses.on('will-download', (_e, item, wc) => {
    const dir = app.getPath('downloads');
    const name = item.getFilename() || 'download';
    let file = path.join(dir, name);
    const ext = path.extname(name), stem = path.basename(name, ext);
    for (let n = 1; fs.existsSync(file) && n < 500; n++) file = path.join(dir, stem + ' (' + n + ')' + ext);
    const d = { id: ++dlSeq, name: path.basename(file), file, url: item.getURL(), ref: wc ? wc.getURL() : '', total: item.getTotalBytes(), got: 0, state: 'progressing', risky: guard.risky(name), item, at: now() };
    // A program goes to a holding file that can't run (.solby-hold) and reaches Downloads only after "Keep".
    // Pausing alone is not enough: a small file can finish before the pause takes hold.
    if (d.risky) { d.hold = path.join(app.getPath('temp'), 'solby-' + process.pid + '-' + d.id + '.solby-hold'); d.state = 'asking'; }
    item.setSavePath(d.hold || file);
    S.downloads.unshift(d);
    if (!d.risky && S.match.on) { item.pause(); d.byMatch = true; S.match.dl++; }
    item.on('updated', (_ev, st) => {
      d.got = item.getReceivedBytes();
      d.total = item.getTotalBytes();
      if (d.state !== 'asking') d.state = st === 'interrupted' ? 'interrupted' : item.isPaused() ? 'paused' : 'progressing';
      broadcast();
    });
    item.once('done', (_ev, st) => {
      d.item = null;
      d.fetched = st;
      if (d.state === 'asking' && st === 'completed') { broadcast(); return; }
      finishDownload(d, st);
    });
    broadcast();
  });

  quiet = new Quiet({
    ses, dir: app.getPath('userData'), fetch: (u, o) => net.fetch(u, o),
    isOn: () => settings.data.quietOn,
    skip: (d) => { const t = byWc.get(d.webContentsId); const site = siteOf(t ? t.url : d.referrer || ''); return !!site && settings.data.support.includes(site); },
    skipSender: (wc, url) => { const t = wc && byWc.get(wc.id); const site = siteOf(t ? t.url : url); return !!site && settings.data.support.includes(site); },
    onMainFrame: (d) => guardMainFrame(d),
    onBlocked: (wcId, kind) => {
      const t = byWc.get(wcId);
      if (t) t[kind] += 1;
      today()[kind] += 1;
      if (S.match.on) S.match[kind] += 1;
      settings.save();
      broadcast();
    }
  });
}

function finishDownload(d, st) {
  if (st === 'completed' && d.hold) {
    try { fs.renameSync(d.hold, d.file); } catch (e) { try { fs.copyFileSync(d.hold, d.file); fs.unlinkSync(d.hold); } catch (e2) { st = 'interrupted'; } }
  }
  d.hold = null;
  d.state = st;
  if (st === 'completed') { guard.markOfTheWeb(d.file, d.url, d.ref); toast('Downloaded ' + d.name, 'i-download'); }
  broadcast();
}

function dropHeld(d) {
  if (d.item) { try { d.item.cancel(); } catch (e) { /* already done */ } }
  if (d.hold) { try { fs.unlinkSync(d.hold); } catch (e) { /* not written yet */ } }
  d.hold = null;
  d.state = 'cancelled';
}

// Link clicks and redirects: the Guard runs before the page is fetched.
function guardMainFrame(d) {
  if (!/^https?:/i.test(d.url)) return false;
  const v = guard.check(d.url, settings.data.allowHosts);
  if (!v) return false;
  const t = byWc.get(d.webContentsId);
  setImmediate(() => {
    if (t) { block(t, d.url, v); return; }
    const wc = webContents.fromId(d.webContentsId);
    const pw = wc && BrowserWindow.fromWebContents(wc);
    if (pw && pw !== win && !pw.isDestroyed()) pw.close();
    toast('Solby stopped a page that looks like ' + v.brand + ': ' + v.host, 'i-alert');
  });
  return true;
}

// ---------- IPC ----------
function fromChrome(e) {
  return alive(win) && (e.sender === win.webContents || (overlay && e.sender === overlay.webContents));
}

function on(channel, fn) {
  ipcMain.on(channel, (e, data) => { if (fromChrome(e)) { try { fn(data, e); } catch (err) { console.error('[ipc]', channel, err); } } });
}

function onPage(channel, fn, invoke) {
  const ok = (e) => !!(e.senderFrame && e.senderFrame.url && e.senderFrame.url.startsWith('solby://'));
  if (invoke) ipcMain.handle(channel, (e, data) => (ok(e) ? fn(data, e) : null));
  else ipcMain.on(channel, (e, data) => { if (ok(e)) fn(data, e); });
}

function setupIpc() {
  on('layout', (d) => {
    // While a video is full screen the frame is hidden, so what it measures is not the sheet: keep the last real one.
    if (S.fullscreen) return;
    if (d && d.sheet) S.sheet = d.sheet;
    if (d && d.anchors) S.anchors = d.anchors;
    layout();
    broadcast();
  });
  on('tab:new', (d) => newTab(d && d.url));
  on('tab:select', (id) => select(id));
  on('tab:close', (id) => closeTab(id));
  on('tab:pin', (id) => togglePin(id));
  on('nav', (a) => navAct(a));
  on('omni:input', (text) => {
    const items = suggest(text);
    if (!items.length) { if (S.pop && S.pop.kind === 'suggest') closePop(); return; }
    S.pop = { kind: 'suggest', mode: 'float', key: 'suggest', anchor: S.anchors.omni || null, data: { items, hi: 0, text }, focus: false };
    broadcast();
  });
  on('omni:hi', (delta) => {
    if (!S.pop || S.pop.kind !== 'suggest') return;
    const n = S.pop.data.items.length;
    S.pop.data.hi = (S.pop.data.hi + delta + n) % n;
    S.pop.data.moved = true;
    broadcast();
  });
  on('omni:enter', (text) => {
    const pop = S.pop && S.pop.kind === 'suggest' ? S.pop : null;
    if (pop && (pop.data.moved || pop.data.text === text) && pop.data.items[pop.data.hi]) return pickSuggestion(pop.data.items[pop.data.hi]);
    const r = resolveInput(text);
    S.pop = null;
    if (r) openFromOmni(r.url);
    broadcast();
  });
  on('omni:pick', (i) => { if (S.pop && S.pop.kind === 'suggest') pickSuggestion(S.pop.data.items[i]); });
  on('omni:blur', () => setTimeout(() => { if (S.pop && S.pop.kind === 'suggest') closePop(); }, 180));
  on('pop', (d) => openPop(d.kind, d.anchor, d.data));
  on('acct', (d) => {
    const a = d && d.action;
    const URLS = {
      signin: 'https://accounts.google.com/ServiceLogin?continue=' + encodeURIComponent('https://myaccount.google.com/'),
      gmail: 'https://mail.google.com/mail/', youtube: 'https://www.youtube.com/', drive: 'https://drive.google.com/',
      manage: 'https://myaccount.google.com/', signout: 'https://accounts.google.com/Logout?continue=' + encodeURIComponent('https://www.google.com/')
    };
    closePop();
    if (URLS[a]) return addTab({ url: URLS[a] });
    if (a === 'lobby') {
      const t = S.tabs.find((x) => hostOf(x.url) === hostOf(LOBBY_URL));
      if (t) select(t.id); else addTab({ url: LOBBY_URL, title: 'Lobby', pinned: true });
    }
  });
  on('pop:close', () => closePop());
  on('overlay:size', (r) => { if (r && r.key === S.layerKey) { overlayAttach(r); if (r.focus) overlay.webContents.focus(); } });
  on('win', (a) => {
    if (!alive(win)) return;
    if (a === 'min') win.minimize();
    else if (a === 'max') { if (win.isMaximized()) win.unmaximize(); else win.maximize(); }
    else if (a === 'close') win.close();
  });
  on('yesterday:restore', (id) => { closePop(); restore(id); });
  on('sky:set', (pick) => { settings.data.skyPick = pick; settings.save(); broadcast(); });
  on('place:set', (key) => { if (sun.PLACES[key]) { settings.data.place = key; settings.save(); broadcast(); } });
  on('search:set', (key) => { if (ENGINES[key]) { settings.data.search = key; settings.save(); broadcast(); } });
  on('quiet:toggle', () => { settings.data.quietOn = !settings.data.quietOn; settings.save(); broadcast(); });
  on('quiet:support', () => {
    const t = activeTab();
    const site = t && siteOf(t.url);
    if (!site) return;
    const list = settings.data.support;
    settings.data.support = list.includes(site) ? list.filter((x) => x !== site) : list.concat([site]);
    settings.save();
    if (t.view) t.view.webContents.reload();
    broadcast();
  });
  on('vol:set', (d) => { const t = tabById(d && d.id); if (t) setVolume(t, d); });
  on('match', (want) => { closePop(); if (want) enterMatch('manual'); else exitMatch(); });
  on('match:auto', () => { settings.data.matchAuto = !settings.data.matchAuto; settings.save(); broadcast(); });
  on('rest:toggle', () => { settings.data.rest = !settings.data.rest; settings.save(); broadcast(); });
  on('summary:close', () => { S.summary = null; broadcast(); });
  on('dl', (d) => {
    const x = S.downloads.find((y) => y.id === (d && d.id));
    if (!x) return;
    if (d.action === 'open') shell.openPath(x.file);
    else if (d.action === 'show') shell.showItemInFolder(x.file);
    else if (d.action === 'cancel' && x.item) x.item.cancel();
    else if (d.action === 'keep' && x.state === 'asking') { if (x.item) x.state = 'progressing'; else finishDownload(x, x.fetched || 'interrupted'); }
    else if (d.action === 'discard' && x.state === 'asking') dropHeld(x);
    else if (d.action === 'clear') S.downloads = S.downloads.filter((y) => y.item);
    broadcast();
  });
  on('perm', (d) => {
    const p = S.perms.find((x) => x.id === (d && d.id));
    if (!p) return;
    S.perms = S.perms.filter((x) => x !== p);
    if (d.remember && !p.once) { settings.data.perms[p.origin + '|' + p.kind] = d.allow ? 'allow' : 'block'; settings.save(); }
    p.cb(!!d.allow);
    broadcast();
  });
  on('site:reset', () => {
    const t = activeTab();
    const o = t && originOf(t.url);
    if (!o) return;
    Object.keys(settings.data.perms).forEach((k) => { if (k.startsWith(o + '|')) delete settings.data.perms[k]; });
    settings.save();
    toast('Permissions reset for ' + hostOf(o), 'i-shield-ok');
  });
  on('guard', (a) => {
    const t = activeTab();
    if (!t || !t.blocked) return;
    const v = t.blocked;
    if (a === 'real') go(t, 'https://' + v.real + '/');
    else if (a === 'anyway') { settings.data.allowHosts.push(v.host); settings.save(); go(t, t.url); }
    else if (a === 'close') closeTab(t.id);
  });
  on('find', (d) => {
    const t = S.find && tabById(S.find.tabId);
    if (!t || !t.view) return;
    const text = String((d && d.text) || '');
    S.find.text = text;
    if (!text) { t.view.webContents.stopFindInPage('clearSelection'); S.find.at = 0; S.find.of = 0; broadcast(); return; }
    t.view.webContents.findInPage(text, { forward: !(d && d.dir === -1), findNext: !!(d && d.next) });
  });
  on('find:close', () => closePop());
  on('zoom', (step) => zoom(step));
  // Windows doesn't let apps make themselves the default: open the page in Settings where the person picks Solby.
  on('default-browser', () => { shell.openExternal('ms-settings:defaultapps?registeredAppUser=Solby').catch(() => shell.openExternal('ms-settings:defaultapps').catch(() => {})); });
  on('devtools', () => { const t = activeTab(); if (t && t.view) t.view.webContents.openDevTools({ mode: 'detach' }); });

  // internal pages (solby://)
  onPage('page:today', (_d, e) => todayData(e.sender), true);
  onPage('page:info', (_d, e) => { const t = byWc.get(e.sender.id); return t ? { url: t.url, host: hostOf(t.url), blocked: t.blocked || null, error: t.error || null, phase: sky(now()).phase } : null; }, true);
  onPage('page:focus', (text) => focusOmni(typeof text === 'string' ? text.slice(0, 200) : ''));
  onPage('page:go', (d, e) => {
    const url = d && typeof d.url === 'string' ? d.url : '';
    if (!/^https?:\/\//i.test(url)) return;
    const t = byWc.get(e.sender.id);
    if (d.tab || !t) addTab({ url }); else go(t, url);
  });
  onPage('page:hide', (origin) => {
    if (typeof origin !== 'string' || !/^https?:\/\//.test(origin)) return;
    settings.data.hiddenSites = [...new Set([...(settings.data.hiddenSites || []), origin])].slice(-200);
    settings.save();
  });
  onPage('page:yesterday', () => openPop('y', S.anchors.y));
  onPage('page:open', (id) => select(id));
  onPage('page:restore', (id) => restore(id));
  onPage('page:retry', (_d, e) => { const t = byWc.get(e.sender.id); if (t) { const u = t.error ? t.error.url : t.url; t.error = null; go(t, u); } });

  // volume booster in every frame
  ipcMain.handle('vol:get', (e) => { const t = byWc.get(e.sender.id); if (!t) return null; const v = volOf(t); return { gain: v.vol / 100, clear: v.clear }; });
  ipcMain.on('vol:limited', (e) => { const t = byWc.get(e.sender.id); if (t && !t.limited) { t.limited = true; broadcast(); } });
}

function todayData() {
  const n = now();
  const d = sun.day(n, settings.data.place);
  return {
    now: n, phase: sky(n).phase, pick: settings.data.skyPick, place: d.place.name, rise: d.rise, set: d.set, start: d.start, end: d.end,
    tiles: tiles.top(hist.data.items, { now: n, hidden: settings.data.hiddenSites || [], limit: 10 }),
    engine: (ENGINES[settings.data.search] || ENGINES.google).name,
    yesterday: saved.data.yesterday.length,
    rest: settings.data.rest, quiet: { ads: today().ads, trk: today().trk, on: settings.data.quietOn }
  };
}

// ---------- smoke run (development only: SOLBY_SMOKE=1) ----------
// Walks through the main screens, writes the state of each step to SOLBY_SMOKE_OUT and,
// when SOLBY_SMOKE_SHOTS names a folder, takes an X screenshot of every step (ImageMagick "import").
function smoke() {
  const out = process.env.SOLBY_SMOKE_OUT || path.join(os.tmpdir(), 'solby-smoke.json');
  const dir = process.env.SOLBY_SMOKE_SHOTS || '';
  // Test files of its own, so the walk-through runs on any machine.
  const files = path.join(app.getPath('userData'), 'smoke-files');
  fs.mkdirSync(files, { recursive: true });
  fs.writeFileSync(path.join(files, 'page.html'), '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Tallinn winter notes</title><style>body{font:16px/1.6 Georgia,serif;margin:0;color:#222}header{height:220px;background:linear-gradient(135deg,#2c3e66,#8fa6d8)}main{max-width:720px;margin:40px auto;padding:0 24px}</style></head><body><header></header><main><h1>Tallinn in December</h1><p>The sun rises a little after nine and sets before half past three.</p></main></body></html>');
  fs.writeFileSync(path.join(files, 'perm.html'), '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Notifications test</title></head><body><h1>Asks to show notifications</h1><script>Notification.requestPermission();</script></body></html>');
  fs.writeFileSync(path.join(files, 'photo.jpg.exe'), 'MZ test file, not a program');
  const fileUrl = (name) => pathToFileURL(path.join(files, name)).toString();
  const testPage = process.env.SOLBY_SMOKE_PAGE || fileUrl('page.html');
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const shot = (name) => new Promise((res) => {
    if (!dir) return res();
    require('child_process').execFile('import', ['-window', 'root', path.join(dir, name + '.png')], () => res());
  });
  const shell = (js) => (alive(win) ? win.webContents.executeJavaScript(js).catch((e) => e.message) : null);
  const log = [];
  const step = async (name, fn, ms = 1600) => {
    try { if (fn) await fn(); } catch (e) { log.push({ name, error: e.message }); }
    await wait(ms);
    const L = computeLayer();
    log.push({ name, layer: L && L.kind, overlayOn: S.overlayOn, tabs: S.tabs.map((t) => (t.id === S.active ? '*' : '') + (t.title || t.url)).join(' | ') });
    await shot(name);
  };
  (async () => {
    await wait(4000);
    if (process.env.SOLBY_SIGNIN_TEST) {
      // Google sign-in mechanics against a local stand-in (SOLBY_SIGNIN_TEST=127.0.0.1:port).
      const host = process.env.SOLBY_SIGNIN_TEST, port = host.split(':')[1];
      const look = async (name, t) => {
        const wc = t.view.webContents;
        const js = await wc.executeJavaScript('JSON.stringify({ ua: navigator.userAgent, uad: !!navigator.userAgentData })').catch((e) => e.message);
        log.push({ name, url: wc.getURL(), wcUA: wc.getUserAgent(), js, mode: settings.data.googleUa || 'chromeless' });
      };
      const t = addTab({ url: 'http://localhost:' + port + '/start' });
      await wait(1500); await look('start', t);
      go(t, 'http://' + host + '/signin'); await wait(2000); await look('signin', t);
      go(t, 'http://localhost:' + port + '/after'); await wait(1500); await look('after', t);
      go(t, 'http://' + host + '/v3/signin/rejected?continue=' + encodeURIComponent('https://mail.google.com/mail/')); await wait(3500); await look('retried', t);
      await t.view.webContents.executeJavaScript("location.href = 'http://localhost:" + port + "/clicked'"); await wait(1500); await look('clicked', t);
      go(t, 'http://localhost:' + port + '/mail'); await wait(1500); await look('mail', t);
      go(t, 'http://localhost:' + port + '/go-in'); await wait(1800); await look('redir-in', t);
      await t.view.webContents.executeJavaScript("location.href = 'http://" + host + "/go-out'"); await wait(1800); await look('redir-out', t);
      fs.writeFileSync(out, JSON.stringify({ log }, null, 1));
      app.quit();
      return;
    }
    if (!hist.data.items.length) {
      const seed = [['https://mail.google.com/mail/u/0/', 'Inbox - Gmail', 9], ['https://www.youtube.com/', 'YouTube', 8], ['https://github.com/LGF5411/lobby', 'LGF5411/lobby', 6],
        ['https://app.lobby-voice.online/', 'Lobby', 6], ['https://store.steampowered.com/', 'Welcome to Steam', 5], ['https://www.err.ee/', 'ERR uudised', 4],
        ['https://bolt.eu/et-ee/', 'Bolt', 3], ['https://www.figma.com/files', 'Figma', 3], ['https://en.wikipedia.org/wiki/Tallinn', 'Tallinn - Wikipedia', 2], ['https://www.rimi.ee/', 'Rimi', 2]];
      seed.forEach(([u, t, v]) => hist.data.items.push({ u, t, v, l: now() - v * 3600000 }));
      S.tabs.forEach((t) => { if (t.view && isInternal(t.view.webContents.getURL())) t.view.webContents.send('solby:refresh'); });
      await wait(800);
    }
    await step('01-today', null, 0);
    await step('02-menu', () => openPop('menu', S.anchors.menu));
    await step('03-quiet', () => { closePop(); openPop('quiet', S.anchors.quiet); });
    await step('04-sky', () => { closePop(); openPop('sky', S.anchors.sky); });
    await step('04b-acct', () => { closePop(); openPop('acct', S.anchors.acct); });
    await step('04c-acct-in', () => { closePop(); setAccount({ name: 'Andrii', email: 'andrii.example@gmail.com', photo: null, more: 0 }); openPop('acct', S.anchors.acct); });
    await step('05-suggest', () => { closePop(); return shell("(() => { const q = document.getElementById('q'); q.focus(); q.value = 'steam'; q.dispatchEvent(new Event('input')); return 1; })()"); });
    await step('06-guard', () => { closePop(); return shell("document.getElementById('q').blur()").then(() => { const t = activeTab(); go(t, 'https://steamcommunlty.com/tradeoffer/new'); }); }, 2200);
    await step('07-page', () => addTab({ url: testPage }), 2500);
    await step('07b-fullscreen', () => { setAccount(null); const wc = activeTab().view.webContents; return wc.executeJavaScript('document.documentElement.requestFullscreen().then(() => 1, (e) => e.message)', true); }, 2000);
    await step('07c-left-fullscreen', () => activeTab().view.webContents.executeJavaScript('document.exitFullscreen().then(() => 1, (e) => e.message)', true), 2000);
    await step('08-site', () => openPop('site', S.anchors.site));
    await step('09-error', () => { closePop(); addTab({ url: 'https://unreachable.solby.invalid/' }); }, 3000);
    await step('10-match', () => enterMatch('manual'), 2500);
    await step('11-summary', () => exitMatch(), 2500);
    await step('11b-yesterday', () => {
      S.summary = null;
      const at = now() - 86400000;
      saved.data.yesterday = [
        { id: 'y1', url: 'https://www.err.ee/', title: 'ERR uudised', favicon: null, at },
        { id: 'y2', url: 'https://github.com/LGF5411/lobby', title: 'LGF5411/lobby: voice for gamers', favicon: null, at },
        { id: 'y3', url: 'https://store.steampowered.com/app/730/', title: 'Counter-Strike 2 on Steam', favicon: null, at }
      ];
      openPop('y', S.anchors.y);
    });
    await step('11c-download', async () => {
      closePop();
      const t = activeTab();
      if (t && t.view) t.view.webContents.downloadURL(fileUrl('photo.jpg.exe'));
    }, 2500);
    await step('11d-perm', () => { S.downloads.forEach((d) => { if (d.state === 'asking') d.state = 'cancelled'; }); addTab({ url: process.env.SOLBY_SMOKE_PERM || fileUrl('perm.html') }); }, 3000);
    await step('11e-find', () => { S.perms = []; const t = S.tabs.find((x) => /page\.html$/.test(x.url)); if (t) select(t.id); openFind(); }, 1800);
    await step('11f-vol', () => { closePop(); const t = activeTab(); t.audible = true; openPop('vol', S.anchors.omni, { id: t.id }); }, 1800);
    await step('12-night', () => { S.summary = null; addTab({ url: HOME }); settings.data.skyPick = 'night'; broadcast(); }, 2500);
    await step('13-dawn', () => { settings.data.skyPick = 'dawn'; broadcast(); }, 2000);
    await step('14-dusk', () => { settings.data.skyPick = 'dusk'; broadcast(); }, 2000);
    fs.writeFileSync(out, JSON.stringify({ log, tabs: snapshot().tabs.map((t) => ({ title: t.title, url: t.url, pinned: t.pinned })), quiet: snapshot().quiet }, null, 1));
    app.quit();
  })();
}

// ---------- app ----------
app.whenReady().then(() => {
  loadStores();
  app.userAgentFallback = signin.reduceUA(app.userAgentFallback);
  setupSession();
  refreshAccount();
  setupIpc();
  createWindow();
  restoreSession();
  S.ready = true;
  save();
  quiet.install();
  games = new GameWatch({
    auto: () => settings.data.matchAuto,
    focused: () => alive(win) && win.isFocused(),
    onGame: (on) => { if (on) enterMatch('auto'); else if (S.match.on && S.match.reason === 'auto') exitMatch(); }
  });
  games.start();
  maybeRest();
  setInterval(() => { maybeRest(); broadcast(); }, 60000);
  const url = argUrl(process.argv);
  if (url) addTab({ url });
  if (SMOKE) smoke();
});

app.on('second-instance', (_e, argv) => {
  if (!alive(win)) return;
  if (win.isMinimized()) win.restore();
  win.focus();
  const url = argUrl(argv);
  if (url) addTab({ url });
});

// A link or a local page handed over by Windows (default-app launch, "Open with", a shortcut).
function argUrl(argv) {
  for (const a of (argv || []).slice(1)) {
    if (typeof a !== 'string' || a.startsWith('-')) continue;
    if (/^https?:\/\//i.test(a)) return a;
    if (/\.(html?|pdf|svg|txt)$/i.test(a)) { try { if (fs.existsSync(a)) return pathToFileURL(path.resolve(a)).toString(); } catch (e) { /* not a file */ } }
  }
  return null;
}

app.on('web-contents-created', (_e, wc) => {
  wc.on('will-attach-webview', (e) => e.preventDefault());
});

app.on('window-all-closed', () => app.quit());
app.on('before-quit', () => {
  if (S.match.on) S.tabs.forEach((t) => { if (t.slept && t.view) { try { os.setPriority(t.view.webContents.getOSProcessId(), os.constants.priority.PRIORITY_NORMAL); } catch (e) { /* ignore */ } } });
  S.downloads.forEach((d) => { if (d.hold) dropHeld(d); });
  if (settings) settings.save(true);
  if (saved) saved.save(true);
  if (hist) hist.save(true);
});
