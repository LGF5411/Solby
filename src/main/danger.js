'use strict';
// Known phishing and malware addresses. The lists are downloaded and compared here, on this computer:
// no address the person visits is ever sent anywhere. Kept as sorted 64-bit fingerprints, about 8 bytes per site.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const tldts = require('tldts');
const { run } = require('./worker');

// All three may be used by any app: CERT Polska ("by any user for any purpose"), URLhaus data (CC0), discord-phishing-links (MIT).
const LISTS = [
  { id: 'cert', kind: 'phishing', url: 'https://hole.cert.pl/domains/v2/domains.txt' },
  { id: 'gamers', kind: 'phishing', url: 'https://raw.githubusercontent.com/nikolaischunk/discord-phishing-links/main/domain-list.json' },
  { id: 'urlhaus', kind: 'malware', url: 'https://malware-filter.gitlab.io/malware-filter/urlhaus-filter-domains.txt' }
];
const FRESH = 8 * 3600000;

const print = (host) => crypto.createHash('sha1').update(host).digest().readBigUInt64LE(0);
const isHost = (h) => h.length < 254 && /^[a-z0-9_-]+(\.[a-z0-9_-]+)+$/.test(h);

function build(text) {
  const out = new Set();
  const rows = /^\s*[{[]/.test(text) ? [].concat(JSON.parse(text).domains || JSON.parse(text)) : String(text).split('\n');
  for (const line of rows) {
    const h = String(line).trim().toLowerCase().replace(/^www\./, '');
    if (!h || h[0] === '#' || h[0] === '!' || !isHost(h)) continue;
    // A whole free hosting (pages.dev) on a list is a mistake of the list: thousands of honest sites live there.
    const p = tldts.parse(h, { allowPrivateDomains: true });
    if (p.domain || p.isIp) out.add(print(h));
  }
  return BigUint64Array.from(out).sort();
}

function has(arr, v) {
  let lo = 0, hi = arr.length - 1;
  while (lo <= hi) {
    const m = (lo + hi) >> 1;
    if (arr[m] === v) return true;
    if (arr[m] < v) lo = m + 1; else hi = m - 1;
  }
  return false;
}

class Danger {
  // o: { dir, isOn(), busy(): not now please, never(host): true for sites that must never be flagged, onReady() }
  constructor(o) {
    this.o = o;
    this.lists = {};
    this.age = {};
    this.updatedAt = 0;
  }

  file(id) { return path.join(this.o.dir, 'danger-' + id + '.bin'); }

  // Each list has its own age: one that failed is asked for again soon, whatever the others did.
  load() {
    this.age = {};
    for (const l of LISTS) {
      try {
        const buf = fs.readFileSync(this.file(l.id));
        this.lists[l.id] = new BigUint64Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + (buf.length & ~7)));
        this.age[l.id] = fs.statSync(this.file(l.id)).mtimeMs;
        this.updatedAt = Math.max(this.updatedAt, this.age[l.id]);
      } catch (e) { /* first start */ }
    }
  }

  install() {
    this.load();
    this.later(this.size() ? 90000 : 2000);
    setInterval(() => this.refresh(), 3600000);
  }

  later(ms) { clearTimeout(this.again); this.again = setTimeout(() => this.refresh(), ms); }

  // Downloaded and sorted in another process; a list that failed keeps its old file.
  async refresh() {
    clearTimeout(this.again);
    const old = LISTS.filter((l) => Date.now() - (this.age[l.id] || 0) > FRESH);
    if (this.working || !this.o.isOn() || !old.length) return;
    if (this.size() && this.o.busy()) { this.later(600000); return; }
    this.working = true;
    await run({ job: 'danger', lists: old.map((l) => ({ id: l.id, url: l.url, file: this.file(l.id), had: this.lists[l.id] ? this.lists[l.id].length : 0 })) });
    this.working = false;
    this.load();
    const missing = LISTS.some((l) => !this.age[l.id]);
    this.fails = missing ? (this.fails || 0) + 1 : 0;
    if (missing) this.later(Math.min(60, 2 ** this.fails) * 60000); // 2, 4, 8… minutes
    if (this.o.onReady) this.o.onReady();
  }

  size() { return Object.values(this.lists).reduce((a, x) => a + x.length, 0); }

  // 'phishing' | 'malware' | null. The host itself and the names above it, down to the registered domain.
  check(url) {
    let host;
    try { host = new URL(url).hostname.toLowerCase().replace(/\.$/, '').replace(/^www\./, ''); } catch (e) { return null; }
    if (!host || !host.includes('.') || host[0] === '[' || (this.o.never && this.o.never(host))) return null;
    const p0 = tldts.parse(host, { allowPrivateDomains: true });
    const top = p0.isIp ? host : p0.domain || host;
    for (let h = host; ; h = h.slice(h.indexOf('.') + 1)) {
      const p = print(h);
      for (const l of LISTS) if (this.lists[l.id] && has(this.lists[l.id], p)) return l.kind;
      if (h === top || !h.includes('.') || h.length <= top.length) return null;
    }
  }
}

module.exports = { Danger, build, has, print, LISTS };
