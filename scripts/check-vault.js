'use strict';
// Tests of the password store (src/main/vault.js) in plain Node, with throwaway files and a toy seal instead of Windows' one.
// scripts/check.js runs them with its own ok(); alone: node scripts/check-vault.js
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Vault, generate, strength, parseCsv, toCsv, decode, originOf, siteOf } = require('../src/main/vault');

// Like the real one: what was sealed with another key does not open.
const seal = (key) => ({
  ready: () => true,
  lock: (t) => Buffer.from(key + Buffer.from(t).map((b) => b ^ 90).toString('base64')),
  open: (b) => { const s = b.toString(); if (!s.startsWith(key)) throw new Error('wrong key'); return Buffer.from(s.slice(key.length), 'base64').map((x) => x ^ 90).toString(); }
});
const throws = (f) => { try { f(); return ''; } catch (e) { return e.code || 'other'; } };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

module.exports = (ok) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'solby-vault-'));
  let n = 0, clock = Date.UTC(2026, 11, 23);
  const now = () => ++clock;
  const fresh = () => path.join(root, String(++n), 'passwords.dat');
  const open = (file, key) => { const v = new Vault({ file, seal: seal(key || 'k1:'), now }); v.load(); return v; };
  const empty = () => open(fresh());
  const passes = (v, url) => v.find(url).map((x) => v.secret(x.id)).join();
  const beside = (file) => fs.readdirSync(path.dirname(file)).sort().join(' ');

  try {
    files(ok, { fresh, open, now, beside });
    matching(ok, { empty, passes });
    saving(ok, { empty, passes, fresh, open });
    importing(ok, { empty, passes });
    formats(ok);
    making(ok);
    judging(ok, { empty });
    speed(ok, { fresh, open });
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
};

function files(ok, { fresh, open, now, beside }) {
  const f = fresh(), v = open(f);
  ok(v.state === 'ready' && v.list().length === 0 && !fs.existsSync(f), 'no file yet: ready and empty, nothing is written');
  const a = v.put({ origin: 'https://a.com', user: 'ann', pass: 'пароль "1", \n\ud83d\ude00', note: 'x' });
  ok(a.kind === 'new' && open(f).secret(a.id) === 'пароль "1", \n\ud83d\ude00', 'a password survives a restart sign by sign');
  const raw = fs.readFileSync(f, 'utf8'), j = JSON.parse(raw);
  ok(j.solby === 'passwords' && j.v === 1 && !raw.includes('\n') && !/ann|a\.com/.test(raw), 'the file is one line and tells nothing');
  ok(!('pass' in v.list()[0]) && !('pass' in v.get(a.id)) && !JSON.stringify(v.find('https://a.com')).includes('пароль'), 'lists hold no passwords');
  v.put({ origin: 'https://b.com', user: 'bob', pass: 'two' });
  ok(open(f + '.bak').list().length === open(f).list().length && beside(f) === 'passwords.dat passwords.dat.bak', 'the copy holds the same, nothing else is left behind');

  const pic = 'data:image/png;base64,' + 'iVBORw0KGgo'.repeat(4);
  ok(v.setIcons({ 'https://a.com': pic, 'https://nobody.com': pic, 'https://b.com': 'https://b.com/x.ico' }) && open(f).icon('https://www.a.com') === pic && !open(f).icon('https://nobody.com') && !open(f).icon('https://b.com'), 'pictures of sites are kept in the same file, only for sites with a password, never as addresses');

  // Damaged: cut in the middle, empty, valid JSON of a strange shape.
  for (const bad of [fs.readFileSync(f, 'utf8').slice(0, 60), '', '{}', '[]', 'null', '{"solby":"passwords","v":1}', '{"solby":"passwords","v":2,"data":"x"}', '{"solby":"passwords","v":1,"data":{"a":1}}']) {
    const g = fresh();
    fs.mkdirSync(path.dirname(g), { recursive: true });
    fs.writeFileSync(g, bad);
    fs.copyFileSync(f + '.bak', g + '.bak');
    const w = open(g);
    ok(w.state === 'ready' && w.fromCopy === true && w.find('https://a.com').length === 1, 'a damaged file (' + bad.slice(0, 20) + ') is replaced by the copy');
    w.put({ origin: 'https://c.com', user: 'c', pass: 'c' });
    const kept = fs.readdirSync(path.dirname(g)).filter((x) => x.includes('.bad-'));
    ok(kept.length === 1 && fs.readFileSync(path.join(path.dirname(g), kept[0]), 'utf8') === bad, 'and is itself kept aside');
    const again = open(g);
    ok(!again.fromCopy && again.list().length === 3 && open(g + '.bak').list().length === 3, 'after that both files are good again');
  }
  const only = fresh();
  fs.mkdirSync(path.dirname(only), { recursive: true });
  fs.copyFileSync(f, only + '.bak');
  ok(open(only).fromCopy && open(only).list().length === 2, 'only the copy is there: it is used');

  // Another Windows account: neither file opens.
  const main = fs.readFileSync(f, 'utf8'), bak = fs.readFileSync(f + '.bak', 'utf8');
  const w = open(f, 'k2:');
  ok(w.state === 'lost' && w.list().length === 0 && w.find('https://a.com').length === 0, 'a file of another account: lost');
  ok(w.touch(1) === false && w.edit(1, { user: 'x' }) === false && w.remove(1) === null && fs.readFileSync(f, 'utf8') === main && w.state === 'lost', 'questions about unknown entries touch nothing');
  ok(open(f).state === 'ready', 'on the old account it still opens');
  const p = w.put({ origin: 'https://n.com', user: 'n', pass: 'n' });
  ok(p.kind === 'new' && w.state === 'ready' && open(f, 'k2:').list().length === 1, 'the first new password starts afresh');
  const day = '2026-12-23', dir = path.dirname(f);
  ok(fs.readFileSync(f + '.lost-' + day, 'utf8') === main && fs.readFileSync(f + '.bak.lost-' + day, 'utf8') === bak && w.kept.startsWith(f), 'the files that did not open are kept under a dated name');
  const third = open(f, 'k3:');
  third.put({ origin: 'https://n.com', user: 'n', pass: 'n' });
  ok(fs.existsSync(f + '.lost-' + day + '-2') && fs.readFileSync(f + '.lost-' + day, 'utf8') === main, 'twice on one day: the second name differs');
  const back = open(f, 'k4:');
  fs.writeFileSync(f, main);
  back.seal = seal('k1:');
  ok(back.state === 'lost' && back.put({ origin: 'https://z.com', user: 'z', pass: 'z' }).kind === 'new' && back.list().length === 3, 'when the file opens again by then, it is read, not put aside');
  const l = open(f, 'k5:');
  l.wipe();
  ok(l.state === 'ready' && l.list().length === 0 && fs.readdirSync(dir).filter((x) => x.includes('.lost-')).length >= 5 && !fs.existsSync(f), 'starting afresh by hand keeps what did not open, too');

  // The disk is full or locked: nothing changes, neither here nor there.
  const g = fresh(), d = open(g);
  const id = d.put({ origin: 'https://a.com', user: 'ann', pass: 'one' }).id;
  d.put({ origin: 'https://b.com', user: 'bob', pass: 'two' });
  const before = JSON.stringify(d.list()), disk = fs.readFileSync(g, 'utf8');
  const broken = (name, code, work) => {
    const real = fs[name];
    fs[name] = () => { throw Object.assign(new Error(code), { code }); };
    try { return work(); } finally { fs[name] = real; }
  };
  const tries = {
    put: () => d.put({ origin: 'https://new.com', user: 'x', pass: 'y' }), change: () => d.put({ origin: 'https://a.com', user: 'ann', pass: 'other' }),
    edit: () => d.edit(id, { origin: 'https://moved.com', pass: 'other' }), remove: () => d.remove(id), never: () => d.neverAdd('https://x.com'),
    import: () => d.importRows([{ url: 'https://q.com', user: 'q', pass: 'q' }]), leaked: () => d.setLeaked({ [id]: true })
  };
  for (const [name, code] of [['writeFileSync', 'ENOSPC'], ['fsyncSync', 'EIO'], ['renameSync', 'EXDEV'], ['openSync', 'ENOSPC']]) {
    for (const [what, work] of Object.entries(tries)) {
      ok(broken(name, code, () => throws(work)) === 'disk' && JSON.stringify(d.list()) === before && d.nevers().length === 0 && fs.readFileSync(g, 'utf8') === disk && d.find('https://a.com').length === 1 && d.find('https://new.com').length === 0, what + ' with a failing ' + name + ' says so and changes nothing');
    }
    ok(broken(name, code, () => d.touch(id)) === false && JSON.stringify(d.list()) === before, 'touch with a failing ' + name + ' stops nobody');
  }
  ok(beside(g) === 'passwords.dat passwords.dat.bak' && d.put({ origin: 'https://new.com', user: 'x', pass: 'y' }).kind === 'new' && open(g).list().length === 3, 'when the disk is fine again, saving goes on');
  let left = 3;
  const real = fs.renameSync;
  fs.renameSync = (a, b) => { if (left-- > 0) throw Object.assign(new Error('busy'), { code: 'EPERM' }); return real(a, b); };
  try { ok(d.put({ origin: 'https://slow.com', user: 'x', pass: 'y' }).kind === 'new' && open(g).list().length === 4, 'a file that an antivirus holds for a moment is waited for'); } finally { fs.renameSync = real; }
  const good = d.seal;
  for (const lock of [() => { throw new Error('no key'); }, () => Buffer.from('k1:junk')]) {
    d.seal = Object.assign({}, good, { lock });
    ok(throws(() => d.put({ origin: 'https://no.com', user: 'x', pass: 'y' })) === 'seal' && d.list().length === 4 && open(g).list().length === 4, 'a seal that fails or does not open again never reaches the file');
  }
  d.seal = good;

  const off = new Vault({ file: fresh(), seal: Object.assign(seal('k'), { ready: () => false }), now });
  ok(off.load() === 'off' && throws(() => off.put({ origin: 'https://a.com', user: 'a', pass: 'b' })) === 'off' && throws(() => off.save()) === 'off' && !fs.existsSync(path.dirname(off.file)), 'without encryption nothing is ever written');

  // Odd shapes inside a good file.
  const odd = fresh(), k = seal('k1:');
  fs.mkdirSync(path.dirname(odd), { recursive: true });
  const lay = (x) => fs.writeFileSync(odd, JSON.stringify({ solby: 'passwords', v: 1, data: k.lock(JSON.stringify(x)).toString('base64') }));
  lay({ next: 'x', never: [null, 5, 'https://no.com', {}], items: [null, 7, 'x', [], {}, { origin: 'https://a.com' }, { origin: ['https://a.com'], pass: 'p' }, { origin: 'javascript:1', pass: 'keep me' }, { id: 3, origin: 'https://a.com', user: 5, pass: 'p1', used: 'x', uses: -4, made: null }, { id: 3, origin: 'https://b.com', pass: 'p2' }, { id: '__proto__', origin: 'https://c.com', pass: 'p3', leaked: 'yes' }] });
  const o = open(odd);
  ok(o.state === 'ready' && o.list().length === 3 && new Set(o.list().map((x) => x.id)).size === 3 && o.list().every((x) => typeof x.user === 'string' && x.used === 0 && x.uses === 0 && x.leaked === false), 'odd rows do not stop the rest');
  ok(same(o.nevers(), ['https://no.com']) && o.put({ origin: 'https://d.com', user: 'd', pass: 'd' }).id === 6, 'odd lists and numbers neither');
  ok(k.open(Buffer.from(JSON.parse(fs.readFileSync(odd, 'utf8')).data, 'base64')).includes('keep me'), 'what this version cannot read is written back, not dropped');
  for (const x of [null, 5, [], {}, { items: {} }, { items: 'x' }]) { lay(x); fs.rmSync(odd + '.bak', { force: true }); ok(open(odd).state === 'lost', 'a sealed ' + JSON.stringify(x) + ' is no list of passwords'); }

  const z = open(g);
  z.neverAdd('https://x.com');
  z.wipe();
  ok(z.list().length === 0 && z.nevers().length === 0 && beside(g) === '' && open(g).list().length === 0, 'wipe forgets everything, the copy too');
  ok(z.put({ origin: 'https://a.com', user: 'a', pass: 'a' }).id > 4, 'ids are not used twice');
}

function matching(ok, { empty, passes }) {
  const table = [ // saved for, asked on, offered?, exact?
    ['https://a.com', 'https://a.com/login?x=1#y', true, true], ['https://a.com', 'https://www.a.com', true, true], ['https://www.a.com', 'https://a.com', true, true],
    ['https://accounts.a.com', 'https://www.a.com', true, false], ['https://a.co.uk', 'https://b.co.uk', false], ['https://a.com', 'https://a.com.evil.com', false], ['https://a.com', 'https://evil-a.com', false],
    ['https://a.com', 'http://a.com', false], ['https://sub.a.com', 'http://a.com', false], ['http://a.com', 'https://a.com', true, false], ['http://a.com', 'https://www.a.com', true, false],
    ['http://a.com', 'https://sub.a.com', false], ['http://one.a.com', 'http://two.a.com', true, false], ['https://a.com', 'https://a.com:8443', true, false], ['https://a.com:443', 'https://a.com', true, true],
    ['https://andrii.github.io', 'https://other.github.io', false], ['https://andrii.github.io', 'https://github.io', false], ['https://one.vercel.app', 'https://two.vercel.app', false], ['https://andrii.github.io', 'https://www.andrii.github.io', true, true],
    ['http://192.168.1.1', 'http://192.168.1.1:80/', true, true], ['http://192.168.1.1', 'http://192.168.1.1:8080', false], ['http://192.168.1.1', 'https://192.168.1.1', false], ['http://192.168.1.1', 'http://192.168.1.2', false],
    ['http://localhost:3000', 'http://localhost:3000/x', true, true], ['http://localhost:3000', 'http://localhost:5000', false], ['http://localhost', 'https://localhost', false], ['http://[::1]:8080', 'http://[::1]:8080/', true, true], ['http://nas:5000', 'http://nas:8080', false],
    ['http://one.localhost', 'http://two.localhost', false], ['http://nas.local:5000', 'http://nas.local:8080', false], ['https://президент.рф', 'https://xn--d1abbgf6aiiy.xn--p1ai/', true, true], ['https://a.com', 'https://a.com./', true, true], ['https://A.com', 'https://a.COM', true, true],
    ['https://a.com', 'null', false], ['https://a.com', 'file:///a.com', false], ['https://a.com', 'data:text/html,a.com', false], ['https://a.com', 'blob:https://a.com/1-2', false], ['https://a.com', 'solby://a.com', false], ['https://a.com', 'about:blank', false], ['https://a.com', 'javascript:alert(1)//a.com', false],
    ['https://a.com', 'https://a.com@evil.com/', false], ['https://a.com', 'ftp://a.com', false], ['https://a.com', '', false], ['https://a.com', null, false]
  ];
  for (const [from, to, yes, exact] of table) {
    const v = empty();
    v.put({ origin: from, user: 'ann', pass: 'p' });
    const r = v.find(to);
    ok(r.length === (yes ? 1 : 0) && (!yes || r[0].exact === exact), from + ' → ' + to + ': ' + (yes ? 'offered, ' + (exact ? 'exact' : 'a neighbour') : 'not offered'));
  }
  const v = empty();
  v.put({ origin: 'https://login.a.com', user: 'new', pass: 'sub' });
  v.put({ origin: 'https://a.com', user: 'one', pass: '1' });
  v.put({ origin: 'https://a.com', user: 'two', pass: '2' });
  v.put({ origin: 'https://www.a.com', user: 'www', pass: 'w' });
  v.put({ origin: 'https://login.a.com', user: 'new', pass: 'sub' });
  ok(passes(v, 'https://a.com') === '2,1,w,sub', 'the page itself first, then www., then the neighbours, the last used first');
  v.touch(v.find('https://a.com')[1].id);
  ok(passes(v, 'https://a.com') === '1,2,w,sub' && passes(v, 'https://login.a.com') === 'sub,1,w,2', 'the order follows the use');
  const h = empty();
  h.put({ origin: 'http://a.com', user: 'old', pass: 'same host' });
  h.put({ origin: 'https://login.a.com', user: 'new', pass: 'neighbour' });
  ok(passes(h, 'https://a.com') === 'same host,neighbour', 'an http entry of the very host goes before its neighbours');
  const id = v.find('https://a.com')[0].id;
  ok(v.edit(id, { origin: 'https://b.org/login' }) && passes(v, 'https://a.com') === '2,w,sub' && passes(v, 'https://b.org') === '1', 'an entry moved to another site is found there');
  for (const [x, y] of [['example.com', 'https://example.com'], [' HTTP://Example.com:80/x ', 'http://example.com'], ['localhost:3000', 'http://localhost:3000'], ['192.168.0.1/admin', 'http://192.168.0.1'], ['nas:5000', 'http://nas:5000'], ['почта.рф', 'https://xn--80a1acny.xn--p1ai'],
    ['Google', ''], ['2', ''], ['1.5', ''], ['me@example.com', ''], ['my bank.com', ''], ['https://user:pw@example.com/', 'https://example.com'], ['https://=1+1.example.com', ''], ['android://hash@com.app/', '']]) ok(originOf(x) === y, 'originOf(' + x + ') → ' + originOf(x));
  ok(siteOf('https://a.b.example.co.uk/x') === 'example.co.uk' && siteOf('http://10.0.0.1:81') === '10.0.0.1' && siteOf('x') === '', 'siteOf');
}

function saving(ok, { empty, passes, fresh, open }) {
  let v = empty();
  const kind = (o) => { const a = v.look(o), n = v.list().length, b = v.put(o); return a && b && a.kind === b.kind && (a.kind === 'new' ? v.list().length === n + 1 : a.id === b.id && v.list().length === n) ? b.kind : 'look and put disagree'; };
  ok(kind({ origin: 'https://a.com', user: ' Ann@Mail.com ', pass: '1' }) === 'new', 'new');
  const id = v.find('https://a.com')[0].id;
  v.setLeaked({ [id]: true });
  ok(v.get(id).leaked === true && v.get(id).user === 'Ann@Mail.com' && kind({ origin: 'https://a.com', user: 'ann@mail.com', pass: '1' }) === 'same' && v.get(id).leaked && v.get(id).uses === 2, 'the same again counts as a use; an e-mail address ignores capitals');
  const was = v.get(id).changed;
  ok(kind({ origin: 'https://www.a.com', user: 'ann@mail.com', pass: '2' }) === 'changed' && v.secret(id) === '2' && !v.get(id).leaked && v.get(id).changed > was && v.get(id).origin === 'https://a.com', 'a new password under www. changes the entry, "leaked" was about the old one');
  ok(kind({ origin: 'https://a.com', user: 'Bob', pass: '3' }) === 'new' && kind({ origin: 'https://a.com', user: 'bob', pass: '3' }) === 'new', 'other names mind capitals');
  ok(kind({ origin: 'https://login.a.com', user: 'ann@mail.com', pass: '2' }) === 'same', 'the same account on a neighbour is not saved twice');
  ok(kind({ origin: 'https://login.a.com', user: 'ann@mail.com', pass: '9' }) === 'new', 'another password there is another account');

  v = empty();
  kind({ origin: 'https://a.com', user: 'ann', pass: '1' });
  ok(kind({ origin: 'https://a.com', user: '', pass: '1' }) === 'same' && v.list()[0].user === 'ann', 'an unknown name with a known password');
  ok(kind({ origin: 'https://a.com', user: '', pass: '2', old: '1' }) === 'changed' && v.list().length === 1 && v.list()[0].user === 'ann' && passes(v, 'https://a.com') === '2', 'a change form without a name finds the entry by the old password');
  ok(kind({ origin: 'https://a.com', user: '', pass: '7' }) === 'new' && kind({ origin: 'https://a.com', user: '', pass: '8' }) === 'changed', 'an unknown name with a new password, then another one');
  ok(kind({ origin: 'https://a.com', user: 'cat', pass: '8' }) === 'same' && v.find('https://a.com').map((x) => x.user).join() === 'cat,ann', 'the name becomes known');
  kind({ origin: 'https://a.com', user: 'dog', pass: '8' });
  ok(kind({ origin: 'https://a.com', user: '', pass: '5', old: '8' }) === 'new', 'two entries had the old password: neither is overwritten on a guess');

  v = empty();
  kind({ origin: 'http://a.com', user: 'ann', pass: '1' });
  ok(kind({ origin: 'https://a.com', user: 'ann', pass: '2' }) === 'changed' && v.list()[0].origin === 'https://a.com' && v.find('http://a.com').length === 0, 'a site that moved to https takes its entry along');
  ok(kind({ origin: 'http://a.com', user: 'ann', pass: '2' }) === 'new' && v.list().length === 2, 'an https entry is not touched from an http page');
  ok(kind({ origin: 'http://10.0.0.1', user: 'admin', pass: 'x' }) === 'new' && kind({ origin: 'http://10.0.0.1:8080', user: 'admin', pass: 'x' }) === 'new', 'another port of a home address is another device page');
  for (const o of [{ origin: 'null', user: 'a', pass: 'b' }, { origin: 'https://a.com', user: 'a', pass: '' }, { origin: 'https://a.com', user: 'a' }, { origin: 'https://a.com', user: 'a', pass: 5 }, { origin: 'https://a.com', user: 'a', pass: 'x'.repeat(10001) }, {}]) ok(v.put(o) === null && v.look(o) === null, 'nothing to save: ' + JSON.stringify(o).slice(0, 60));

  const e = v.list()[0];
  ok(v.edit(e.id, { note: 'n' }) && v.get(e.id).note === 'n' && v.get(e.id).changed === e.changed && v.get(e.id).user === e.user, 'edit changes only what it is given');
  ok(v.edit(e.id, { pass: '' }) === false && v.edit(e.id, { origin: 'nonsense' }) === false && v.edit(999, {}) === false && v.secret(e.id) !== '' && v.get(e.id).origin === e.origin, 'edit refuses an empty password and a wrong address');
  ok(v.edit(e.id, { pass: 'zz', note: '' }) && v.secret(e.id) === 'zz' && v.get(e.id).note === '' && v.get(e.id).changed > e.changed, 'edit changes the password');
  ok(v.twin('https://www.a.com/login', 'ann') === e.id && v.twin('https://a.com', 'ann', e.id) === null && v.twin('https://a.com', 'zoe') === null, 'twin finds another entry with the same name');

  const file = fresh();
  v = open(file);
  const x = v.put({ origin: 'https://a.com', user: 'ann', pass: '1', note: 'n' }).id, full = JSON.stringify(v.get(x));
  const token = v.remove(x);
  ok(token && v.get(x) === null && v.secret(x) === null && v.find('https://a.com').length === 0 && open(file).list().length === 0 && v.remove(x) === null, 'remove');
  ok(v.restore(token) === true && JSON.stringify(v.get(x)) === full && passes(open(file), 'https://a.com') === '1' && v.restore(token) === false && v.restore(null) === false && v.list().length === 1, 'and back again, once');

  ok(!v.never('https://a.com') && v.neverAdd('https://www.a.com/x') && !v.neverAdd('https://a.com') && v.never('http://a.com') && !v.never('https://b.a.com') && open(file).never('https://a.com'), 'never here');
  ok(same(v.nevers(), ['https://www.a.com']) && !v.neverAdd('null') && v.neverRemove('https://a.com') && !v.neverRemove('https://a.com') && open(file).nevers().length === 0, 'and offer again');
  ok(v.setLeaked(new Map([[x, true], [77, true]])) === true && open(file).get(x).leaked && v.setLeaked({ [x]: true }) === false && v.setLeaked({ [x]: false }) && !v.get(x).leaked, 'leaked is kept and can be taken back');
}

function importing(ok, { empty, passes }) {
  const v = empty();
  const rows = [{ url: 'https://a.com/login', user: 'ann', pass: '1', note: '', name: 'A' }, { url: 'https://www.a.com', user: 'ann', pass: '1' }, { url: 'https://b.com', user: 'bob', pass: '2' }, { url: 'nonsense', user: 'x', pass: 'y' }, { url: 'https://c.com', user: 'x', pass: '' }, null];
  ok(same(v.importRows(rows), { added: 2, changed: 0, same: 1, skipped: 3 }) && same(v.importRows(rows), { added: 0, changed: 0, same: 3, skipped: 3 }), 'the same file twice adds nothing twice');
  ok(v.list().every((x) => x.uses === 0 && x.used === 0 && x.made > 0), 'imported entries were not used here yet');
  ok(same(v.importRows([{ url: 'https://a.com', user: 'ann', pass: 'other' }]), { added: 1, changed: 0, same: 0, skipped: 0 }) && passes(v, 'https://a.com').split(',').sort().join() === '1,other', 'another password of unknown age: both stay');
  ok(v.importRows([{ url: 'https://a.com', user: 'ann', pass: 'other' }]).same === 1, 'and stay two');
  const right = v.find('https://a.com').find((x) => v.secret(x.id) === '1').id;
  ok(v.put({ origin: 'https://a.com', user: 'ann', pass: '1' }).id === right && v.find('https://a.com')[0].id === right, 'the one that works comes first after its first use');
  ok(v.importRows([{ url: 'https://a.com', user: 'ann', pass: '1', note: 'hint' }]).same === 1 && v.get(right).note === 'hint', 'a note is taken over');
  const w = empty(), id = w.put({ origin: 'https://a.com', user: 'ann', pass: 'ours' }).id, at = w.get(id).changed;
  ok(w.importRows([{ url: 'https://a.com', user: 'ann', pass: 'older', at: at - 1000 }]).same === 1 && w.secret(id) === 'ours', 'a password that is known to be older does not replace ours');
  w.edit(id, { note: 'mine' });
  const later = { url: 'https://a.com', user: 'ann', pass: 'newer', at: at + 1 };
  ok(w.importRows([later]).changed === 1 && w.secret(id) === 'newer' && w.get(id).changed === at + 1 && w.get(id).note === 'mine' && w.list().length === 1, 'a newer one does');
  ok(w.importRows([Object.assign({}, later, { pass: 'x1', at: at + 2 }), Object.assign({}, later, { pass: 'x2', at: at + 3 })]).added === 1 && passes(w, 'https://a.com').split(',').sort().join() === 'x1,x2', 'two rows of one file do not replace each other');
  ok(same(w.importRows(null), { added: 0, changed: 0, same: 0, skipped: 0 }), 'nothing to import');
  ok(w.importRows([{ url: 'https://pin.com', user: '', pass: 'one' }, { url: 'https://pin.com', user: '', pass: 'two' }]).added === 2, 'nameless entries of one site all stay');
}

function formats(ok) {
  const L = '\r\n';
  const first = (text) => { const r = parseCsv(text); return Object.assign({ kind: r.kind, n: r.rows.length, skipped: r.skipped }, r.rows[0]); };
  const is = (what, text, kind, more) => {
    const r = first(text);
    ok(r.kind === kind && r.n === 1 && r.url === 'https://a.com/login' && r.user === 'ann' && r.pass === 'p,"1"' && Object.entries(more || {}).every(([k, x]) => r[k] === x), what + ' → ' + JSON.stringify(r));
  };
  is('Chrome', 'name,url,username,password,note' + L + 'a.com,https://a.com/login,ann,"p,""1""",hi' + L, 'chrome', { note: 'hi', name: 'a.com' });
  is('old Chrome, last line without an end', 'name,url,username,password\na.com,https://a.com/login,ann,"p,""1"""', 'chrome', { note: '' });
  is('Yandex', '"url","username","password","comment","tags"' + L + '"https://a.com/login","ann","p,""1""","hi",""', 'yandex', { note: 'hi' });
  is('Firefox', '"url","username","password","httpRealm","formActionOrigin","guid","timeCreated","timeLastUsed","timePasswordChanged"' + L + '"https://a.com/login","ann","p,""1""",,"https://a.com","{1}","1600000000000","1600000000001","1600000000002"', 'firefox', { at: 1600000000002 });
  is('Safari', 'Title,URL,Username,Password,Notes,OTPAuth\na.com (ann),https://a.com/login,ann,"p,""1""","two\nlines",', 'safari', { note: 'two\nlines' });
  is('Bitwarden', 'folder,favorite,type,name,notes,fields,reprompt,login_uri,login_username,login_password,login_totp\nWork,1,login,A,hi,,0,https://a.com/login,ann,"p,""1""",', 'bitwarden', { note: 'hi', name: 'A' });
  is('1Password', 'Title,Url,Username,Password,OTPAuth,Favorite,Archived,Tags,Notes\nA,https://a.com/login,ann,"p,""1""",,false,false,,hi', '1password', { note: 'hi' });
  is('LastPass', 'url,username,password,totp,extra,name,grouping,fav\nhttps://a.com/login,ann,"p,""1""",,hi,A,,0', 'lastpass', { note: 'hi', name: 'A' });
  is('KeePassXC', '"Group","Title","Username","Password","URL","Notes","TOTP","Icon","Last Modified","Created"\n"Root","A","ann","p,""1""","https://a.com/login","hi","","0","2024-01-01T00:00:00Z","2024-01-01T00:00:00Z"', 'keepass', { note: 'hi' });
  is('KeePass', '"Account","Login Name","Password","Web Site","Comments"\n"A","ann","p,\\"1\\"","https://a.com/login",""', 'keepass', { name: 'A' });
  ok(first('"Account","Login Name","Password","Web Site","Comments"\n"A","ann","c:\\\\x\\y","https://a.com",""').pass === 'c:\\x\\y', 'KeePass backslashes');
  is('Dashlane', 'username,username2,username3,title,password,note,url,category,otpSecret\nann,,,A,"p,""1""",hi,https://a.com/login,,', 'dashlane', { note: 'hi' });
  is('Proton Pass', 'type,name,url,email,username,password,note,totp,createTime,modifyTime,vault\nlogin,A,https://a.com/login,ann,,"p,""1""",hi,,1700000000,1700000000,Personal', 'proton', { note: 'hi' });
  is('NordPass', 'name,url,additional_urls,username,password,note,cardholdername,cardnumber,cvc,expirydate,zipcode,folder,full_name,phone_number,email\nA,https://a.com/login,,ann,"p,""1""",hi,,,,,,,,,', 'nordpass', { note: 'hi' });
  is('RoboForm', 'Name,Url,MatchUrl,Login,Pwd,Note,Folder,RfFieldsV2\nA,https://a.com/login,https://a.com/login,ann,"p,""1""",hi,/,', 'roboform', { note: 'hi' });
  is('a table made by hand, Russian, semicolons, other order', 'sep=;' + L + 'Пароль;Логин;Адрес сайта' + L + '"p,""1""";ann;https://a.com/login', 'csv');
  is('tabs, a mark in front, empty lines, capitals', '\uFEFF' + L + L + 'PASSWORD\tUser Name\tURL' + L + L + '"p,""1"""\tann\thttps://a.com/login' + L + L, 'csv');
  is('Kaspersky', 'Websites\n\nWebsite name: A\nWebsite URL: https://a.com/login\nLogin name: nick\nLogin: ann\nPassword: p,"1"\nComment: one\nPassword: two\n\n---\n\nApplications\n\nApplication: X\nLogin name:\nLogin: x\nPassword: secret\nComment:\n\n---\n', 'kaspersky', { note: 'one\nPassword: two', skipped: 1, name: 'A' });

  let r = parseCsv('folder,favorite,type,name,notes,fields,reprompt,login_uri,login_username,login_password,login_totp\n,,login,G,,,0,"https://accounts.google.com/a?x=1,2,https://www.google.com,androidapp://com.x,youtube.com,http://10.0.0.1:81",ann,pw,otpauth://x\n,,note,N,secret text,,0,,,,\n,,login,Wi-Fi,,,0,,,home,');
  ok(r.rows.map((x) => x.url).join(' ') === 'https://accounts.google.com/a?x=1,2 youtube.com http://10.0.0.1:81' && r.skipped === 2 && r.left === 1 && r.codes === 1, 'Bitwarden: one row for each site; a password without an address and a one-time code are reported → ' + JSON.stringify(r));
  r = parseCsv('name,url,username,password,note\nApp,android://aGFzaA==@com.app/,ann,1,\nA,https://a.com/,ann,2,\nEmpty,https://b.com/,ann,,\nFirefox,chrome://FirefoxAccounts,x,y,');
  ok(r.rows.length === 1 && r.skipped === 3 && r.left === 2, 'passwords of phone apps are skipped and counted');
  r = parseCsv('name,url,additional_urls,username,password,note,cardholdername\nA,https://a.com,"[""https://b.com"",""https://c.com/x""]",ann,1,,');
  ok(r.rows.map((x) => x.url).join() === 'https://a.com,https://b.com,https://c.com/x', 'NordPass: more addresses');
  ok(first('url,username,password\nhttps://a.com, ann , p 1 ').pass === ' p 1 ' && first('url,username,password\nhttps://a.com, ann , p 1 ').user === 'ann', 'spaces around a password belong to it');
  for (const [text, pass] of [['url,username,password\nhttps://a.com,ann,"abc', '"abc'], ['url,username,password\nhttps://a.com,ann,"a"b"c', '"a"b"c'], ['url,username,password\nhttps://a.com,ann,a"b', 'a"b'], ['url,username,password\nhttps://a.com,ann,"', '"']]) ok(first(text).pass === pass, 'a stray quote is a part of the password: ' + text.slice(35));
  r = parseCsv('url,username,password\nhttps://a.com,ann,"abc\nhttps://b.com,bob,"def\nhttps://c.com,cat,ghi');
  ok(r.rows.map((x) => x.pass).join() === '"abc,"def,ghi', 'and does not swallow the lines after it');
  for (const x of ['', null, undefined, 'hello', '{"a":1}', 'a,b,c\n1,2,3', '\0\0\0', '---\n', 'password', '"', 'url,username\nhttps://a.com,ann']) { r = parseCsv(x); ok(r.kind === '' && r.rows.length === 0, 'not a list of passwords: ' + JSON.stringify(x)); }

  const rows = [{ origin: 'https://www.a.com', user: '=1+1', pass: '=cmd|\'/c calc\'!A0', note: '+n' }, { url: 'https://b.com/', user: 'b,"b"', pass: ' "q",\r\n;\t\ud83d\ude00пароль ', note: '', name: 'B' }, { url: 'https://c.com/', user: '', pass: '-1' }];
  const csv = toCsv(rows), again = parseCsv(csv);
  ok(csv.startsWith('name,url,username,password,note\r\na.com,https://www.a.com/,=1+1,') && again.kind === 'chrome' && again.rows.every((x, i) => x.pass === rows[i].pass && x.user === rows[i].user && x.note === (rows[i].note || '')), 'export and import again: no sign is changed');
  const signs = Array.from({ length: 300 }, (_, i) => ({ url: 'https://s' + i + '.com/', user: 'u' + i, pass: Array.from({ length: 1 + (i % 9) }, (_, j) => '",;\r\n\t\\\' =a'[(i * 7 + j * 5 + ((i * j) >> 2)) % 11]).join('') }));
  ok(same(parseCsv(toCsv(signs)).rows.map((x) => x.pass), signs.map((x) => x.pass)), 'any mix of quotes, commas and line ends survives');

  const ru = 'имя;пароль', cp = Buffer.from([0xe8, 0xec, 0xff, 0x3b, 0xef, 0xe0, 0xf0, 0xee, 0xeb, 0xfc]);
  const le = Buffer.from('url,пароль', 'utf16le'), be = Buffer.from(le).swap16();
  ok(decode(cp) === ru && decode(Buffer.from(ru)) === ru && decode(Buffer.from('\uFEFF' + ru)) === ru, 'files in UTF-8 and in the old Cyrillic encoding');
  ok(decode(Buffer.concat([Buffer.from([0xff, 0xfe]), le])) === 'url,пароль' && decode(Buffer.concat([Buffer.from([0xfe, 0xff]), be])) === 'url,пароль' && decode(le) === 'url,пароль' && decode(be) === 'url,пароль' && decode(Buffer.alloc(0)) === '', 'files in UTF-16, marked or not');
}

function making(ok) {
  let bad = 0;
  const seen = new Set(), digits = new Map(), caps = new Map();
  for (let i = 0; i < 4000; i++) {
    const p = generate();
    seen.add(p);
    const t = p.replace(/-/g, '');
    const d = t.search(/\d/), c = t.search(/[A-Z]/);
    digits.set(d, (digits.get(d) || 0) + 1);
    caps.set(c, (caps.get(c) || 0) + 1);
    if (!/^[a-zA-Z2-9]{6}-[a-zA-Z2-9]{6}-[a-zA-Z2-9]{6}$/.test(p) || /[lIO01]/.test(p) || t.match(/\d/g).length !== 1 || t.match(/[A-Z]/g).length !== 1 || /^\d/.test(p) || strength(p) < 3) bad++;
  }
  ok(bad === 0 && seen.size === 4000, 'new passwords: three groups of six, one capital, one digit, no look-alikes, strong');
  ok(digits.size === 5 && [...digits.values()].every((x) => x > 650 && x < 950) && caps.size === 12, 'the digit and the capital turn up everywhere alike');
  ok(11 * Math.log2(19) + 6 * Math.log2(6) + Math.log2(5 * 8 * 11) > 71, 'that is 71 bits');
  for (const [o, len, re] of [[{ simple: true }, 18, /^[a-zA-Z2-9]+$/], [{ max: 20 }, 20, /^\w{6}-\w{6}-\w{6}$/], [{ max: 64 }, 20, /-/], [{ max: 0 }, 20, /-/], [{ max: 19 }, 19, /[-_]/], [{ max: 8 }, 8, /[-_]/], [{ max: 4 }, 8, /./], [{ max: 12, simple: true }, 12, /^[a-zA-Z2-9]+$/], [{ max: 18, simple: true }, 18, /^[a-zA-Z2-9]+$/], [null, 20, /-/]]) {
    let fine = true;
    for (let i = 0; i < 300; i++) { const p = generate(o); fine = fine && p.length === len && re.test(p) && /[a-z]/.test(p) && /[A-Z]/.test(p) && /\d/.test(p) && !/[lIO01]/.test(p) && strength(p) > 1; }
    ok(fine, 'generate(' + JSON.stringify(o) + ') gives ' + len + ' characters');
  }
}

function judging(ok, { empty }) {
  const want = { 0: ['', '1', '123456', 'password', 'Password1!', 'p@ssw0rd', 'qwerty123', '1q2w3e4r5t', 'gfhjkm', 'gfhjkm2005', 'ghbdtn', 'пароль', 'солнышко', 'cjkysirj', 'зфыыцщкв', 'йцукен123', 'Andrey1990!', '19.05.1987', '1987-05-19', 'aaaaaaaaaaaaaaaa', 'abcabcabcabc', '11111111', 'Slava2022!', 'qazwsxedc', '37255512345'],
    1: ['moyakoshka', 'aX9$k', 'moyakoshka1987'], 2: ['aX9$kQ72', 'yt9Rk2mW'], 3: ['aX9$kQ72pL'], 4: ['aX9$kQ72pLw3', 'correct horse battery staple', 'dafjud-7Wokro-vapsem', 'синий чайник едет в тапках'] };
  for (const [s, list] of Object.entries(want)) for (const p of list) ok(strength(p) === Number(s), 'strength of “' + p + '” is ' + s + ', got ' + strength(p));
  ok(strength(null) === 0 && strength(5) === 0 && strength('\ud83d\ude00'.repeat(5000)) === 0, 'strength of odd things');
  const v = empty(), put = (origin, user, pass) => v.put({ origin, user, pass }).id;
  const a = put('https://a.com', 'x', 'same-Pass-94-kvm'), b = put('https://b.com', 'x', 'same-Pass-94-kvm'), c = put('https://login.b.com', 'y', 'same-Pass-94-kvm');
  put('https://c.com', 'x', 'only-Here-61-zdq'); put('https://login.c.com', 'z', 'only-Here-61-zdq');
  const w = put('https://d.com', 'x', '123456');
  ok(same(v.health(), { weak: [w], reused: [[a, b, c]] }), 'health: weak ones, and the same password on different sites, not on one');
  v.edit(w, { pass: generate() }); v.edit(a, { pass: generate() });
  ok(same(v.health(), { weak: [], reused: [] }), 'and it follows the changes');
}

function speed(ok, { fresh, open }) {
  const took = (f) => { const t = process.hrtime.bigint(); f(); return Number(process.hrtime.bigint() - t) / 1e6; };
  const within = (what, ms, limit) => ok(ms < limit, what + ' took ' + ms.toFixed(0) + ' ms');
  const file = fresh(), v = open(file);
  v.importRows(Array.from({ length: 5000 }, (_, i) => ({ url: 'https://www.site' + i + '.com', user: 'user' + i, pass: 'pass-' + i })));
  let w = null;
  within('5 000 entries: loading', took(() => { w = open(file); }), 300);
  within('the first search', took(() => w.find('https://site77.com')), 300);
  within('1 000 searches', took(() => { for (let i = 0; i < 1000; i++) w.find('https://login.site' + i + '.com/x'); }), 300);
  ok(w.find('https://login.site77.com').length === 1, 'the index finds them');
  within('noting a use', took(() => w.touch(1)), 500);
  // Hostile files: none may take longer than an honest one of the same size.
  const big = 4e6, H = 'url,username,password\n';
  const evil = {
    quotes: H + '"'.repeat(big), 'odd quotes': H + '"'.repeat(big + 1), 'quotes and commas': H + '",'.repeat(big / 2), 'open quotes': H + 'a,"\n'.repeat(big / 4), 'triple quotes': H + '""",'.repeat(big / 4), commas: H + ','.repeat(big), 'line ends': H + '\n'.repeat(big),
    'commas in an address': H + ('"' + ','.repeat(3990) + '",u,p\n').repeat(big / 4000), 'spaces in an address': H + ('"' + ' '.repeat(3990) + '",u,p\n').repeat(big / 4000), backslashes: '"Account","Login Name","Password","Web Site","Comments"\n"' + '\\'.repeat(big), 'no table': 'a: b\n'.repeat(big / 5) + '---\n', dashes: '---\n'.repeat(big / 4)
  };
  for (const [what, text] of Object.entries(evil)) within('a hostile file of ' + what, took(() => parseCsv(text)), 3000);
  const many = Array.from({ length: 100001 }, (_, i) => 'https://a.com,u' + (i % 3) + ',p' + i).join('\n');
  const r = parseCsv(H + many);
  ok(r.rows.length === 100000 && r.over === true && !parseCsv(H + 'https://a.com,u,p').over, 'at most 100 000 rows, and it says so');
  within('100 000 rows of one site', took(() => ok(open(fresh()).importRows(r.rows).added === 100000, 'are all added')), 15000);
  ok(parseCsv('x'.repeat(60 * 1024 * 1024 + 1)).over === true, 'at most 60 MB');
}

if (require.main === module) {
  let failed = 0, passed = 0;
  module.exports((cond, what) => { if (cond) passed++; else { failed++; console.log('  ✗ ' + what); } });
  console.log(failed ? '\n' + failed + ' failed, ' + passed + ' passed' : 'All ' + passed + ' checks passed');
  process.exit(failed ? 1 : 0);
}
