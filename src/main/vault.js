'use strict';
// Saved passwords: one sealed file, search by address, import and export, the generator and the health check.
// Pure data code: the seal (Windows' own encryption) comes from outside, so the tests run it in plain Node.
// Nothing here logs. Errors say 'off' (no encryption on this computer), 'seal' (it failed) or 'disk', never what was inside.
const fs = require('fs');
const path = require('path');
const { randomInt } = require('crypto');
const tldts = require('tldts');

const MAX_PASS = 10000; // longer is not a password but an attack or a mistake
const MAX_ROWS = 100000;
const MAX_TEXT = 60 * 1024 * 1024;

const okPass = (p) => typeof p === 'string' && p.length > 0 && p.length <= MAX_PASS;
const okUser = (u) => (u == null ? '' : String(u)).trim().slice(0, 1000);
const okNote = (n) => (n == null ? '' : String(n)).slice(0, 100000);
const num = (n) => (Number.isFinite(n) && n > 0 ? n : 0);
const fold = (user) => (user.includes('@') ? user.toLowerCase() : user); // e-mail addresses ignore capitals, names may not
const fault = (code, cause) => Object.assign(new Error('passwords: ' + code, { cause }), { code });

/* ---------- addresses ---------- */

const ORIGIN = /^(https?):\/\/(\[[0-9a-f:.]+\]|[a-z0-9._-]+)(?::(\d+))?$/;

// 'https://www.example.com' out of what was typed, exported or reported; '' when it is no web address.
function originOf(text) {
  let s = String(text == null ? '' : text).trim().slice(0, 4096);
  if (!/^https?:\/\//i.test(s)) {
    const host = s.split(/[/:?#]/, 1)[0];
    if (s.includes('://') || /[\s@]/.test(host)) return '';
    if (/^(localhost|\d+\.\d+\.\d+\.\d+)$/i.test(host) || /^[a-z0-9-]+:\d+(\/|$)/i.test(s)) s = 'http://' + s;
    else if (/.\.[^.\d][^.]*$/.test(host)) s = 'https://' + s;
    else return '';
  }
  let u;
  try { u = new URL(s); } catch (e) { return ''; }
  const o = u.protocol + '//' + u.hostname.replace(/\.$/, '') + (u.port ? ':' + u.port : '');
  return ORIGIN.test(o) ? o : '';
}

// site: the registrable domain. null for this computer, the home network and names nobody can register:
// there another port or name is another program, so only the very same origin counts.
function spot(origin) {
  const m = ORIGIN.exec(origin);
  if (!m) return null;
  const p = tldts.parse(m[2], { allowPrivateDomains: true }); // private: andrii.github.io and other.github.io are strangers
  const site = (p.isIcann || p.isPrivate) && p.domain ? p.domain : null;
  const name = site && m[2] !== site ? m[2].replace(/^www\./, '') : m[2];
  return { origin, safe: m[1] === 'https', host: m[2], name, port: m[3] || '', site };
}
const siteOf = (origin) => { const p = spot(originOf(origin)); return p ? p.site || p.host : ''; };

// An entry is filed under filed(it); a page may use what is filed under asked(it). The rules of matching live in these two:
// the same site with the same scheme, plus http entries for https pages of the same host, never the other way round.
const filed = (p) => (!p.site ? [p.origin] : p.safe ? ['https ' + p.site] : ['http ' + p.site, 'up ' + p.name]);
const asked = (p) => (!p.site ? [p.origin] : p.safe ? ['https ' + p.site, 'up ' + p.name] : ['http ' + p.site]);
const door = (p) => p.name + ':' + p.port; // www. and the bare domain are one door
const twin = (a, b) => a.safe === b.safe && door(a) === door(b);
const moved = (a, b) => !!a.site && !a.safe && b.safe && !a.port && !b.port && a.name === b.name; // the site went from http to https

/* ---------- files ---------- */

// Windows lets nobody touch a file that an antivirus is just looking at. A moment later it does.
function patient(work) {
  for (let n = 0; ; n++) {
    try { return work(); } catch (e) {
      if (n > 4 || !/^(EPERM|EACCES|EBUSY)$/.test(e.code)) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10 << n);
    }
  }
}

// Returns once the text really is on the disk, not only in the memory of Windows.
function write(file, text) {
  const fd = patient(() => fs.openSync(file, 'w', 0o600));
  try { fs.writeFileSync(fd, text); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
}
const rename = (a, b) => patient(() => fs.renameSync(a, b));
const drop = (f) => patient(() => fs.rmSync(f, { force: true }));

/* ---------- the store ---------- */

const PICTURE = /^data:image\/png;base64,[A-Za-z0-9+/=]{20,16000}$/;
const hostOf = (origin) => { try { return new URL(origin).hostname; } catch (e) { return ''; } };

// entry: { id, origin, user, pass, note, made, changed, used, uses, leaked, guess }
// guess: it was imported, so `changed` is only the day it came here. Entries are never altered, only replaced: see change().
class Vault {
  constructor(o) {
    this.file = o.file;
    this.seal = o.seal;
    this.now = o.now || Date.now;
    this.kept = ''; // where the last file that did not open was put aside
    this.rated = new WeakMap(); // entry → strength
    this.state = 'off';
    this.clear();
  }

  clear() {
    this.items = new Map();
    this.nope = new Map(); // door → origin where the person said "never here"
    this.faces = new Map(); // host → small picture of the site (data:), so that nobody has to be asked for it
    this.odd = []; // rows this version cannot read: written back as they are, not thrown away
    this.next = 0;
    this.by = null;
    this.bad = []; // files that exist but do not open
    this.fromCopy = false;
  }

  load() {
    this.clear();
    this.state = 'off';
    if (!this.seal.ready()) return this.state;
    for (const f of [this.file, this.file + '.bak']) {
      try {
        const line = patient(() => fs.readFileSync(f, 'utf8'));
        this.open(line);
        this.fromCopy = f !== this.file;
        this.state = 'ready';
        return this.state;
      } catch (e) { if (e.code !== 'ENOENT') this.bad.push(f); } // the error may quote what was inside, so it goes nowhere
    }
    this.state = this.bad.length ? 'lost' : 'ready';
    return this.state;
  }

  open(line) {
    const j = JSON.parse(line);
    if (!j || j.solby !== 'passwords' || j.v !== 1) throw fault('seal');
    const d = JSON.parse(this.seal.open(Buffer.from(String(j.data), 'base64')));
    if (!d || !Array.isArray(d.items)) throw fault('seal');
    const good = [], odd = [];
    for (const x of d.items) (x && typeof x.origin === 'string' && ORIGIN.test(x.origin) && okPass(x.pass) ? good : odd).push(x);
    const whole = (id) => Number.isSafeInteger(id) && id > 0;
    this.next = good.reduce((a, x) => (whole(x.id) ? Math.max(a, x.id) : a), whole(d.next) ? d.next : 0);
    for (const x of good) {
      const id = whole(x.id) && !this.items.has(x.id) ? x.id : ++this.next;
      const row = { id, origin: x.origin, user: okUser(x.user), pass: x.pass, note: okNote(x.note), made: num(x.made), changed: num(x.changed), used: num(x.used), uses: num(x.uses), leaked: x.leaked === true };
      if (x.guess === true) row.guess = true;
      this.items.set(id, row);
    }
    this.odd = odd;
    for (const [h, pic] of Object.entries(d.faces && typeof d.faces === 'object' ? d.faces : {})) if (PICTURE.test(pic)) this.faces.set(h, pic);
    for (const o of Array.isArray(d.never) ? d.never : []) { const p = spot(originOf(o)); if (p) this.nope.set(door(p), p.origin); }
  }

  save() {
    if (this.state === 'off') throw fault('off');
    const hosts = new Set([...this.items.values()].map((x) => new URL(x.origin).hostname));
    const text = JSON.stringify({ next: this.next, items: [...this.items.values(), ...this.odd], never: [...this.nope.values()], faces: Object.fromEntries([...this.faces].filter(([h]) => hosts.has(h))) });
    let line;
    try {
      const sealed = this.seal.lock(text);
      // What does not open again must not take the place of a file that does.
      if (this.seal.open(sealed) !== text) throw fault('seal');
      line = JSON.stringify({ solby: 'passwords', v: 1, data: sealed.toString('base64') });
    } catch (e) { throw fault('seal', e); }
    const tmp = this.file + '.tmp', bak = this.file + '.bak';
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      write(tmp, line);
      while (this.bad.length) { this.aside(this.bad[0]); this.bad.shift(); }
      rename(tmp, this.file);
    } catch (e) {
      for (const f of [tmp, bak + '.tmp']) { try { fs.rmSync(f, { force: true }); } catch (e2) { /* the next save writes over it */ } }
      throw fault('disk', e);
    }
    // The copy holds the same, not the state before: whichever of the two is damaged one day, nothing is lost.
    try { write(bak + '.tmp', line); rename(bak + '.tmp', bak); } catch (e) { /* the file itself is safe */ }
    this.state = 'ready';
  }

  // A file that does not open is kept: it may open again on the old Windows account or with the old key (lost), or it was
  // only damaged while its copy was fine (bad: nothing is missing).
  aside(f) {
    const to = f + (this.fromCopy ? '.bad-' : '.lost-') + new Date(this.now()).toISOString().slice(0, 10);
    let name = to;
    for (let n = 2; fs.existsSync(name); n++) name = to + '-' + n;
    rename(f, name);
    this.kept = name;
  }

  // Memory and disk change together: what could not be written down did not happen. work() returns false when there is nothing to write.
  change(work) {
    if (this.state !== 'ready') this.load(); // the trouble may be over by now
    if (this.state === 'off') throw fault('off');
    const was = { items: new Map(this.items), nope: new Map(this.nope), faces: new Map(this.faces), next: this.next };
    try {
      const r = work();
      if (r) this.save();
      return r;
    } catch (e) {
      Object.assign(this, was, { by: null });
      throw e;
    }
  }

  // The index: key of filed() → ids. Built on the first question, then kept up to date.
  index() {
    if (!this.by) { this.by = new Map(); for (const x of this.items.values()) this.enter(x); }
    return this.by;
  }

  enter(x) {
    for (const k of filed(spot(x.origin))) { const s = this.by.get(k); if (s) s.add(x.id); else this.by.set(k, new Set([x.id])); }
  }

  set(x) {
    const old = this.items.get(x.id);
    this.items.set(x.id, x);
    if (!this.by || (old && old.origin === x.origin)) return;
    if (old) this.leave(old);
    this.enter(x);
  }

  leave(x) { for (const k of filed(spot(x.origin))) { const s = this.by.get(k); if (s) s.delete(x.id); } }

  show(x) { return { id: x.id, origin: x.origin, user: x.user, note: x.note, made: x.made, changed: x.changed, used: x.used, uses: x.uses, leaked: x.leaked }; }
  list() { return [...this.items.values()].map((x) => this.show(x)); }
  get(id) { const x = this.items.get(id); return x ? this.show(x) : null; }
  secret(id) { const x = this.items.get(id); return x ? x.pass : null; }
  // With the passwords, for toCsv().
  all() { return [...this.items.values()].map((x) => ({ url: x.origin + '/', user: x.user, pass: x.pass, note: x.note, name: spot(x.origin).name })); }

  // Everything that may be offered at this place, the best first. own: the entry of exactly this place, not of a neighbour.
  near(p) {
    const ids = new Set();
    for (const k of asked(p)) for (const id of this.index().get(k) || []) ids.add(id);
    const out = [...ids].map((id) => {
      const x = this.items.get(id), q = spot(x.origin);
      const exact = twin(q, p), own = exact || moved(q, p);
      return { x, exact, own, rank: x.origin === p.origin ? 0 : exact ? 1 : own ? 2 : 3 };
    });
    return out.sort((a, b) => a.rank - b.rank || b.x.used - a.x.used || b.x.changed - a.x.changed || b.x.id - a.x.id);
  }

  find(url) {
    const p = spot(originOf(url));
    return p ? this.near(p).map((n) => ({ id: n.x.id, user: n.x.user, origin: n.x.origin, exact: n.exact })) : [];
  }

  // What would put() do? → { id, kind } without changing anything, or null when this is nothing to save.
  look(o) {
    const p = spot(originOf(o.origin)), user = okUser(o.user), pass = o.pass;
    if (!p || !okPass(pass)) return null;
    const near = this.near(p), own = near.filter((n) => n.own);
    const mine = (n) => fold(n.x.user) === fold(user), equal = (n) => n.x.pass === pass;
    const is = (kind, n) => ({ id: n ? n.x.id : null, kind });
    let hit = own.find((n) => mine(n) && equal(n));
    if (hit) return is('same', hit);
    if (user) {
      if ((hit = own.find(mine))) return is('changed', hit);
      // The same account under accounts.example.com and www.example.com, or one whose name was not known before.
      hit = near.find((n) => mine(n) && equal(n)) || own.find((n) => !n.x.user && equal(n));
      if (hit) return is('same', hit);
      // Changed on account.example.com what is kept for www.example.com: the old password proves that it is the same account.
      hit = o.old && near.find((n) => mine(n) && n.x.pass === o.old);
      return hit ? is('changed', hit) : is('new');
    }
    // The page did not show the name (a second step, a form for changing the password).
    if ((hit = near.find(equal))) return is('same', hit);
    for (const list of o.old ? [own, near] : []) {
      const old = list.filter((n) => n.x.pass === o.old);
      if (old.length === 1) return is('changed', old[0]);
      if (old.length) break;
    }
    hit = own.find(mine);
    return hit ? is('changed', hit) : is('new');
  }

  put(o) {
    return this.change(() => {
      const hit = this.look(o);
      if (!hit) return null;
      const now = this.now(), p = spot(originOf(o.origin)), user = okUser(o.user), note = okNote(o.note);
      if (hit.kind === 'new') {
        hit.id = this.add({ origin: p.origin, user, pass: o.pass, note, used: now, uses: 1 });
        return hit;
      }
      const old = this.items.get(hit.id);
      const x = Object.assign({}, old, { user: old.user || user, note: note || old.note, used: now, uses: old.uses + 1 });
      if (moved(spot(old.origin), p)) x.origin = p.origin; // the password went over https, so it never goes over http again
      this.set(hit.kind === 'changed' ? this.renew(x, o.pass) : x);
      return hit;
    });
  }

  add(o) {
    const now = this.now(), id = ++this.next;
    this.set(Object.assign({ id, origin: '', user: '', pass: '', note: '', made: now, changed: now, used: 0, uses: 0, leaked: false }, o));
    return id;
  }

  // The same entry with another password: what was known about the old one no longer holds.
  renew(x, pass, at) {
    const y = Object.assign({}, x, { pass, changed: at || this.now(), leaked: false });
    delete y.guess;
    return y;
  }

  edit(id, o) {
    return this.change(() => {
      let x = this.items.get(id);
      if (!x) return false;
      const origin = o.origin === undefined ? x.origin : originOf(o.origin);
      if (!origin || (o.pass !== undefined && !okPass(o.pass))) return false;
      x = Object.assign({}, x, { origin });
      if (o.user !== undefined) x.user = okUser(o.user);
      if (o.note !== undefined) x.note = okNote(o.note);
      if (o.pass !== undefined && o.pass !== x.pass) x = this.renew(x, o.pass);
      this.set(x);
      return true;
    });
  }

  // Another entry of the same place with the same name (id: not counting this one) → its id or null.
  twin(origin, user, id) {
    const p = spot(originOf(origin)), u = fold(okUser(user));
    const hit = p && this.near(p).find((n) => n.exact && n.x.id !== id && fold(n.x.user) === u);
    return hit ? hit.x.id : null;
  }

  remove(id) {
    return this.change(() => {
      const x = this.items.get(id);
      if (!x) return null;
      this.items.delete(id);
      if (this.by) this.leave(x);
      return { x };
    });
  }

  restore(token) {
    return this.change(() => {
      if (!token || !token.x || this.items.has(token.x.id)) return false;
      this.next = Math.max(this.next, token.x.id);
      this.set(token.x);
      return true;
    });
  }

  // Never throws: when a password was used last is not worth a stopped sign-in.
  touch(id) {
    try {
      return this.change(() => {
        const x = this.items.get(id);
        if (!x) return false;
        this.set(Object.assign({}, x, { used: this.now(), uses: x.uses + 1 }));
        return true;
      });
    } catch (e) { return false; }
  }

  icon(origin) { const h = hostOf(origin); return this.faces.get(h) || this.faces.get(h.startsWith('www.') ? h.slice(4) : 'www.' + h) || null; }
  // Never throws either: a missing picture is not worth a message.
  setIcons(map) {
    const good = Object.entries(map).map(([o, pic]) => [hostOf(o), pic]).filter(([h, pic]) => h && PICTURE.test(pic));
    try { return this.change(() => { good.forEach(([h, pic]) => this.faces.set(h, pic)); return good.length > 0; }); } catch (e) { return false; }
  }

  never(origin) { const p = spot(originOf(origin)); return !!p && this.nope.has(door(p)); }
  nevers() { return [...this.nope.values()].sort(); }
  neverAdd(origin) {
    const p = spot(originOf(origin));
    return this.change(() => { if (!p || this.nope.has(door(p))) return false; this.nope.set(door(p), p.origin); return true; });
  }
  neverRemove(origin) {
    const p = spot(originOf(origin));
    return this.change(() => !!p && this.nope.delete(door(p)));
  }

  // rows from parseCsv(). Another password for a known name replaces ours only when the file says that it is newer.
  // Otherwise nobody can tell which of the two is right, so both stay: a password too many is better than one lost.
  importRows(rows) {
    const out = { added: 0, changed: 0, same: 0, skipped: 0 };
    // Tables instead of near(): 100 000 rows of one site must not mean 100 000 searches through all of them.
    const known = new Map(), dated = new Map();
    const mark = (x, p) => { for (const k of filed(p)) { known.set(k + '\n' + fold(x.user) + '\n' + x.pass, x.id); known.set(k + '\n\n' + x.pass, x.id); } };
    const mind = (user, p) => p.safe + door(p) + '\n' + fold(user);
    this.change(() => {
      // dated: only what was here before and has a known age. Two rows of one file never replace each other.
      for (const x of this.items.values()) { const p = spot(x.origin); mark(x, p); if (x.user && !x.guess) dated.set(mind(x.user, p), x.id); }
      let more = false;
      for (const r of Array.isArray(rows) ? rows : []) {
        const p = r && spot(originOf(r.url || r.origin));
        if (!p || !okPass(r.pass)) { out.skipped++; continue; }
        const user = okUser(r.user), note = okNote(r.note), tail = '\n' + fold(user) + '\n' + r.pass;
        const at = num(r.at) <= this.now() ? num(r.at) : 0;
        const id = asked(p).map((k) => known.get(k + tail)).find(Boolean);
        const mine = id ? this.items.get(id) : at && this.items.get(dated.get(mind(user, p)));
        if (id || (mine && mine.changed >= at)) {
          out.same++;
          if (id && note && !mine.note) { this.set(Object.assign({}, mine, { note })); more = true; }
          continue;
        }
        if (mine) { this.set(this.renew(Object.assign({}, mine, { note: note || mine.note }), r.pass, at)); dated.delete(mind(user, p)); out.changed++; }
        else { this.add(Object.assign({ origin: p.origin, user, pass: r.pass, note }, at ? { changed: at } : { guess: true })); out.added++; }
        mark(this.items.get(mine ? mine.id : this.next), p);
      }
      return more || out.added + out.changed > 0;
    });
    return out;
  }

  health() {
    const by = new Map(), weak = [];
    for (const x of this.items.values()) {
      if (!this.rated.has(x)) this.rated.set(x, strength(x.pass));
      if (this.rated.get(x) < 2) weak.push(x.id);
      const g = by.get(x.pass);
      if (g) g.push(x); else by.set(x.pass, [x]);
    }
    const reused = [...by.values()].filter((g) => g.length > 1 && new Set(g.map((x) => siteOf(x.origin))).size > 1);
    return { weak, reused: reused.map((g) => g.map((x) => x.id)) };
  }

  setLeaked(map) {
    return this.change(() => {
      let hit = false;
      for (const [id, leaked] of map instanceof Map ? map : Object.entries(map || {})) {
        const x = this.items.get(Number(id));
        if (x && x.leaked !== !!leaked) { this.set(Object.assign({}, x, { leaked: !!leaked })); hit = true; }
      }
      return hit;
    });
  }

  // Forgets everything, also the copies. After 'lost' it means "start afresh": the file that does not open is put aside, not deleted.
  wipe() {
    try {
      if (this.state === 'lost') while (this.bad.length) { this.aside(this.bad[0]); this.bad.shift(); }
      else {
        const dir = path.dirname(this.file), base = path.basename(this.file);
        const mine = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.startsWith(base + '.')) : [];
        for (const f of [...mine, base]) drop(path.join(dir, f));
        this.kept = '';
      }
    } catch (e) { throw fault('disk', e); }
    const next = this.next;
    this.clear();
    this.next = next; // ids are not used twice while Solby runs: an open page or an "Undo" may still hold one
    if (this.state === 'lost') this.state = 'ready';
  }
}

/* ---------- import and export ---------- */

// The text of a file: UTF-16 (half of its bytes are often zero, UTF-8 never has any), UTF-8, or the old Cyrillic Windows encoding.
function decode(buf) {
  const zeros = (at) => { let n = 0; for (let i = at; i < Math.min(buf.length, 400); i += 2) if (!buf[i]) n++; return n; };
  const lead = zeros(0) - zeros(1);
  if ((buf[0] === 0xff && buf[1] === 0xfe) || lead < 0) return new TextDecoder('utf-16le').decode(buf);
  if ((buf[0] === 0xfe && buf[1] === 0xff) || lead > 0) return new TextDecoder('utf-16be').decode(buf);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch (e) { return new TextDecoder('windows-1251').decode(buf); }
}

// Column names of all browsers and managers, without spaces and signs, the most telling first.
const HEADS = {
  url: 'url loginuri loginurl website websiteurl websiteaddress webaddress uri urls site address link hostname адрес адрессайта сайт вебсайт ссылка адреса адресасайту посилання aadress veebileht',
  user: 'username loginusername login loginname user userid email username2 username3 mail логин имяпользователя пользователь почта логін імякористувача користувач kasutajanimi kasutaja',
  pass: 'password loginpassword pass pwd пароль parool salasõna',
  note: 'note notes extra comment comments комментарий заметка заметки примечание коментар нотатка нотатки märkus märkused',
  name: 'name title websitename itemname account application accountname название назва nimi pealkiri',
  more: 'additionalurls', code: 'otpauth totp logintotp otpsecret otpurl', at: 'timepasswordchanged'
};
const FIELDS = Object.keys(HEADS).map((k) => [k, HEADS[k].split(' ')]);
const LABELS = new Map(FIELDS.flatMap(([k, names]) => names.map((h) => [h, k])));
const plain = (h) => String(h).slice(0, 100).toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

// Whose file is it? The first one that has all these columns.
const KINDS = [['bitwarden', 'loginuri loginpassword'], ['firefox', 'formactionorigin'], ['lastpass', 'grouping extra'], ['nordpass', 'cardholdername'],
  ['dashlane', 'username2'], ['proton', 'createtime totp'], ['1password', 'otpauth favorite'], ['safari', 'title otpauth'], ['roboform', 'matchurl pwd'],
  ['keepass', 'account loginname website'], ['keepass', 'group title'], ['yandex', 'comment tags'], ['chrome', 'name url username password']];

// Reads a table once from start to end; each(cells) returns false to stop. slash: KeePass writes \" and \\ inside quotes.
// A quote that is never closed properly belongs to the text. Every sign is read twice at most, so a hostile file takes no longer than an honest one.
function table(text, sep, slash, each) {
  const end = text.length, S = sep.charCodeAt(0);
  const stops = (c) => c === S || c === 10 || c === 13;
  let cells = [], i = 0;
  while (i < end) {
    const at = text.charCodeAt(i);
    if (!cells.length && (at === 10 || at === 13)) { i++; continue; } // an empty line
    let j = i, cell = null;
    if (at === 34) {
      let odd = false;
      for (j = i + 1; j < end; j++) {
        const c = text.charCodeAt(j), d = text.charCodeAt(j + 1);
        if ((c === 34 && d === 34) || (slash && c === 92 && (d === 34 || d === 92))) { odd = true; j++; } else if (c === 34) break;
      }
      if (j < end && (j + 1 === end || stops(text.charCodeAt(j + 1)))) {
        cell = text.slice(i + 1, j++);
        if (odd) cell = slash ? cell.replace(/\\(["\\])|""/g, (_, c) => c || '"') : cell.replace(/""/g, '"');
      } else j = i;
    }
    if (cell === null) { while (j < end && !stops(text.charCodeAt(j))) j++; cell = text.slice(i, j); }
    if (cells.length < 200) cells.push(cell);
    i = j + 1;
    if (j < end && text.charCodeAt(j) === S) { if (i === end) cells.push(''); else continue; }
    if ((cells.length > 1 || cells[0].trim()) && each(cells) === false) return;
    cells = [];
  }
}

// The addresses in one cell, one per site and 20 at most. Bitwarden puts several into it, separated by commas.
function addresses(cell) {
  const by = new Map();
  const parts = cell.slice(0, 20000).split(/[,\s](?=[a-z][a-z0-9+.-]{1,20}:\/\/)/i, 20);
  for (const s of parts.flatMap((x) => (originOf(x) ? [x] : x.split(',', 20))).slice(0, 20)) {
    const p = spot(originOf(s));
    if (p && !by.has(asked(p)[0])) by.set(asked(p)[0], s.trim());
  }
  return [...by.values()];
}

// → { rows: [{ url, user, pass, note, name, at? }], kind, skipped, left, codes, over }. kind '' = no list of passwords.
// skipped: rows Solby cannot use (apps, notes, no address), left: how many of them do hold a password,
// codes: keys of one-time codes, which Solby does not keep. When left or codes is not 0, the file is still needed!
// at: when the password was changed (only Firefox tells). over: the file is too big and was not read to the end.
function parseCsv(input) {
  const out = { rows: [], kind: '', skipped: 0, left: 0, codes: 0, over: false };
  const text = String(input == null ? '' : input).replace(/^\uFEFF/, '').replace(/^sep=.\r?\n/i, '');
  if (text.length > MAX_TEXT) { out.over = true; return out; }
  const own = (s) => Buffer.from(s, 'utf16le').toString('utf16le'); // a slice would keep the whole file in memory
  let n = 0;
  const add = (r) => {
    if (n++ >= MAX_ROWS || out.rows.length >= MAX_ROWS) { out.over = true; return false; }
    if (r.code.trim()) out.codes++;
    const urls = okPass(r.pass) ? addresses(r.url + (r.more ? ',' + r.more.replace(/["[\]]/g, '') : '')) : [];
    if (!urls.length) { out.skipped++; if (r.pass) out.left++; }
    for (const url of urls) {
      const row = { url: own(url), user: own(okUser(r.user)), pass: own(r.pass), note: own(okNote(r.note).trim()), name: own(r.name.trim().slice(0, 300)) };
      if (num(Number(r.at))) row.at = Number(r.at);
      out.rows.push(row);
    }
    return true;
  };
  for (const sep of [',', ';', '\t']) {
    let head = null;
    table(text, sep, false, (cells) => { head = cells.map(plain); return false; });
    if (!head || head.length < 2 || !head.some((h) => LABELS.get(h) === 'pass')) continue;
    out.kind = (KINDS.find(([, need]) => need.split(' ').every((h) => head.includes(h))) || ['csv'])[0];
    const at = FIELDS.map(([k, names]) => [k, names.map((h) => head.indexOf(h)).filter((i) => i >= 0)]);
    let first = true;
    table(text, sep, out.kind === 'keepass' && head.includes('account'), (cells) => {
      if (first) { first = false; return true; }
      const r = {};
      for (const [k, cols] of at) { const c = cols.find((i) => cells[i]); r[k] = c === undefined ? '' : cells[c]; }
      return add(r);
    });
    return out;
  }
  if (/^---\r?$/m.test(text)) cards(text, out, add);
  return out;
}

// Kaspersky writes no table but cards of "Label: value" lines with --- between them; a comment may take several lines.
function cards(text, out, add) {
  const blank = () => ({ url: '', user: '', pass: '', note: '', name: '', more: '', code: '', at: '' });
  let r = blank(), noted = false, on = true;
  const close = () => { if (Object.values(r).some(Boolean)) on = add(r); r = blank(); noted = false; };
  for (let i = 0; i < text.length && on;) {
    let j = text.indexOf('\n', i);
    if (j < 0) j = text.length;
    const line = text.slice(i, text[j - 1] === '\r' ? j - 1 : j);
    i = j + 1;
    if (line === '---') { close(); continue; }
    if (noted) { r.note += '\n' + line; continue; }
    const c = line.slice(0, 60).indexOf(':'), label = c > 0 ? plain(line.slice(0, c)) : '';
    const f = label === 'loginname' ? '' : LABELS.get(label); // "Login name" is only a nickname there
    if (!f) continue;
    r[f] = line.slice(c + 1).replace(/^ /, '');
    noted = f === 'note';
    if (f === 'pass') out.kind = 'kaspersky';
  }
  if (on) close();
}

// The table that Chrome and Edge import. A spreadsheet takes cells that start with = + - @ for formulas, but putting a sign
// in front of them, as is usual, would spoil passwords and names, so like Chrome we write them as they are.
// Our own cells are safe: addresses start with http, and originOf() lets no odd signs into a host.
function toCsv(rows) {
  const cell = (s) => { const t = String(s == null ? '' : s); return /[",\r\n]|^\s|\s$/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t; };
  const line = (r) => {
    const url = r.url || (r.origin ? r.origin + '/' : ''), p = spot(originOf(url));
    return [r.name || (p ? p.name : ''), url, r.user, r.pass, r.note].map(cell).join(',');
  };
  return ['name,url,username,password,note', ...rows.map(line)].join('\r\n') + '\r\n';
}

/* ---------- new passwords ---------- */

const CONS = 'bcdfghjkmnpqrstvwxz', VOWELS = 'aeiouy', DIGITS = '23456789'; // no l, I, 1, O, 0: they look alike
const LETTERS = CONS + VOWELS, CAPS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const pick = (s) => s[randomInt(s.length)];

// Like "dafjud-7Wokro-vapsem": easy to read out and to type on a TV or a phone, and the hyphens please sites that want a sign.
// 11 consonants of 19, 6 vowels of 6, a digit of 8 in 5 places, a capital in 11 places: 2^71.0 different ones, all equally likely.
// max: the site takes at most so many characters. Too few for that look → a dense mix, still at least 8. simple: letters and digits only.
function generate(o) {
  const { max, simple } = o || {};
  const full = simple ? 18 : 20;
  if (max > 0 && max < full) return dense(Math.max(8, Math.floor(max)), simple);
  const s = Array.from('cvccvccvccvccvccvc', (k) => pick(k === 'c' ? CONS : VOWELS));
  const digit = pick([5, 6, 11, 12, 17]); // an end of a group, but not the first sign: some sites want a letter there
  s[digit] = pick(DIGITS);
  const cap = pick([0, 2, 3, 5, 6, 8, 9, 11, 12, 14, 15, 17].filter((i) => i !== digit)); // a consonant: O and I look like 0 and 1
  s[cap] = s[cap].toUpperCase();
  const t = s.join('');
  return simple ? t : t.slice(0, 6) + '-' + t.slice(6, 12) + '-' + t.slice(12);
}

// Drawn again until every kind is there, a letter comes first and our own check would not call it weak:
// all that remain are equally likely. That makes 43 bits for 8 characters, 56 for 10, 68 for 12, 92 for 16.
function dense(n, simple) {
  const kinds = [LETTERS, CAPS, DIGITS].concat(simple ? [] : ['-_']), all = kinds.join('');
  for (;;) {
    const s = Array.from({ length: n }, () => pick(all)).join('');
    if (/^[a-z]/i.test(s) && kinds.every((k) => [...k].some((c) => s.includes(c))) && strength(s) > 1) return s;
  }
}

/* ---------- how strong ---------- */

// The passwords people really have, from public lists of leaked ones. The Russian ones are also found when typed with the
// English layout (gfhjkm = пароль), all of them with signs for letters (p@ssw0rd) and with something in front or behind.
const COMMON = ('password passwort passw welcome letmein monkey dragon football baseball basketball iloveyou princess sunshine master shadow superman batman michael jordan '
  + 'login starwars hello freedom whatever trustno secret killer charlie pokemon cheese computer samsung google liverpool chelsea arsenal barcelona ronaldo juventus '
  + 'ashley jessica daniel hunter soccer hockey ranger buster thomas robert george andrew jennifer joshua matthew pepper ginger summer winter spring autumn flower '
  + 'lovely loveme love fuck asshole pussy mustang corvette ferrari mercedes porsche toyota yamaha harley maverick phoenix matrix ninja naruto minecraft roblox '
  + 'fortnite steam discord facebook youtube android windows iphone eminem metallica nirvana slipknot blink test guest user root admin changeme default access '
  + 'internet silver golden diamond orange banana purple cookie chocolate butterfly angel jesus heaven money lucky happy family friend mother gamer zxcvbn asdf '
  + 'estonia tallinn eesti parool salasona kallis armastus '
  + 'privet parol lubov lyubov solnyshko solnishko natasha marina nastya andrey andrei andrii sergey sergei maksim maxim aleksandr alexander aleksey alexey dmitry '
  + 'dmitriy vladimir ekaterina kristina svetlana olga elena irina tatyana anna maria sasha masha dasha katya lena dima vova denis roman artem nikita ivan igor oleg '
  + 'spartak zenit dinamo rossiya russia moskva moscow ukraine ukraina kiev kyiv slava lapochka zaika kotenok mamochka '
  + 'пароль привет любовь люблю солнышко солнце наташа марина настя андрей андрій сергей сергій максим александр алексей дмитрий владимир екатерина анастасия '
  + 'виктория кристина светлана ольга елена ирина юлия татьяна мария анна диана дима саша маша даша катя лена вова денис роман артем никита иван игорь олег павел '
  + 'антон спартак зенит динамо россия москва украина україна киев київ харьков львов одесса слава героям кохання сонечко ангел зайка котенок кошка собака любимая '
  + 'любимый лапочка принцесса мама папа семья бабушка удача деньги счастье жизнь смерть сатана дракон тигр волк медведь козак шевченко бандера самара').split(' ');
const WORDS = new RegExp(COMMON.sort((a, b) => b.length - a.length).join('|'), 'g');

const LATIN = '`qwertyuiop[]asdfghjkl;\'zxcvbnm,.', CYRILLIC = 'ёйцукенгшщзхъфывапролджэячсмитьбю';
const LEET = { 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', '@': 'a', $: 's', '!': 'i' };
const swap = (from, to) => { const m = new Map(Array.from(from, (c, i) => [c, to[i]])); return (s) => Array.from(s, (c) => m.get(c) || c).join(''); };
const VIEWS = [(s) => s, swap(Object.keys(LEET).join(''), Object.values(LEET).join('')), swap(LATIN, CYRILLIC), swap(CYRILLIC, LATIN)];

// Paths a finger takes over the keyboard or a mind through the alphabet.
const WALKS = ['1234567890', 'abcdefghijklmnopqrstuvwxyz', 'абвгдежзийклмнопрстуфхцчшщъыьэюя', 'qwertyuiop[]', 'asdfghjkl;', 'zxcvbnm,.', 'йцукенгшщзхъ', 'фывапролджэ',
  'ячсмитьбю', '1qaz2wsx3edc4rfv5tgb6yhn7ujm8ik', 'qazwsxedcrfvtgbyhnujm', '1q2w3e4r5t6y7u8i9o0p', 'q1w2e3r4t5y6u7i8o9p0', '!@#$%^&*()'];
const PATHS = WALKS.concat(WALKS.map((w) => [...w].reverse().join(''))).join('\n');
const DATES = [[/(?:0[1-9]|[12]\d|3[01])[.\-/ ]?(?:0[1-9]|1[0-2])[.\-/ ]?(?:19|20)\d\d/g, 15], [/(?:19|20)\d\d[.\-/ ]?(?:0[1-9]|1[0-2])[.\-/ ]?(?:0[1-9]|[12]\d|3[01])/g, 15],
  [/(?:0[1-9]|[12]\d|3[01])(?:0[1-9]|1[0-2])\d\d/g, 14], [/19[3-9]\d|20[0-3]\d/g, 6.5]];
const POOLS = [[/[a-z]/, 26], [/[A-Z]/, 26], [/\d/, 10], [/[ -/:-@[-`{-~]/, 33], [/[^ -~]/, 33]];
const SPOKEN = /\p{L}\p{Ll}{3,}|\p{Lu}{4,}/gu, SUNG = /[aeiouyаеёиоуыэюяіїєäöõü]/gi;

// How many guesses (as a power of two) for somebody who tries people's habits first.
function bits(s) {
  const low = s.toLowerCase(), n = s.length, parts = [];
  if (low.length !== n) return n * 4; // letters whose small form is longer (İ): nobody guesses these by habit
  for (const view of VIEWS) for (const m of view(low).matchAll(WORDS)) parts.push([m.index, m[0].length, 8]);
  for (const [re, b] of DATES) for (const m of low.matchAll(re)) parts.push([m.index, m[0].length, b]);
  for (let i = 0; i < n - 2; i++) {
    let j = i + 2;
    while (j < n && PATHS.includes(low.slice(i, j + 1))) j++;
    if (j - i > 2) { parts.push([i, j - i, 4 + Math.log2(j - i)]); i = j - 2; }
  }
  for (const m of low.matchAll(/(.)\1{2,}/gs)) parts.push([m.index, m[0].length, 5 + Math.log2(m[0].length)]);
  const each = Math.log2(POOLS.reduce((a, [re, size]) => a + (re.test(s) ? size : 0), 0));
  // Letters that can be spoken are a word we do not know: easier than letters from a dice, harder than the list above.
  for (const m of [s, VIEWS[1](s)].flatMap((v) => [...v.matchAll(SPOKEN)])) {
    const len = m[0].length, share = (m[0].match(SUNG) || []).length / len;
    const signs = s.slice(m.index, m.index + len).replace(/\p{L}/gu, '').length; // tr0ub4dor
    if (share >= 0.25 && share <= 0.7) parts.push([m.index, len, len * 3.3 + signs * 2]);
  }
  const free = new Array(n).fill(true);
  let sum = 0;
  for (const [at, len, b] of parts.sort((x, y) => (y[1] * each - y[2]) - (x[1] * each - x[2]))) { // the biggest help for a guesser first
    if (b >= len * each || !free.slice(at, at + len).every(Boolean)) continue;
    free.fill(false, at, at + len);
    sum += b;
  }
  return sum + free.filter(Boolean).length * each;
}

// 0 very weak … 4 strong.
function strength(pass) {
  if (typeof pass !== 'string' || !pass) return 0;
  const s = pass.slice(0, 64), again = (s + s).indexOf(s, 1); // again < length: the same piece over and over
  const b = bits(s.slice(0, again)) + Math.log2(s.length / again);
  const score = b < 25 ? 0 : b < 40 ? 1 : b < 55 ? 2 : b < 68 ? 3 : 4;
  return s.length < 8 ? Math.min(score, 1) : score;
}

module.exports = { Vault, generate, strength, parseCsv, toCsv, decode, originOf, siteOf };
