'use strict';
// The address bar: what was typed → an address, a search, a command or an answer; and the list under it.
const tldts = require('tldts');
const C = require('./ctx');
const { ENGINES } = require('./settings');
const { S } = C;

const engine = () => ENGINES[C.settings.data.search] || ENGINES.google;

function resolveInput(text) {
  const s = String(text || '').trim();
  if (!s) return null;
  if (/^(https?|file|solby):\/\//i.test(s) || /^about:blank$/i.test(s)) return { url: s, search: false };
  if (/^[a-z]:[\\/]/i.test(s)) return { url: 'file:///' + encodeURI(s.replace(/\\/g, '/')).replace(/[?#]/g, encodeURIComponent), search: false };
  if (!/\s/.test(s)) {
    const m = s.match(/^([^/?#:@]+|\[[0-9a-f:.]+\])(:\d{1,5})?([/?#].*)?$/i);
    if (m) {
      const host = m[1].toLowerCase();
      if (host === 'localhost' || host.endsWith('.localhost') || host[0] === '[') return { url: 'http://' + s, search: false };
      if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return host.split('.').every((x) => +x < 256) ? { url: 'http://' + s, search: false } : { url: engine().url + encodeURIComponent(s), search: true };
      const p = tldts.parse(host);
      if (p.domain && p.isIcann) return { url: 'https://' + s, search: false, typed: true };
      if (m[2] && /^[a-z0-9-]+$/i.test(host)) return { url: 'http://' + s, search: false }; // nas:8080
    }
  }
  return { url: engine().url + encodeURIComponent(s), search: true };
}

// ---------- sums: 12*3, (4+5)/2, 15% of 80 ----------
function calc(text) {
  const src = String(text).replace(/(\d)\s+(?=\d)/g, '$1').replace(/,(\d)/g, '.$1').replace(/[×х]/g, '*').replace(/[÷:]/g, '/').replace(/−/g, '-').trim();
  if (!/^[\d\s.+\-*/^()%]+$/.test(src) || !/\d\s*[+\-*/^%]/.test(src) || /^\d+(\.\d+)*[-/.]\d+([-/.]\d+)+$/.test(src) || src.length > 80) return null;
  let i = 0;
  const ws = () => { while (src[i] === ' ') i++; };
  const num = () => {
    ws();
    if (src[i] === '-') { i++; return -pow(); }
    if (src[i] === '(') { i++; const v = sum(); ws(); if (src[i++] !== ')') throw 0; return v; }
    const m = /^\d*\.?\d+/.exec(src.slice(i));
    if (!m) throw 0;
    i += m[0].length;
    return +m[0];
  };
  const post = () => { let v = num(); ws(); while (src[i] === '%' && !/^%\s*[\d(]/.test(src.slice(i))) { i++; v /= 100; ws(); } return v; };
  const pow = () => { const v = post(); ws(); if (src[i] === '^') { i++; return v ** pow(); } return v; };
  const mul = () => { let v = pow(); for (;;) { ws(); const c = src[i]; if (c === '*') { i++; v *= pow(); } else if (c === '/') { i++; v /= pow(); } else if (c === '%') { i++; v %= pow(); } else return v; } };
  const sum = () => { let v = mul(); for (;;) { ws(); const c = src[i]; if (c === '+') { i++; v += mul(); } else if (c === '-') { i++; v -= mul(); } else return v; } };
  try {
    const v = sum();
    ws();
    if (i < src.length || !Number.isFinite(v)) return null;
    return String(+v.toPrecision(12));
  } catch (e) { return null; }
}

// ---------- commands: what the browser can do, found by typing ----------
const COMMANDS = [
  { id: 'settings', icon: 'i-gear', title: 'Open settings', keys: 'settings preferences options настройки параметры', run: () => C.openPage('settings') },
  { id: 'history', icon: 'i-history', title: 'Open history', keys: 'history история', run: () => C.openPage('history') },
  { id: 'favourites', icon: 'i-star', title: 'Open favourites', keys: 'favourites favorites bookmarks избранное закладки', run: () => C.openPage('favourites') },
  { id: 'passwords', icon: 'i-key', title: 'Open passwords', keys: 'passwords logins пароли пароль логины', run: () => C.openPage('passwords') },
  { id: 'private', icon: 'i-mask', title: 'New private tab', keys: 'private incognito приватная инкогнито', run: () => C.addTab({ url: C.HOME, private: true }) },
  { id: 'match', icon: 'i-gamepad', title: 'Match mode', keys: 'match game play матч игра режим', run: () => (S.match.on ? C.exitMatch() : C.enterMatch('manual')) },
  { id: 'shot', icon: 'i-shot', title: 'Take a screenshot', keys: 'screenshot capture скриншот снимок', run: () => C.screenshot() },
  { id: 'split', icon: 'i-split', title: 'Two pages side by side', keys: 'split side разделить рядом экран', run: () => C.split() },
  { id: 'memory', icon: 'i-gauge', title: 'Memory by tab', keys: 'memory ram память озу', run: () => C.openPop('mem', S.anchors.menu) },
  { id: 'clear', icon: 'i-trash', title: 'Clear browsing data', keys: 'clear data cookies cache очистить кэш куки данные', run: () => C.openPage('settings', 'privacy') },
  { id: 'downloads', icon: 'i-download', title: 'Downloads', keys: 'downloads загрузки скачанное', run: () => C.openPop('dl', S.anchors.dl) }
];

// ---------- the list ----------
let hintSeq = 0;

// "you" → youtube.com: a site opened often, whose address has a part that starts with the word.
function familiar(w) {
  if (w.length < 2) return null;
  // Days, not clicks: one visit, however busy the page is, must not take over what Enter opens.
  const by = new Map();
  for (const x of C.hist.by.values()) {
    const m = /^(https?:\/\/)([^/?#]+)/i.exec(x.u);
    const days = x.k === undefined ? Math.min(x.v, 3) : x.k;
    if (!m || !days || !m[2].toLowerCase().includes(w)) continue;
    const host = m[2].toLowerCase().replace(/:\d+$/, '');
    const own = tldts.parse(host).domainWithoutSuffix || '';
    if (!own.startsWith(w) && !host.replace(/^www\./, '').split('.')[0].startsWith(w)) continue;
    const k = m[1] + m[2];
    const s = by.get(k) || { most: 0, on: new Set(), x };
    s.most = Math.max(s.most, days);
    s.on.add(Math.floor(x.l / 86400000));
    s.v = s.most + s.on.size;
    if (x.v >= s.x.v) s.x = x;
    by.set(k, s);
  }
  let best = null;
  by.forEach((s, k) => { if (s.v >= 3 && (!best || s.v > best.v)) best = { v: s.v, k, f: s.x.f }; });
  return best ? { kind: 'open', title: best.k.replace(/^https?:\/\/(www\.)?/i, ''), url: best.k + '/', sub: C.t('Open the site'), favicon: best.f, icon: 'i-globe', tag: '' } : null;
}

function suggest(text) {
  const q = String(text || '').trim();
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const out = [];
  const seen = new Set();
  const cur = C.activeTab();
  const add = (x) => { const k = x.kind === 'cmd' ? 'cmd:' + x.id : x.url; if (out.length >= 8 || seen.has(k)) return; seen.add(k); out.push(x); };
  const switchTo = (t) => ({ kind: 'switch', id: t.id, title: t.title || t.url, url: t.url, sub: C.hostOf(t.url), favicon: t.favicon, icon: 'i-globe', tag: C.t('Switch to tab') });
  if (!words.length) {
    S.tabs.filter((t) => t.id !== S.active && !C.isInternal(t.url) && !t.private).sort((a, b) => b.seen - a.seen).slice(0, 6).forEach((t) => add(switchTo(t)));
    return out;
  }
  const hit = (s) => { const h = s.toLowerCase(); return words.every((w) => h.includes(w)); };
  const typed = resolveInput(q);
  const sum = calc(q);
  const place = words.length === 1 && (!typed || typed.search) ? familiar(words[0]) : null;
  if (place) add(place);
  if (typed && !typed.search) add({ kind: 'url', title: q, url: typed.url, typed: !!typed.typed, sub: C.t('Open this address'), icon: 'i-globe', tag: '' });
  else add({ kind: 'search', title: q, url: 'search:' + q, q, sub: C.t('Search {engine}', { engine: engine().name }), icon: 'i-search', tag: '' });
  if (sum !== null) add({ kind: 'copy', title: '= ' + sum, text: sum, url: 'calc:' + q, sub: '', icon: 'i-check', tag: C.t('Copy') });
  if (words[0].length > 1) {
    COMMANDS.filter((c) => { const h = (C.t(c.title) + ' ' + c.keys).toLowerCase().split(/\s+/); return words.every((w) => h.some((x) => x.startsWith(w))); }).slice(0, 2)
      .forEach((c) => add({ kind: 'cmd', id: c.id, title: C.t(c.title), url: '', sub: '', icon: c.icon, tag: C.t('Do it') }));
  }
  S.tabs.forEach((t) => { if (t.id !== S.active && !C.isInternal(t.url) && !t.private && hit(t.title + ' ' + t.url)) add(switchTo(t)); });
  C.favs.search(words, 3).forEach((x) => add({ kind: 'open', title: x.t, url: x.u, sub: C.hostOf(x.u), favicon: x.f, icon: 'i-star', tag: C.t('Favourite') }));
  C.hist.search(words, 5).forEach((h) => add({ kind: 'open', title: h.t || C.hostOf(h.u), url: h.u, sub: C.hostOf(h.u), favicon: h.f, icon: 'i-history', tag: '' }));
  C.saved.data.yesterday.forEach((y) => { if (hit(y.title + ' ' + y.url)) add({ kind: 'restore', id: y.id, title: y.title, url: y.url, sub: C.hostOf(y.url), favicon: y.favicon, icon: 'i-restore', tag: C.t('Bring back') }); });
  if (typed && !typed.search) add({ kind: 'search', title: q, url: 'search:' + q, q, sub: C.t('Search {engine}', { engine: engine().name }), icon: 'i-search', tag: '' });
  if (typed && typed.search && sum === null && !(cur && cur.private)) hints(q);
  return out;
}

// What the search engine would finish the words with. Never asked for addresses, for private tabs, or when turned off.
const hintCache = new Map();
function hints(q) {
  const D = C.settings.data;
  const url = engine().hints;
  if (!D.hints || !url || q.length < 2 || q.length > 100 || /@|:\/\//.test(q)) return;
  const key = D.search + '|' + q.toLowerCase();
  if (hintCache.has(key)) { setImmediate(() => addHints(q, hintCache.get(key))); return; }
  const mine = ++hintSeq;
  setTimeout(async () => {
    if (mine !== hintSeq) return; // still typing
    try {
      const r = await C.priv0().fetch(url + encodeURIComponent(q), { credentials: 'omit', cache: 'no-store', signal: AbortSignal.timeout(2500) });
      const buf = Buffer.from(await r.arrayBuffer());
      const cs = /charset=([\w-]+)/i.exec(r.headers.get('content-type') || '');
      const j = JSON.parse(new TextDecoder(cs ? cs[1] : 'utf-8').decode(buf));
      const rows = Array.isArray(j) ? j[1] : j && j.AS && Array.isArray(j.AS.Results) ? j.AS.Results.flatMap((x) => (x.Suggests || []).map((y) => y.Txt)) : [];
      const list = (Array.isArray(rows) ? rows : []).filter((x) => typeof x === 'string' && x.length < 200).slice(0, 6);
      hintCache.set(key, list);
      if (hintCache.size > 300) hintCache.delete(hintCache.keys().next().value);
      if (mine === hintSeq) addHints(q, list);
    } catch (e) { /* no hints this time */ }
  }, 90);
}

function addHints(q, list) {
  const pop = S.pop;
  if (!pop || pop.kind !== 'suggest' || String(pop.data.text).trim() !== q || pop.data.hinted) return;
  const have = new Set(pop.data.items.filter((x) => x.kind === 'search').map((x) => x.q.toLowerCase()));
  const room = Math.max(3, 9 - pop.data.items.length);
  const more = list.filter((x) => !have.has(x.toLowerCase())).slice(0, room).map((x) => ({ kind: 'search', title: x, url: 'search:' + x, q: x, sub: '', icon: 'i-search', tag: '' }));
  pop.data.hinted = true;
  // Right after the search itself; the highlighted row stays the same row.
  const at = pop.data.items.findIndex((x) => x.kind === 'search') + 1;
  pop.data.items.splice(at, 0, ...more);
  if (pop.data.hi >= at) pop.data.hi += more.length;
  C.broadcast();
}

function input(text) {
  if (S.pop && S.pop.kind === 'find') C.stopFind();
  const items = suggest(text);
  if (!items.length) { if (S.pop && S.pop.kind === 'suggest') C.closePop(); return; }
  S.pop = { kind: 'suggest', mode: 'float', key: 'suggest', anchor: null, data: { items, hi: String(text).trim() ? 0 : -1, text } };
  C.broadcast();
}

function move(delta) {
  if (!S.pop || S.pop.kind !== 'suggest') return;
  const d = S.pop.data;
  const n = d.items.length;
  d.hi = d.hi < 0 ? (delta > 0 ? 0 : n - 1) : (d.hi + delta + n) % n;
  d.moved = true;
  C.broadcast();
}

// how: '' (this tab), 'tab' (Alt+Enter), 'com' (Ctrl+Enter)
function enter(text, how) {
  const pop = S.pop && S.pop.kind === 'suggest' ? S.pop : null;
  hintSeq++;
  if (how === 'com' && /^[a-z0-9-]+$/i.test(String(text).trim())) { S.pop = null; return open('https://www.' + String(text).trim() + '.com/', ''); }
  if (pop && pop.data.items[pop.data.hi] && (pop.data.moved || pop.data.text === text)) return pick(pop.data.items[pop.data.hi], how);
  const r = resolveInput(text);
  S.pop = null;
  if (r) open(r.url, how, r.typed); else C.focusPage();
  C.broadcast();
  return undefined;
}

function pick(item, how) {
  if (!item) return;
  S.pop = null;
  if (item.kind === 'copy' || item.kind === 'cmd') C.focusPage();
  if (item.kind === 'switch' && how !== 'tab') C.select(item.id);
  else if (item.kind === 'restore') C.restoreYesterday(item.id);
  else if (item.kind === 'copy') { require('electron').clipboard.writeText(item.text); C.toast(C.t('Copied: {text}', { text: item.text }), 'i-copy'); }
  else if (item.kind === 'cmd') { const c = COMMANDS.find((x) => x.id === item.id); if (c) c.run(); }
  else open(item.kind === 'search' ? engine().url + encodeURIComponent(item.q) : item.url, how, item.typed);
  C.broadcast();
}

// A pinned tab keeps its app, other sites open next to it.
function open(url, how, typed) {
  const t = C.activeTab();
  if (/^solby:/i.test(url) && !/^solby:\/\/(today|settings|history|favourites)\b/i.test(url)) return;
  if (!t || how === 'tab' || (t.pinned && C.hostOf(url) !== C.hostOf(t.url))) { C.addTab({ url, typed }, { after: t || undefined }); return; }
  C.go(t, url, typed);
  C.focusPage();
}

Object.assign(C, { resolveInput, omniInput: input, omniMove: move, omniEnter: enter, omniPick: pick });
module.exports = { calc, resolveInput, COMMANDS };
