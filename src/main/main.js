'use strict';
// Solby — start here. One window: the sky frame (shell), tabs as WebContentsViews on the sheet, and an overlay view
// on top for everything Solby itself says (it always hangs from the sky).
//   ctx.js shared state · view.js window and overlay · tabs.js tabs and spaces · session.js network, permissions, downloads
//   omni.js address bar · media.js sound and video · passwords.js + vault.js passwords · pages.js Solby's own pages · updater.js silent updates
const { app, ipcMain, Menu, shell, protocol, clipboard, nativeTheme } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { pathToFileURL } = require('url');

// Electron 45 opens a Document picture-in-picture window and closes it at once; without it sites use the video one.
app.commandLine.appendSwitch('disable-features', 'DocumentPictureInPictureAPI');
if (process.env.SOLBY_USERDATA && !app.isPackaged) app.setPath('userData', process.env.SOLBY_USERDATA);
protocol.registerSchemesAsPrivileged([{ scheme: 'solby', privileges: { standard: true, secure: true, supportFetchAPI: true, codeCache: true } }]);

const C = require('./ctx');
const { JsonFile, History } = require('./store');
const { DEFAULTS, normalise, SPACES } = require('./settings');
const { Favourites } = require('./favourites');
const signin = require('./signin');
const guard = require('./guard');
const { Quiet } = require('./quiet');
const { Danger } = require('./danger');
const { GameWatch } = require('./match');
const { Updater } = require('./updater');
const I18N = require('../renderer/i18n');
require('./film');
require('./view');
require('./tabs');
require('./session');
require('./account');
require('./omni');
require('./media');
require('./passwords');
require('./pages');
const { S } = C;

const DEV = !app.isPackaged && process.env.SOLBY_DEV; // a script that drives Solby in tests (dev/*.js)

// ---------- stores and language ----------
function loadStores() {
  C.settings = new JsonFile('settings.json', DEFAULTS, { backup: true });
  normalise(C.settings.data);
  C.saved = new JsonFile('session.json', { tabs: null, active: 0, lastBy: {}, yesterday: [], closed: [], downloads: [], win: { w: 1360, h: 860, max: false } }, { wait: 3000, backup: true });
  for (const k of ['yesterday', 'closed', 'downloads']) if (!Array.isArray(C.saved.data[k])) C.saved.data[k] = [];
  C.hist = new History();
  C.favs = new Favourites(new JsonFile('favourites.json', { items: [], next: 0 }, { backup: true }));
}

function useLang() {
  const want = C.settings.data.lang;
  const sys = (app.getPreferredSystemLanguages()[0] || app.getLocale() || 'en').slice(0, 2).toLowerCase();
  C.lang = want !== 'auto' ? want : I18N.LANGS.includes(sys) ? sys : 'en';
  const i = I18N.make(C.lang);
  C.t = i.t;
  C.n = i.n;
}

function today() {
  const d = new Date().toDateString();
  if (C.settings.data.today.date !== d) C.settings.data.today = { date: d, ads: 0, trk: 0 };
  return C.settings.data.today;
}

// Sites that offer a dark version follow the sky (or what the person chose).
function useTheme() {
  const D = C.settings.data;
  const dark = D.darkPages === 'dark' || (D.darkPages === 'sky' && !S.match.on && C.sky(C.now()).phase === 'night');
  const want = dark ? 'dark' : 'light';
  if (!S.match.on && nativeTheme.themeSource !== want) nativeTheme.themeSource = want;
}

Object.assign(C, {
  useLang, useTheme, today,
  boot: () => ({ phase: C.sky(C.now()).phase, look: C.lookNow(), lang: C.lang }),
  flushStores: () => { C.saveTabs(); [C.settings, C.saved, C.hist, C.favs.store].forEach((x) => x.save(true)); },
  openPage(page, section) {
    if (!['settings', 'history', 'favourites', 'passwords'].includes(page)) return;
    const url = 'solby://' + page + '/' + (/^([a-z]+|\d+)$/.test(section || '') ? '#' + section : '');
    const t = S.tabs.find((x) => !x.private && C.hostOf(x.url) === page && x.url.startsWith('solby:'));
    if (t) { C.select(t.id); if (section && t.view) t.view.webContents.loadURL(url).catch(() => {}); return; }
    const cur = C.activeTab();
    if (cur && cur.url === C.HOME && !cur.private && !cur.pinned) { C.go(cur, url); C.focusPage(); } else C.addTab({ url, private: false }, { after: cur && !cur.private ? cur : undefined });
  },
  // Windows doesn't let apps make themselves the default: open the page in Settings where the person picks Solby.
  defaultBrowser() { shell.openExternal('ms-settings:defaultapps?registeredAppUser=Solby').catch(() => shell.openExternal('ms-settings:defaultapps').catch(() => {})); },
  askBeforeQuit() {
    if (S.quitting) return false;
    if (C.busyDownloads().length && !S.quitSure) { S.quitAsk = true; C.broadcast(); return true; }
    if (!S.tabs.some((t) => t.dirty && C.wcOf(t))) return false;
    C.mayQuit().then((yes) => { if (yes && C.alive(C.win)) { S.quitting = true; C.win.close(); } });
    return true;
  },
  // Pages with typed text have their say; the session is written down first, exactly as it is.
  async mayQuit() {
    if (S.asking) return false;
    S.asking = true;
    C.saveTabs();
    S.ready = false;
    const yes = await C.mayLeaveAll();
    S.asking = false;
    if (!yes) { S.ready = true; S.quitSure = false; C.saveTabs(); }
    return yes;
  }
});

// ---------- favourites from the frame ----------
function star() {
  const t = C.activeTab();
  if (!t || C.isInternal(t.url) || t.blocked || !/^(https?|file):/i.test(t.url)) return;
  const have = C.favs.find(t.url);
  const x = have || C.favs.add({ t: t.title, u: t.url, f: t.favicon });
  if (!x) return;
  C.touchFavs();
  C.openPop('star', S.anchors.star, { id: x.id, title: x.t, folder: x.p, fresh: !have, folders: C.favs.folders().map((f) => ({ id: f.id, t: f.t })) });
}

C.removeFav = (id) => {
  const gone = C.favs.remove(+id);
  C.touchFavs();
  if (gone.length) C.toast(C.t('Removed from favourites'), 'i-star', { label: C.t('Undo'), run: () => { C.favs.putBack(gone); C.touchFavs(); } });
};

function openFav(id, how) {
  const x = C.favs.get(+id);
  if (!x) return;
  const cur = C.activeTab();
  if (!x.u) return;
  if (how === 'tab' || !cur || cur.pinned) C.addTab({ url: x.u, title: x.t, favicon: x.f }, { after: cur && !cur.pinned ? cur : undefined, activate: how !== 'tab' });
  else { C.go(cur, x.u); C.focusPage(); }
}

// ---------- find in page ----------
function openFind() {
  const t = C.activeTab();
  if (!C.wcOf(t)) return;
  if (t.film) { C.toast(C.t('Click the page and press Ctrl+F: it has a search of its own'), 'i-search'); return; }
  S.find = { tabId: t.id, text: S.find ? S.find.text : S.lastFind || '', at: 0, of: 0 };
  S.pop = { kind: 'find', mode: 'float', key: 'find' + C.now(), anchor: null, data: {} };
  C.broadcast();
}

function findText(d) {
  const wc = S.find && C.wcOf(C.tabById(S.find.tabId));
  if (!wc) return;
  const text = String((d && d.text) || '').slice(0, 500);
  S.find.text = text;
  S.lastFind = text;
  if (!text) { wc.stopFindInPage('clearSelection'); S.find.at = 0; S.find.of = 0; C.broadcast(); return; }
  wc.findInPage(text, { forward: !(d && d.dir === -1), findNext: !(d && d.next) });
}

C.stopFind = () => {
  const wc = S.find && C.wcOf(C.tabById(S.find.tabId));
  if (wc) wc.stopFindInPage('activateSelection');
  S.find = null;
  if (S.pop && S.pop.kind === 'find') S.pop = null;
};

// ---------- zoom, navigation ----------
C.zoom = (step) => {
  const t = C.activeTab();
  const wc = C.wcOf(t);
  if (!wc) return;
  if (t.film) { // Edge counts in factors, not in levels
    const by = step === 0 ? 1 : Math.max(0.25, Math.min(5, (t.zoom || 100) / 100 * Math.pow(1.2, step)));
    t.zoom = Math.round(by * 100);
    C.film.tell(t, 'zoom', { by });
    const h = C.hostOf(t.url);
    if (h && !t.private) { if (t.zoom !== 100) C.settings.data.zooms[h] = Math.log(by) / Math.log(1.2); else delete C.settings.data.zooms[h]; C.settings.save(); }
    C.broadcast();
    return;
  }
  const z = step === 0 ? 0 : Math.max(-4, Math.min(5, wc.getZoomLevel() + step));
  wc.setZoomLevel(z);
  t.zoom = Math.round(wc.getZoomFactor() * 100);
  const host = C.hostOf(t.url);
  if (host && !t.private && !C.isInternal(t.url)) { if (z) C.settings.data.zooms[host] = z; else delete C.settings.data.zooms[host]; C.settings.save(); }
  if (!S.pop || S.pop.kind !== 'menu') C.toast(C.t('Zoom {n}%', { n: t.zoom }), 'i-search');
  C.broadcast();
};

function navAct(a) {
  const t = C.activeTab();
  const wc = C.wcOf(t);
  if (!wc) return;
  const H = wc.navigationHistory;
  // Before the first page of a film and after its last one lie the ordinary pages of this tab.
  if (t.film && ((a === 'back' && !t.film.back && H.canGoBack()) || (a === 'fwd' && !t.film.fwd && H.canGoForward()))) C.film.leave(t);
  if (t.film) {
    if (a === 'back' && !t.film.back && t.back && C.tabById(t.back)) C.closeTab(t.id);
    else if (C.film.info(t).state) C.film.act(t, 'again');
    else C.film.tell(t, { back: 'back', fwd: 'forward', stop: 'stop' }[a] || 'reload');
    return;
  }
  const step = (d) => { const e = H.getEntryAtIndex(H.getActiveIndex() + d); if (e) C.applySignin(wc, e.url); };
  if (a === 'back' && H.canGoBack()) { step(-1); H.goBack(); }
  else if (a === 'back' && !H.canGoBack() && t.back && C.tabById(t.back)) C.closeTab(t.id); // a page opened from another tab: Back returns there
  else if (a === 'fwd' && H.canGoForward()) { step(1); H.goForward(); }
  else if (a === 'stop') wc.stop();
  else if (a === 'reload' || a === 'hard') {
    if (t.blocked) C.go(t, t.url);
    else if (t.error) { const u = t.error.url; t.error = null; C.go(t, u); }
    else if (a === 'hard') wc.reloadIgnoringCache(); else wc.reload();
  }
}

// ---------- keys ----------
// Shortcuts follow the letters printed on the keys, so they work on a Russian or Ukrainian layout too.
C.keyOf = keyOf;
function keyOf(i) {
  const k = String(i.key || '');
  if (/^[\x20-\x7e]$/.test(k) || k.length > 1) return k.toLowerCase();
  const m = /^(?:Key([A-Z])|Digit(\d))$/.exec(i.code || '');
  return m ? (m[1] || m[2]).toLowerCase() : { Comma: ',', Period: '.', Minus: '-', Equal: '=', Slash: '/' }[i.code] || k.toLowerCase();
}

C.handleKey = (i, from) => {
  if (i.type !== 'keyDown') return false;
  const c = (i.control || (process.platform === 'darwin' && i.meta)) && !i.alt; // Ctrl+Alt is AltGr on many layouts
  const k = keyOf(i);
  const sh = i.shift;
  const act = (fn) => { fn(); return true; };
  const digit = /^Digit([1-9])$/.exec(i.code || '') || /^Numpad([1-9])$/.exec(i.code || '');
  if (c && !sh) {
    if (k === 't' || k === 'n') return act(() => C.addTab({ url: C.HOME }));
    if (k === 'w' || k === 'f4') return act(() => S.active && C.closeTab(S.active));
    if (k === 'l' || k === 'k' || k === 'e') return act(() => C.focusOmni());
    if (k === 'r') return act(() => navAct('reload'));
    if (k === 'f') return act(openFind);
    if (k === 'g') return act(() => (S.find ? findText({ text: S.find.text, next: true }) : openFind()));
    if (k === 'd') return act(star);
    if (k === 'h') return act(() => C.openPage('history'));
    if (k === 'j') return act(() => C.openPop('dl', S.anchors.dl));
    if (k === ',') return act(() => C.openPage('settings'));
    if (k === 'm') return act(() => { const t = C.activeTab(); if (t) C.toggleMute(t); });
    if (k === 'u' && from === 'page') return act(() => { const t = C.activeTab(); if (t && /^https?:/i.test(t.url)) C.addTab({ url: 'view-source:' + t.url }, { after: t }); });
    if (k === 'p' && from === 'page') return act(() => { const wc = C.wcOf(C.activeTab()); if (wc) wc.print(); });
    if (digit) return act(() => C.nth(+digit[1]));
  }
  if (c && sh) {
    if (k === 't') return act(C.reopenClosed);
    if (k === 'n' || k === 'p') return act(() => C.addTab({ url: C.HOME, private: true }));
    if (k === 'r') return act(() => navAct('hard'));
    if (k === 'm') return act(() => (S.match.on ? C.exitMatch() : C.enterMatch('manual')));
    if (k === 's') return act(C.screenshot);
    if (k === 'o') return act(() => C.openPage('favourites'));
    if (k === 'b') return act(() => C.changeSetting('favbar', C.settings.data.favbar === 'always' ? 'home' : 'always'));
    if (k === 'e') return act(() => C.split());
    if (k === 'y') return act(() => C.openPop('y', S.anchors.y));
    if (k === 'delete') return act(() => C.openPage('settings', 'privacy'));
    if (k === 'i' && from === 'page') return act(devtools);
  }
  if (c && k === 'tab') return act(() => C.cycle(sh ? -1 : 1));
  if (c && (k === 'pageup' || k === 'pagedown')) {
    const d = k === 'pageup' ? -1 : 1;
    if (!sh) return act(() => C.cycle(d));
    return act(() => { const t = C.activeTab(); const row = C.shown().filter((x) => x.pinned === t.pinned); C.moveTab(t.id, row.indexOf(t) + d); });
  }
  if (c && (k === '=' || k === '+')) return act(() => C.zoom(0.5));
  if (c && (k === '-' || k === '_')) return act(() => C.zoom(-0.5));
  if (c && k === '0') return act(() => C.zoom(0));
  if (c && k === 'f5') return act(() => navAct('hard'));
  if (i.alt && !i.control && !sh) {
    if (k === 'arrowleft') return act(() => navAct('back'));
    if (k === 'arrowright') return act(() => navAct('fwd'));
    if (k === 'd') return act(() => C.focusOmni());
    if (k === 'home') return act(() => { const t = C.activeTab(); if (t) C.go(t, C.HOME); });
    if (/^Digit[1-4]$/.test(i.code || '')) return act(() => C.setSpace(SPACES[+i.code.slice(5) - 1]));
  }
  if (k === 'f6') return act(() => { if (from !== 'overlay' && S.overlayOn) { C.overlay.webContents.focus(); C.overlay.webContents.send('focus-card'); } else C.focusOmni(); });
  if (k === 'f5') return act(() => navAct(sh ? 'hard' : 'reload'));
  if (k === 'f3') return act(() => (S.find ? findText({ text: S.find.text, next: true, dir: sh ? -1 : 1 }) : openFind()));
  if (k === 'f11') return act(() => (S.fullscreen ? (C.exitPageFullscreen(), S.f11 = false, C.setFullscreen(false)) : C.toggleF11()));
  if (k === 'f12' && from === 'page') return act(devtools);
  // The list under a sign-in field: the arrow walks into it, the field keeps what was typed.
  if (k === 'arrowdown' && from === 'page' && S.overlayOn && S.layerKey.startsWith('pw:')) return act(() => { C.overlay.webContents.focus(); C.overlay.webContents.send('focus-card'); });
  if (k === 'escape') {
    if (sh) return act(() => C.openPop('mem', S.anchors.menu));
    if (S.layerKey.startsWith('pw:') && S.pwCard) return act(() => { C.pwDismiss(); if (from === 'overlay') C.focusPage(); });
    if (S.fullscreen) return act(() => { C.exitPageFullscreen(); S.f11 = false; C.setFullscreen(false); });
    if (S.pop && from !== 'shell') return act(C.closePop);
    const L = C.computeLayer();
    if (L && L.kind === 'summary') return act(() => { S.summary = null; C.broadcast(); });
    if (L && L.kind === 'pwsave' && from === 'overlay') return act(C.pwFold);
    if (L && L.kind === 'quit') return act(() => { S.quitAsk = false; C.broadcast(); });
    if (L && (L.kind === 'perm' || L.kind === 'share' || L.kind === 'cert' || L.kind === 'login')) { const p = S.perms.find((x) => x.tabId === S.active); if (p) return act(() => C.answerPerm({ id: p.id, allow: false })); }
    const t = C.activeTab();
    if (t && t.loading && from === 'page') { const wc = C.wcOf(t); if (wc) wc.stop(); }
  }
  return false;
};

function devtools() { if (C.film.cannot(C.activeTab())) return; const wc = C.wcOf(C.activeTab()); if (wc) wc.openDevTools({ mode: 'detach' }); }

// ---------- menus ----------
const clean = (tpl) => tpl.filter((x, i, a) => !(x.type === 'separator' && (i === 0 || i === a.length - 1 || a[i - 1].type === 'separator')));
const popup = (tpl) => { if (C.alive(C.win)) Menu.buildFromTemplate(clean(tpl)).popup({ window: C.win }); };

C.pageMenu = (t, wc, p) => {
  const T = C.t;
  const items = [];
  const sep = { type: 'separator' };
  const link = p.linkURL && C.mayOpen(wc, p.linkURL) && !/^about:/.test(p.linkURL) ? p.linkURL : '';
  if (p.misspelledWord) {
    (p.dictionarySuggestions || []).slice(0, 5).forEach((s) => items.push({ label: s, click: () => wc.replaceMisspelling(s) }));
    items.push({ label: T('Add to dictionary'), click: () => wc.session.addWordToSpellCheckerDictionary(p.misspelledWord) }, sep);
  }
  if (p.linkURL) {
    if (link) {
      items.push({ label: T('Open link in new tab'), click: () => C.addTab({ url: link }, { activate: false, after: t }) });
      if (!t.private) items.push({ label: T('Open link in private tab'), click: () => C.addTab({ url: link, private: true }, { after: t }) });
      items.push({ label: T('Open link side by side'), click: () => { const x = C.addTab({ url: link }, { activate: false, after: t }); C.split(x.id); } });
    }
    items.push({ label: T('Copy link address'), click: () => clipboard.writeText(p.linkURL) }, sep);
  }
  if (p.mediaType === 'image' && p.srcURL) {
    if (C.mayOpen(wc, p.srcURL) || /^data:image\//i.test(p.srcURL)) items.push({ label: T('Open image in new tab'), click: () => C.addTab({ url: p.srcURL }, { activate: false, after: t }) });
    items.push({ label: T('Copy image'), click: () => wc.copyImageAt(p.x, p.y) }, { label: T('Save image'), click: () => wc.downloadURL(p.srcURL) }, sep);
  }
  if (p.mediaType === 'video' || Object.values(t.media).some((m) => m.video)) items.push({ label: T('Picture in picture'), click: () => C.pip(t) }, sep);
  if (p.isEditable) {
    items.push({ role: 'undo', label: T('Undo') }, { role: 'redo', label: T('Redo') }, sep, { role: 'cut', label: T('Cut') }, { role: 'copy', label: T('Copy') }, { role: 'paste', label: T('Paste') }, { role: 'pasteAndMatchStyle', label: T('Paste without formatting') }, { role: 'selectAll', label: T('Select all') }, sep);
  } else if (p.selectionText && p.selectionText.trim()) {
    const s = p.selectionText.trim();
    const short = s.length > 24 ? s.slice(0, 24) + '…' : s;
    items.push({ role: 'copy', label: T('Copy') },
      { label: T('Search for “{text}”', { text: short }), click: () => C.addTab({ url: C.resolveInput(s.slice(0, 1000)).url }, { after: t }) },
      { label: T('Translate selection'), click: () => C.addTab({ url: 'https://translate.google.com/?sl=auto&tl=' + C.lang + '&op=translate&text=' + encodeURIComponent(s.slice(0, 4000)) }, { after: t }) }, sep);
  }
  items.push(...C.pwMenu(t, wc, p));
  items.push(
    { label: T('Back'), enabled: wc.navigationHistory.canGoBack(), click: () => navAct('back') },
    { label: T('Forward'), enabled: wc.navigationHistory.canGoForward(), click: () => navAct('fwd') },
    { label: T('Reload'), click: () => navAct('reload') }, sep
  );
  if (!C.isInternal(t.url)) {
    items.push({ label: T('Translate page'), enabled: /^https?:/i.test(t.url), click: () => translate(t) },
      { label: T('Take a screenshot'), click: C.screenshot }, { label: T('Print…'), click: () => wc.print() }, { label: T('Save page as…'), click: () => savePage(t, wc) }, sep);
  }
  items.push({ label: T('Inspect'), click: () => wc.inspectElement(p.x, p.y) });
  popup(items);
};

function translate(t) { C.addTab({ url: 'https://translate.google.com/translate?sl=auto&tl=' + C.lang + '&u=' + encodeURIComponent(t.url) }, { after: t }); }

async function savePage(t, wc) {
  const { dialog } = require('electron');
  const name = (t.title || C.hostOf(t.url) || 'page').replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').trim().slice(0, 120) + '.html';
  const r = await dialog.showSaveDialog(C.win, { defaultPath: path.join(C.downloadDir(), name), filters: [{ name: 'HTML', extensions: ['html'] }, { name: 'MHTML', extensions: ['mhtml'] }] });
  if (r.canceled || !r.filePath || wc.isDestroyed()) return;
  wc.savePage(r.filePath, /\.mhtml$/i.test(r.filePath) ? 'MHTML' : 'HTMLComplete').then(() => C.toast(C.t('Page saved'), 'i-download', { label: C.t('Show in folder'), run: () => shell.showItemInFolder(r.filePath) }), () => C.toast(C.t('The page could not be saved'), 'i-info'));
}

// Right click in the address bar and in Solby's own fields.
C.fieldMenu = async (p, wc) => {
  if (!p.isEditable) return;
  const T = C.t;
  const text = String(await Promise.resolve(clipboard.readText()).catch(() => '') || '').trim();
  popup([{ role: 'undo', label: T('Undo') }, { type: 'separator' }, { role: 'cut', label: T('Cut') }, { role: 'copy', label: T('Copy') }, { role: 'paste', label: T('Paste') },
    ...(wc === C.win.webContents && text ? [{ label: T('Paste and go'), click: () => C.omniEnter(text.slice(0, 8000), '') }] : []), { type: 'separator' }, { role: 'selectAll', label: T('Select all') }]);
};

// ---------- the tab's own menu (a card, like everything Solby says) ----------
function tabMenu(id, at) {
  const t = C.tabById(id);
  if (!t) return;
  const T = C.t;
  const row = C.shown().filter((x) => !x.pinned);
  const i = row.indexOf(t);
  const web = /^https?:/i.test(t.url);
  const v = C.volOf(t);
  const items = [
    { id: 'reload', icon: 'i-reload', label: T('Reload') }, { id: 'dup', icon: 'i-copy', label: T('Duplicate') },
    !t.private && { id: 'pin', icon: 'i-tack', label: t.pinned ? T('Unpin') : T('Pin') },
    web && { id: 'mute', icon: v.vol === 0 ? 'i-vol' : 'i-mute', label: v.vol === 0 ? T('Unmute') : T('Mute'), key: t.active ? 'Ctrl+M' : '' },
    web && !t.film && { id: 'vol', icon: 'i-vol', label: T('Volume…') },
    t.id !== S.active && { id: 'split', icon: 'i-split', label: T('Open side by side') },
    t.view && t.id !== S.active && C.canPark(t) && { id: 'sleep', icon: 'i-moon', label: T('Put to sleep') },
    !t.pinned && { sep: true },
    ...(t.pinned ? [] : SPACES.filter((s) => s !== t.space).map((s) => ({ id: 'space:' + s, icon: SPACE_ICONS[s], label: T('Move to “{space}”', { space: T(C.SPACE_NAMES[s]) }) }))),
    { sep: true },
    { id: 'close', icon: 'i-x', label: T('Close'), key: 'Ctrl+W' },
    !t.pinned && row.length > 1 && { id: 'others', icon: '', label: T('Close other tabs') },
    !t.pinned && i >= 0 && i < row.length - 1 && { id: 'right', icon: '', label: T('Close tabs after this one') },
    (S.closed.length || C.saved.data.closed.length) && { id: 'reopen', icon: 'i-restore', label: T('Reopen closed tab'), key: 'Ctrl+Shift+T' }
  ].filter(Boolean);
  C.openPop('ctx', at, { tab: id, items });
}
const SPACE_ICONS = { home: 'i-home', work: 'i-work', cinema: 'i-film', play: 'i-gamepad' };

function tabAct(d) {
  const t = C.tabById(d && d.tab);
  const a = String((d && d.id) || '');
  const anchor = S.pop && S.pop.anchor;
  S.pop = null;
  if (!t) { C.broadcast(); return; }
  const row = C.shown().filter((x) => !x.pinned);
  if (a === 'reload') { if (t.blocked || t.error || !t.view) C.go(t, t.error ? t.error.url : t.url); else if (t.film) C.film.tell(t, 'reload'); else t.view.webContents.reload(); }
  else if (a === 'dup') C.duplicate(t.id);
  else if (a === 'pin') C.togglePin(t.id);
  else if (a === 'mute') C.toggleMute(t);
  else if (a === 'vol') C.openPop('vol', anchor, { id: t.id });
  else if (a === 'split') C.split(t.id);
  else if (a === 'sleep') C.park(t);
  else if (a.startsWith('space:')) C.sendToSpace(t.id, a.slice(6));
  else if (a === 'close') C.closeTab(t.id);
  else if (a === 'others') { C.select(t.id); C.closeMany(row.filter((x) => x !== t).map((x) => x.id)); }
  else if (a === 'right') C.closeMany(row.slice(row.indexOf(t) + 1).map((x) => x.id));
  else if (a === 'reopen') C.reopenClosed();
  C.broadcast();
}

// ---------- messages from the frame and the overlay ----------
function on(channel, fn) {
  ipcMain.on(channel, (e, data) => {
    const f = e.senderFrame;
    const ours = C.alive(C.win) && (e.sender === C.win.webContents || (C.overlay && e.sender === C.overlay.webContents));
    if (!ours || !f || f.parent || !f.url.startsWith('solby://assets/')) return;
    try { fn(data === undefined ? null : data); } catch (err) { console.error('[ipc]', channel, err); }
  });
}
const rectOk = (r) => r && ['x', 'y', 'w', 'h'].every((k) => Number.isFinite(r[k]));

function setupIpc() {
  on('layout', (d) => {
    // While a video is full screen the frame is hidden, so what it measures is not the sheet: keep the last real one.
    if (S.fullscreen || !d) return;
    if (rectOk(d.sheet)) S.sheet = d.sheet;
    if (d.anchors) S.anchors = d.anchors;
    C.layout();
    C.broadcast();
  });
  on('tab:new', () => C.addTab({ url: C.HOME }));
  on('tab:select', (id) => C.select(id));
  // A click in the frame takes the keyboard from the page: give it back, except on the new tab, where the address bar waits.
  const back = () => { const t = C.activeTab(); if (t && t.url !== C.HOME) C.focusPage(); };
  on('tab:close', (id) => { C.closeTab(id); back(); });
  on('tab:move', (d) => d && C.moveTab(d.id, d.to));
  on('tab:menu', (d) => d && tabMenu(d.id, d.at));
  on('tab:act', tabAct);
  on('space', (id) => C.setSpace(id));
  on('split', (x) => (typeof x === 'number' ? C.splitAt(x) : C.split()));
  on('nav', (a) => { navAct(a); back(); });
  on('omni:input', (text) => C.omniInput(text || ''));
  on('omni:move', (d) => C.omniMove(d));
  on('omni:enter', (d) => d && C.omniEnter(String(d.text || ''), d.how || ''));
  on('omni:pick', (d) => { if (d && S.pop && S.pop.kind === 'suggest') C.omniPick(S.pop.data.items[d.i], d.how || ''); });
  on('omni:blur', () => setTimeout(() => { if (S.pop && S.pop.kind === 'suggest') { S.pop = null; C.broadcast(); } }, 180));
  on('omni:leave', () => { if (S.pop && S.pop.kind === 'suggest') S.pop = null; C.focusPage(); C.broadcast(); });
  on('pop', (d) => { if (!d) return; if (d.kind === 'vol' && d.data) { const t = C.tabById(d.data.id); if (t && t.film) { C.toggleMute(t); return; } } S.backToFrame = !!d.back; C.openPop(String(d.kind), d.anchor, d.data); });
  on('pop:close', () => C.closePop());
  on('overlay:box', (r) => { if (rectOk(r) && r.key === S.layerKey) C.film.card(r); });
  on('film', (yes) => { const t = C.activeTab(); C.closePop(); if (t) C.film.choose(t, !!yes); });
  on('overlay:size', (r) => { if (rectOk(r) && r.key === S.layerKey) { if (!S.overlayOn && r.key.startsWith('pw:')) C.pwSeen(); C.overlayAttach(r); if (r.focus) { C.film.release(); C.overlay.webContents.focus(); } if (S.pop && r.key.startsWith('find:')) S.pop.seen = true; } });
  on('win', (a) => {
    if (a === 'min') C.win.minimize();
    else if (a === 'max') { if (C.win.isMaximized()) C.win.unmaximize(); else C.win.maximize(); }
    else if (a === 'close') C.win.close();
  });
  on('acct', (d) => d && C.accountAct(String(d.action)));
  on('yesterday', (id) => { C.closePop(); if (id === 'all') C.restoreAllYesterday(); else if (id === 'clear') { C.saved.data.yesterday = []; C.saved.save(); C.broadcast(); } else C.restoreYesterday(id); });
  on('set', (d) => d && C.changeSetting(String(d.key), d.value));
  on('page', (d) => { C.closePop(); if (d) C.openPage(String(d.page), String(d.section || '')); });
  on('private', () => { C.closePop(); C.addTab({ url: C.HOME, private: true }); });
  on('quiet:support', () => {
    const t = C.activeTab();
    const site = t && C.siteOf(t.url);
    if (!site) return;
    const list = C.listOf(t, 'support');
    const next = list.includes(site) ? list.filter((x) => x !== site) : list.concat([site]);
    if (t.private) { S.priv.support = next; C.broadcast(); } else C.changeSetting('support', next);
    const wc = C.wcOf(t);
    if (wc) wc.reload();
  });
  on('vol:set', (d) => { const t = C.tabById(d && d.id); if (t) C.setVolume(t, d); });
  on('media', (d) => { const t = C.tabById(d && d.id); if (!t) return; if (d.act === 'pip') C.pip(t); else if (d.act === 'mute') C.toggleMute(t); else if (d.act === 'go') C.select(t.id); else C.playPause(t); });
  on('match', (want) => { C.closePop(); if (want) C.enterMatch('manual'); else C.exitMatch(); });
  on('summary:close', () => { S.summary = null; C.broadcast(); });
  on('dl', C.dlAct);
  on('perm', C.answerPerm);
  on('popups', (d) => {
    const t = C.activeTab();
    if (!t || !d) return;
    const list = t.popups || [];
    const site = C.siteOf(t.url);
    if (d.act === 'open' && list[d.i]) C.addTab({ url: list[d.i] }, { after: t });
    else if (d.act === 'always' && site) { if (t.private) S.priv.pops.push(site); else C.changeSetting('popHosts', [...new Set(C.settings.data.popHosts.concat(site))]); t.popups = null; list.forEach((u) => C.addTab({ url: u }, { after: t, activate: false })); }
    C.closePop();
  });
  on('site:reset', () => {
    const t = C.activeTab();
    const o = t && C.originOf(t.url);
    if (!o) return;
    const h = C.hostOf(o), site = C.siteOf(o);
    const D = C.settings.data, P = S.priv;
    const perms = t.private ? P.perms : D.perms;
    Object.keys(perms).forEach((k) => { if (k.startsWith(o + '|')) delete perms[k]; });
    if (t.private) { P.allow = P.allow.filter((x) => x !== h); P.pops = P.pops.filter((x) => x !== site); } else {
      D.allowHosts = D.allowHosts.filter((x) => x !== h);
      D.popHosts = D.popHosts.filter((x) => x !== site);
      C.settings.save();
    }
    C.toast(C.t('Permissions reset for {host}', { host: h }), 'i-shield-ok');
  });
  on('site:clear', async () => {
    const t = C.activeTab();
    const o = t && C.originOf(t.url);
    const wc = C.wcOf(t);
    if (!o || !wc) return;
    C.closePop();
    if (t.film) C.film.tell(t, 'forget', { origin: o });
    await wc.session.clearStorageData({ origin: o }).catch(() => {});
    const host = C.hostOf(o);
    for (const c of await wc.session.cookies.get({ url: o }).catch(() => [])) await wc.session.cookies.remove((c.secure ? 'https://' : 'http://') + c.domain.replace(/^\./, '') + c.path, c.name).catch(() => {});
    if (!t.film) wc.reload();
    C.toast(C.t('Data of {host} cleared', { host }), 'i-trash');
  });
  on('guard', (a) => {
    const t = C.activeTab();
    if (!t || !t.blocked) return;
    const v = t.blocked;
    if (a === 'real' && v.real) C.go(t, 'https://' + v.real + '/');
    else if (a === 'anyway') { C.listOf(t, 'allowHosts').push(v.host); if (!t.private) C.settings.save(); C.go(t, t.url); }
    else if (a === 'close') C.closeTab(t.id);
  });
  on('find', findText);
  on('zoom', (step) => { C.zoom(step); if (!S.pop) back(); });
  on('star', star);
  on('fav', (d) => {
    if (!d) return;
    if (d.act === 'open') { C.closePop(); openFav(d.id, d.how); }
    else if (d.act === 'edit') { let p = d.folder; if (d.make) { const f = C.favs.add({ t: d.make }); p = f ? f.id : 0; } C.favs.edit(+d.id, { t: d.title, p }); C.touchFavs(); C.closePop(); }
    else if (d.act === 'remove') { C.closePop(); C.removeFav(d.id); }
    else if (d.act === 'move') { C.favs.move(+d.id, d.p || 0, d.before); C.touchFavs(); }
    else if (d.act === 'folder') C.openPop('folder', d.anchor, { id: +d.id, title: (C.favs.get(+d.id) || {}).t || '', items: C.favs.children(+d.id).slice(0, 200).map((x) => ({ id: x.id, t: x.t, u: x.u || '', f: x.f || null, folder: !x.u })) });
    else if (d.act === 'more') C.openPop('folder', d.anchor, { id: 0, title: C.t('Favourites'), items: C.favs.children(0).slice(+d.from || 0, 260).map((x) => ({ id: x.id, t: x.t, u: x.u || '', f: x.f || null, folder: !x.u })) });
  });
  on('mem', (d) => {
    if (d && d.act === 'sleep') { const t = C.tabById(d.id); if (t && C.canPark(t)) C.park(t); }
    else if (d && d.act === 'all') S.tabs.filter(C.canPark).forEach(C.park);
    else if (d && d.act === 'go') { C.closePop(); C.select(d.id); return; }
    const send = () => { if (S.pop && S.pop.kind === 'mem') { S.pop.data = { list: C.memoryList() }; C.broadcast(); } };
    send();
    setTimeout(send, 900);
  });
  on('toast', () => { const run = S.toastRun; S.toast = null; S.toastRun = null; if (run) run(); C.broadcast(); });
  on('tool', (a) => {
    const t = C.activeTab();
    C.closePop();
    if (a === 'devtools') devtools();
    else if (a === 'shot') setTimeout(C.screenshot, 120);
    else if (a === 'print') { const wc = C.wcOf(t); if (wc && !C.film.cannot(t)) wc.print(); }
    else if (a === 'find') openFind();
    else if (a === 'translate' && t && /^https?:/i.test(t.url)) translate(t);
    else if (a === 'split') C.split();
    else if (a === 'default') C.defaultBrowser();
    else if (a === 'update' && C.updater) C.updater.apply();
    else if (a === 'full') C.toggleF11();
    else if (a === 'folder') shell.openPath(C.downloadDir());
  });
  on('quit', (yes) => { S.quitAsk = false; S.quitSure = !!yes; if (yes) C.win.close(); else C.broadcast(); });
  on('pw', C.pwFromCard);
  C.setupMedia();
  C.setupPasswords();
  C.setupPages();
}

// ---------- start ----------
// A link or a local page handed over by Windows (default-app launch, "Open with", a shortcut).
function argUrl(argv) {
  for (const a of (argv || []).slice(1)) {
    if (typeof a !== 'string' || a.startsWith('-')) continue;
    if (/^https?:\/\//i.test(a)) return a;
    if (/\.(html?|xhtml|mhtml|pdf|svg|txt|webp|png|jpe?g|gif)$/i.test(a)) { try { if (fs.existsSync(a)) return pathToFileURL(path.resolve(a)).toString(); } catch (e) { /* not a file */ } }
  }
  return null;
}

function start() {
  Menu.setApplicationMenu(null); // the hidden default menu closed the whole browser on Ctrl+W with a Russian layout
  loadStores();
  useLang();
  C.UA = signin.reduceUA(app.userAgentFallback);
  app.userAgentFallback = C.UA;
  const dir = app.getPath('userData');
  C.danger = new Danger({ dir, busy: () => S.match.on, onReady: () => C.refreshPages(), isOn: () => C.settings.data.danger, never: (h) => guard.official(h) || h === C.LOBBY_HOST });
  C.quiet = new Quiet({
    dir, busy: () => S.match.on, onReady: () => C.broadcast(),
    isOn: () => C.settings.data.quietOn,
    skip: (d) => { const t = C.byWc.get(d.webContentsId); const site = C.siteOf(t ? t.url : d.referrer || ''); return !!site && C.listOf(t, 'support').includes(site); },
    skipSender: (wc, url) => { const t = wc && C.byWc.get(wc.id); const site = C.siteOf(t ? t.url : url); return !!site && C.listOf(t, 'support').includes(site); },
    guard: C.guardFrame, signin: C.signinRequest, upgrade: C.upgrade,
    onBlocked: (wcId, kind) => {
      const t = C.byWc.get(wcId);
      if (t) t[kind] += 1;
      today()[kind] += 1;
      if (S.match.on) S.match[kind] += 1;
      C.broadcastSoon();
    }
  });
  C.setupMain();
  C.quiet.attach(C.ses);
  C.danger.install();
  setupIpc();
  useTheme();
  C.createWindow();
  C.restoreSession();
  S.ready = true;
  C.saveTabs();
  C.watchAccount();
  C.quiet.install();
  C.games = new GameWatch({
    auto: () => C.settings.data.matchAuto,
    focused: () => C.film.focused(),
    onGame: (yes) => { if (yes) C.enterMatch('auto'); else if (S.match.on && S.match.reason === 'auto') C.exitMatch(); }
  });
  C.games.start();
  C.maybeRest();
  setInterval(() => { C.maybeRest(); C.tidy(); useTheme(); C.settings.save(); C.broadcast(); }, 60000);
  C.updater = new Updater();
  C.updater.start();
  const url = argUrl(process.argv);
  if (url) C.addTab({ url });
  if (DEV) require(path.resolve(DEV))({ C, app, os, setAccount: C.setAccount });
}

// A defect somewhere must not greet the person with a system error box: it is written down, and Solby goes on.
process.on('uncaughtException', (e) => {
  console.error('Uncaught', e);
  try { const f = path.join(app.getPath('userData'), 'errors.log'); if (!fs.existsSync(f) || fs.statSync(f).size < 500000) fs.appendFileSync(f, new Date().toISOString() + ' ' + app.getVersion() + ' ' + (e && e.stack) + '\n'); } catch (x) { /* nothing more to do */ }
});

if (!DEV && !app.requestSingleInstanceLock()) app.quit();
else {
  app.whenReady().then(start);
  app.on('second-instance', (_e, argv) => {
    if (!C.alive(C.win)) return;
    if (C.win.isMinimized()) C.win.restore();
    C.win.focus();
    const url = argUrl(argv);
    if (url) C.addTab({ url });
  });
  app.on('web-contents-created', (_e, wc) => { wc.on('will-attach-webview', (e) => e.preventDefault()); });
  nativeTheme.on('updated', () => C.settings && C.broadcast());
  app.on('window-all-closed', () => app.quit());
  app.on('before-quit', () => {
    S.ending = true;
    if (!C.settings) return;
    S.tabs.forEach((t) => { const wc = t.slept && C.wcOf(t); if (wc) { try { os.setPriority(wc.getOSProcessId(), os.constants.priority.PRIORITY_NORMAL); } catch (e) { /* not allowed */ } } });
  });
  app.on('will-quit', () => { if (!C.settings) return; S.downloads.forEach((d) => { if (d.hold) C.dropHeld(d); }); [C.settings, C.saved, C.hist, C.favs.store].forEach((x) => x.save(true)); });
}
