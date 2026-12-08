'use strict';
// Small JSON stores in the user's profile folder. Writes are debounced and atomic.
const fs = require('fs');
const path = require('path');
const { app } = require('electron');

class JsonFile {
  constructor(name, defaults) {
    this.file = path.join(app.getPath('userData'), name);
    this.defaults = defaults;
    this.data = this.read();
    this.timer = null;
  }

  read() {
    const base = JSON.parse(JSON.stringify(this.defaults));
    try {
      return Object.assign(base, JSON.parse(fs.readFileSync(this.file, 'utf8')));
    } catch (e) {
      return base;
    }
  }

  save(now) {
    clearTimeout(this.timer);
    if (now) return this.write();
    this.timer = setTimeout(() => this.write(), 700);
  }

  write() {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const tmp = this.file + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(this.data));
      fs.renameSync(tmp, this.file);
    } catch (e) {
      console.error('[store]', path.basename(this.file), e.message);
    }
  }
}

// History: one row per address, newest visits first. Kept small on purpose.
class History extends JsonFile {
  constructor() { super('history.json', { items: [] }); }

  visit(url, title) {
    if (!/^https?:/i.test(url)) return;
    const items = this.data.items;
    const i = items.findIndex((x) => x.u === url);
    const row = i >= 0 ? items.splice(i, 1)[0] : { u: url, t: '', v: 0 };
    row.v += 1;
    row.l = Date.now();
    if (title) row.t = title;
    items.unshift(row);
    if (items.length > 4000) items.length = 4000;
    this.save();
  }

  favicon(url, f) {
    const row = this.data.items.find((x) => x.u === url);
    if (row && f && row.f !== f) { row.f = f; this.save(); }
  }

  title(url, title) {
    const row = this.data.items.find((x) => x.u === url);
    if (row && title) { row.t = title; this.save(); }
  }

  search(words, limit) {
    const now = Date.now();
    const score = (x) => x.v * 2 + Math.max(0, 30 - (now - x.l) / 86400000);
    return this.data.items
      .filter((x) => { const h = (x.t + ' ' + x.u).toLowerCase(); return words.every((w) => h.includes(w)); })
      .sort((a, b) => score(b) - score(a))
      .slice(0, limit);
  }
}

module.exports = { JsonFile, History };
