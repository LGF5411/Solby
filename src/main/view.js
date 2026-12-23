'use strict';
// The window: the sky frame (shell), the page area and the overlay that carries everything Solby itself says.
// Also the one road from state to screen: broadcast() → snapshot → only the parts that changed.
const { app, BrowserWindow, WebContentsView, screen } = require('electron');
const path = require('path');
const C = require('./ctx');
const sun = require('./sun');
const { ENGINES, SPACES } = require('./settings');
const { S } = C;

const WIN = process.platform === 'win32';
const RADIUS = 12;
const GAP = 10; // between two pages side by side

// ---------- window ----------
// A window remembered on a monitor that is gone would open where nobody can see it.
function onScreen(b) {
  if (b.x == null || b.y == null) return {};
  const seen = screen.getAllDisplays().some((d) => {
    const a = d.workArea;
    return Math.min(b.x + b.w, a.x + a.width) - Math.max(b.x, a.x) > 120 && b.y >= a.y - 8 && b.y < a.y + a.height - 60;
  });
  return seen ? { x: b.x, y: b.y } : {};
}

function createWindow() {
  const w = C.saved.data.win || {};
  const area = screen.getPrimaryDisplay().workAreaSize;
  const size = { w: Math.min(w.w || 1360, Math.max(area.width, 760)), h: Math.min(w.h || 860, Math.max(area.height, 480)) };
  const night = sky(C.now()).phase === 'night';
  const win = new BrowserWindow(Object.assign({
    width: size.w, height: size.h, minWidth: 560, minHeight: 420,
    // On Windows the system draws the caption buttons over the sky, so Windows 11 snap layouts work.
    ...(WIN ? { titleBarStyle: 'hidden', titleBarOverlay: { color: '#00000000', symbolColor: night ? '#F3EEFF' : '#2A1D38', height: 34 } } : { frame: false }),
    backgroundColor: night ? '#201A45' : '#FCE3DA', show: false, title: 'Solby',
    icon: path.join(C.SRC, '..', 'build', 'icon.png'),
    webPreferences: { preload: path.join(C.SRC, 'preload', 'shell.js'), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false }
  }, onScreen({ x: w.x, y: w.y, w: size.w, h: size.h })));
  C.win = win;
  if (w.max) win.maximize();
  win.loadURL('solby://assets/shell.html');
  win.once('ready-to-show', () => win.show());
  win.webContents.on('did-finish-load', () => { sent = {}; broadcast(); const t = C.activeTab(); if (t && t.url === C.HOME) focusOmni(); });
  // The frame's own process died (out of memory): bring it back; the pages were not touched.
  win.webContents.on('render-process-gone', (_e, d) => { if (d.reason !== 'clean-exit' && !S.ending) setTimeout(() => { if (C.alive(win)) win.loadURL('solby://assets/shell.html'); }, 200); });
  win.webContents.on('context-menu', (_e, p) => C.fieldMenu(p, win.webContents));
  lockDown(win.webContents);
  win.webContents.on('before-input-event', (e, i) => { if (C.handleKey(i, 'shell')) e.preventDefault(); });
  const keep = C.debounce(() => {
    if (!C.alive(win) || win.isFullScreen() || win.isMinimized()) return;
    const b = win.getNormalBounds();
    C.saved.data.win = { w: b.width, h: b.height, x: b.x, y: b.y, max: win.isMaximized() };
    C.saved.save();
  }, 500);
  win.on('resize', () => { keep(); layout(); broadcast(); });
  win.on('move', keep);
  win.on('maximize', broadcast);
  win.on('unmaximize', broadcast);
  win.on('leave-full-screen', () => { S.f11 = false; if (S.fullscreen) { S.fullscreen = false; exitPageFullscreen(); attach(); broadcast(); relayoutShell(); } });
  win.on('focus', () => { broadcast(); const t = C.activeTab(); if (t && t.slept) C.wake(t); });
  if (WIN) win.hookWindowMessage(6, (w) => C.film.back(w.readUInt16LE(0))); // WM_ACTIVATE
  win.on('blur', () => { if (S.pop && S.pop.kind === 'ctx') closePop(); broadcast(); });
  win.on('close', (e) => { if (C.askBeforeQuit()) e.preventDefault(); });
  win.on('session-end', () => C.flushStores()); // Windows is shutting down and won't wait
  win.on('closed', () => { S.ending = true; C.win = null; S.tabs.forEach((t) => C.destroyView(t)); BrowserWindow.getAllWindows().forEach((w2) => w2.destroy()); });

  const overlay = new WebContentsView({ webPreferences: { preload: path.join(C.SRC, 'preload', 'shell.js'), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false } });
  C.overlay = overlay;
  overlay.setBackgroundColor('#00000000');
  overlay.webContents.loadURL('solby://assets/overlay.html');
  lockDown(overlay.webContents);
  overlay.webContents.on('render-process-gone', (_e, d) => {
    if (d.reason === 'clean-exit' || S.ending) return;
    overlayDetach();
    S.pop = null;
    S.overlayReady = false;
    S.layerKey = '';
    setTimeout(() => { if (!overlay.webContents.isDestroyed()) overlay.webContents.loadURL('solby://assets/overlay.html'); }, 200);
  });
  overlay.webContents.on('blur', C.pwSettle);
  overlay.webContents.on('context-menu', (_e, p) => C.fieldMenu(p, overlay.webContents));
  overlay.webContents.on('before-input-event', (e, i) => { if (C.handleKey(i, 'overlay')) e.preventDefault(); });
  overlay.webContents.on('did-finish-load', () => { S.overlayReady = true; S.layerKey = ''; sent = {}; broadcast(); });
}

function lockDown(wc) {
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  wc.on('will-navigate', (e) => e.preventDefault());
}

// ---------- layout ----------
const px = (r) => ({ x: Math.round(r.x), y: Math.round(r.y), width: Math.max(0, Math.round(r.w)), height: Math.max(0, Math.round(r.h)) });

function put(t, r, radius) {
  if (!t || !t.view) return;
  t.view.setBounds(px(r));
  if (t.view.setBorderRadius) t.view.setBorderRadius(radius);
}

function layout() {
  if (!C.alive(C.win)) return;
  const t = C.activeTab();
  if (!t || !t.view) return;
  if (S.fullscreen) {
    const [w, h] = C.win.getContentSize();
    put(t, { x: 0, y: 0, w, h }, 0);
    C.film.sync();
    return;
  }
  const r = S.sheet;
  if (!r) return;
  const pair = C.splitPair();
  if (pair) {
    const left = Math.round((r.w - GAP) * S.split.at);
    put(pair[0], { x: r.x, y: r.y, w: left, h: r.h }, RADIUS);
    put(pair[1], { x: r.x + left + GAP, y: r.y, w: r.w - GAP - left, h: r.h }, RADIUS);
  } else put(t, r, RADIUS);
  C.film.sync();
}

// Which pages are on screen right now: the active one and, side by side, its partner.
function attach() {
  if (!C.alive(C.win)) return;
  const pair = S.fullscreen ? null : C.splitPair();
  const want = new Set((pair || [C.activeTab()]).filter((t) => t && t.view).map((t) => t.view));
  const have = new Set(C.win.contentView.children);
  for (const t of S.tabs) if (t.view && !want.has(t.view) && have.has(t.view)) C.win.contentView.removeChildView(t.view);
  for (const v of want) if (!have.has(v)) C.win.contentView.addChildView(v);
  raiseOverlay();
  layout();
  C.film.sync(); // without an active page layout() has nothing to do, but the films still have to go
}

function setFullscreen(on, host) {
  if (on === S.fullscreen) return;
  S.fullscreen = on;
  if (on) S.pop = null;
  if (C.alive(C.win)) C.win.setFullScreen(on);
  attach();
  // Say who took the screen, so a page can't pass itself off as Solby or Windows.
  if (on && host) toast(C.t('{host} is full screen. Esc to exit', { host }), 'i-full');
  broadcast();
  if (!on) relayoutShell();
}

// F11: the page alone on the screen, until F11 or Esc.
function toggleF11() { S.f11 = !S.fullscreen; setFullscreen(S.f11); if (S.f11) toast(C.t('F11 or Esc to exit full screen'), 'i-full'); }

// The frame measures itself only while it is visible; after a full-screen video it was covered,
// so ask it to measure again once the page is back inside the sheet.
function relayoutShell() {
  [60, 400].forEach((ms) => setTimeout(() => { if (C.alive(C.win)) C.win.webContents.send('relayout'); }, ms));
}

function exitPageFullscreen() {
  const t = C.activeTab();
  if (t && t.film) { C.film.tell(t, 'unfull'); return; }
  const wc = C.wcOf(C.activeTab());
  if (wc) wc.executeJavaScript('document.fullscreenElement ? document.exitFullscreen().catch(() => 0) : 0', true).catch(() => {});
}

// ---------- overlay ----------
function raiseOverlay() {
  if (!S.overlayOn || !C.alive(C.win)) return;
  C.win.contentView.addChildView(C.overlay); // adding a child again moves it to the top
}

function overlayAttach(r) {
  if (!C.alive(C.win) || !C.overlay) return;
  C.overlay.setBounds({ x: Math.round(r.x), y: Math.round(r.y), width: Math.max(1, Math.round(r.w)), height: Math.max(1, Math.round(r.h)) });
  if (!S.overlayOn) { C.win.contentView.addChildView(C.overlay); S.overlayOn = true; }
  C.film.sync();
}

function overlayDetach() {
  if (!S.overlayOn) return;
  if (C.overlay.webContents.isFocused()) setImmediate(focusPage);
  if (C.alive(C.win)) C.win.contentView.removeChildView(C.overlay);
  S.overlayOn = false;
  C.film.sync();
}

// One layer at a time. What the person opened wins; then what Solby needs to ask or say.
function computeLayer() {
  if (S.quitAsk) return { kind: 'quit', mode: 'float', key: 'quit' };
  const t = C.activeTab();
  const perm = t && S.perms.find((p) => p.tabId === t.id);
  const ask = S.downloads.find((d) => d.state === 'asking');
  // The find bar can stay open for hours: a question or a warning goes first, and the bar returns after it.
  const list = S.pwCard && S.pwCard.tabId === S.active && (!S.fullscreen || S.f11);
  const save = !S.fullscreen && C.pwSaveCard(t);
  // Cards about passwords only when the person has left the bar: Ctrl+F always opens it.
  const away = S.pop && S.pop.seen && (S.layerKey.startsWith('pw') || !C.overlay.webContents.isFocused());
  const urgent = perm || (t && t.blocked) || ask || (away && (list || save));
  if (S.pop && (!S.fullscreen || S.pop.kind === 'find') && !(S.pop.kind === 'find' && urgent)) return S.pop;
  if (perm) { const k = { screen: 'share', cert: 'cert', auth: 'login' }[perm.kind] || 'perm'; return { kind: k, mode: 'float', key: k + perm.id }; }
  if (t && t.blocked) return { kind: 'guard', mode: 'float', key: 'guard' + t.id + t.blocked.host };
  if (ask) return { kind: 'dlask', mode: 'float', key: 'dlask' + ask.id, data: { id: ask.id } };
  if (list) return { kind: 'pw', mode: 'float', key: 'pw' + S.pwCard.key, data: S.pwCard };
  // Somebody is correcting the name in the "Save?" card: a message must not take it away from under the hands.
  const busy = save && S.layerKey === 'pwsave:pwsave' + save.id && C.overlay.webContents.isFocused();
  if (S.toast && !busy) return { kind: 'toast', mode: 'float', key: 'toast' + S.toast.id };
  if (S.fullscreen || (t && t.film && t.film.full)) return null; // only short messages over a film on the whole screen
  if (save) return { kind: 'pwsave', mode: 'float', key: 'pwsave' + save.id, data: save };
  if (S.summary) return { kind: 'summary', mode: 'float', key: 'summary' };
  if (S.match.on) return { kind: 'matchbar', mode: 'float', key: 'matchbar' };
  return null;
}

function syncLayer(layer) {
  if (!layer) {
    overlayDetach();
    S.layerKey = '';
    return;
  }
  const key = layer.kind + ':' + (layer.key || '');
  if (key === S.layerKey) {
    const size = S.winSize.w + 'x' + S.winSize.h; // the window was maximised or snapped with a card open
    if (layer.mode === 'modal' && size !== S.layerSize) { S.layerSize = size; overlayAttach({ x: 0, y: 0, w: S.winSize.w, h: S.winSize.h }); }
    return;
  }
  // A question came in the middle of a word in the find bar: the bar takes the keyboard back after it, unless the person clicks into the page (tabs.js).
  if (S.pop && S.pop.kind === 'find' && S.layerKey.startsWith('find:') && C.overlay.webContents.isFocused()) S.pop.seen = false;
  S.layerKey = key;
  S.layerSize = S.winSize.w + 'x' + S.winSize.h;
  if (layer.mode === 'modal') {
    overlayAttach({ x: 0, y: 0, w: S.winSize.w, h: S.winSize.h });
    raiseOverlay();
    C.film.release();
    C.overlay.webContents.focus();
  } else overlayDetach(); // it comes back with the card's own size (overlay:size)
}

function focusPage() {
  const t = C.activeTab();
  if (t && t.film) { if (C.film.focused()) C.film.tell(t, 'focus'); return; }
  const wc = C.wcOf(t);
  if (wc && C.alive(C.win) && C.win.isFocused()) wc.focus();
}

function closePop() {
  if (!S.pop) return;
  const was = S.pop.kind;
  S.pop = null;
  if (was === 'find') C.stopFind();
  // Opened from a half-typed address or by the keyboard: back to the frame, exactly where the person was.
  if (S.backToFrame && C.alive(C.win)) C.win.webContents.focus(); else if (was !== 'suggest') focusPage();
  S.backToFrame = false;
  broadcast();
}

const MODAL = new Set(['popups', 'y', 'sky', 'menu', 'quiet', 'vol', 'site', 'dl', 'acct', 'ctx', 'star', 'folder', 'media', 'mem', 'keys']);
function openPop(kind, anchor, data) {
  if (S.pop && S.pop.kind === kind && kind !== 'ctx' && kind !== 'folder') { closePop(); return; }
  if (S.pop && S.pop.kind === 'find') C.stopFind();
  S.pop = { kind, mode: MODAL.has(kind) ? 'modal' : 'float', key: kind + C.now(), anchor: anchor || null, data: data || {} };
  broadcast();
}

// act: { label, id } — one thing the person can do about it (undo, open the file…).
function toast(text, icon, act) {
  const id = C.now() + Math.random();
  S.toast = { id, text, icon: icon || 'i-check', act: act ? { label: act.label } : null };
  S.toastRun = act ? act.run : null;
  broadcast();
  setTimeout(() => { if (S.toast && S.toast.id === id) { S.toast = null; S.toastRun = null; broadcast(); } }, act ? 7000 : 2800);
}

// fresh: a new tab has just opened; letters typed since then stay.
function focusOmni(text, fresh) {
  if (!C.alive(C.win)) return;
  if (S.fullscreen) { if (!S.f11) return; S.f11 = false; setFullscreen(false); }
  // Send the new state first, so the address bar shows the tab that is active now (empty for a new tab).
  clearTimeout(bTimer);
  bTimer = null;
  flush();
  C.film.release();
  C.win.webContents.focus();
  C.win.webContents.send('focus-omni', { text: text || '', fresh: !!fresh });
}

// ---------- state for the renderers ----------
let bTimer = null;
let bSoon = null;
let sent = {}; // top-level key → JSON last sent

function broadcast() {
  if (bTimer) return;
  bTimer = setTimeout(() => { bTimer = null; flush(); }, 12);
}
// For things that change many times a second (blocked requests, download progress).
function broadcastSoon() {
  if (bSoon || bTimer) return;
  bSoon = setTimeout(() => { bSoon = null; broadcast(); }, 300);
}

function flush() {
  if (!C.alive(C.win)) return;
  const [w, h] = C.win.getContentSize();
  S.winSize = { w, h };
  C.useTheme();
  const st = snapshot();
  st.layer = computeLayer();
  st.layerKey = st.layer ? st.layer.kind + ':' + (st.layer.key || '') : '';
  const caps = st.sky.phase === 'night' || (st.space && C.activeTab() && C.activeTab().private) ? '#F3EEFF' : '#2A1D38';
  if (WIN && caps !== S.caps) { S.caps = caps; try { C.win.setTitleBarOverlay({ color: '#00000000', symbolColor: caps, height: 34 }); } catch (e) { /* older Windows */ } }
  const patch = Object.keys(sent).length ? {} : { full: true }; // after a (re)load the renderers need everything at once
  let any = false;
  for (const k of Object.keys(st)) {
    const s = JSON.stringify(st[k]);
    if (s !== sent[k]) { sent[k] = s; patch[k] = st[k]; any = true; }
  }
  if (any) {
    C.win.webContents.send('state', patch);
    if (S.overlayReady) C.overlay.webContents.send('state', patch);
  }
  syncLayer(st.layer);
  // Solby's own pages follow the sky and the settings too.
  const D = C.settings.data;
  const pageKey = [st.sky.phase, st.sky.placeKey, D.space, st.lang, D.rest, D.quietOn, C.saved.data.yesterday.length, D.accent, D.motion, D.clock, D.scene, D.image, D.showDetails, D.showSites, D.showFavs, S.favRev].join('|');
  if (pageKey !== S.pageKey) { S.pageKey = pageKey; refreshPages(); }
}

// Only the pages in view; the others ask for themselves when they are shown.
function refreshPages() {
  (C.splitPair() || [C.activeTab()]).forEach((t) => { const wc = C.wcOf(t); if (wc && C.isInternal(wc.getURL())) wc.send('solby:refresh'); });
}

function volOf(t) {
  const s = C.settings.data.sites[C.hostOf(t.url)];
  if (s && !t.private) return { vol: s.vol, clear: !!s.clear, keep: true };
  return { vol: t.vol == null ? 100 : t.vol, clear: !!t.clear, keep: false };
}

function sky(n) {
  const D = C.settings.data;
  const d = sun.day(n, D.place);
  const own = D.spaces[D.space].sky;
  const pick = own !== 'auto' ? own : D.skyPick;
  const fixed = pick !== 'auto' && sun.PICK_X[pick] != null;
  const phase = S.match.on ? 'night' : fixed ? pick : d.phase;
  return {
    phase, pick: D.skyPick, own, place: C.t(d.place.name), placeKey: d.key, placeAuto: D.place === 'auto', rise: d.rise, set: d.set,
    sunX: S.match.on ? 50 : fixed ? sun.PICK_X[pick] : d.sunX
  };
}

// Without the name and password some addresses carry: https://paypal.com@evil.com is evil.com.
function plainUrl(u) {
  if (!/^https?:\/\/[^/?#]*@/i.test(u)) return u;
  try { const x = new URL(u); x.username = ''; x.password = ''; return x.href; } catch (e) { return u; }
}

function pub(t, n) {
  // While a new address is only on its way, the bar shows it without a lock: the old page is still on screen.
  // A window that another page opened and has not loaded anything yet may already be painted by that page.
  const wc = C.wcOf(t);
  const u = plainUrl(t.given && !t.came && wc ? wc.getURL() || 'about:blank' : t.want || t.url || '');
  const internal = C.isInternal(u) && !t.blocked && !t.error;
  const v = volOf(t);
  const m = t.media && Object.values(t.media);
  return {
    id: t.id, title: t.title || (internal ? (t.private ? C.t('Private tab') : C.pageTitle(u)) : C.hostOf(u) || u), url: internal ? '' : u, host: internal ? '' : C.hostOf(u), page: internal ? C.hostOf(u) : '',
    favicon: t.favicon, pinned: t.pinned, private: !!t.private, space: t.space, active: t.id === S.active, loading: !!t.loading, audible: !!t.audible,
    vol: v.vol, clear: v.clear, keep: v.keep, limited: !!t.limited,
    media: m && m.length ? { on: m.some((x) => x.playing), video: m.some((x) => x.video), pip: m.some((x) => x.pip) } : null,
    fading: !t.pinned && !t.audible && t.id !== S.active && n - t.seen >= C.FADE, asleep: !!(t.slept || (!t.view && t.parked)),
    blocked: t.blocked || null, error: t.error ? { code: String(t.error.code), desc: t.error.desc } : null,
    site: C.siteOf(u), coming: !!t.want || (!!t.given && !t.came) || (!!t.film && !t.film.came), secure: (/^https:/i.test(u) && !t.badCert) || internal, stopped: t.popups ? t.popups.length : 0, odd: !!t.odd, badCert: !!t.badCert, local: /^file:/i.test(u), internal, ads: t.ads, trk: t.trk,
    canBack: !!t.canBack, canFwd: !!t.canFwd, lobby: C.hostOf(u) === C.LOBBY_HOST,
    supported: C.listOf(t, 'support').includes(C.siteOf(u)), zoom: t.zoom || 100, film: !!t.film, fav: !internal && !!C.favs.find(u)
  };
}

const pubDl = (d) => ({ id: d.id, name: d.name, host: C.hostOf(d.url), total: d.total, got: d.got, speed: d.speed || 0, state: d.state, risky: d.risky, at: d.at, missing: !!d.missing });
const pubFav = (x) => ({ id: x.id, t: x.t, u: x.u || '', f: x.f || null, folder: !x.u });

function snapshot() {
  const n = C.now();
  const t = C.activeTab();
  const D = C.settings.data;
  const perm = t && S.perms.find((p) => p.tabId === t.id);
  const day = C.today();
  const pair = C.splitPair();
  const home = !t || (t.url === C.HOME && !t.private);
  return {
    version: app.getVersion(), platform: process.platform, lang: C.lang, account: S.account || null,
    tabs: S.tabs.filter(C.inSpace).map((x) => pub(x, n)), activeId: S.active,
    split: pair ? { ids: pair.map((x) => x.id), at: S.split.at } : null,
    space: D.space, spaces: SPACES.map((id) => ({ id, count: S.tabs.filter((x) => !x.pinned && x.space === id && !C.isInternal(x.url)).length })),
    yesterday: C.saved.data.yesterday.map((y) => ({ id: y.id, title: y.title, url: y.url, host: C.hostOf(y.url), favicon: y.favicon })),
    sky: sky(n), look: { tabs: D.tabs, density: D.density, accent: D.accent, motion: D.motion, yesterday: D.showYesterday, sky: D.showSky, account: D.showAccount, spaces: D.showSpaces },
    favbar: D.favbar === 'always' || (D.favbar === 'home' && home) ? C.favs.children(0).slice(0, 60).map(pubFav) : null,
    search: D.search, engine: ENGINES[D.search].name,
    rest: D.rest,
    quiet: { on: D.quietOn, ready: !!(C.quiet && C.quiet.blocker), updatedAt: C.quiet ? C.quiet.updatedAt : 0, ads: day.ads, trk: day.trk },
    match: { on: S.match.on, auto: D.matchAuto, slept: (S.match.slept || []).length, freed: Math.round((S.match.freed || 0) / 1024), watch: !!(C.games && C.games.query) },
    summary: S.summary, downloads: S.downloads.slice(0, 30).map(pubDl),
    perm: perm ? { id: perm.id, origin: perm.origin, host: C.hostOf(perm.origin), kind: perm.kind, external: perm.external || '', auth: perm.auth || null, shots: perm.shots || null, certs: perm.certs || null } : null,
    sitePerms: t ? sitePerms(t) : [], key: C.pwKey(t),
    toast: S.toast, find: S.find ? { text: S.find.text, at: S.find.at || 0, of: S.find.of || 0 } : null,
    update: S.update,
    fullscreen: S.fullscreen, maximized: C.win.isMaximized(), focused: C.film.focused(), film: C.film.able(),
    win: S.winSize, anchors: S.anchors, pop: S.pop ? S.pop.kind : ''
  };
}

function sitePerms(t) {
  const o = C.originOf(t.url);
  if (!o) return [];
  const P = t.private ? S.priv.perms : C.settings.data.perms;
  return Object.keys(P).filter((k) => k.startsWith(o + '|')).map((k) => ({ kind: k.slice(o.length + 1), value: P[k] }));
}

Object.assign(C, { createWindow, layout, attach, setFullscreen, toggleF11, resend: () => { sent = {}; broadcast(); }, relayoutShell, exitPageFullscreen, overlayAttach, computeLayer, closePop, openPop, toast, focusOmni, focusPage, broadcast, broadcastSoon, refreshPages, volOf, sky, snapshot, flush });
