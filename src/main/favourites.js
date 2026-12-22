'use strict';
// Favourites (bookmarks): a flat list of nodes with a parent, plus import from other browsers and HTML files.
// Pure data code: no Electron here, so the tests run it in plain Node.
const fs = require('fs');
const path = require('path');

const MAX = 20000;
const okUrl = (u) => typeof u === 'string' && u.length < 8192 && /^(https?|file):\/\//i.test(u);
const cut = (s, n) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, n);

// node: { id, p: parent folder id (0 = the bar), t: title, u: address (links only), f: icon, at: added }
class Favourites {
  constructor(store) {
    this.store = store; // { data: { items, next }, save() }
    const d = store.data;
    if (!Array.isArray(d.items)) d.items = [];
    d.items = d.items.filter((x) => x && Number.isInteger(x.id) && x.id > 0 && (x.u === undefined || okUrl(x.u)));
    d.next = d.items.reduce((a, x) => Math.max(a, x.id), Number.isInteger(d.next) ? d.next : 0);
    const ids = new Set(d.items.filter((x) => !x.u).map((x) => x.id));
    d.items.forEach((x) => { if (x.p !== 0 && !ids.has(x.p)) x.p = 0; });
    // A folder that ended up inside itself (a damaged file) goes back to the bar.
    d.items.forEach((x) => { if (!x.u && this.inside(x.p, x.id)) x.p = 0; });
  }

  get items() { return this.store.data.items; }
  // Every state change of the browser asks "is this page a favourite?", so both questions are answered from maps.
  maps() {
    if (!this.known || this.known.of !== this.items || this.known.n !== this.items.length) {
      const k = { of: this.items, n: this.items.length, id: new Map(), url: new Map() };
      for (const x of this.items) { k.id.set(x.id, x); if (x.u && !k.url.has(x.u)) k.url.set(x.u, x); }
      this.known = k;
    }
    return this.known;
  }

  get(id) { return this.maps().id.get(id) || null; }
  find(url) { return this.maps().url.get(url) || null; }
  children(p) { return this.items.filter((x) => x.p === p); }
  folders() { return this.items.filter((x) => !x.u); }

  // Is folder a the folder id itself or somewhere inside it?
  inside(a, id) {
    for (let n = 0; a && n < 100; n++) {
      if (a === id) return true;
      const f = this.items.find((x) => x.id === a);
      a = f ? f.p : 0;
    }
    return a !== 0;
  }

  add(o) {
    if (this.items.length >= MAX) return null;
    if (o.u !== undefined && !okUrl(o.u)) return null;
    const p = o.p && this.get(o.p) && !this.get(o.p).u ? o.p : 0;
    const x = { id: ++this.store.data.next, p, t: cut(o.t, 300) || cut(o.u, 300) || 'Folder', at: o.at || Date.now() };
    if (o.u) { x.u = o.u; if (o.f && String(o.f).length < 2048) x.f = o.f; }
    const k = this.maps();
    this.items.push(x);
    k.n++;
    k.id.set(x.id, x);
    if (x.u && !k.url.has(x.u)) k.url.set(x.u, x);
    this.store.save();
    return x;
  }

  edit(id, o) {
    const x = this.get(id);
    if (!x) return false;
    if (o.t !== undefined && cut(o.t, 300)) x.t = cut(o.t, 300);
    if (o.u !== undefined && x.u && okUrl(o.u) && o.u !== x.u) { x.u = o.u; delete x.f; this.known = null; }
    if (o.p !== undefined && (o.p || 0) !== x.p) this.move(id, o.p);
    this.store.save();
    return true;
  }

  // Into folder p, before the node `before` (or to the end).
  move(id, p, before) {
    const x = this.get(id);
    const to = p ? this.get(p) : null;
    if (!x || (p && (!to || to.u)) || (!x.u && this.inside(p, id))) return false;
    if (before === id) return true;
    this.items.splice(this.items.indexOf(x), 1);
    x.p = p || 0;
    const b = before ? this.items.findIndex((y) => y.id === before) : -1;
    if (b >= 0) this.items.splice(b, 0, x); else this.items.push(x);
    this.store.save();
    return true;
  }

  remove(id) {
    const gone = new Set([id]);
    for (let grew = true; grew;) {
      grew = false;
      for (const x of this.items) if (gone.has(x.p) && !gone.has(x.id)) { gone.add(x.id); grew = true; }
    }
    const back = this.items.map((x, at) => ({ x, at })).filter((r) => gone.has(r.x.id));
    this.store.data.items = this.items.filter((x) => !gone.has(x.id));
    this.store.save();
    return back;
  }

  putBack(list) {
    const have = new Set(this.items.map((x) => x.id));
    (list || []).forEach((r) => { if (!have.has(r.x.id)) this.items.splice(Math.min(r.at, this.items.length), 0, r.x); });
    this.known = null;
    this.store.save();
  }

  icon(url, f) {
    if (!f || String(f).length >= 2048) return;
    let hit = false;
    this.items.forEach((x) => { if (x.u === url && x.f !== f) { x.f = f; hit = true; } });
    if (hit) this.store.save();
  }

  search(words, limit) {
    return this.items.filter((x) => { if (!x.u) return false; const h = (x.t + ' ' + x.u).toLowerCase(); return words.every((w) => h.includes(w)); }).slice(0, limit);
  }

  // tree: [{ t, u } | { t, kids: [...] }]. Addresses that are already saved are skipped.
  importTree(tree, folderName) {
    const have = new Set(this.items.filter((x) => x.u).map((x) => x.u));
    let added = 0;
    const count = (list) => list.reduce((a, x) => a + (x.kids ? count(x.kids) : okUrl(x.u) && !have.has(x.u) ? 1 : 0), 0);
    if (!count(tree)) return 0;
    const quiet = this.store.save;
    this.store.save = () => {}; // one write at the end, not one per row
    try {
      const put = (list, p, depth) => list.forEach((x) => {
        if (x.kids) {
          if (depth > 20 || !count(x.kids)) return;
          const f = this.add({ t: x.t, p });
          if (f) put(x.kids, f.id, depth + 1);
        } else if (okUrl(x.u) && !have.has(x.u)) {
          have.add(x.u);
          if (this.add({ t: x.t, u: x.u, p, at: x.at })) added++;
        }
      });
      const root = folderName ? this.add({ t: folderName }) : null;
      put(tree, root ? root.id : 0, 0);
    } finally {
      this.store.save = quiet;
    }
    this.store.save();
    return added;
  }

  exportHtml() {
    const e = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const out = ['<!DOCTYPE NETSCAPE-Bookmark-file-1>', '<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">', '<TITLE>Bookmarks</TITLE>', '<H1>Bookmarks</H1>', '<DL><p>'];
    const walk = (p, pad) => this.children(p).forEach((x) => {
      if (x.u) out.push(pad + '<DT><A HREF="' + e(x.u) + '" ADD_DATE="' + Math.round((x.at || 0) / 1000) + '">' + e(x.t) + '</A>');
      else { out.push(pad + '<DT><H3>' + e(x.t) + '</H3>', pad + '<DL><p>'); walk(x.id, pad + '    '); out.push(pad + '</DL><p>'); }
    });
    walk(0, '    ');
    out.push('</DL><p>');
    return out.join('\n') + '\n';
  }
}

// ---------- reading other browsers ----------
const unent = (s) => String(s).replace(/&(#\d+|#x[0-9a-f]+|amp|lt|gt|quot|apos|nbsp);/gi, (m, c) => {
  if (c[0] === '#') { const n = /^#x/i.test(c) ? parseInt(c.slice(2), 16) : parseInt(c.slice(1), 10); return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : ''; }
  return { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }[c.toLowerCase()];
});

// The bookmark file every browser can export ("Netscape bookmark file").
function parseHtml(html) {
  const root = [];
  const stack = [root];
  let pending = null;
  const re = /<a\s([^>]*)>([\s\S]*?)<\/a>|<h3[^>]*>([\s\S]*?)<\/h3>|<dl[\s>]|<\/dl>/gi;
  for (let m; (m = re.exec(html));) {
    const top = stack[stack.length - 1];
    if (m[1] !== undefined) {
      const h = /href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(m[1]);
      const at = /add_date\s*=\s*"?(\d+)/i.exec(m[1]);
      if (h) top.push({ t: unent(m[2].replace(/<[^>]*>/g, '')), u: unent(h[1] || h[2] || h[3] || ''), at: at ? +at[1] * 1000 : 0 });
    } else if (m[3] !== undefined) {
      pending = { t: unent(m[3].replace(/<[^>]*>/g, '')), kids: [] };
      top.push(pending);
    } else if (/^<dl/i.test(m[0])) {
      stack.push(pending ? pending.kids : top);
      pending = null;
    } else if (stack.length > 1) stack.pop();
  }
  return root;
}

// Chrome and its relatives keep one JSON file per profile.
function parseChromium(text) {
  const j = JSON.parse(text);
  const conv = (n) => (n.type === 'url' ? { t: n.name, u: n.url, at: Math.max(0, Math.round(Number(n.date_added || 0) / 1000 - 11644473600000)) } : { t: n.name, kids: (n.children || []).map(conv) });
  const r = j.roots || {};
  const bar = r.bookmark_bar ? (r.bookmark_bar.children || []).map(conv) : [];
  const other = ['other', 'synced'].flatMap((k) => (r[k] ? (r[k].children || []).map(conv) : []));
  return bar.concat(other);
}

const count = (tree) => tree.reduce((a, x) => a + (x.kids ? count(x.kids) : 1), 0);

// Browsers found on this computer that have something to bring over.
function installed(env, platform) {
  const local = env.LOCALAPPDATA || '', roaming = env.APPDATA || '', home = env.HOME || '';
  const list = platform === 'win32' ? [
    ['Google Chrome', path.join(local, 'Google', 'Chrome', 'User Data')], ['Microsoft Edge', path.join(local, 'Microsoft', 'Edge', 'User Data')],
    ['Brave', path.join(local, 'BraveSoftware', 'Brave-Browser', 'User Data')], ['Yandex Browser', path.join(local, 'Yandex', 'YandexBrowser', 'User Data')],
    ['Vivaldi', path.join(local, 'Vivaldi', 'User Data')], ['Opera', path.join(roaming, 'Opera Software', 'Opera Stable')], ['Opera GX', path.join(roaming, 'Opera Software', 'Opera GX Stable')]
  ] : [['Google Chrome', path.join(home, '.config', 'google-chrome')], ['Chromium', path.join(home, '.config', 'chromium')], ['Brave', path.join(home, '.config', 'BraveSoftware', 'Brave-Browser')]];
  const out = [];
  for (const [name, dir] of list) {
    if (!path.isAbsolute(dir)) continue;
    let subs = [];
    try { subs = fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory() && /^(Default|Profile \d+)$/.test(e.name)).map((e) => e.name); } catch (e) { continue; }
    for (const [sub, base] of [''].concat(subs).flatMap((x) => [[x, 'Bookmarks'], [x, 'AccountBookmarks']])) {
      const file = path.join(dir, sub, base);
      try {
        const n = count(parseChromium(fs.readFileSync(file, 'utf8')));
        if (n) out.push({ id: out.length, name: sub && sub !== 'Default' ? name + ' · ' + sub : name, file, count: n });
      } catch (e) { /* no such profile, or a format Solby does not know */ }
    }
  }
  return out;
}

module.exports = { Favourites, parseHtml, parseChromium, installed, count };
