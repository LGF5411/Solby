'use strict';
// Match mode trigger: asks Windows whether a full-screen game (or other full-screen app) is in front.
// SHQueryUserNotificationState: 2 = busy full-screen app, 3 = Direct3D full-screen game.

class GameWatch {
  // o: { auto(): boolean, focused(): boolean, onGame(on: boolean) }
  constructor(o) {
    this.o = o;
    this.query = null;
    this.playing = false;
    this.hits = 0;
    this.misses = 0;
    this.timer = null;
  }

  start() {
    if (process.platform !== 'win32') return false;
    try {
      const koffi = require('koffi');
      const shell32 = koffi.load('shell32.dll');
      this.query = shell32.func('long __stdcall SHQueryUserNotificationState(_Out_ int *pquns)');
    } catch (e) {
      console.warn('[match] game detection is not available:', e.message);
      return false;
    }
    this.timer = setInterval(() => this.poll(), 4000);
    return true;
  }

  state() {
    const out = [0];
    try { return this.query(out) === 0 ? out[0] : 0; } catch (e) { return 0; }
  }

  // Two checks in a row (8 s) before switching, so alt-tabbing does not flip the mode.
  poll() {
    if (!this.o.auto()) { this.hits = 0; return; }
    const s = this.state();
    const game = (s === 2 || s === 3) && !this.o.focused();
    if (game) {
      this.misses = 0;
      if (!this.playing && ++this.hits >= 2) { this.playing = true; this.o.onGame(true); }
    } else {
      this.hits = 0;
      if (this.playing && ++this.misses >= 2) { this.playing = false; this.o.onGame(false); }
    }
  }

  stop() { clearInterval(this.timer); }
}

module.exports = { GameWatch };
