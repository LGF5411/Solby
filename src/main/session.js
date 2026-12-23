'use strict';
// Everything between the pages and the network or the computer: addresses, https, sign-in names,
// permissions, screen sharing, downloads, certificates and private tabs.
const { BrowserWindow, app, webContents, session, shell, desktopCapturer, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const C = require('./ctx');
const guard = require('./guard');
const signin = require('./signin');
const { S } = C;

const PAGE_HOSTS = new Set(['today', 'blocked', 'error', 'settings', 'history', 'favourites', 'passwords', 'film']);

// ---------- is this address safe to open? ----------
// Full stop only for real danger: a known phishing or malware address, or a fake of a known brand.
// In the calm level only the unmistakable fakes stop; the rest is a note in "About this site".
function verdict(url, t) {
  if (!/^https?:/i.test(url || '')) return null;
  const D = C.settings.data;
  const host = C.hostOf(url);
  const allowed = C.listOf(t, 'allowHosts');
  if (allowed.includes(host)) return null;
  const v = guard.check(url, allowed);
  const listed = D.danger && C.danger ? C.danger.check(url) : null;
  if (v && (listed || D.guard !== 'calm' || v.reason === 'lookalike')) return Object.assign({}, v, { listed: !!listed }); // it can say what is being faked and where the real one is
  return listed ? { host, listed: true, reason: 'listed', kind: listed, brand: '', real: '', marks: null, shown: host, suffix: '', realSuffix: '' } : null;
}

// Link clicks and redirects: the check runs before the page is fetched.
function guardFrame(d) {
  const t = C.byWc.get(d.webContentsId);
  const v = verdict(d.url, t);
  if (!v) return false;
  if (d.resourceType === 'subFrame') return v.listed; // a dangerous frame just stays empty
  setImmediate(() => {
    if (t) { C.block(t, d.url, v); return; }
    const wc = webContents.fromId(d.webContentsId);
    const pw = wc && C.popupOf(wc);
    if (pw && !pw.isDestroyed()) pw.close();
    C.toast(v.brand ? C.t('Solby stopped a page that pretends to be {brand}: {host}', { brand: v.brand, host: v.host }) : C.t('Solby stopped a dangerous page: {host}', { host: v.host }), 'i-alert');
  });
  return true;
}

// ---------- https first ----------
const LOCAL = /^(localhost|\d{1,3}(\.\d{1,3}){3}|\[.*\])$|\.(local|lan|home|internal|localhost|test|invalid|onion)$/i;

function upgrade(d) {
  const D = C.settings.data;
  if (!D.httpsFirst || d.resourceType !== 'mainFrame' || d.method !== 'GET' || !/^http:/i.test(d.url)) return null;
  let u;
  try { u = new URL(d.url); } catch (e) { return null; }
  if (LOCAL.test(u.hostname) || !u.hostname.includes('.') || (u.port && u.port !== '80') || S.httpOk.has(u.hostname) || D.httpHosts.includes(u.hostname)) return null;
  const t = C.byWc.get(d.webContentsId);
  if (!t) return null;
  // The https page sent the browser back to http, or this has gone round a few times: the site wants http.
  const was = t.upgrade;
  const again = was && was.from === d.url && C.now() - was.at < 10000 ? was.n + 1 : 1;
  if ((was && was.host === u.hostname && was.req === d.id) || again > 2) { S.httpOk.add(u.hostname); t.upgrade = null; return null; }
  u.protocol = 'https:';
  const mine = { host: u.hostname, from: d.url, req: d.id, n: again, at: C.now(), open: true };
  t.upgrade = mine;
  // A silent https port would keep the person waiting; http gets its turn after four seconds.
  setTimeout(() => { const wc = C.wcOf(t); if (t.upgrade === mine && mine.open && wc && t.loading) httpFallback(t, wc, -118, u.href); }, 4000);
  return u.href;
}

// No https there: open the plain page, marked "Not secure". A bad certificate on an address the person
// typed is not a reason to go around it, so that one shows the warning instead.
function httpFallback(t, wc, code, url) {
  if (!/^https:/i.test(url)) return false;
  const host = C.hostOf(url);
  const auto = t.upgrade && t.upgrade.open && t.upgrade.host === host;
  const typed = !!t.typed && C.hostOf(t.typed.url) === host && C.now() - t.typed.at < 30000;
  const refused = [-100, -101, -102, -107, -109, -113, -118, -7, -324, -310, -120].includes(code);
  if (!(refused && (auto || typed)) && !(auto && code <= -200 && code > -300)) return false;
  const next = auto ? t.upgrade.from : url.replace(/^https:/i, 'http:');
  // It has answered over https before, so someone may be in the way: the person decides on the error page.
  if (!S.httpOk.has(host) && C.hist.secure(host)) { t.upgrade = null; t.plain = { url, next, host }; return false; }
  t.upgrade = null;
  t.failedHttps = url;
  t.typed = null;
  S.httpOk.add(host);
  setImmediate(() => C.go(t, next));
  return true;
}

// ---------- Google sign-in (see signin.js) ----------
const signinWc = new Map(); // webContents id → 'chromeless' | 'firefox' while it shows Google's sign-in host
const signinMode = () => (C.settings.data.googleUa === 'firefox' ? 'firefox' : 'chromeless');
const signinUA = (mode) => (mode === 'firefox' ? signin.firefox(process.platform, C.now()) : signin.chromeless(C.UA));

// The name a page sees (navigator.userAgent) and the name its requests carry must match.
// Chromium reloads the page when the name changes during a load, so Solby changes it only between loads:
// right before its own loadURL, or by restarting a link or redirect that crosses the sign-in boundary.
function applySignin(wc, url) {
  if (!C.alive(wc)) return;
  const want = signin.isSignin(url) ? signinUA(signinMode()) : C.UA;
  if (wc.getUserAgent() !== want) wc.setUserAgent(want);
}

function watchSignin(wc) {
  const underSigninName = () => wc.getUserAgent() !== C.UA;
  const restart = (e, url) => { e.preventDefault(); setImmediate(() => { if (C.alive(wc)) { applySignin(wc, url); wc.loadURL(url).catch(() => {}); } }); };
  // Into the sign-in page: see signinRequest below, where the method is known.
  // Out of it to Google's own services (Gmail, YouTube): plain GETs, restart them under the usual name.
  // Out of it to any other site: a form may be posting the sign-in result (Sign in with Google), so let it go.
  wc.on('will-navigate', (e) => { if (!e.defaultPrevented && underSigninName() && !signin.isSignin(e.url) && signin.isGoogleService(e.url)) restart(e, e.url); });
  wc.on('will-redirect', (e) => { if (e.isMainFrame && !e.defaultPrevented && underSigninName() && !signin.isSignin(e.url)) restart(e, e.url); });
  // Requests of the page follow the page that is shown.
  wc.on('did-navigate', (_e, url) => { if (signin.isSignin(url)) signinWc.set(wc.id, signinMode()); else signinWc.delete(wc.id); });
  // A page that left the sign-in host by itself gets the usual name back once it has loaded.
  wc.on('did-stop-loading', () => applySignin(wc, wc.getURL()));
  const id = wc.id;
  wc.once('destroyed', () => signinWc.delete(id));
}

// A page on its way into Google's sign-in under the usual name starts again under the sign-in name. Only plain GETs:
// a company's sign-in page POSTs its answer here, and that must arrive as it is (the request hook gives it the name).
function signinRequest(d) {
  if (d.resourceType !== 'mainFrame' || d.method !== 'GET' || !signin.isSignin(d.url)) return false;
  const wc = d.webContents || webContents.fromId(d.webContentsId);
  if (!wc || wc.isDestroyed() || wc.getUserAgent() !== C.UA) return false;
  const t = C.byWc.get(wc.id);
  if (t) t.restarting = d.url;
  setImmediate(() => { if (C.alive(wc)) { applySignin(wc, d.url); wc.loadURL(d.url, d.referrer ? { httpReferrer: d.referrer } : undefined).catch(() => {}); } });
  return true;
}

// Google showed "Couldn't sign you in": try once more looking like Firefox, then just explain.
function signinRefused(wc, url) {
  if (C.settings.data.googleUa !== 'firefox') {
    C.settings.data.googleUa = 'firefox';
    C.settings.save();
    C.toast(C.t('Google didn’t accept Solby. Trying again in Firefox mode…'), 'i-shield');
    const next = signin.retryUrl(url);
    setTimeout(() => { if (C.alive(wc)) { applySignin(wc, next); wc.loadURL(next).catch(() => {}); } }, 600);
  } else C.toast(C.t('Google refused this sign-in again. Wait a few minutes and try once more.'), 'i-info');
}

// ---------- solby:// — Solby's own pages and its frame ----------
// Files are read here and answered directly: file:// has no special rights in Solby (see electronFuses in package.json).
const TYPES = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', woff2: 'font/woff2', txt: 'text/plain; charset=utf-8', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', avif: 'image/avif', gif: 'image/gif' };
let words = '';
function allWords() {
  if (words) return words;
  const dir = path.join(C.SRC, 'renderer');
  words = [path.join(dir, 'i18n.js'), ...fs.readdirSync(path.join(dir, 'lang')).filter((f) => f.endsWith('.js')).map((f) => path.join(dir, 'lang', f))].map((f) => fs.readFileSync(f, 'utf8')).join('\n;\n');
  return words;
}

function pages(ses, secret) {
  const PAGES = path.join(C.SRC, 'pages');
  const ASSETS = path.join(C.SRC, 'renderer');
  const none = () => new Response('Not found', { status: 404 });
  const answer = async (file) => {
    const type = TYPES[path.extname(file).slice(1).toLowerCase()];
    if (!type) return none();
    try {
      const body = await fs.promises.readFile(file);
      const h = { 'Content-Type': type, 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Cross-Origin-Resource-Policy': 'same-site' };
      if (/^text\/html/.test(type)) h['Content-Security-Policy'] = "frame-ancestors 'none'";
      return new Response(body, { headers: h });
    } catch (e) { return none(); }
  };
  ses.protocol.handle('solby', (req) => {
    const u = new URL(req.url);
    let rel = u.pathname === '/' ? u.hostname + '.html' : u.pathname.slice(1);
    // solby://today/assets/… is the same as solby://assets/…: a page must get fonts from its own address, others are refused.
    const shared = u.hostname === 'assets' || rel.startsWith('assets/');
    if (shared) rel = rel.replace(/^assets\//, '');
    if (u.hostname !== 'assets' && (!PAGE_HOSTS.has(u.hostname) || (secret && !['today', 'blocked', 'error', 'film'].includes(u.hostname)))) return none();
    // The person's own new-tab picture: one fixed name, whatever file it is.
    if (rel === 'own-image') return C.settings.data.image && !secret ? answer(C.settings.data.image) : none();
    // The sky, the look and the language, known before the first paint, so nothing flashes white at night.
    if (shared && rel === 'boot.js') return new Response('window.SOLBY=' + JSON.stringify(C.boot()) + ';', { headers: { 'Content-Type': TYPES.js, 'Cache-Control': 'no-store', 'Cross-Origin-Resource-Policy': 'same-site' } });
    if (shared && rel === 'i18n.js') return new Response(allWords(), { headers: { 'Content-Type': TYPES.js, 'Cross-Origin-Resource-Policy': 'same-site' } });
    if (!/^[a-z0-9][a-z0-9._/-]*$/i.test(rel) || rel.includes('..')) return none();
    return answer(path.join(shared ? ASSETS : PAGES, rel));
  });
}

// ---------- one session (the usual one or the private one) ----------
function setup(ses, secret) {
  let langs = [];
  try { langs = app.getPreferredSystemLanguages(); } catch (e) { /* not on this system */ }
  if (C.lang && !langs.some((l) => l.toLowerCase().startsWith(C.lang))) langs.push(C.lang);
  if (!langs.some((l) => /^en/i.test(l))) langs.push('en-US', 'en');
  ses.setUserAgent(C.UA, [...new Set(langs.flatMap((l) => [l, l.split('-')[0]]))].join(','));
  try {
    const can = ses.availableSpellCheckerLanguages;
    const want = [...new Set(langs.map((l) => can.find((c) => c.toLowerCase() === l.toLowerCase()) || can.find((c) => c.split('-')[0] === l.split('-')[0].toLowerCase())).filter(Boolean))].slice(0, 4);
    if (process.platform !== 'darwin' && want.length) ses.setSpellCheckerLanguages(want);
  } catch (e) { /* no dictionary */ }

  // Google's sign-in host gets the sign-in name in the request headers too (main document and its own requests).
  ses.webRequest.onBeforeSendHeaders({ urls: signin.hookUrls() }, (d, cb) => {
    const mode = d.resourceType === 'mainFrame' ? (signin.isSignin(d.url) ? signinMode() : null) : signinWc.get(d.webContentsId) || null;
    if (!mode) return cb({});
    const h = {};
    for (const [k, v] of Object.entries(d.requestHeaders)) {
      if (/^user-agent$/i.test(k) || (mode === 'firefox' && /^sec-ch-ua/i.test(k))) continue;
      h[k] = v;
    }
    h['User-Agent'] = signinUA(mode);
    return cb({ requestHeaders: h });
  });
  for (const x of ['page', 'forms']) ses.registerPreloadScript({ type: 'frame', id: 'solby-' + x, filePath: path.join(C.SRC, 'preload', x + '.js') });

  pages(ses, secret);
  permissions(ses, secret);
  ses.on('will-download', (_e, item, wc) => download(item, wc, secret));
}

// ---------- permissions ----------
// Harmless ones that every browser gives without a question.
const ALWAYS = new Set(['fullscreen', 'pointerLock', 'clipboard-sanitized-write', 'keyboardLock', 'speaker-selection', 'mediaKeySystem', 'screen-wake-lock', 'persistent-storage', 'background-sync', 'sensors']);
const KINDS = {
  geolocation: 'geo', 'geolocation-approximate': 'geo', notifications: 'notify', 'display-capture': 'screen', midiSysex: 'midi', midi: 'midi', 'clipboard-read': 'clipboard',
  'idle-detection': 'idle', 'storage-access': 'storage', 'top-level-storage-access': 'storage', fileSystem: 'files', vr: 'vr',
  'local-network': 'lan', 'local-network-access': 'lan', 'loopback-network': 'lan'
};
function kindOf(perm, d) {
  if (perm === 'media') {
    const m = (d && d.mediaTypes) || [];
    return m.includes('video') && m.includes('audio') ? 'camMic' : m.includes('video') ? 'cam' : m.includes('audio') ? 'mic' : null;
  }
  if (perm === 'openExternal') { try { return 'external:' + new URL(d.externalURL).protocol.replace(':', ''); } catch (e) { return null; } }
  return Object.prototype.hasOwnProperty.call(KINDS, perm) ? KINDS[perm] : null;
}
// Links that hand a command to the computer instead of opening an app.
const BAD_SCHEMES = /^(file|javascript|data|vbscript|ms-msdt|search-ms|search|ms-officecmd|ms-cxh|ms-cxh-full|res|mk|shell|hcp|its|ms-its|mhtml|jar|ldap|wscript|cmd|powershell|ms-appinstaller):?$/i;

const hushed = (origin) => C.settings.data.spaces[C.settings.data.space].hush && C.hostOf(origin) !== C.LOBBY_HOST;

function permissions(ses, secret) {
  const P = () => (secret ? S.priv.perms : C.settings.data.perms);
  // A call or a sign-in in its own small window asks through the tab it came from.
  const tabOf = (wc) => { if (!wc) return null; const p = C.popups.get(wc.id); if (p && C.alive(C.win) && S.tabs.includes(p.tab)) { if (S.active === p.tab.id) C.win.focus(); return p.tab; } return C.byWc.get(wc.id) || null; };
  ses.setPermissionRequestHandler((wc, perm, cb, d) => {
    if (ALWAYS.has(perm)) return cb(true);
    const url = (d && d.requestingUrl) || (wc && wc.getURL()) || '';
    const origin = C.originOf(url);
    if (!origin || C.isInternal(url)) return cb(false);
    const kind = kindOf(perm, d);
    if (!kind) return cb(false);
    if (kind === 'storage') return cb(true); // "stay signed in" for embedded players; the browser already limits it
    const t = tabOf(wc);
    const ext = kind.startsWith('external:');
    if (ext && BAD_SCHEMES.test(kind.slice(9))) { C.toast(C.t('Solby stopped {host} from giving your computer a command', { host: C.hostOf(origin) }), 'i-alert'); return cb(false); }
    const yes = () => { if (t && /^(cam|mic|camMic)$/.test(kind)) t.capture = C.now(); cb(true); };
    let prev = P()[origin + '|' + kind];
    if (!prev && (kind === 'cam' || kind === 'mic') && P()[origin + '|camMic'] === 'allow') prev = 'allow';
    if (ext && prev === 'allow' && !C.touched(t)) prev = ''; // a remembered app still needs a click
    if (prev) return prev === 'allow' ? yes() : cb(false);
    if (!t) return cb(false);
    if (kind === 'screen') { askShare(t, origin, cb); return undefined; } // asked every time, never remembered
    if (kind === 'notify' && hushed(origin)) return cb(false); // asked in a quiet space: not now, and not remembered
    // The same page asking the same thing twice is one question.
    const same = S.perms.find((p) => p.tabId === t.id && p.origin === origin && p.kind === kind);
    if (same) { const first = same.cb; same.cb = (a) => { first(a); if (a) yes(); else cb(false); }; return undefined; }
    S.perms.push({ id: ++seq, tabId: t.id, origin, kind, cb: (a) => (a ? yes() : cb(false)), external: d && d.externalURL });
    C.broadcast();
    return undefined;
  });
  ses.setPermissionCheckHandler((wc, perm, origin, d) => {
    if (ALWAYS.has(perm)) return true;
    const o = C.originOf(origin) || origin;
    const p = P();
    if (perm === 'media') { const k = d && d.mediaType === 'video' ? 'cam' : 'mic'; return p[o + '|' + k] === 'allow' || p[o + '|camMic'] === 'allow'; }
    const kind = kindOf(perm, d || {});
    if (kind === 'notify' && hushed(o)) return false;
    return !!kind && p[o + '|' + kind] === 'allow';
  });
  // getDisplayMedia, after the question above was answered: hand over exactly what the person picked.
  ses.setDisplayMediaRequestHandler((req, cb) => {
    const answer = (v) => { try { cb(v || {}); } catch (e) { /* the page already gave up */ } };
    const t = tabOf(req.frame ? webContents.fromFrame(req.frame) : null);
    const pick = t && t.sharePick;
    if (!pick || C.now() - pick.at > 5000) return answer();
    t.sharePick = null;
    return answer({ video: pick.source, audio: pick.sound && req.audioRequested && process.platform === 'win32' ? 'loopback' : undefined });
  });
}

// Screen sharing: the person picks the window or the screen, with or without sound.
function askShare(t, origin, cb) {
  desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: { width: 320, height: 200 } }).then((list) => {
    const shots = list.filter((s) => !s.thumbnail.isEmpty()).slice(0, 24).map((s) => ({ id: s.id, name: s.name, screen: s.id.startsWith('screen:'), img: s.thumbnail.toDataURL() }));
    if (!S.tabs.includes(t) || !shots.length) return cb(false);
    S.perms.push({
      id: ++seq, tabId: t.id, origin, kind: 'screen', once: true, shots,
      cb: (ok, more) => {
        const source = ok && list.find((x) => x.id === (more && more.shot));
        if (!source) return cb(false);
        const pick = { source, sound: !!more.sound, at: C.now() };
        t.capture = C.now();
        t.sharePick = pick;
        cb(true);
        // The usual way takes the choice at once, inside cb. An old way of asking skips it and films the whole screen:
        // page.js refuses it; should a page still get through, the choice stays unused and the page is stopped.
        if (t.sharePick !== pick) return undefined;
        t.sharePick = null;
        const wc = C.wcOf(t);
        if (wc) wc.reload();
        C.toast(C.t('{host} filmed the whole screen instead of the window you chose. Solby closed the page', { host: C.hostOf(origin) }), 'i-alert');
        return undefined;
      }
    });
    C.broadcast();
    return undefined;
  }).catch(() => cb(false));
}
let seq = 0;

function answerPerm(d) {
  const p = S.perms.find((x) => x.id === (d && d.id));
  if (!p) return;
  S.perms = S.perms.filter((x) => x !== p);
  const t = C.tabById(p.tabId);
  // A hurried "Block" for the camera or microphone lasts until Solby closes, not for ever.
  const passing = !d.allow && /^(cam|mic|camMic)$/.test(p.kind);
  if (d.remember && !p.once && !passing) {
    if (t && t.private) S.priv.perms[p.origin + '|' + p.kind] = d.allow ? 'allow' : 'block';
    else { C.settings.data.perms[p.origin + '|' + p.kind] = d.allow ? 'allow' : 'block'; C.settings.save(); }
  }
  p.cb(!!d.allow, d);
  C.focusPage();
  C.broadcast();
}

// ---------- certificates ----------
// One host with one certificate, this run only, and only after the person said so on the error page.
function certificates() {
  app.on('certificate-error', (e, _wc, url, _err, cert, cb) => {
    let host = '';
    try { host = new URL(url).host; } catch (x) { /* not an address */ }
    S.certSeen = { host, print: cert.fingerprint };
    if (host && S.certOk.get(host) === cert.fingerprint) { e.preventDefault(); cb(true); } else cb(false);
  });
  // A site asks who the person is (ID card, work certificate): never answered without a choice.
  app.on('select-client-certificate', (e, wc, url, list, cb) => {
    e.preventDefault();
    const pop = C.popups.get(wc.id);
    const t = pop ? pop.tab : C.byWc.get(wc.id);
    const origin = C.originOf(/^[a-z]+:\/\//i.test(url) ? url : 'https://' + url); // Electron says "host:port" here
    if (!t || !origin || !list.length) return cb();
    // Only the site on the screen may ask, and an answer is remembered for that site alone, until Solby closes.
    const page = C.siteOf(wc.getURL()) || C.siteOf(t.want || t.url);
    if (C.siteOf(origin) !== page) return cb();
    const cards = t.private ? S.priv.cards : S.idCards || (S.idCards = {});
    const same = cards[origin] && list.find((c) => c.fingerprint === cards[origin]);
    if (same) return cb(same);
    const waiting = S.perms.find((p) => p.tabId === t.id && p.kind === 'cert' && p.origin === origin);
    if (waiting) { const first = waiting.cb; waiting.cb = (ok, more) => { first(ok, more); const c = ok && list.find((x) => x.fingerprint === (more && more.cert)); if (c) cb(c); else cb(); }; return undefined; }
    S.perms.push({
      id: ++seq, tabId: t.id, origin, kind: 'cert', once: true, certs: list.slice(0, 12).map((c) => ({ id: c.fingerprint, name: c.subjectName, by: c.issuerName })),
      cb: (ok, more) => {
        const c = ok && list.find((x) => x.fingerprint === (more && more.cert));
        if (c) { cards[origin] = c.fingerprint; cb(c); } else cb();
      }
    });
    C.broadcast();
    return undefined;
  });
}

// A router, a NAS or a proxy asks for a name and password in the old way, without a page of its own.
function logins() {
  app.on('login', (e, wc, _details, info, cb) => {
    e.preventDefault();
    const pop = wc && C.popups.get(wc.id);
    const t = pop ? pop.tab : wc ? C.byWc.get(wc.id) : C.activeTab();
    const host = info.host + (info.port && ![80, 443].includes(info.port) ? ':' + info.port : '');
    // A picture or a frame from another site has no business asking for a password here.
    if (!t || (!info.isProxy && C.siteOf('https://' + info.host) !== C.siteOf(t.want || t.url) && info.host !== C.hostOf(t.want || t.url))) { cb(); return; }
    S.perms.push({
      id: ++seq, tabId: t.id, origin: 'https://' + host, kind: 'auth', once: true, keep: true,
      auth: { host, proxy: !!info.isProxy, realm: String(info.realm || '').slice(0, 120), again: t.signedAs === host, open: !info.isProxy && !/^https:/i.test(t.want || t.url) },
      cb: (ok, more) => { t.signedAs = ok ? host : ''; if (ok && more) cb(String(more.name || ''), String(more.pass || '')); else cb(); }
    });
    C.broadcast();
  });
}

function trustOnce(t) {
  if (t && t.error && t.plain && t.plain.url === t.error.url) { S.httpOk.add(t.plain.host); C.go(t, t.plain.next); t.plain = null; return; }
  const url = t && t.error && t.error.url;
  if (!url || !(t.error.code <= -200 && t.error.code > -300) || guard.known(C.hostOf(url))) return;
  const host = new URL(url).host;
  if (C.film.wants(url, t)) C.film.doubt(C.hostOf(url)); // the engine of Edge never opens it
  else if (S.certSeen && S.certSeen.host === host) S.certOk.set(host, S.certSeen.print);
  C.go(t, url);
}

// ---------- downloads ----------
const BIDI = /[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;
let dlSeq = 0;

// A free name in the folder: neither a file on disk nor one that another download is about to write.
// A name Windows can hold and a person can read: no invisible letters, no run of spaces that pushes ".exe" out of sight.
function tidyName(raw) {
  let s = String(raw).replace(BIDI, '').replace(/[\u0000-\u001f<>:"/\\|?*]/g, '_').replace(/\s{2,}/g, ' ').replace(/\s+(\.[^.\s]+)$/, '$1').replace(/[. ]+$/, '').trim();
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(s)) s = '_' + s;
  if (s.length > 180) { const ext = path.extname(s).slice(0, 20); s = s.slice(0, 180 - ext.length) + ext; }
  return s || 'download';
}

function freeName(dir, name, self) {
  const ext = path.extname(name), stem = path.basename(name, ext);
  let file = path.join(dir, name);
  const taken = (f) => fs.existsSync(f) || S.downloads.some((d) => d !== self && d.item && d.file === f);
  for (let n = 1; taken(file) && n < 1000; n++) file = path.join(dir, stem + ' (' + n + ')' + ext);
  return file;
}

function downloadDir() {
  const d = C.settings.data.dlDir;
  try { if (d && fs.statSync(d).isDirectory()) return d; } catch (e) { /* the folder is gone */ }
  return app.getPath('downloads');
}

// Which programs need a question before they are kept. Scripts, disguised names and drive-by files always do.
// An ordinary installer the person clicked on, over https, from a site Solby has seen before, does not:
// Windows still checks it when it starts (Mark of the Web).
function needsAsk(risky, item, url, ref) {
  if (!risky) return false;
  const level = C.settings.data.guard;
  if (risky.disguised || risky.script) return true;
  if (level === 'strict') return true;
  const from = C.hostOf(ref), at = C.hostOf(url.replace(/^blob:/i, '')) || from;
  if (!/^(https|blob):/i.test(url) || !item.hasUserGesture()) return true;
  if (level === 'calm') return false;
  if (guard.shared(from) || guard.shared(at)) return true;
  // Known: seen on an earlier day, or a publisher. The place the file really comes from counts, not only the page;
  // a publisher may keep its files anywhere, and a site may keep them on its own other address.
  const fine = (h) => !!h && (guard.official(h) || C.hist.known(h, C.now() - 86400000));
  return !(fine(at) || (fine(from) && (guard.official(from) || C.siteOf('https://' + from) === C.siteOf('https://' + at))));
}

function download(item, wc, secret) {
  const raw = item.getFilename() || 'download';
  const name = tidyName(raw);
  const url = item.getURL();
  const ref = wc && !wc.isDestroyed() ? wc.getURL() : '';
  const risky = guard.risky(name);
  if (risky && raw !== name) risky.disguised = true;
  const t = wc && !wc.isDestroyed() ? C.byWc.get(wc.id) : null;
  const d = { id: ++dlSeq, name, file: '', url, ref, total: item.getTotalBytes(), got: 0, speed: 0, state: 'progressing', risky, item, at: C.now(), from: t ? t.id : 0, secret };
  const listed = C.settings.data.danger && C.danger ? C.danger.check(url) : null;
  if (listed) d.risky = Object.assign(d.risky || { ext: path.extname(name).slice(1) }, { listed });
  // A program goes to a holding file that can't run (.solby-hold) and reaches the folder only after "Keep".
  // Pausing alone is not enough: a small file can finish before the pause takes hold.
  if (listed || needsAsk(risky, item, url, ref)) {
    // In the same folder, so "Keep" is a rename and not a copy from one drive to another.
    d.hold = path.join(downloadDir(), '.' + process.pid + '-' + d.id + '-' + C.now() + '.solby-hold');
    d.state = 'asking';
    item.setSavePath(d.hold);
  } else if (C.settings.data.dlAsk) {
    item.setSaveDialogOptions({ defaultPath: path.join(downloadDir(), name) });
  } else {
    d.file = freeName(downloadDir(), name);
    d.name = path.basename(d.file);
    item.setSavePath(d.file);
  }
  S.downloads.unshift(d);
  if (t) leaveTab(t, wc);
  if (S.downloads.length > 200) S.downloads = S.downloads.filter((x, i) => i < 200 || x.item);
  if (S.match.on && d.state !== 'asking') { item.pause(); d.byMatch = true; S.match.dl++; }
  let lastAt = C.now(), lastGot = 0;
  item.on('updated', (_ev, st) => {
    d.got = item.getReceivedBytes();
    d.total = item.getTotalBytes();
    const n = C.now();
    if (n - lastAt > 900) { d.speed = Math.max(0, Math.round((d.got - lastGot) / ((n - lastAt) / 1000))); lastAt = n; lastGot = d.got; }
    if (!d.file && !d.hold && item.getSavePath()) { d.file = item.getSavePath(); d.name = path.basename(d.file); }
    if (d.state !== 'asking') d.state = st === 'interrupted' ? 'interrupted' : item.isPaused() ? 'paused' : 'progressing';
    C.broadcastSoon();
  });
  item.once('done', (_ev, st) => {
    if (!d.file && !d.hold) d.file = item.getSavePath() || '';
    if (d.file && !d.hold) d.name = path.basename(d.file);
    d.got = item.getReceivedBytes();
    d.item = null;
    d.fetched = st;
    if (S.quitAsk && !busy().length) { S.quitAsk = false; }
    if (d.state === 'asking' && st === 'completed') { C.broadcast(); return; }
    if (d.state === 'asking') { dropHeld(d); d.state = st; C.broadcast(); return; }
    finish(d, st);
  });
  C.broadcast();
}

// The address turned out to be a file. The tab goes back to the page it shows; one opened only for the file closes.
function leaveTab(t, wc) {
  t.want = null;
  if (t.came) { const at = wc.getURL(); if (!C.isInternal(at) || !t.error) t.url = at; C.saveTabs(); return; }
  setImmediate(() => {
    if (!S.tabs.includes(t) || C.wcOf(t) !== wc) return;
    t.url = C.HOME; // nothing worth reopening
    if (C.shown().length > 1) C.closeTab(t.id); else C.go(t, C.HOME);
  });
}

const busy = () => S.downloads.filter((d) => d.item && (d.state === 'progressing' || d.state === 'paused'));

async function finish(d, st) {
  if (st === 'completed' && d.hold) {
    d.file = freeName(downloadDir(), d.name, d);
    d.name = path.basename(d.file);
    try { fs.renameSync(d.hold, d.file); } catch (e) { try { await fs.promises.copyFile(d.hold, d.file); await fs.promises.unlink(d.hold); } catch (e2) { st = 'interrupted'; } }
  }
  d.hold = null;
  d.state = st;
  if (st === 'completed') {
    guard.markOfTheWeb(d.file, d.secret ? '' : d.url, d.secret ? '' : d.ref);
    C.toast(C.t('Downloaded {name}', { name: d.name }), 'i-download', d.risky ? { label: C.t('Show in folder'), run: () => shell.showItemInFolder(d.file) } : { label: C.t('Open'), run: () => shell.openPath(d.file) });
  } else if (st === 'interrupted') C.toast(C.t('{name} did not finish downloading', { name: d.name }), 'i-info');
  keepList();
  C.broadcast();
}

// The list outlives a restart; the files are where they were saved.
function keepList() {
  C.saved.data.downloads = S.downloads.filter((d) => !d.secret && !d.item && d.state !== 'asking').slice(0, 60)
    .map((d) => ({ name: d.name, file: d.file, url: /^https?:/i.test(d.url) ? d.url.slice(0, 2000) : '', total: d.total || d.got, state: d.state, risky: d.risky || null, at: d.at }));
  C.saved.save();
}

function loadList() {
  S.downloads = (C.saved.data.downloads || []).filter((d) => d && typeof d.name === 'string').map((d) => Object.assign({}, d, { id: ++dlSeq, got: d.total, item: null }));
}

function dropHeld(d) {
  if (d.item) { try { d.item.cancel(); } catch (e) { /* already done */ } }
  if (d.hold) { try { fs.unlinkSync(d.hold); } catch (e) { /* not written yet */ } }
  d.hold = null;
  d.state = 'cancelled';
}

function dlAct(d) {
  const x = S.downloads.find((y) => y.id === (d && d.id));
  const a = d && d.action;
  if (a === 'clear') { S.downloads.filter((y) => y.item && y.state === 'interrupted').forEach((y) => y.item.cancel()); S.downloads = S.downloads.filter((y) => y.item || y.state === 'asking'); keepList(); if (!S.downloads.length) C.closePop(); C.broadcast(); return; }
  if (a === 'folder') { shell.openPath(downloadDir()); return; }
  if (!x) return;
  if (a === 'open' || a === 'show') {
    if (!x.file || !fs.existsSync(x.file)) { x.missing = true; C.broadcast(); return; }
    if (a === 'open') shell.openPath(x.file); else shell.showItemInFolder(x.file);
  } else if (a === 'cancel' && x.item) x.item.cancel();
  else if (a === 'pause' && x.item) { x.item.pause(); x.state = 'paused'; }
  else if (a === 'resume' && x.item) { if (x.item.canResume()) x.item.resume(); x.state = 'progressing'; x.byMatch = false; }
  else if (a === 'retry' && x.url && !x.item) { S.downloads = S.downloads.filter((y) => y !== x); (x.secret ? privateSession() : C.ses).downloadURL(x.url); }
  else if (a === 'keep' && x.state === 'asking') { if (x.item) { x.state = 'progressing'; if (x.item.getState() === 'interrupted' && x.item.canResume()) x.item.resume(); } else finish(x, x.fetched || 'interrupted'); }
  else if (a === 'discard' && x.state === 'asking') { dropHeld(x); keepList(); }
  C.broadcast();
}

// Files nobody answered about before the last exit.
function sweepHeld() {
  fs.promises.readdir(downloadDir()).then((l) => l.filter((f) => /^\.\d+-\d+-\d+\.solby-hold$/.test(f)).forEach((f) => fs.promises.unlink(path.join(downloadDir(), f)).catch(() => {}))).catch(() => {});
}

async function pickFolder() {
  const r = await dialog.showOpenDialog(C.win, { properties: ['openDirectory', 'createDirectory'], defaultPath: downloadDir() });
  if (!r.canceled && r.filePaths[0]) { C.settings.data.dlDir = r.filePaths[0]; C.settings.save(); }
}

// ---------- private tabs ----------
function privateSession() {
  if (!C.priv) {
    C.priv = session.fromPartition(C.PRIVATE, { cache: false });
    setup(C.priv, true);
    if (C.quiet) C.quiet.attach(C.priv);
  }
  return C.priv;
}

// The last private tab is closed: nothing of it stays, not even in memory.
function forgetPrivate() {
  Object.assign(S.priv, { allow: [], pops: [], support: [], perms: {}, cards: {}, filmOn: [], filmOff: [] });
  C.film.rules();
  S.downloads = S.downloads.filter((d) => !d.secret || d.item);
  if (!C.priv) return;
  // A sign-in window opened by a private tab goes with it, or it would write into the cleaned place.
  BrowserWindow.getAllWindows().forEach((w) => { if (w !== C.win && w.webContents.session === C.priv) w.destroy(); });
  C.priv.clearStorageData().catch(() => {});
  C.priv.clearCache().catch(() => {});
  C.priv.clearAuthCache().catch(() => {});
}

// Solby's own requests (search hints, safety lists) travel without the person's cookies.
let service = null;
const priv0 = () => service || (service = session.fromPartition('solby-service', { cache: false }));

// ---------- clear browsing data ----------
async function clearData(what) {
  const w = what || {};
  const since = { hour: C.now() - 3600000, day: C.now() - 86400000, week: C.now() - 7 * 86400000 }[w.range] || 0;
  if (w.history) {
    C.hist.clearSince(since);
    S.closed = [];
    C.saved.data.closed = [];
    C.saved.data.yesterday = C.saved.data.yesterday.filter((y) => (y.at || 0) < since);
    C.saved.save();
  }
  if (w.cookies) { await C.ses.clearStorageData().catch(() => {}); if (!(await C.film.wipe())) C.toast(C.t('Could not delete everything: a file is in use. Restart Solby and try again'), 'i-alert'); }
  C.film.clear(w, since);
  if (w.cache) { await C.ses.clearCache().catch(() => {}); await C.ses.clearCodeCaches({}).catch(() => {}); }
  if (w.perms) { Object.assign(C.settings.data, { perms: {}, allowHosts: [], popHosts: [] }); S.idCards = {}; S.certOk.clear(); }
  if (w.downloads) dlAct({ action: 'clear' });
  // Written now, twice, so the spare copies hold nothing of it either.
  for (const f of [C.settings, C.saved, C.hist]) { f.save(true); try { fs.unlinkSync(f.file + '.bak'); } catch (e) { /* there was none */ } }
  C.refreshAccount();
  C.refreshPages();
  C.broadcast();
}

function setupMain() {
  pages(session.defaultSession, false); // the frame and the overlay live there
  C.ses = session.fromPartition(C.PARTITION);
  setup(C.ses, false);
  certificates();
  logins();
  loadList();
  sweepHeld();
}

// What was answered with "Block" on this page, for the page's own idea of its rights.
function blockedKinds(t, url) {
  const o = C.originOf(url);
  const P = t.private ? S.priv.perms : C.settings.data.perms;
  return o ? Object.keys(P).filter((k) => k.startsWith(o + '|') && P[k] === 'block').map((k) => k.slice(o.length + 1)) : [];
}

Object.assign(C, { verdict, guardFrame, signinRequest, blockedKinds, upgrade, httpFallback, applySignin, watchSignin, signinRefused, answerPerm, dlAct, dropHeld, busyDownloads: busy, downloadDir, pickFolder, privateSession, forgetPrivate, priv0, clearData, trustOnce, solbyPages: pages, setupMain });
