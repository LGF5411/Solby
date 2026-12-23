'use strict';
// Passwords: find an account fast, show, copy, change. Settings and bringing over wait behind one button.
// A shown password is never part of the markup: it lies in one variable and one element, and both are emptied when it hides.
(function () {
  const { $, esc, icon, t, n, ask, send } = Kit;
  const SHOWN = 30000; // how long a password stays in sight
  let S = null; // what the main process says
  let q = '', only = false, room = 200, open = '', edit = ''; // edit: the id of an entry, or 'new'
  let shown = { id: '', pass: '', note: '', timer: null };
  let held = ''; // the note of the entry in the form
  let busy = '', said = '', saidTimer = null, wait = null;
  let brought = null, checked = '', saved = false, sure = false, from = '';

  $('main').innerHTML = '<p class="vh" id="say" role="status"></p><section><div class="head"><h2 id="title"></h2><button class="btn bare" id="way" data-do="way"></button></div><div id="note"></div><div class="tools" id="tools"><input class="txt" id="q" type="search" data-t-ph="Search by site or name" spellcheck="false" autocomplete="off"><button class="btn" data-do="add"><svg class="ic" width="16" height="16" aria-hidden="true"><use href="#i-plus"></use></svg><span data-t="Add"></span></button></div><div id="line"></div><div id="form"></div><div id="body"></div></section>';
  Kit.words();

  // ---------- small things ----------
  const view = () => { const h = location.hash.slice(1); return S.state !== 'off' && (h === 'settings' || h === 'bring') ? h : 'list'; };
  const get = (id) => S.items.find((x) => x.id === id);
  const plain = (origin) => origin.replace(/^https:\/\//, '');
  const day = (ms) => { const d = new Date(ms); return d.toLocaleDateString(Kit.lang === 'en' ? 'en-GB' : Kit.lang, { day: 'numeric', month: 'long', year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' }); };
  const worst = (x) => (x.leaked ? 'leaked' : x.reused ? 'reused' : x.weak ? 'weak' : '');
  // accounts.google.com stands next to google.com: the site's own name first, then the whole address.
  const order = (h) => { const p = h.split('.'), own = p.slice(p.length > 2 && p[p.length - 1].length === 2 && p[p.length - 2].length < 4 ? -3 : -2).join('.'); return own + ' ' + (own === h ? '' : h); };
  const say = (s) => { $('say').textContent = s; };
  // The button that waits (Windows asks who is there, a file is being chosen) stays in place and keeps the focus.
  const waits = (key) => (busy === key ? ' aria-busy="true" aria-disabled="true"' : '');
  const act = (what, id, ico, name) => '<button type="button" class="act" data-do="' + what + '" data-id="' + esc(id) + '" title="' + esc(name) + '" aria-label="' + esc(name) + '"' + waits(what + id) + '>' + icon(ico, 16) + '</button>';
  const btn = (what, name, cls, id) => '<button type="button" class="' + (cls || 'btn') + '" data-do="' + what + '" data-id="' + esc(id || '') + '"' + waits(what + (id || '')) + '>' + esc(name) + '</button>';
  const text = (name, sub) => '<span class="txtcol">' + esc(name) + (sub ? '<small>' + esc(sub) + '</small>' : '') + '</span>';
  const card = (...rows) => '<div class="card">' + rows.join('') + '</div>';
  const set = (...parts) => '<div class="set wrap">' + parts.join('') + '</div>';
  const acts = (...parts) => '<span class="acts">' + parts.join('') + '</span>'; // buttons that move to the next line together

  async function hold(key, job) {
    if (busy) return undefined;
    busy = key;
    draw();
    try { return await job(); } finally { busy = ''; draw(); }
  }

  // Replaces a part of the page only when it changed. What was typed and where the focus stood survive.
  function put(id, html) {
    const box = $(id);
    if (box.html === html) return;
    const el = box.contains(document.activeElement) ? document.activeElement : null;
    const old = box.querySelector('form');
    const typed = old ? [...old.elements].filter((x) => x.name).map((x) => [x.name, x.value, x.type, x.selectionStart]) : [];
    box.querySelectorAll('[name=pass]').forEach((x) => { x.value = ''; });
    box.querySelectorAll('.pw').forEach((x) => { x.textContent = ''; });
    box.innerHTML = box.html = html;
    const f = box.querySelector('form');
    if (f && old && f.dataset.id === old.dataset.id) for (const [name, value, type, at] of typed) { const x = f.elements[name]; x.value = value; if (name === 'pass' && type === 'text') mask(x, false); x.setSelectionRange(at, at); }
    const back = el && [...box.querySelectorAll('button,input,textarea')].find((x) => x.name === el.name && x.dataset.do === el.dataset.do && x.dataset.id === el.dataset.id);
    if (back) back.focus({ preventScroll: true });
  }

  // ---------- the list ----------
  // Digits and signs differ from letters by weight and ground too, not only by colour; a space can be seen.
  function spell(el, pass) {
    for (const [run] of pass.matchAll(/\p{L}+|\p{Nd}+|[^\p{L}\p{Nd}]+/gu)) {
      const s = document.createElement('span');
      s.className = /^\p{L}/u.test(run) ? '' : /^\p{Nd}/u.test(run) ? 'd' : 's';
      s.textContent = run;
      el.append(s);
    }
  }
  const field = (name, label, value, more) => '<div class="fact"><label class="k" for="f-' + name + '">' + esc(label) + '</label>' + (name === 'note' ? '<textarea class="txt v" id="f-note" name="note" rows="2">' + esc(value) + '</textarea>' : '<input class="txt v" id="f-' + name + '" name="' + name + '" value="' + esc(value) + '" autocomplete="off" spellcheck="false" aria-describedby="why"' + (more || '>')) + '</div>';
  const form = (x) => '<form class="deep" data-id="' + esc(x.id) + '">' + field('url', t('Site'), x.origin ? plain(x.origin) : '', ' placeholder="example.com">') + field('user', t('Name or e-mail'), x.user) +
    field('pass', t('Password'), '', ' type="password"' + (x.origin ? ' placeholder="' + esc(t('Stays as it was')) + '"' : '') + '>' + act('peek', x.id, 'i-eye', t('Show the password'))) +
    '<div class="fact"><span class="k"></span>' + btn('make', t('Make a strong password'), 'btn', x.id) + '</div>' + field('note', t('Note'), held) +
    '<p class="why" id="why" role="alert"></p><div class="fact"><span class="k"></span><button class="pbtn"' + waits('save') + '>' + esc(t('Save')) + '</button>' + btn('cancel', t('Cancel'), 'btn bare') + '</div></form>';

  const fact = (name, value, more) => '<div class="fact"><span class="k">' + esc(name) + '</span>' + value + (more || '') + '</div>';
  const val = (s) => '<span class="v">' + esc(s) + '</span>';
  function panel(x) {
    const seen = shown.id === x.id, w = worst(x);
    const pass = seen ? '<span class="v pw"></span>' : val(said === 'pass' + x.id ? t('Copied for a minute') : '••••••••••');
    return '<div class="deep">' + fact(t('Name or e-mail'), val(x.user || t('No name')), x.user ? act('user', x.id, said === 'user' + x.id ? 'i-check' : 'i-copy', t('Copy the name')) : '') +
      fact(t('Password'), pass, act('show', x.id, seen ? 'i-eyeoff' : 'i-eye', seen ? t('Hide the password') : t('Show the password')) + act('pass', x.id, said === 'pass' + x.id ? 'i-check' : 'i-copy', t('Copy the password'))) +
      fact(t('Site'), val(plain(x.origin)), act('site', x.id, 'i-ext', t('Open the site'))) + (x.noted ? fact(t('Note'), seen ? '<span class="v nt"></span>' : val('••••••••••')) : '') +
      (w ? '<p class="why">' + esc(w === 'leaked' ? t('This password is in known leaks. Change it on the site, and Solby will offer to remember the new one.') : w === 'reused' ? t('{n} the same password. If one leaks, all of them open.', { n: n(x.reused, 'more account has') }) : t('This password is easy to guess. Change it on the site, and Solby will offer to remember the new one.')) + '</p>' : '') +
      '<div class="fact"><span class="v when">' + esc(t('Changed {when}', { when: day(x.changed || x.made) }) + (x.used ? ', ' + t('last used {when}', { when: day(x.used) }) : '')) + '</span>' + btn('edit', t('Edit'), 'btn', x.id) + btn('remove', t('Delete'), 'btn bare', x.id) + '</div></div>';
  }
  function row(x, again) {
    const on = open === x.id, w = worst(x), copied = said === 'pass' + x.id && !on;
    const mark = copied ? t('Password copied') : on || only ? '' : w === 'leaked' ? t('Leaked') : w === 'reused' ? t('Repeated') : w === 'weak' ? t('Weak') : '';
    return '<div class="item acc' + (on ? ' on' : again ? ' again' : '') + '" data-id="' + esc(x.id) + '">' + (x.icon ? Kit.fav(x.icon) : /[a-z]/i.test(x.host) ? Kit.letter(x.host.replace(/^www\./, ''), x.host.replace(/^www\./, '')) : icon('i-globe', 17)) + '<button class="go" data-do="open" data-id="' + esc(x.id) + '" aria-expanded="' + on + '" title="' + esc(plain(x.origin) + (x.user ? '\n' + x.user : '')) + '"' + (again ? ' aria-label="' + esc([x.host, x.user || t('No name'), mark].filter(Boolean).join(', ')) + '"' : '') + '><span class="cut">' + esc(x.host.replace(/^www\./, '')) + '</span>' + (on ? '' : '<span class="cut' + (x.user ? '' : ' host') + '">' + esc(x.user || t('No name')) + '</span>') + (mark ? '<span class="mark' + (w === 'leaked' && !copied ? ' bad' : '') + '">' + esc(mark) + '</span>' : '') + '</button>' +
      (on ? '' : act('pass', x.id, copied ? 'i-check' : 'i-copy', t('Copy the password'))) + '<span class="turn">' + icon('i-chevd', 14) + '</span></div>' + (on ? (edit === x.id ? form(x) : panel(x)) : '');
  }
  // The site is named once for all its accounts, and again below an open one.
  const rows = (list) => '<div class="card">' + list.map((x, i) => row(x, i > 0 && list[i - 1].host === x.host && list[i - 1].id !== open)).join('') + '</div>';

  function found() {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    return S.items.filter((x) => x.id === edit || ((!only || worst(x)) && words.every((w) => (x.host + ' ' + x.user).toLowerCase().includes(w))));
  }
  function list() {
    if (!S.items.length) {
      return '<div class="empty">' + icon('i-key', 30) + '<p>' + esc(S.save ? t('Sign in on any site, and Solby will offer to remember the password. Or bring over the ones you already have.') : t('Offering to save passwords is turned off in the settings. You can still add them by hand or bring them over.')) + '</p>' + btn('bring', t('Bring them from another browser'), 'pbtn') + btn('add', t('Add by hand')) + '</div>';
    }
    const all = found(), some = all.slice(0, room);
    if (!all.length) return '<div class="empty">' + esc(t('Nothing found for “{q}”.', { q })) + '</div>';
    const more = all.length > room ? '<div class="more"><button class="btn" data-do="more">' + esc(t('Show more')) + '</button></div>' : '';
    if (!only) return rows(some) + more;
    const part = (kind, name, why) => { const l = some.filter((x) => worst(x) === kind); return l.length ? '<h3>' + esc(name) + '<span class="why">' + esc(why) + '</span></h3>' + rows(l) : ''; };
    return part('leaked', t('Leaked passwords'), t('Strangers already know them. Change these first.')) + part('reused', t('Repeated passwords'), t('If one leaks, all of them open.')) + part('weak', t('Weak passwords'), t('They are easy to guess.')) + more;
  }
  const troubles = () => { const c = { leaked: 0, reused: 0, weak: 0 }; S.items.forEach((x) => { if (worst(x)) c[worst(x)]++; }); return [c.leaked && n(c.leaked, 'leaked'), c.reused && n(c.reused, 'repeated'), c.weak && n(c.weak, 'weak')].filter(Boolean).join(', '); };

  // ---------- above the list ----------
  function note() {
    let html = '';
    if (S.state === 'off') html = card(set(icon('i-alert', 18), text(t('Passwords can’t be saved here'), t('Solby keeps passwords only encrypted, and this computer gives it no protected place for the key.'))));
    if (S.state === 'lost') html = card(set(icon('i-alert', 18), text(t('The saved passwords can’t be opened on this computer'), t('They were locked under another Windows account, or the Solby folder came from another computer. The file is kept as it is, and new passwords can be saved. To get the old ones back, save them to a file there and bring it here.'))));
    if (S.aside) html += card(set(icon('i-info', 18), text(t('Older passwords could not be opened here'), t('They were locked under another Windows account, or the Solby folder came from another computer. The file is kept as it is. To get them back, save them to a file there and bring it here.')) + acts(btn('aside', t('Done')))));
    if (brought) {
      const b = brought, sum = [t('Added: {n}', { n: b.added }), b.changed && t('updated: {n}', { n: b.changed }), b.same && t('already here: {n}', { n: b.same }), b.skipped && t('skipped (no site or password): {n}', { n: b.skipped })].filter(Boolean).join(', ');
      html += card(set(icon(b.gone === false ? 'i-alert' : 'i-check', 18), text(sum, b.gone ? t('The file is deleted.') : b.gone === false ? t('The file could not be deleted. Delete it by hand: {file}', { file: b.file }) : b.only ? t('Only in the file: {n}. These are passwords of phone apps or Wi-Fi, or keys of one-time codes, and Solby does not keep them. Anyone can open “{file}”, so put it in a safe place.', { n: b.only, file: b.file }) : t('Anyone who opens “{file}” can read all of them. Solby has no more need for it.', { file: b.file })) +
        (b.gone === undefined ? (b.only ? acts(btn('leave', t('Keep'), 'pbtn'), btn('drop', t('Delete the file'))) : acts(btn('drop', t('Delete the file'), 'pbtn'), btn('leave', t('Keep')))) : btn('leave', t('Done')))));
    }
    return html;
  }

  // ---------- settings and bringing over ----------
  const sw = (key, on, name, sub) => '<button class="set" role="switch" aria-checked="' + on + '" data-do="set" data-id="' + key + '">' + text(name, sub) + '<span class="sw"></span></button>';
  function settings() {
    const bad = troubles(), count = S.items.length;
    return card(sw('savePass', S.save, t('Offer to save passwords'), t('After you sign in on a site.')), sw('fillPass', S.fill, t('Suggest saved ones in fields'), t('Nothing is filled in until you choose an account.'))) +
      (count ? card(set(text(t('Check passwords'), checked || (bad ? t('Worth changing: {what}', { what: bad }) + '.' : t('Finds leaked, repeated and weak ones.')) + ' ' + (S.checked ? t('Last checked {when}.', { when: day(S.checked) }) : '')), acts(bad ? btn('see', t('Show'), 'btn bare') : '', btn('check', t('Check'))))) +
      '<p class="foot">' + esc(t('The passwords stay on this computer. Only the first 5 characters of each one’s fingerprint go to haveibeenpwned.com, the list of known leaks.')) + '</p>' : '') +
      card(set(text(t('Bring from another browser'), t('Chrome, Edge, Opera, Yandex, Firefox or a password manager.')), btn('bring', t('Bring over'))),
        count ? set(text(t('Save to a file'), saved ? t('Saved. Delete the file as soon as you no longer need it.') : t('For another browser. The file is not protected: anyone who opens it can read all your passwords.')), btn('export', t('Save…'))) : '') +
      card(set(text(t('Sites where saving is not offered'), S.never.length ? '' : t('Sites where you answered “Never here” will be listed here.'))) + (S.never.length ? '<div class="chips">' + S.never.map((x) => '<span class="chipx"><span class="cut">' + esc(plain(x)) + '</span><button data-do="never" data-id="' + esc(x) + '" aria-label="' + esc(t('Remove')) + ' ' + esc(plain(x)) + '">' + icon('i-x', 12) + '</button></span>').join('') + '</div>' : '')) +
      (count || S.state === 'lost' ? card(set(text(t('Forget all passwords'), sure ? t('This can’t be undone. Will be erased: {n}.', { n: count ? n(count, 'password') : t('the file that can’t be opened') }) : ''), sure ? acts(btn('wipe', t('Forget everything'), 'pbtn'), btn('calm', t('Cancel'))) : btn('forget', t('Forget…')))) : '') +
      '<p class="foot">' + esc(t('Passwords are kept encrypted on this computer. Solby has no server to send them to.') + (S.hello ? ' ' + t('Before showing or copying one, Windows asks who is there.') : '')) + '</p>';
  }

  // Where each browser hides its export. The names in quotes are the ones that browser itself shows in this language.
  const FROM = [['chrome', 'Chrome'], ['edge', 'Edge'], ['opera', 'Opera'], ['yandex', 'Yandex'], ['firefox', 'Firefox']];
  const at = (name, url) => esc(t('Open this address in {browser}:', { browser: name })) + '<span class="addr"><code>' + url + '</code>' + act('addr', url, said === 'addr' + url ? 'i-check' : 'i-copy', t('Copy the address')) + '</span>';
  const STEPS = {
    chrome: () => [at('Chrome', 'chrome://password-manager/settings'), esc(t('Find “Export passwords” and press “Download file”.'))],
    edge: () => [esc(t('In Edge, press Alt+F and choose “Passwords”.')), esc(t('Press the three dots, then “Export passwords” and “Export”.'))],
    opera: () => [at('Opera', 'opera://password-manager/settings'), esc(t('Find “Export passwords” and press “Download file”.'))],
    yandex: () => [esc(t('In Yandex Browser, open the menu and choose “Passwords, cards, data”.')), esc(t('At the top right of “Passwords”, open the menu and choose “Export passwords”, then “To a text file”.'))],
    firefox: () => [at('Firefox', 'about:logins'), esc(t('Press the three dots at the top right, then “Export Passwords…” and “Continue with export”.'))]
  };
  function bring() {
    return '<p class="intro">' + esc(t('Passwords travel in a file: the other browser saves it, Solby reads it. Nothing is sent anywhere.')) + '</p>' +
      card('<div class="bring"><span class="seg" role="group" aria-label="' + esc(t('Browser')) + '">' + FROM.map(([k, name]) => '<button data-do="from" data-id="' + k + '" aria-pressed="' + (from === k) + '">' + esc(k === 'yandex' ? t('Yandex') : name) + '</button>').join('') + '</span>' +
        '<ol>' + STEPS[from]().concat(esc(t('Come back and choose the file it saved.'))).map((s) => '<li>' + s + '</li>').join('') + '</ol>' + btn('import', t('Choose the file…'), 'pbtn') +
        (brought === false ? '<p class="why" role="alert">' + esc(t('There are no passwords in this file. A CSV file is needed, the one from the steps above.')) + '</p>' : '') + '</div>') +
      '<p class="foot">' + esc(t('A CSV file from a password manager will do too, for example from Bitwarden. Accounts you already have are not doubled.')) + '</p>';
  }

  // ---------- draw ----------
  function draw() {
    if (!S) return;
    const v = view(), bad = v === 'list' && troubles();
    if (only && !bad) only = false;
    $('title').textContent = v === 'list' ? t('Passwords') : v === 'bring' ? t('Bring from another browser') : t('Password settings');
    put('way', v === 'list' ? icon('i-gear', 16) + esc(t('Settings')) : icon('i-back', 16) + esc(t('All passwords')));
    $('way').hidden = S.state === 'off';
    $('tools').hidden = v !== 'list' || !S.items.length;
    put('note', note());
    put('line', bad ? '<button class="set" data-do="only" aria-pressed="' + only + '">' + icon('i-alert', 18) + '<span class="txtcol">' + esc(t('Worth changing: {what}', { what: bad })) + '</span><b>' + esc(only ? t('Show all') : t('Show')) + '</b></button>' : '');
    put('form', v === 'list' && edit === 'new' ? card(form({ id: 'new', user: '' })) : '');
    put('body', S.state === 'off' ? '' : v === 'list' ? list() : v === 'bring' ? bring() : settings());
    const el = $('body').querySelector('.pw');
    if (el && !el.firstChild) spell(el, shown.pass);
    const nt = $('body').querySelector('.nt');
    if (nt && !nt.firstChild) nt.textContent = shown.note;
  }
  function focus(what, id) { const el = [...$('main').querySelectorAll('[data-do=' + what + ']')].find((x) => !id || x.dataset.id === id); if (el) el.focus(); return !!el; }

  // ---------- show, copy ----------
  function hide() {
    clearTimeout(shown.timer);
    shown = { id: '', pass: '', note: '', timer: null };
    document.querySelectorAll('[name=pass]').forEach((x) => mask(x, true));
    draw();
  }
  // In a form the typed password is covered and uncovered in place.
  function mask(x, cover) {
    x.type = cover ? 'password' : 'text';
    const b = x.parentNode.querySelector('[data-do=peek]');
    b.innerHTML = icon(cover ? 'i-eye' : 'i-eyeoff', 16);
    b.title = cover ? t('Show the password') : t('Hide the password');
    b.setAttribute('aria-label', b.title);
    clearTimeout(shown.timer);
    if (!cover) shown.timer = setTimeout(hide, SHOWN);
  }
  async function show(id) {
    if (shown.id === id) return hide();
    const got = await hold('show' + id, () => ask('pwShow', id));
    if (!got || open !== id || edit === id || document.hidden) return undefined;
    clearTimeout(shown.timer);
    shown = { id, pass: got.pass, note: got.note, timer: setTimeout(hide, SHOWN) };
    return draw();
  }
  function tell(key, words) {
    said = key;
    say(words);
    clearTimeout(saidTimer);
    saidTimer = setTimeout(() => { said = ''; draw(); }, 2600);
    draw();
  }
  async function copy(id, what) {
    if (await hold(what + id, () => ask('pwCopy', { id, what }))) tell(what + id, what === 'user' ? t('Name copied') : t('Password copied. Solby will wipe it from the clipboard in a minute'));
  }

  // ---------- change ----------
  function turn(id) { // opens an entry, or closes it when it is open
    if (shown.id) hide();
    edit = '';
    open = open === id ? '' : id;
    draw();
    sight();
  }
  // What has just opened near the lower edge comes into view.
  function sight() { const el = $('body').querySelector('.deep'); if (el) el.scrollIntoView({ block: 'nearest' }); }
  // The note is not in the list: it may hold recovery codes, so Windows asks who is there before it comes.
  async function begin(id) {
    const x0 = id === 'new' ? null : get(id);
    let note = shown.id === id ? shown.note : '';
    if (x0 && x0.noted && !note) { const got = await hold('edit' + id, () => ask('pwShow', id)); if (!got || !get(id)) return; note = got.note; }
    if (shown.id) hide();
    held = note;
    edit = id;
    if (id !== 'new') open = id;
    draw();
    sight();
    const x = $(id === 'new' ? 'f-url' : 'f-user');
    if (x) { x.focus(); x.select(); }
  }
  function cancel() {
    const id = edit;
    edit = '';
    draw();
    if (id === 'new') focus('add'); else focus('edit', id);
  }
  const WHY = { address: ['url', () => t('This is not an address. It looks like this: example.com')], empty: ['pass', () => t('The password is missing.')], twin: ['user', () => t('This site already has an account with this name.')], denied: ['', () => t('Nothing was changed: Windows did not recognise you.')] };
  async function save(f) {
    const d = { url: f.url.value.trim(), user: f.user.value.trim(), note: f.note.value.trim() };
    const id = f.dataset.id;
    if (id !== 'new') d.id = id;
    if (id === 'new' || f.pass.value) d.pass = f.pass.value;
    const r = await hold('save', () => ask('pwSave', d));
    if (r === undefined || edit !== id) return;
    if (r && r.ok) {
      edit = '';
      open = String(r.id);
      if (id === 'new') q = $('q').value = '';
      await load();
      reach(open);
      if (id === 'new' || !focus('edit', id)) focus('open', open);
      say(t('Saved'));
      return;
    }
    const [name, words] = WHY[r && r.why] || ['', () => t('The password could not be saved')];
    ['url', 'user', 'pass'].forEach((k) => $('f-' + k).setAttribute('aria-invalid', k === name));
    $('why').textContent = words();
    if (name) $('f-' + name).focus();
  }
  // Brings an entry into sight, however far down the list it is.
  function reach(id) {
    const i = found().findIndex((x) => x.id === id);
    if (i < 0) return;
    if (i >= room) { room = i + 50; draw(); }
    sight();
    const el = $('body').querySelector('.on');
    if (el) el.scrollIntoView({ block: 'nearest' });
  }
  function remove(id) {
    const i = found().findIndex((x) => x.id === id);
    send('pwRemove', id); // Solby's own message offers to take it back
    S.items = S.items.filter((x) => x.id !== id);
    open = '';
    draw();
    const list = $('body').querySelectorAll('.go');
    if (list.length) list[Math.min(i, list.length - 1)].focus();
  }

  const DO = {
    way: () => go(view() === 'list' ? 'settings' : ''), bring: () => go('bring'), see: () => { only = true; go(''); },
    add: () => begin('new'), edit: begin, cancel, remove, show, open: turn, more: () => { room += 400; draw(); }, only: () => { only = !only; room = 200; draw(); },
    pass: (id) => copy(id, 'pass'), user: (id) => copy(id, 'user'), peek: () => mask($('f-pass'), $('f-pass').type === 'text'),
    site: (id, e) => { const c = e.ctrlKey || e.metaKey; send('go', { url: get(id).origin + '/', tab: true, back: c }); },
    make: async (id) => { const pass = await hold('make' + id, () => ask('pwMake', {})); const x = $('f-pass'); if (pass && x && edit === id) { x.value = pass; mask(x, false); } },
    set: async (key) => { await ask('set', { key, value: !(key === 'savePass' ? S.save : S.fill) }); load(); },
    never: (x) => { send('pwNeverRemove', x); S.never = S.never.filter((y) => y !== x); draw(); if (!focus('never')) focus('forget'); },
    from: (k) => { from = k; brought = brought || null; draw(); },
    addr: async (url) => { try { await navigator.clipboard.writeText(url); tell('addr' + url, t('Address copied')); } catch (e) { /* it can still be selected by hand */ } },
    import: async () => { const r = await hold('import', () => ask('pwImport')); if (!r) return; brought = r.error ? false : r; await load(); if (brought) { go(''); focus(brought.only ? 'leave' : 'drop'); } },
    drop: async () => { brought.gone = (await hold('drop', () => ask('pwImportDone', true))) === true; draw(); focus('leave'); },
    aside: () => { send('pwAside'); S.aside = false; draw(); $('way').focus(); },
    leave: () => { if (brought.gone === undefined) ask('pwImportDone', false); brought = null; draw(); $('way').focus(); },
    check: async () => { checked = t('Checking…'); const r = await hold('check', () => ask('pwCheck')); await load(); checked = !r ? t('No connection. Try again later.') : troubles() ? '' : t('All is well: nothing leaked, repeated or weak.'); draw(); say(checked || t('Worth changing: {what}', { what: troubles() })); },
    export: async () => { const r = await hold('export', () => ask('pwExport')); if (r) { saved = true; draw(); } },
    // The focus and the place under the pointer go to "Cancel", so a double click can't erase anything.
    forget: () => { sure = true; draw(); focus('calm'); }, calm: () => { sure = false; draw(); focus('forget'); },
    wipe: async () => { const r = await hold('wipe', () => ask('pwWipe')); sure = false; if (r) { open = ''; only = false; await load(); go(''); } else draw(); }
  };

  // ---------- views, keys, clicks ----------
  function go(where) { location.hash = where; turned(); }
  let last = '';
  function turned() {
    const v = view();
    const first = !last;
    if (v !== last) { edit = checked = ''; sure = saved = false; if (shown.id) hide(); $('main').scrollTop = 0; }
    last = v;
    draw();
    if (!first && document.activeElement === document.body) $('way').focus(); // the pressed button went away with its view
  }
  // solby://passwords/#new, or #<id of an entry>: a card of the browser can open the page at the right place.
  function route() {
    const h = location.hash.slice(1);
    turned();
    if (view() !== 'list' || !h || S.state === 'off') return;
    history.replaceState(null, '', location.pathname);
    if (h === 'new') begin('new');
    else if (get(h)) { q = $('q').value = ''; only = false; edit = ''; open = h; draw(); reach(h); focus('open', h); }
  }

  $('main').addEventListener('click', (e) => {
    const line = e.target.closest('.acc'); // the whole line opens an entry, not only its words
    const b = e.target.closest('[data-do]') || (line && line.querySelector('.go'));
    if (b && !busy) DO[b.dataset.do](b.dataset.id, e);
  });
  $('main').addEventListener('submit', (e) => { e.preventDefault(); if (!busy) save(e.target); });
  $('main').addEventListener('input', (e) => {
    if (e.target.id === 'q') { q = e.target.value.trim(); room = 200; clearTimeout(wait); wait = setTimeout(() => { draw(); $('main').scrollTop = 0; say(t('Found: {n}', { n: found().length })); }, S.items.length > 300 ? 80 : 0); }
    else if (e.target.getAttribute('aria-invalid') === 'true') { e.target.setAttribute('aria-invalid', false); $('why').textContent = ''; }
  });
  document.addEventListener('keydown', (e) => {
    if (!S || e.isComposing) return;
    const el = e.target, inSearch = el.id === 'q', list = [...$('body').querySelectorAll('.go')], i = list.indexOf(el);
    if (e.key === 'Escape') {
      if (edit) cancel(); else if (sure) DO.calm(); else if (open && !inSearch) { const id = open; turn(id); focus('open', id); } else return;
      e.preventDefault();
    } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && el.name === 'note') el.form.requestSubmit();
    else if (e.key === 'Enter' && inSearch && list[0]) { e.preventDefault(); if (open !== list[0].dataset.id) turn(list[0].dataset.id); focus('open', open); }
    else if (e.key === 'ArrowDown' && (inSearch || i >= 0) && list[i + 1]) { e.preventDefault(); list[i + 1].focus(); }
    else if (e.key === 'ArrowUp' && i >= 0) { e.preventDefault(); (list[i - 1] || $('q')).focus(); }
    // Typing anywhere goes to the search, "/" jumps there. By the key itself, so it works on a Russian keyboard too.
    else if (!$('tools').hidden && !/^(INPUT|TEXTAREA)$/.test(el.tagName) && e.key.length === 1 && e.key !== ' ' && !e.ctrlKey && !e.altKey && !e.metaKey) { if (e.key === '/' || e.code === 'Slash') e.preventDefault(); $('q').focus(); }
  });

  async function load() {
    const d = await ask('pwList');
    if (!d) return;
    d.items.forEach((x) => { x.id = String(x.id); }); // the page keeps ids in data-id, and those are text
    const key = new Map(d.items.map((x) => [x.id, order(x.host.replace(/^www\./, ''))]));
    d.items.sort((a, b) => key.get(a.id).localeCompare(key.get(b.id)) || a.user.localeCompare(b.user));
    S = d;
    if (!get(open)) open = '';
    if (edit !== 'new' && edit !== open) edit = '';
    draw();
  }
  async function follow() {
    const d = await ask('settings');
    if (d) { Kit.follow(d); Kit.nav(''); }
    const has = ((d && d.browsers) || []).map((b) => b.name).join(); // the first of those installed here
    from = from || (FROM.find(([, name]) => has.includes(name)) || FROM[0])[0];
    await load();
  }
  Kit.nav('');
  Kit.onRefresh(follow);
  window.addEventListener('hashchange', () => { if (S) route(); });
  window.addEventListener('pagehide', hide);
  document.addEventListener('visibilitychange', () => { if (document.hidden) hide(); else if (S) load(); });
  follow().then(() => { if (!S) return; route(); if (document.hasFocus() && !$('tools').hidden && document.activeElement === document.body) $('q').focus(); });
})();
