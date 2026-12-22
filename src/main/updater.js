'use strict';
// Updates arrive by themselves: Solby looks for a new version, downloads it in the background and installs it
// when the browser is closed. Nothing is asked and nothing pops up; the menu shows a quiet line when one is ready.
const { app } = require('electron');
const C = require('./ctx');
const { S } = C;

const EVERY = 3 * 3600000;

class Updater {
  constructor() { this.auto = null; this.timer = null; }

  start() {
    // Only an installed copy can update itself (not "npm start", not other systems).
    if (!app.isPackaged || process.platform !== 'win32') return;
    let auto;
    try { ({ autoUpdater: auto } = require('electron-updater')); } catch (e) { console.warn('[update]', e.message); return; }
    this.auto = auto;
    auto.logger = null;
    auto.autoDownload = true;
    auto.autoInstallOnAppQuit = true; // silent (/S), nothing starts afterwards
    auto.autoRunAppAfterInstall = true; // only for "Restart now" from the menu
    auto.allowDowngrade = false;
    auto.allowPrerelease = false;
    auto.disableWebInstaller = false;
    const put = (phase, version) => { S.update = { phase, version: version || S.update.version }; C.broadcast(); };
    auto.on('update-available', (i) => put('downloading', i.version));
    auto.on('update-not-available', () => put('idle', ''));
    auto.on('update-downloaded', (i) => put('ready', i.version));
    auto.on('error', (e) => { console.warn('[update]', e && e.message); if (S.update.phase !== 'ready') put('idle', ''); });
    setTimeout(() => this.check(), 20000);
    this.timer = setInterval(() => this.check(), EVERY);
  }

  check() {
    if (!this.auto || S.match.on || S.update.phase !== 'idle') return; // a match gets the whole connection
    this.auto.checkForUpdates().catch(() => {});
  }

  // From the menu: close, install without questions, open again with the same tabs.
  apply() {
    if (!this.auto || S.update.phase !== 'ready') return;
    S.quitting = true;
    this.auto.quitAndInstall(true, true);
  }
}

module.exports = { Updater };
