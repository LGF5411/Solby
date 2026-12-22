'use strict';
// Quiet: ad and tracker blocking built into the browser (Ghostery engine, community filter lists).
// Solby owns the sessions' request hooks, so it can check addresses first, prefer https and skip the sites
// the person supports. The engine is only asked "would you block this?".
const fs = require('fs');
const path = require('path');
const { ipcMain } = require('electron');
const { ElectronBlocker, FiltersEngine, fromElectronDetails } = require('@ghostery/adblocker-electron');
const { run } = require('./worker');

const COSMETIC = '@ghostery/adblocker/inject-cosmetic-filters';
const OBSERVE = '@ghostery/adblocker/is-mutation-observer-enabled';
const PRELOAD = require.resolve('@ghostery/adblocker-electron-preload');
const DAY = 86400000;

class Quiet {
  // o: { dir, isOn(), busy(): not now, please, skip(details), skipSender(webContents, url), guard(details), signin(details), upgrade(details), onBlocked(wcId, kind) }
  constructor(o) {
    this.o = o;
    this.blocker = null;
    this.ads = null;
    this.updatedAt = 0;
    this.sessions = new Set();
    this.file = path.join(o.dir, 'quiet-engine.bin');
    this.adsFile = path.join(o.dir, 'quiet-ads.bin');
  }

  install() {
    ipcMain.handle(COSMETIC, (event, url, msg) => this.cosmetic(event, url, msg));
    ipcMain.handle(OBSERVE, () => !!(this.blocker && this.blocker.config.enableMutationObserver));
    // The engine is read after the window is up: it must not hold the first paint.
    setTimeout(() => this.loadCached().then(() => { if (!this.blocker) this.maybe(); else this.later(60000); }), 300);
    setInterval(() => this.maybe(), 3600000);
  }

  attach(ses) {
    if (this.sessions.has(ses)) return;
    this.sessions.add(ses);
    ses.registerPreloadScript({ type: 'frame', id: 'solby-quiet', filePath: PRELOAD });
    ses.webRequest.onBeforeRequest({ urls: ['<all_urls>'] }, (d, cb) => {
      try {
        const frame = d.resourceType === 'mainFrame' || d.resourceType === 'subFrame';
        if (frame) {
          if (this.o.guard(d)) return cb({ cancel: true });
          if (this.o.signin(d)) return cb({ cancel: true });
          const to = this.o.upgrade(d);
          if (to) return cb({ redirectURL: to });
        }
        if (d.resourceType === 'mainFrame' || !this.blocker || !this.o.isOn()) return cb({});
        const req = fromElectronDetails(d);
        if (this.blocker.config.guessRequestTypeFromUrl && req.type === 'other') req.guessTypeOfRequest();
        const { redirect, match } = this.blocker.match(req);
        if (!redirect && !match) return cb({});
        const kind = this.kind(req);
        if (kind === 'ads' && this.o.skip(d)) return cb({}); // a site the person supports shows its ads; trackers stay out
        this.o.onBlocked(req.tabId, kind);
        return cb(redirect ? { redirectURL: redirect.dataUrl } : { cancel: true });
      } catch (e) { return cb({}); }
    });
    // Only documents can carry the extra page rules (CSP), so nothing else pays for this step.
    ses.webRequest.onHeadersReceived({ urls: ['<all_urls>'], types: ['mainFrame', 'subFrame'] }, (d, cb) => {
      try {
        if (!this.blocker || !this.o.isOn() || this.o.skip(d)) return cb({});
        return this.blocker.onHeadersReceived(d, cb);
      } catch (e) { return cb({}); }
    });
  }

  // Hides what is left of blocked ads. In a frame inside a page the engine would write to the page itself,
  // so for frames Solby puts the same rules into that frame.
  cosmetic(event, url, msg) {
    if (!this.blocker || !this.o.isOn() || !event.senderFrame || this.o.skipSender(event.sender, url)) return undefined;
    const frame = event.senderFrame;
    const quiet = (run) => { try { run().catch(() => {}); } catch (e) { /* the page has gone */ } };
    const wc = event.sender;
    const inFrame = !frame.parent ? { insertCSS: (css, o) => quiet(() => wc.insertCSS(css, o)), executeJavaScript: (js) => quiet(() => frame.executeJavaScript(js)) } : {
      insertCSS: (css) => quiet(() => frame.executeJavaScript('(()=>{const s=document.createElement("style");s.textContent=' + JSON.stringify(css) + ';(document.head||document.documentElement).appendChild(s)})()')),
      executeJavaScript: (js) => quiet(() => frame.executeJavaScript(js))
    };
    return this.blocker.onInjectCosmeticFilters({ sender: inFrame, frameId: event.frameId, processId: event.processId }, url, msg);
  }

  // During a match, or with Quiet switched off, nothing is downloaded.
  maybe() {
    clearTimeout(this.again);
    if (!this.o.isOn() || Date.now() - this.updatedAt < DAY) return;
    if (this.o.busy()) this.later(600000); else this.refresh();
  }

  later(ms) { clearTimeout(this.again); this.again = setTimeout(() => this.maybe(), ms); }

  async loadCached() {
    try {
      const buf = await fs.promises.readFile(this.file);
      this.blocker = ElectronBlocker.deserialize(new Uint8Array(buf));
      this.updatedAt = (await fs.promises.stat(this.file)).mtimeMs;
    } catch (e) { /* first start or old format */ }
    // The second list only tells ads from trackers; it can wait.
    setTimeout(async () => {
      try { this.ads = FiltersEngine.deserialize(new Uint8Array(await fs.promises.readFile(this.adsFile))); } catch (e) { /* optional */ }
    }, 3000);
  }

  // The lists are downloaded and parsed in another process; here only the finished engine is read in.
  async refresh() {
    if (this.working) return;
    this.working = true;
    const ok = await run({ job: 'quiet', file: this.file, adsFile: this.adsFile });
    this.working = false;
    if (ok) { await this.loadCached(); if (this.o.onReady) this.o.onReady(); }
    else this.later(this.blocker ? 3600000 : 300000);
  }

  // Ads vs trackers: a request the ads-only lists also block is an ad, the rest are trackers.
  kind(req) {
    try {
      if (this.ads) return this.ads.match(req).match ? 'ads' : 'trk';
      return /analytic|track|pixel|collect|beacon|metric|telemetry|stats/i.test(req.url) ? 'trk' : 'ads';
    } catch (e) { return 'trk'; }
  }
}

module.exports = { Quiet };
