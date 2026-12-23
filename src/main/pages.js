'use strict';
// What Solby's own pages (solby://today, settings, history, favourites, passwords, error, blocked) may ask for and do.
// Every page has its own short list; nothing else gets through, and web pages can't reach this at all.
const { ipcMain, dialog, app } = require('electron');
const fs = require('fs');
const path = require('path');
const C = require('./ctx');
const sun = require('./sun');
const tiles = require('./tiles');
const settings = require('./settings');
const fav = require('./favourites');
const guard = require('./guard');
const { S } = C;

const httpUrl = (u) => typeof u === 'string' && /^(https?|file):\/\//i.test(u);

// Browsers whose bookmarks can be brought over; looked up once, off the start-up path.
let found = null;
const browsers = () => found || (found = fav.installed(process.env, process.platform));

function todayData(t) {
  const D = C.settings.data;
  const n = C.now();
  const d = sun.day(n, D.place);
  const priv = !!(t && t.private);
  const offer = !priv && !D.welcomed && !C.favs.items.length ? browsers()[0] : null;
  return {
    phase: C.sky(n).phase, pick: S.match.on ? 'night' : D.spaces[D.space].sky !== 'auto' ? D.spaces[D.space].sky : D.skyPick, look: look(), lang: C.lang, private: priv, space: D.space,
    place: C.t(d.place.name), rise: d.rise, set: d.set,
    showSites: D.showSites, showFavs: D.showFavs, clock: D.clock, scene: priv ? 'sky' : D.scene === 'image' && !D.image ? 'sky' : D.scene, showDetails: D.showDetails, imageRev: S.imageRev || 0,
    tiles: priv || !D.showSites ? [] : tiles.top(C.hist.rows(), { now: n, hidden: D.hiddenSites, limit: 10, space: D.space, starters: true }),
    favs: priv || !D.showFavs ? [] : C.favs.children(0).filter((x) => x.u).slice(0, 10).map((x) => ({ id: x.id, t: x.t, u: x.u, f: x.f || null, host: C.hostOf(x.u).replace(/^www\./, '') })),
    engine: settings.ENGINES[D.search].name, yesterday: priv ? 0 : C.saved.data.yesterday.length, matchAuto: D.matchAuto && !!(C.games && C.games.query),
    offer: offer ? { id: offer.id, name: offer.name, count: offer.count } : null
  };
}

const look = () => { const D = C.settings.data; return { accent: D.accent, motion: D.motion, density: D.density }; };

function settingsData() {
  const D = C.settings.data;
  const pick = {};
  for (const k of Object.keys(settings.DEFAULTS)) if (!['perms', 'sites', 'zooms', 'today', 'v', 'lastRest', 'image'].includes(k)) pick[k] = D[k];
  return {
    data: pick, look: look(), phase: C.sky(C.now()).phase, lang: C.lang, version: app.getVersion(), chrome: process.versions.chrome, platform: process.platform, film: C.film.able(),
    engines: Object.keys(settings.ENGINES).map((k) => ({ key: k, name: settings.ENGINES[k].name })),
    places: Object.keys(sun.PLACES).map((k) => ({ key: k, name: C.t(sun.PLACES[k].name) })).sort((a, b) => a.name.localeCompare(b.name, C.lang)), placeNow: C.t(sun.PLACES[sun.resolve(D.place)].name),
    accents: settings.ACCENTS, sleeps: settings.SLEEP, browsers: browsers().map((b) => ({ id: b.id, name: b.name, count: b.count })),
    dlDir: C.downloadDir(), image: D.image ? path.basename(D.image) : '',
    perms: Object.keys(D.perms).map((k) => { const i = k.lastIndexOf('|'); return { key: k, host: C.hostOf(k.slice(0, i)) || k.slice(0, i), kind: k.slice(i + 1), value: D.perms[k] }; }),
    sites: Object.keys(D.sites).map((h) => ({ host: h, vol: D.sites[h].vol, clear: !!D.sites[h].clear })),
    update: S.update, updates: app.isPackaged && process.platform === 'win32', watch: !!(C.games && C.games.query),
    lists: { quiet: C.quiet ? C.quiet.updatedAt : 0, danger: C.danger ? C.danger.updatedAt : 0, dangerSize: C.danger ? C.danger.size() : 0 },
    counts: { history: C.hist.by.size, favs: C.favs.items.filter((x) => x.u).length }
  };
}

async function importFile() {
  const r = await dialog.showOpenDialog(C.win, { properties: ['openFile'], filters: [{ name: 'HTML', extensions: ['html', 'htm'] }] });
  if (r.canceled || !r.filePaths[0]) return null;
  const st = await fs.promises.stat(r.filePaths[0]);
  if (st.size > 60 * 1048576) return 0;
  return bring(fav.parseHtml(await fs.promises.readFile(r.filePaths[0], 'utf8')), C.t('Imported'));
}

// Into an empty list the bookmarks go as they were; next to existing ones they get a folder of their own.
function bring(tree, name) {
  const n = C.favs.importTree(tree, C.favs.items.length ? name : '');
  C.settings.data.welcomed = true;
  C.settings.save();
  touchFavs();
  return n;
}

async function exportFile() {
  const r = await dialog.showSaveDialog(C.win, { defaultPath: path.join(app.getPath('documents'), 'solby-favourites.html'), filters: [{ name: 'HTML', extensions: ['html'] }] });
  if (r.canceled || !r.filePath) return false;
  await fs.promises.writeFile(r.filePath, C.favs.exportHtml());
  return true;
}

async function pickImage() {
  const r = await dialog.showOpenDialog(C.win, { properties: ['openFile'], filters: [{ name: C.t('Pictures'), extensions: ['jpg', 'jpeg', 'png', 'webp', 'avif', 'gif'] }] });
  if (r.canceled || !r.filePaths[0]) return false;
  const src = r.filePaths[0];
  if ((await fs.promises.stat(src)).size > 40 * 1048576) return false;
  // A copy of Solby's own, so the picture survives when the original is moved.
  const to = path.join(app.getPath('userData'), 'new-tab' + path.extname(src).toLowerCase());
  await fs.promises.copyFile(src, to);
  C.settings.data.image = to;
  C.settings.data.scene = 'image';
  S.imageRev = C.now();
  C.settings.save();
  S.pageKey = '';
  C.broadcast();
  return true;
}

function touchFavs() { S.favRev = (S.favRev || 0) + 1; C.broadcast(); }

// One door for changing a setting, whoever asks (the settings page or a card).
function change(key, value) {
  if (!settings.set(C.settings.data, key, value)) return false;
  if (key === 'rest' && value) C.settings.data.lastRest = C.now(); // from the next 04:00 on, not right now
  C.settings.save();
  if (key === 'lang') C.useLang();
  if (key === 'quietOn' && value && C.quiet) C.quiet.maybe();
  if (/^film/.test(key)) C.film.rules();
  if (/^film/.test(key)) S.tabs.forEach((t) => { if (t.film ? !C.film.wants(t.url, t) : !!C.wcOf(t) && !t.blocked && !t.error && C.film.wants(t.url, t)) C.go(t, t.url); }); // open tabs follow at once
  if (key === 'danger' && value && C.danger) C.danger.refresh();
  if (key === 'sleepOn' || key === 'memLimit') C.tidy();
  S.pageKey = '';
  C.broadcast();
  return true;
}

const ASK = {
  today: todayData,
  info: (t) => (t ? { url: t.url, host: C.hostOf(t.url), blocked: t.blocked || null, error: t.error || null, plain: !!(t.error && t.plain && t.plain.url === t.error.url), strict: guard.known(C.hostOf(t.url)), phase: C.sky(C.now()).phase, look: look(), lang: C.lang } : null),
  film: (t) => (t && t.film ? Object.assign(C.film.info(t), { look: look(), lang: C.lang, phase: 'night' }) : null),
  settings: settingsData,
  set: (_t, d) => !!d && change(String(d.key), d.value),
  history: (_t, d) => C.hist.page(String((d && d.q) || '').slice(0, 200), Math.max(0, +(d && d.from) || 0), Math.max(200, Math.min(5000, +(d && d.size) || 200))),
  favs: () => C.favs.items.map((x) => ({ id: x.id, p: x.p, t: x.t, u: x.u || '', f: x.f || null })),
  import: (_t, d) => { const b = browsers().find((x) => x.id === (d && d.id)); if (!b) return 0; try { return bring(fav.parseChromium(fs.readFileSync(b.file, 'utf8')), b.name); } catch (e) { return 0; } },
  importFile, exportFile, pickImage,
  pickFolder: async () => { await C.pickFolder(); return C.downloadDir(); },
  clear: async (_t, d) => { await C.clearData(d); return true; },
  memory: () => C.memoryList()
};

const TELL = {
  focus: (_t, text) => C.focusOmni(typeof text === 'string' ? text.slice(0, 200) : ''),
  go: (t, d) => { if (!d || !httpUrl(d.url)) return; if (d.tab || !t) C.addTab({ url: d.url }, { after: t || undefined, activate: !d.back }); else C.go(t, d.url); },
  hide: (_t, origin) => {
    if (typeof origin !== 'string' || !/^https?:\/\//.test(origin)) return;
    C.settings.data.hiddenSites = [...new Set([...C.settings.data.hiddenSites, origin])].slice(-200);
    C.settings.save();
    C.toast(C.t('Removed from the new tab'), 'i-check', { label: C.t('Undo'), run: () => { C.settings.data.hiddenSites = C.settings.data.hiddenSites.filter((x) => x !== origin); C.settings.save(); C.refreshPages(); } });
  },
  yesterday: () => C.openPop('y', S.anchors.y),
  filmAct: (t, what) => C.film.act(t, String(what || '')),
  retry: (t) => { if (t) { const u = t.error ? t.error.url : t.url; t.error = null; C.go(t, u); } },
  proceed: (t) => C.trustOnce(t),
  open: (_t, d) => C.openPage(String((d && d.page) || ''), String((d && d.section) || '')),
  historyRemove: (_t, urls) => { if (Array.isArray(urls)) { C.hist.remove(urls.filter((u) => typeof u === 'string')); C.refreshPages(); } },
  favAdd: (_t, d) => { if (d) { C.favs.add({ t: d.t, u: d.u || undefined, p: d.p }); touchFavs(); } },
  favEdit: (_t, d) => {
    if (!d) return;
    let u = d.u;
    if (typeof u === 'string' && u && !/^[a-z][a-z0-9+.-]*:/i.test(u)) u = 'https://' + u;
    let good = u === undefined;
    try { good = good || /^(https?|file):$/.test(new URL(u).protocol); } catch (e) { /* not an address */ }
    if (!good) C.toast(C.t('This is not an address, the old one stays'), 'i-info');
    C.favs.edit(d.id, { t: d.t, u: good ? u : undefined, p: d.p });
    touchFavs();
  },
  favMove: (_t, d) => { if (d) { C.favs.move(d.id, d.p || 0, d.before); touchFavs(); } },
  favRemove: (_t, id) => C.removeFav(id),
  permRemove: (_t, key) => { if (Object.prototype.hasOwnProperty.call(C.settings.data.perms, String(key))) { delete C.settings.data.perms[key]; C.settings.save(); C.refreshPages(); } },
  siteRemove: (_t, host) => { if (Object.prototype.hasOwnProperty.call(C.settings.data.sites, String(host))) { delete C.settings.data.sites[host]; C.settings.save(); C.refreshPages(); } },
  welcomed: () => { C.settings.data.welcomed = true; C.settings.save(); C.refreshPages(); },
  sitesBack: () => { C.settings.data.hiddenSites = []; C.settings.save(); C.refreshPages(); },
  defaultBrowser: () => C.defaultBrowser(),
  update: () => C.updater && C.updater.apply(),
  site: () => C.addTab({ url: 'https://github.com/LGF5411/Solby/releases' })
};

const ALLOW = {
  today: ['today', 'set', 'import', 'pickImage', 'focus', 'go', 'hide', 'yesterday', 'open', 'welcomed'],
  error: ['info', 'retry', 'proceed'],
  blocked: ['info'],
  film: ['film', 'filmAct'],
  settings: Object.keys(ASK).concat(Object.keys(TELL), 'bringPasswords'), // the passwords themselves only on their own page
  history: ['settings', 'history', 'historyRemove', 'go', 'open'],
  passwords: ['settings', 'set', 'go', 'open', 'pwList', 'pwShow', 'pwCopy', 'pwSave', 'pwMake', 'pwImport', 'pwImportDone', 'pwExport', 'pwCheck', 'pwWipe', 'pwRemove', 'pwNeverRemove', 'pwAside'],
  favourites: ['settings', 'favs', 'import', 'importFile', 'exportFile', 'favAdd', 'favEdit', 'favMove', 'favRemove', 'go', 'open']
};

function setupPages() {
  Object.assign(ASK, C.pwPage.ask);
  Object.assign(TELL, C.pwPage.tell);
  const who = (e, what) => {
    const f = e.senderFrame;
    if (!f || f.parent || !f.url.startsWith('solby://')) return null;
    const t = C.byWc.get(e.sender.id);
    const page = C.hostOf(f.url);
    if (!t || !Object.prototype.hasOwnProperty.call(ALLOW, page) || !ALLOW[page].includes(what)) return null;
    return t;
  };
  ipcMain.handle('page:ask', async (e, m) => {
    const what = m && String(m.what);
    const t = who(e, what);
    if (!t || !Object.prototype.hasOwnProperty.call(ASK, what)) return null;
    if (t.private && !['today', 'info', 'film'].includes(what)) return null;
    try { return await ASK[what](t, m.data); } catch (err) { console.error('[page]', what, err); return null; }
  });
  ipcMain.on('page:tell', (e, m) => {
    const what = m && String(m.what);
    const t = who(e, what);
    if (!t || !Object.prototype.hasOwnProperty.call(TELL, what)) return;
    try { TELL[what](t, m.data); } catch (err) { console.error('[page]', what, err); }
  });
}

Object.assign(C, { setupPages, changeSetting: change, touchFavs, lookNow: look });
