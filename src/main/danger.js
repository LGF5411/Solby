'use strict';
// Known phishing and malware addresses. The lists are downloaded and compared here, on this computer:
// no address the person visits is ever sent anywhere. Kept as sorted 64-bit fingerprints, about 8 bytes per site.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const tldts = require('tldts');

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
  // o: { dir, fetch, isOn(), never(host): true for sites that must never be flagged }
  constructor(o) {
    this.o = o;
    this.lists = {};
    this.updatedAt = 0;
  }

  file(id) { return path.join(this.o.dir, 'danger-' + id + '.bin'); }

  install() {
    for (const l of LISTS) {
      try {
        const buf = fs.readFileSync(this.file(l.id));
        this.lists[l.id] = new BigUint64Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + (buf.length & ~7)));
        this.updatedAt = Math.max(this.updatedAt, fs.statSync(this.file(l.id)).mtimeMs);
      } catch (e) { /* first start */ }
    }
    setTimeout(() => this.refresh(), 5000);
    setInterval(() => this.refresh(), 3600000);
  }

  async refresh() {
    if (!this.o.isOn() || Date.now() - this.updatedAt < FRESH) return;
    let ok = 0;
    for (const l of LISTS) {
      try {
        const r = await this.o.fetch(l.url, { cache: 'no-store', signal: AbortSignal.timeout(60000) });
        if (!r.ok) throw new Error('HTTP ' + r.status);
        const arr = build(await r.text());
        // An empty or strangely huge answer is a broken server, not good news.
        const had = this.lists[l.id] ? this.lists[l.id].length : 0;
        if (arr.length < 50 || arr.length > 2000000 || arr.length < had / 4) throw new Error(arr.length + ' rows');
        this.lists[l.id] = arr;
        await fs.promises.writeFile(this.file(l.id) + '.tmp', Buffer.from(arr.buffer));
        await fs.promises.rename(this.file(l.id) + '.tmp', this.file(l.id));
        ok++;
      } catch (e) { console.warn('[danger]', l.id, 'list not updated:', e.message); }
    }
    if (ok) this.updatedAt = Date.now();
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
