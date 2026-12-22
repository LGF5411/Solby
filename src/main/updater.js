'use strict';
// Updates arrive by themselves: Solby looks for a new version, downloads it in the background (usually only the
// changed pieces) and installs it when the browser closes. No window, no question, nothing starts by itself after that.
// If the computer is switched off with Solby still open, Windows runs the same silent install at the next sign-in.
// The menu shows one quiet line when a version is ready, or when it would not install and has to be fetched by hand.
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { app, powerMonitor } = require('electron');
const C = require('./ctx');
const { S } = C;

const FIRST = 25000; // the first look, once the window and the tabs have settled
const EVERY = 4 * 3600000;
const RETRY = 20 * 60000; // no network, or a match is on
const TRIES = 5; // the same version did not install this many times: stop, offer the download page
const PAGE = 'https://github.com/LGF5411/Solby/releases/latest';
const RUN_ONCE = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\RunOnce';

const log = (kind) => (m) => {
  try {
    const f = path.join(app.getPath('userData'), 'updates.log');
    if (fs.existsSync(f) && fs.statSync(f).size > 200000) fs.renameSync(f, f + '.old');
    fs.appendFileSync(f, new Date().toISOString() + ' ' + kind + ' ' + String(m).slice(0, 600) + '\n');
  } catch (e) { /* a log must never break anything */ }
};

function newer(v) {
  const n = (s) => String(s).split('-')[0].split('.').map(Number);
  const a = n(v), b = n(app.getVersion());
  for (let i = 0; i < 3; i++) if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) > (b[i] || 0);
  return false;
}

class Updater {
  constructor() { this.auto = null; this.timer = null; }

  start() {
    // Only an installed copy can update itself (not "npm start", not other systems).
    if (!app.isPackaged || process.platform !== 'win32') return;
    const mem = this.memory();
    if (mem.v && !newer(mem.v)) this.remember({ v: '', tries: 0 }); // it is installed now
    this.plan(FIRST);
    powerMonitor.on('resume', () => this.plan(60000));
    app.on('will-quit', () => {
      if (S.update.phase !== 'ready') return;
      const m = this.memory();
      this.remember({ v: S.update.version, tries: m.v === S.update.version ? m.tries + 1 : 1 });
    });
  }

  memory() { const m = C.settings.data.update; return m && typeof m === 'object' ? { v: String(m.v || ''), tries: +m.tries || 0 } : { v: '', tries: 0 }; }
  remember(m) { C.settings.data.update = m; C.settings.save(true); }
  put(phase, version) { S.update = { phase, version: version || '' }; C.broadcast(); C.refreshPages(); }
  plan(ms) { clearTimeout(this.timer); this.timer = setTimeout(() => this.look(), ms); }

  updater() {
    if (this.auto) return this.auto;
    const { autoUpdater: up } = require('electron-updater'); // loaded late on purpose: it costs start-up time
    up.logger = { info: log('info'), warn: log('warn'), error: log('error'), debug: null };
    up.requestHeaders = { 'x-user-staging-id': 'solby' }; // otherwise electron-updater sends a personal number with every check
    up.autoDownload = true;
    up.autoInstallOnAppQuit = true; // silent, and Solby does not start afterwards
    up.allowPrerelease = false;
    up.allowDowngrade = false;
    up.disableWebInstaller = true; // updates always use the full package, however Solby was installed
    up.on('update-available', (i) => {
      const m = this.memory();
      const stuck = m.v === i.version && m.tries >= TRIES;
      up.autoDownload = up.autoInstallOnAppQuit = !stuck;
      if (stuck) { log('warn')('version ' + i.version + ' did not install ' + m.tries + ' times'); this.put('stuck', i.version); }
      else if (!(S.update.phase === 'ready' && S.update.version === i.version)) this.put('downloading', i.version);
    });
    up.on('update-not-available', () => {
      this.put('idle');
      const cache = path.join(process.env.LOCALAPPDATA || path.join(app.getPath('home'), 'AppData', 'Local'), 'solby-updater', 'pending');
      fs.rm(cache, { recursive: true, force: true }, () => {}); // the installer that did its job, about 100 MB
    });
    up.on('update-downloaded', (e) => {
      this.put('ready', e.version);
      execFile('reg.exe', ['add', RUN_ONCE, '/v', 'SolbyUpdate', '/t', 'REG_SZ', '/d', '"' + e.downloadedFile + '" --updated /S', '/f'], { windowsHide: true }, (err) => { if (err) log('warn')('RunOnce: ' + err.message); });
    });
    up.on('error', (e) => log('warn')((e && e.message) || e)); // never shown to the person
    this.auto = up;
    return up;
  }

  async look() {
    if (S.match.on) { this.plan(RETRY); return; } // a match gets the whole connection
    let next = EVERY + Math.random() * 600000;
    try {
      const r = await this.updater().checkForUpdates();
      if (r && r.downloadPromise) await r.downloadPromise;
    } catch (e) {
      next = RETRY;
      if (S.update.phase === 'downloading') this.put('idle');
    }
    this.plan(next);
  }

  // From the menu: close, install, open again with the same tabs.
  apply() {
    if (S.update.phase === 'stuck') { C.addTab({ url: PAGE }); return; }
    if (!this.auto || S.update.phase !== 'ready') return;
    C.mayQuit().then((yes) => { if (yes) { S.quitting = true; this.auto.quitAndInstall(true, true); } });
  }
}

module.exports = { Updater };
