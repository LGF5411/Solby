'use strict';
// Quiet: ad and tracker blocking built into the browser (Ghostery engine, community filter lists).
// Solby owns the session's request hooks, so it can skip sites the user supports and run the Guard first.
const fs = require('fs');
const path = require('path');
const { ipcMain } = require('electron');
const { ElectronBlocker, FiltersEngine } = require('@ghostery/adblocker-electron');

const COSMETIC = '@ghostery/adblocker/inject-cosmetic-filters';
const DAY = 86400000;

class Quiet {
  // o: { ses, dir, fetch, isOn(), skip(details), skipSender(webContents, url), onMainFrame(details), onBlocked(wcId, kind) }
  constructor(o) {
    this.o = o;
    this.blocker = null;
    this.ads = null;
    this.updatedAt = 0;
    this.file = path.join(o.dir, 'quiet-engine.bin');
    this.adsFile = path.join(o.dir, 'quiet-ads.bin');
  }

  install() {
    this.hook();
    this.loadCached().then(() => {
      if (!this.blocker || Date.now() - this.updatedAt > DAY) this.refresh();
    });
    setInterval(() => this.refresh(), DAY / 2);
  }

  // Re-applied after the engine attaches, because Electron keeps one listener per request event.
  hook() {
    const { ses } = this.o;
    ses.webRequest.onBeforeRequest({ urls: ['<all_urls>'] }, (d, cb) => {
      try {
        if (d.resourceType === 'mainFrame' && this.o.onMainFrame(d)) return cb({ cancel: true });
        if (!this.blocker || !this.o.isOn() || this.o.skip(d)) return cb({});
        this.blocker.onBeforeRequest(d, cb);
      } catch (e) {
        cb({});
      }
    });
    ses.webRequest.onHeadersReceived({ urls: ['<all_urls>'] }, (d, cb) => {
      try {
        if (!this.blocker || !this.o.isOn() || this.o.skip(d)) return cb({});
        this.blocker.onHeadersReceived(d, cb);
      } catch (e) {
        cb({});
      }
    });
    if (this.blocker) {
      try { ipcMain.removeHandler(COSMETIC); } catch (e) { /* not registered yet */ }
      ipcMain.handle(COSMETIC, (event, url, msg) => {
        if (!this.o.isOn() || this.o.skipSender(event.sender, url)) return undefined;
        return this.blocker.onInjectCosmeticFilters(event, url, msg);
      });
    }
  }

  use(blocker) {
    if (this.blocker) { try { this.blocker.disableBlockingInSession(this.o.ses); } catch (e) { /* ignore */ } }
    blocker.on('request-blocked', (req) => this.count(req));
    blocker.on('request-redirected', (req) => this.count(req));
    this.blocker = blocker;
    blocker.enableBlockingInSession(this.o.ses);
    this.hook();
  }

  async loadCached() {
    try {
      const buf = await fs.promises.readFile(this.file);
      this.use(ElectronBlocker.deserialize(new Uint8Array(buf)));
      this.updatedAt = (await fs.promises.stat(this.file)).mtimeMs;
    } catch (e) { /* first start or old format */ }
    try {
      this.ads = FiltersEngine.deserialize(new Uint8Array(await fs.promises.readFile(this.adsFile)));
    } catch (e) { /* optional */ }
  }

  async refresh() {
    try {
      const blocker = await ElectronBlocker.fromPrebuiltAdsAndTracking(this.o.fetch);
      await fs.promises.writeFile(this.file, blocker.serialize());
      this.use(blocker);
      this.updatedAt = Date.now();
      const ads = await FiltersEngine.fromPrebuiltAdsOnly(this.o.fetch);
      await fs.promises.writeFile(this.adsFile, ads.serialize());
      this.ads = ads;
    } catch (e) {
      console.warn('[quiet] filter lists not updated:', e.message);
      setTimeout(() => this.refresh(), this.blocker ? 3600000 : 600000);
    }
  }

  // Ads vs trackers: a request the ads-only lists also block is an ad, the rest are trackers.
  count(req) {
    let kind = 'trk';
    try {
      if (this.ads) kind = this.ads.match(req).match ? 'ads' : 'trk';
      else kind = /analytic|track|pixel|collect|beacon|metric|telemetry|stats/i.test(req.url) ? 'trk' : 'ads';
    } catch (e) { /* keep tracker */ }
    this.o.onBlocked(req.tabId, kind);
  }
}

module.exports = { Quiet };
