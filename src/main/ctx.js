'use strict';
// What every part of the main process shares: the window, the state, the stores and a few helpers.
// view.js, tabs.js and the rest add their functions here, so modules never import each other in circles.
const path = require('path');
const tldts = require('tldts');

const C = {
  SRC: path.join(__dirname, '..'),
  PARTITION: 'persist:solby',
  PRIVATE: 'solby-private', // no "persist:" — it lives in memory only
  HOME: 'solby://today/',
  LOBBY_URL: 'https://app.lobby-voice.online/',
  LOBBY_HOST: 'app.lobby-voice.online',
  FADE: 150 * 60000,

  win: null, overlay: null, ses: null, priv: null, quiet: null, danger: null, games: null, updater: null,
  UA: '',
  settings: null, saved: null, hist: null, favs: null,
  t: (s) => s, n: (c, s) => c + ' ' + s, // the current language, set in main.js

  S: {
    tabs: [], active: null, next: 1, ready: false, lastBy: {}, split: null, closed: [],
    sheet: null, anchors: {}, winSize: { w: 1360, h: 860 },
    pop: null, perms: [], downloads: [], toast: null, summary: null, find: null, quitAsk: false,
    match: { on: false }, fullscreen: false, f11: false,
    layerKey: '', overlayOn: false, overlayReady: false,
    account: null, update: { phase: 'idle', version: '' }, httpOk: new Set(), certOk: new Map(), notes: {}, nice: new Map(), fromSpace: '',
    priv: { allow: [], pops: [], support: [], perms: {}, cards: {}, filmOn: [], filmOff: [] } // what private tabs decided; never written down
  },
  byWc: new Map(), // webContents id → tab
  popups: new Map(), // webContents id of a pop-up window → { tab it came from, touch() }

  now: () => Date.now(),
  tabById: (id) => C.S.tabs.find((t) => t.id === id) || null,
  activeTab: () => C.tabById(C.S.active),
  isInternal: (u) => typeof u === 'string' && u.startsWith('solby:'),
  hostOf: (u) => { try { return new URL(u).hostname; } catch (e) { return ''; } },
  originOf: (u) => { try { const o = new URL(u).origin; return o === 'null' ? '' : o; } catch (e) { return ''; } },
  siteOf: (u) => { const h = C.hostOf(u); return h ? tldts.getDomain(h) || h : ''; },
  alive: (w) => !!w && !w.isDestroyed(),
  wcOf: (t) => { const w = t && t.view && t.view.webContents; return w && !w.isDestroyed() ? w : null; }, // null once a page closed itself
  // Lists the person fills by saying "open anyway" and the like: private tabs keep their own, in memory.
  listOf: (t, key) => (t && t.private ? { allowHosts: C.S.priv.allow, popHosts: C.S.priv.pops, support: C.S.priv.support }[key] : C.settings.data[key]),
  debounce(fn, ms) { let h = null; return (...a) => { clearTimeout(h); h = setTimeout(() => fn(...a), ms); }; },
  smallIcon: (f) => (f && f.length < 2048 ? f : null),
  // Icons drawn by a page can be huge data: addresses; everything on screen gets a 32 px copy.
  liveIcon(f) {
    if (!f || f.length < 4096) return f || null;
    if (!/^data:image\//i.test(f)) return null;
    try { const im = require('electron').nativeImage.createFromDataURL(f); return im.isEmpty() ? (f.length < 16384 ? f : null) : im.resize({ width: 32, height: 32 }).toDataURL(); } catch (e) { return null; }
  }
};

module.exports = C;
