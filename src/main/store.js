'use strict';
// Small JSON stores in the user's profile folder. Writes are debounced and atomic, and a file that got
// damaged (power loss, full disk) is replaced by the last good copy instead of being lost.
const fs = require('fs');
const path = require('path');

let folder = null;
const dir = () => folder || (folder = require('electron').app.getPath('userData'));

class JsonFile {
  // o.wait: how long changes gather before a write; o.backup: keep the previous good file next to it.
  constructor(name, defaults, o) {
    this.o = Object.assign({ wait: 700, backup: false, dir: '' }, o);
    this.file = path.join(this.o.dir || dir(), name);
    this.defaults = defaults;
    this.timer = null;
    this.last = '';
    this.data = this.read();
  }

  read() {
    const base = JSON.parse(JSON.stringify(this.defaults));
    for (const f of [this.file, this.file + '.bak']) {
      try {
        const j = JSON.parse(fs.readFileSync(f, 'utf8'));
        if (j && typeof j === 'object' && !Array.isArray(j)) return Object.assign(base, j);
      } catch (e) { /* missing or damaged: try the copy, then the defaults */ }
    }
    return base;
  }

  save(now) {
    if (now) { clearTimeout(this.timer); this.timer = null; return this.write(); }
    // The first change starts the clock, so steady traffic can't postpone the write for ever.
    if (!this.timer) this.timer = setTimeout(() => { this.timer = null; this.write(); }, this.o.wait);
    return undefined;
  }

  write() {
    try {
      const text = JSON.stringify(this.data);
      if (text === this.last) return;
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const tmp = this.file + '.tmp';
      const fd = fs.openSync(tmp, 'w');
      try { fs.writeSync(fd, text); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
      if (this.o.backup && fs.existsSync(this.file)) { try { fs.copyFileSync(this.file, this.file + '.bak'); } catch (e) { /* the main file is still fine */ } }
      fs.renameSync(tmp, this.file);
      this.last = text;
    } catch (e) {
      console.error('[store]', path.basename(this.file), e.message);
    }
  }
}

// History: one row per address, newest visits first. row: { u, t: title, v: visits, l: last visit, f: icon, s: visits per space }
const KEEP = 10000;
class History extends JsonFile {
  constructor(o) {
    super('history.json', { items: [] }, Object.assign({ wait: 30000 }, o));
    this.index();
  }

  index() {
    if (!Array.isArray(this.data.items)) this.data.items = [];
    this.by = new Map();
    for (const x of this.data.items) if (x && typeof x.u === 'string' && !this.by.has(x.u)) this.by.set(x.u, x);
    // Map keeps insertion order; the newest visit is the last entry.
    const rows = [...this.by.values()].reverse().sort((a, b) => (a.l || 0) - (b.l || 0));
    this.by = new Map(rows.map((x) => [x.u, x]));
  }

  write() { this.data.items = [...this.by.values()].reverse(); super.write(); }
  rows() { return [...this.by.values()].reverse(); }

  // v: visits, k: on how many different days the page was really loaded. inPage: the page changed its address by itself,
  // which a script can do a thousand times, so it never adds weight.
  visit(url, title, space, inPage) {
    if (!/^https?:/i.test(url)) return;
    const row = this.by.get(url) || { u: url, t: '', v: 0 };
    this.by.delete(url);
    if (inPage) row.v = row.v || 1;
    else {
      row.v += 1;
      if (!row.k || new Date(row.l || 0).toDateString() !== new Date().toDateString()) row.k = (row.k || 0) + 1;
    }
    row.l = Date.now();
    if (title) row.t = title;
    if (space && space !== 'home' && !inPage) { row.s = row.s || {}; row.s[space] = (row.s[space] || 0) + 1; }
    this.by.set(url, row);
    while (this.by.size > KEEP) this.by.delete(this.by.keys().next().value);
    this.save();
  }

  favicon(url, f) {
    const row = this.by.get(url);
    if (row && f && f.length < 2048 && row.f !== f) { row.f = f; this.save(); }
  }

  title(url, title) {
    const row = this.by.get(url);
    if (row && title && row.t !== title) { row.t = title; this.save(); }
  }

  // Has this site ever opened over https?
  secure(host) {
    const a = 'https://' + host;
    for (const u of this.by.keys()) if (u.startsWith(a) && (u.length === a.length || u[a.length] === '/')) return true;
    return false;
  }

  known(host, before) {
    for (const x of this.by.values()) { if ((x.l || 0) < before || x.k > 1) { try { if (new URL(x.u).hostname === host) return true; } catch (e) { /* skip */ } } }
    return false;
  }

  search(words, limit) {
    const now = Date.now();
    const score = (x) => x.v * 2 + Math.max(0, 30 - (now - x.l) / 86400000);
    const hits = [];
    for (const x of this.by.values()) { const h = (x.t + ' ' + x.u).toLowerCase(); if (words.every((w) => h.includes(w))) hits.push(x); }
    return hits.sort((a, b) => score(b) - score(a)).slice(0, limit);
  }

  // A page of the history list: newest first, filtered by words.
  page(text, from, size) {
    const words = String(text || '').toLowerCase().split(/\s+/).filter(Boolean);
    const all = this.rows().filter((x) => { const h = (x.t + ' ' + x.u).toLowerCase(); return words.every((w) => h.includes(w)); });
    return { total: all.length, items: all.slice(from, from + size).map((x) => ({ u: x.u, t: x.t, l: x.l, f: x.f || null })) };
  }

  remove(urls) { urls.forEach((u) => this.by.delete(u)); this.save(); }
  clearSince(ms) { for (const [u, x] of this.by) if ((x.l || 0) >= ms) this.by.delete(u); this.save(); }
}

module.exports = { JsonFile, History };
