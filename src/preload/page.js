'use strict';
// Runs in every frame of every tab, in an isolated world.
// 1) Volume 0–300 % with a limiter and "Clearer voice" for players the page lets us reach.
// 2) A tiny API for Solby's own pages (solby://today, settings, history…).
// 3) On Google's sign-in page in Firefox mode: no Chromium-only client hints.
// 4) Tells Solby what it must know to be polite: a video is playing, text was typed, something was clicked.
const { contextBridge, ipcRenderer } = require('electron');

if (location.protocol === 'solby:') {
  if (window === window.top) {
    contextBridge.exposeInMainWorld('solbyPage', {
      ask: (what, data) => ipcRenderer.invoke('page:ask', { what: String(what), data }),
      send: (what, data) => ipcRenderer.send('page:tell', { what: String(what), data }),
      onRefresh: (fn) => { if (typeof fn === 'function') ipcRenderer.on('solby:refresh', () => fn()); }
    });
  }
} else if (/^https?:$/.test(location.protocol)) {
  // Firefox mode exists only on Google's sign-in host (see main/signin.js): there the page should see
  // one consistent browser, so the Chromium-only client-hints API is hidden before the page runs.
  if (/ Firefox\//.test(navigator.userAgent)) {
    try { contextBridge.executeInMainWorld({ func: () => { try { delete Navigator.prototype.userAgentData; } catch (e) { /* locked */ } } }); } catch (e) { /* older Electron */ }
  }
  let gain = 1;
  let clear = false;
  let ctx = null;
  let toldLimited = false;
  const graphs = new WeakMap();

  // Media from another site without CORS would go silent through Web Audio, so it is left alone.
  const reachable = (el) => {
    const u = el.currentSrc || el.src || '';
    if (!u || /^(blob|data|mediastream):/i.test(u)) return true;
    try {
      return new URL(u, location.href).origin === location.origin || el.crossOrigin === 'anonymous' || el.crossOrigin === 'use-credentials';
    } catch (e) {
      return false;
    }
  };

  const tune = (g) => {
    const t = ctx.currentTime;
    g.gain.gain.setTargetAtTime(gain, t, 0.03);
    g.low.frequency.setTargetAtTime(clear ? 150 : 10, t, 0.03);
    g.voice.gain.setTargetAtTime(clear ? 4.5 : 0, t, 0.03);
  };

  const route = (el) => {
    if (graphs.has(el)) return graphs.get(el);
    if (!reachable(el)) {
      if (!toldLimited) { toldLimited = true; ipcRenderer.send('vol:limited'); }
      return null;
    }
    try {
      ctx = ctx || new AudioContext({ latencyHint: 'playback' });
      if (ctx.state !== 'running') ctx.resume().catch(() => {});
      const src = ctx.createMediaElementSource(el);
      const low = ctx.createBiquadFilter();
      low.type = 'highpass';
      low.Q.value = 0.7;
      const voice = ctx.createBiquadFilter();
      voice.type = 'peaking';
      voice.frequency.value = 2600;
      voice.Q.value = 0.9;
      const g = ctx.createGain();
      const limiter = ctx.createDynamicsCompressor();
      limiter.threshold.value = -2;
      limiter.knee.value = 4;
      limiter.ratio.value = 20;
      limiter.attack.value = 0.002;
      limiter.release.value = 0.15;
      src.connect(low);
      low.connect(voice);
      voice.connect(g);
      g.connect(limiter);
      limiter.connect(ctx.destination);
      const graph = { low, voice, gain: g };
      graphs.set(el, graph);
      tune(graph);
      return graph;
    } catch (e) {
      return null;
    }
  };

  const needed = () => gain !== 1 || clear;
  const each = (fn) => document.querySelectorAll('video, audio').forEach(fn);
  const refresh = () => {
    if (ctx) each((el) => { const g = graphs.get(el); if (g) tune(g); });
    if (needed()) each(route);
  };

  // ---------- what is playing here ----------
  let told = '';
  let mediaTimer = null;
  const report = () => {
    mediaTimer = null;
    let playing = false, video = false, has = false;
    each((el) => {
      const long = el.duration > 8 || el.duration === Infinity;
      if (el.muted || !(el.currentTime > 0) || !long || el.readyState < 2) return;
      has = true;
      if (!el.paused) playing = true;
      if (el.tagName === 'VIDEO' && el.videoWidth > 0) video = true;
    });
    const pip = !!document.pictureInPictureElement;
    const m = { has: has || pip, playing, video: video || pip, pip };
    const sig = JSON.stringify(m);
    if (sig !== told) { told = sig; ipcRenderer.send('media:state', m); }
  };
  const soon = () => { if (!mediaTimer) mediaTimer = setTimeout(report, 250); };
  ['playing', 'pause', 'ended', 'volumechange', 'emptied', 'loadeddata', 'enterpictureinpicture', 'leavepictureinpicture'].forEach((n) => document.addEventListener(n, soon, true));
  ipcRenderer.on('solby:media', (_e, what) => {
    const list = [...document.querySelectorAll('video, audio')].filter((el) => el.readyState > 0);
    if (what === 'pause') list.forEach((el) => { if (!el.paused) el.pause(); });
    else { const el = list.filter((x) => x.paused && x.currentTime > 0).sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)[0] || list[0]; if (el) el.play().catch(() => {}); }
  });

  // ---------- typed text and clicks ----------
  let dirty = false;
  document.addEventListener('input', (e) => { if (!dirty && e.isTrusted) { dirty = true; ipcRenderer.send('page:dirty'); } }, true);
  if (window !== window.top) {
    let last = 0;
    const touch = (e) => { if (e.isTrusted && Date.now() - last > 1000) { last = Date.now(); ipcRenderer.send('page:touch'); } };
    ['pointerdown', 'keydown'].forEach((n) => window.addEventListener(n, touch, true));
  }

  document.addEventListener('play', (e) => {
    const el = e.target;
    if (!(el instanceof HTMLMediaElement)) return;
    soon();
    if (ctx && ctx.state !== 'running') ctx.resume().catch(() => {});
    if (needed()) route(el);
  }, true);

  ipcRenderer.on('solby:vol', (_e, v) => {
    gain = Math.max(0, Math.min(3, Number(v && v.gain) || 0));
    clear = !!(v && v.clear);
    refresh();
  });

  ipcRenderer.invoke('vol:get').then((v) => {
    if (!v) return;
    gain = v.gain;
    clear = v.clear;
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', refresh, { once: true });
    else refresh();
  }).catch(() => {});
}
