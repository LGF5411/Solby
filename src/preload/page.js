'use strict';
// Runs in every frame of every tab, in an isolated world.
// 1) Volume 0–300 % with a limiter and "Clearer voice" for players the page lets us reach.
// 2) A tiny API for Solby's own pages (solby://today, settings, history…).
// 3) On Google's sign-in page in Firefox mode: no Chromium-only client hints.
// 4) Tells Solby what it must know to be polite: a video is playing, text was typed, something was clicked.
const { contextBridge, ipcRenderer } = require('electron');

// Runs inside the page, before the page's own code. blocked(kind): did the person answer "Block" here?
function rights(blocked) {
  // The old way to ask for the camera can also ask for "the desktop", which skips the choice of a window. It gets a copy
  // of the request without tricks, and never the desktop.
  const guardMedia = (host, name) => {
    const real = host && host[name];
    if (typeof real !== 'function') return;
    const wrapped = new Proxy(real, {
      apply(target, self, args) {
        let plain = args[0];
        try { plain = JSON.parse(JSON.stringify(args[0] === undefined ? {} : args[0])); } catch (e) { /* let the browser complain */ }
        if (/"chromeMediaSource(Id)?"/.test(JSON.stringify(plain) || '')) {
          const err = new DOMException('Permission denied', 'NotAllowedError');
          if (typeof args[2] === 'function') { args[2](err); return undefined; }
          return Promise.reject(err);
        }
        return Reflect.apply(target, self, [plain].concat(args.slice(1)));
      }
    });
    try { Object.defineProperty(host, name, { value: wrapped, writable: true, configurable: true, enumerable: true }); } catch (e) { /* locked */ }
  };
  if (window.MediaDevices) guardMedia(MediaDevices.prototype, 'getUserMedia');
  ['getUserMedia', 'webkitGetUserMedia'].forEach((n) => { if (n in Navigator.prototype) guardMedia(Navigator.prototype, n); });

  // Electron answers "denied" both for "never asked" and for "blocked"; a page that looks first would then never ask.
  if (window.Notification) {
    const d = Object.getOwnPropertyDescriptor(Notification, 'permission');
    if (d && d.get) { try { Object.defineProperty(Notification, 'permission', { configurable: true, enumerable: d.enumerable, get() { const v = d.get.call(Notification); return v === 'denied' && !blocked('notify') ? 'default' : v; } }); } catch (e) { /* locked */ } }
  }
  if (window.Permissions && Permissions.prototype.query) {
    const KIND = { notifications: 'notify', camera: 'cam', microphone: 'mic', geolocation: 'geo', midi: 'midi', 'clipboard-read': 'clipboard' };
    Permissions.prototype.query = new Proxy(Permissions.prototype.query, {
      apply(target, self, args) {
        const kind = KIND[args[0] && args[0].name];
        return Reflect.apply(target, self, args).then((st) => (kind && st.state === 'denied' && !blocked(kind) && !((kind === 'cam' || kind === 'mic') && blocked('camMic')) ? new Proxy(st, {
          get(o, k) { if (k === 'state' || k === 'status') return 'prompt'; const v = Reflect.get(o, k, o); return typeof v === 'function' ? v.bind(o) : v; },
          set(o, k, v) { return Reflect.set(o, k, v, o); }
        }) : st));
      }
    });
  }
}

if (location.protocol === 'solby:') {
  if (window === window.top) {
    contextBridge.exposeInMainWorld('solbyPage', {
      ask: (what, data) => ipcRenderer.invoke('page:ask', { what: String(what), data }),
      send: (what, data) => ipcRenderer.send('page:tell', { what: String(what), data }),
      onRefresh: (fn) => { if (typeof fn === 'function') ipcRenderer.on('solby:refresh', () => fn()); }
    });
  }
} else if (!/^(file|chrome|devtools|chrome-extension):$/.test(location.protocol)) {
  // ---------- one page can't film the whole screen by an old trick, and learns its rights honestly ----------
  const no = new Set();
  try { contextBridge.executeInMainWorld({ func: rights, args: [(k) => no.has(k)] }); } catch (e) { /* older Electron */ }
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
  // Unfinished text keeps the tab awake; a sent message or an emptied field lets it go again.
  let dirty = false;
  const fields = new Set();
  const weigh = () => {
    for (const el of fields) if (!el.isConnected || !String((typeof el.value === 'string' ? el.value : el.textContent) || '').trim()) fields.delete(el);
    const now = fields.size > 0;
    if (now !== dirty) { dirty = now; ipcRenderer.send('page:dirty', now); }
  };
  document.addEventListener('input', (e) => { if (e.isTrusted) { const el = e.composedPath()[0]; if (!el || !el.closest || /^(checkbox|radio|range|color|search)$/.test(el.type || '') || el.closest('[role=search],[role=searchbox],[role=combobox]')) return; fields.add(el); weigh(); } }, true);
  document.addEventListener('submit', (e) => { const form = e.target; setTimeout(() => { for (const el of fields) if (form.contains && form.contains(el)) fields.delete(el); weigh(); }, 300); }, true);
  ['keyup', 'click'].forEach((n) => document.addEventListener(n, () => { if (dirty) setTimeout(weigh, 400); }, true));
  // Solby sees mouse and keys in the page itself; it does not see fingers, nor anything inside frames.
  const inner = window !== window.top;
  const touch = (e) => { if (e.isTrusted && (inner || (e.pointerType && e.pointerType !== 'mouse'))) ipcRenderer.send('page:touch'); };
  (inner ? ['pointerdown', 'keydown'] : ['pointerdown']).forEach((n) => window.addEventListener(n, touch, true));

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
    (v.no || []).forEach((k) => no.add(k));
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', refresh, { once: true });
    else refresh();
  }).catch(() => {});
}
