'use strict';
// The sky frame: spaces, tabs, address bar, favourites bar. State comes from the main process in small patches;
// this file only draws and reports what the person did.
(function () {
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const icon = (id, size, cls) => '<svg class="ic' + (cls ? ' ' + cls : '') + '" width="' + size + '" height="' + size + '" aria-hidden="true"><use href="#' + id + '"></use></svg>';
  const LOBBY = '<span class="lobby" aria-hidden="true"><svg width="16" height="16"><use href="#f-lobby"></use></svg></span>';
  const SPACES = { home: ['f-solby', 'Home'], work: ['i-work', 'Work'], cinema: ['i-film', 'Cinema'], play: ['i-gamepad', 'Play'] };
  const boot = window.SOLBY || { phase: 'day', look: {}, lang: 'en' };
  const q = $('q');
  let ST = null;
  let L = SolbyI18n.make(boot.lang);
  let t = L.t;
  SolbyTheme.apply(boot.phase, boot.look);

  const rect = (el) => { const r = el.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; };
  const active = () => (ST ? ST.tabs.find((x) => x.id === ST.activeId) || null : null);
  const tip = (el, text) => { if (el.title !== text) { el.title = text; el.setAttribute('aria-label', text); } };

  // Words that never change with the state.
  function words() {
    document.documentElement.lang = ST ? ST.lang : boot.lang;
    document.querySelectorAll('[data-t]').forEach((el) => { el.textContent = t(el.dataset.t); });
    document.querySelectorAll('[data-t-ph]').forEach((el) => { el.placeholder = t(el.dataset.tPh); });
    document.querySelectorAll('[data-t-label]').forEach((el) => el.setAttribute('aria-label', t(el.dataset.tLabel)));
    document.querySelectorAll('[data-t-title]').forEach((el) => tip(el, t(el.dataset.tTitle) + (el.dataset.key ? ' (' + el.dataset.key + ')' : '')));
  }

  // ---------- where things are (the page and the cards are placed by the main process) ----------
  let sentLayout = '';
  function sendLayout() {
    const anchors = {};
    for (const [k, id] of Object.entries({ omni: 'omni', site: 'site', quiet: 'quiet', menu: 'menubtn', acct: 'acctbtn', sky: 'skybtn', dl: 'dl', y: 'ybtn', bar: 'bar', star: 'star', key: 'key', media: 'media', pops: 'pops' })) {
      const r = rect($(id));
      anchors[k] = r.w ? r : null; // a hidden button lends its neighbour's place
    }
    anchors.menu = anchors.menu || anchors.bar;
    for (const k of ['dl', 'sky', 'acct', 'media', 'y']) anchors[k] = anchors[k] || anchors.menu;
    for (const k of ['quiet', 'star', 'pops', 'key']) anchors[k] = anchors[k] || anchors.omni;
    const d = { sheet: rect($('sheet')), anchors };
    const s = JSON.stringify(d);
    if (s === sentLayout) return;
    sentLayout = s;
    solby.send('layout', d);
  }
  const ro = new ResizeObserver(() => sendLayout());
  ['sheet', 'bar', 'omni', 'favbar', 'strip'].forEach((id) => ro.observe($(id)));
  window.addEventListener('resize', sendLayout);

  // ---------- tabs at the top or at the side: the same elements, another place ----------
  let arranged = '';
  function arrange() {
    const side = ST.look.tabs === 'side';
    const key = side ? 'side' : 'top';
    if (key === arranged) return;
    arranged = key;
    document.body.classList.toggle('side', side);
    const [strip, bar, col] = [$('strip'), $('bar'), $('side')];
    const drag = document.querySelector('.drag');
    if (side) { col.append($('spaces'), $('pins'), $('tabs'), $('newtab'), drag, $('ybtn')); bar.append($('caps')); } else strip.append($('spaces'), $('pins'), document.querySelector('.sep'), $('tabs'), $('newtab'), drag, $('ybtn'), $('caps'));
    keyTabs = '';
    requestAnimationFrame(sendLayout);
  }

  // ---------- icons of pages ----------
  const badIcons = new Set();
  function fav(x) {
    if (x.lobby) return LOBBY;
    if (x.loading && !x.pinned) return '<span class="spin" aria-hidden="true"></span>';
    if (x.blocked) return icon('i-alert', 16, 'fav glyph warnc');
    if (x.error) return icon('i-info', 16, 'fav glyph');
    if (x.internal) return icon(x.private ? 'i-mask' : { settings: 'i-gear', history: 'i-history', favourites: 'i-star' }[x.page] || 'i-sun', 16, 'fav glyph');
    if (x.favicon && !badIcons.has(x.favicon)) return '<img class="fav" src="' + esc(x.favicon) + '" alt="" draggable="false">';
    return icon(x.private ? 'i-mask' : 'i-globe', 16, 'fav glyph');
  }
  document.addEventListener('error', (e) => {
    const el = e.target;
    if (!el || el.tagName !== 'IMG' || !el.classList.contains('fav')) return;
    badIcons.add(el.getAttribute('src'));
    const span = document.createElement('span');
    span.innerHTML = icon('i-globe', 16, 'fav glyph');
    el.replaceWith(span.firstChild);
  }, true);

  // ---------- spaces ----------
  let keySpaces = '';
  function drawSpaces() {
    const key = JSON.stringify([ST.space, ST.spaces, ST.lang, ST.look.spaces]);
    if (key === keySpaces) return;
    keySpaces = key;
    $('spaces').hidden = !ST.look.spaces;
    $('spaces').innerHTML = ST.spaces.map((s, i) => {
      const [ic, name] = SPACES[s.id];
      const on = s.id === ST.space;
      return '<button class="space' + (on ? ' on' : '') + '" role="radio" aria-checked="' + on + '" data-id="' + s.id + '" title="' + esc(t(name) + (s.count && !on ? ' · ' + L.n(s.count, 'tab') : '') + ' (Alt+' + (i + 1) + ')') + '">' +
        (ic === 'f-solby' ? '<svg width="16" height="16" aria-hidden="true"><use href="#f-solby"></use></svg>' : icon(ic, 16)) + '<span class="nm hideS">' + esc(t(name)) + '</span></button>';
    }).join('');
  }

  // ---------- pinned and ordinary tabs: elements live as long as their tab ----------
  const els = new Map(); // tab id → element
  let keyTabs = '';
  let lastActive = null;
  let drag = null;
  let first = true;

  function tabHtml(x) {
    if (x.pinned) return (x.lobby ? LOBBY : fav(x)) + (x.audible || x.vol === 0 ? '<span class="dot" aria-hidden="true"></span>' : '');
    const sound = x.audible || x.vol !== 100;
    return '<button class="hov tm" role="tab" aria-selected="' + x.active + '" tabindex="' + (x.active ? 0 : -1) + '">' + fav(x) + (sound ? '<span class="snd' + (x.vol === 0 ? ' muted' : '') + '" data-act="vol" title="' + esc(t('Volume {n}%', { n: x.vol })) + '">' + (x.vol === 0 ? icon('i-mute', 14) : '<i></i><i></i><i></i>') + '</span>' : '') +
      '<span class="ttl">' + esc(x.title) + '</span></button><button class="hov x" data-act="close" tabindex="-1" aria-label="' + esc(t('Close tab')) + ' ' + esc(x.title) + '" title="' + esc(t('Close tab')) + ' (Ctrl+W)">' + icon('i-x', 13) + '</button>';
  }

  function drawTabs() {
    if (drag && drag.on) return;
    const split = ST.split ? ST.split.ids : [];
    const key = JSON.stringify([ST.tabs, split, ST.lang, ST.rest]);
    if (key === keyTabs) return;
    keyTabs = key;
    const live = new Set();
    const place = { pins: null, tabs: null };
    for (const x of ST.tabs) {
      live.add(x.id);
      const box = x.pinned ? 'pins' : 'tabs';
      let el = els.get(x.id);
      if (el && el.dataset.pin !== String(x.pinned)) { el.remove(); el = null; }
      if (!el) {
        el = document.createElement(x.pinned ? 'button' : 'div');
        el.dataset.id = x.id;
        el.dataset.pin = String(x.pinned);
        els.set(x.id, el);
        if (!first && !x.pinned) { el.classList.add('born'); setTimeout(() => el.classList.remove('born'), 260); }
      }
      let hint = x.title;
      if (x.asleep) hint += '\n' + t('Asleep, wakes when you open it');
      else if (x.fading) hint += '\n' + (ST.rest ? t('Not opened for a while, rests at 04:00') : t('Not opened for a while'));
      if (x.pinned) { el.setAttribute('role', 'tab'); el.setAttribute('aria-selected', String(x.active)); el.setAttribute('aria-label', x.title); }
      if (el.title !== hint) el.title = hint;
      el.className = (x.pinned ? 'hov pin' : 'tab') + (x.active ? ' on' : '') + (x.fading ? ' fading' : '') + (x.asleep ? ' asleep' : '') + (split.includes(x.id) && !x.active ? ' side2' : '') + (el.classList.contains('born') ? ' born' : '');
      const html = tabHtml(x);
      if (el._html !== html) {
        // Rebuilding under the finger would lose the click: wait until the button is released.
        if (pressed && el.contains(pressed)) keyTabs = '';
        else { const had = el.contains(document.activeElement) && document.activeElement.className; el._html = html; el.innerHTML = html; if (had && !x.pinned) { const f = el.querySelector(/\bx\b/.test(had) ? '.x' : '.tm'); if (f) f.focus({ preventScroll: true }); } }
      }
      const parent = $(box);
      const next = place[box] ? place[box].nextSibling : parent.firstChild;
      if (el.parentNode !== parent || next !== el) parent.insertBefore(el, next);
      place[box] = el;
    }
    els.forEach((el, id) => { if (!live.has(id)) { el.remove(); els.delete(id); } });
    document.querySelector('.sep').style.display = ST.tabs.some((x) => x.pinned) ? '' : 'none';
    first = false;
    fit();
    if (ST.activeId !== lastActive) {
      lastActive = ST.activeId;
      const on = els.get(ST.activeId);
      if (on) on.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  }
  // Many tabs: below a readable width only the icon stays.
  function fit() {
    const side = document.body.classList.contains('side');
    const list = [...$('tabs').children];
    const w = list.length ? list[0].offsetWidth : 200;
    list.forEach((el) => el.classList.toggle('tiny', !side && w < 72));
  }
  new ResizeObserver(fit).observe($('tabs'));
  let pressed = null;
  document.addEventListener('pointerdown', (e) => { pressed = e.target; }, true);
  const release = () => { pressed = null; if (keyTabs === '' && ST) setTimeout(drawTabs, 0); };
  document.addEventListener('pointerup', release, true);
  document.addEventListener('pointercancel', release, true);

  // ---------- account button ----------
  let keyAcct = '';
  function drawAccount() {
    const a = ST.account;
    const key = JSON.stringify([a, ST.lang, ST.look.account]);
    if (key === keyAcct) return;
    keyAcct = key;
    const b = $('acctbtn');
    b.hidden = !ST.look.account;
    const letter = a ? (a.name || a.email || 'G').trim().charAt(0).toUpperCase() : '';
    b.classList.toggle('in', !!a);
    tip(b, a ? 'Google' + (a.email ? ' · ' + a.email : '') : t('Sign in to Google'));
    b.innerHTML = !a ? icon('i-user', 18) + '<span class="hideS">' + esc(t('Sign in')) + '</span>'
      : a.photo ? '<img class="face" alt="" src="' + esc(a.photo) + '">' : '<span class="face letter">' + esc(letter) + '</span>';
    const img = b.querySelector('img');
    if (img) img.onerror = () => { img.replaceWith(Object.assign(document.createElement('span'), { className: 'face letter', textContent: letter })); };
  }

  // ---------- address bar ----------
  let typing = false; // the person is changing the text; until they finish, the page may not touch it
  let shownFor = '';
  const plain = (x) => (!x || !x.url ? '' : /^https:\/\//i.test(x.url) ? x.url.replace(/^https:\/\/(www\.)?/i, '').replace(/\/$/, '') : x.url);

  function pretty(x) {
    if (!x || !x.url) return '';
    const m = /^(https?:\/\/)(?:www\.)?([^/?#]+)(.*)$/i.exec(x.url);
    if (!m) return '<span>' + esc(x.url) + '</span>';
    let rest = m[3] === '/' ? '' : m[3];
    try { rest = decodeURI(rest); } catch (e) { /* leave it encoded */ }
    // The part that says whose site it is stands out and never leaves the bar: a long name is cut on its left.
    const port = (/:\d+$/.exec(m[2]) || [''])[0];
    const host = m[2].slice(0, m[2].length - port.length);
    const own = x.site && host.endsWith(x.site) ? x.site : host;
    return (m[1].toLowerCase() === 'http://' ? '<span class="fix">http://</span>' : '') + '<span class="sub"><i>' + esc(host.slice(0, host.length - own.length)) + '</i></span><b>' + esc(own + port) + '</b><span class="rest">' + esc(rest.replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069\u0000-\u001f]/g, '')) + '</span>';
  }

  function drawAddress(x) {
    const key = (x ? x.id : '') + '|' + (x ? x.url : '');
    if (key !== shownFor) { if (!typing || shownFor.split('|')[0] !== key.split('|')[0]) { typing = false; shownFor = key; } }
    const editing = document.hasFocus() && document.activeElement === q;
    if (!typing && !editing) q.value = plain(x);
    const html = pretty(x);
    const show = $('show');
    if (show._html !== html) { show._html = html; show.innerHTML = html; }
    const masked = !!html && !typing;
    show.hidden = !masked;
    q.classList.toggle('masked', masked);
  }

  function drawBar() {
    const x = active();
    const th = SolbyTheme.T[ST.sky.phase] || SolbyTheme.T.day;
    $('back').disabled = !(x && (x.canBack));
    $('fwd').disabled = !(x && x.canFwd);
    const busy = !!(x && x.loading);
    $('reloadicon').setAttribute('href', busy ? '#i-x' : '#i-reload');
    tip($('reload'), busy ? t('Stop') : t('Reload') + ' (Ctrl+R)');

    const start = !x || (x.internal && !x.private) || x.coming;
    const ic = !x || x.coming ? 'i-search' : x.private && x.internal ? 'i-mask' : x.internal ? 'i-search' : x.blocked || x.odd ? 'i-alert' : x.error ? 'i-info' : x.local ? 'i-file' : x.secure ? (x.private ? 'i-mask' : 'i-lock') : 'i-lock-open';
    $('siteicon').setAttribute('href', '#' + ic);
    const bad = !!(x && !x.coming && (x.blocked || x.odd || (!x.secure && !x.internal && !x.local && !x.error && x.url)));
    $('site').classList.toggle('warn', bad);
    $('sitetext').textContent = !x || x.coming ? '' : x.private && x.internal ? t('Private') : bad && !x.blocked && !x.odd ? t('Not secure') : '';
    tip($('site'), start ? t('Search or type a web address') : x.blocked || x.odd ? t('Possible fake') : x.local ? t('File on this computer') : x.secure ? t('Connection is secure') : t('Not secure'));
    drawAddress(x);

    const web = !!(x && !x.internal && !x.blocked && !x.error && /^https?:/i.test(x.url));
    $('quiet').hidden = !web || x.film; // Quiet does not reach the engine of Edge
    if (web) {
      const n = (x.supported ? 0 : x.ads) + x.trk;
      $('quieticon').setAttribute('href', !ST.quiet.on ? '#i-shield' : x.supported ? '#i-heart' : '#i-shield-ok');
      $('quietn').textContent = !ST.quiet.on ? t('Off') : n ? String(n) : '';
      tip($('quiet'), ST.quiet.on ? t('Quiet: {ads} ads and {trk} trackers blocked', { ads: x.supported ? 0 : x.ads, trk: x.trk }) : t('Quiet is off'));
    }
    const canStar = !!(x && !x.internal && !x.blocked && x.url);
    $('star').hidden = !canStar;
    $('star').classList.toggle('on', !!(x && x.fav));
    $('staricon').setAttribute('href', x && x.fav ? '#i-star-f' : '#i-star');
    tip($('star'), (x && x.fav ? t('Edit favourite') : t('Add to favourites')) + ' (Ctrl+D)');
    $('key').hidden = !ST.key;
    if (ST.key) { $('key').classList.toggle('ask', ST.key.ask); tip($('key'), ST.key.ask ? t('Save the password') : t('Passwords for this site')); }
    $('zoomchip').hidden = !(x && x.zoom !== 100 && !x.internal);
    if (x) $('zoomchip').textContent = x.zoom + '%';
    $('pops').hidden = !(x && x.stopped);
    if (x && x.stopped) { $('popsn').textContent = String(x.stopped); tip($('pops'), t('This page tried to open windows by itself')); }

    const dls = ST.downloads || [];
    const running = dls.filter((d) => d.state === 'progressing' || d.state === 'paused');
    const recent = dls.some((d) => Date.now() - d.at < 86400000);
    $('dl').hidden = !running.length && !recent && !dls.some((d) => d.state === 'asking' || d.state === 'interrupted');
    const bar = $('dl').querySelector('.bar');
    const sized = running.filter((d) => d.total > 0);
    bar.hidden = !sized.length;
    if (sized.length) bar.firstChild.style.width = Math.round(100 * sized.reduce((a, d) => a + d.got, 0) / sized.reduce((a, d) => a + d.total, 0)) + '%';
    $('media').hidden = !ST.tabs.some((y) => y.media);

    $('skybtn').hidden = !ST.look.sky && !ST.match.on;
    $('skyicon').setAttribute('href', '#i-' + (ST.match.on ? 'gamepad' : th.icon));
    $('skyname').textContent = ST.match.on ? t('Match') : t(th.name);
    $('updot').hidden = ST.update.phase !== 'ready' && ST.update.phase !== 'stuck';
    $('ybtn').hidden = !ST.look.yesterday || !ST.yesterday.length;
    $('ycount').textContent = String(ST.yesterday.length);
    for (const [id, k] of [['ybtn', 'y'], ['site', 'site'], ['quiet', 'quiet'], ['dl', 'dl'], ['skybtn', 'sky'], ['acctbtn', 'acct'], ['menubtn', 'menu'], ['star', 'star'], ['key', 'keys'], ['media', 'media'], ['pops', 'popups']]) $(id).setAttribute('aria-expanded', ST.pop === k ? 'true' : 'false');
    q.setAttribute('aria-expanded', ST.pop === 'suggest' ? 'true' : 'false');
    $('cmaxicon').setAttribute('href', ST.maximized ? '#i-restoredown' : '#i-max');
    tip($('cmax'), ST.maximized ? t('Restore') : t('Maximise'));
  }

  // ---------- favourites bar ----------
  let keyFavs = '';
  function drawFavs() {
    const list = ST.favbar;
    const key = JSON.stringify([list, ST.lang]);
    if (key === keyFavs) return;
    keyFavs = key;
    const box = $('favbar');
    box.hidden = !list || !list.length;
    if (box.hidden) { box.innerHTML = ''; return; }
    box.innerHTML = list.map((f) => '<button class="hov fv" draggable="true" data-fav="' + f.id + '"' + (f.folder ? ' data-folder="1"' : '') + ' title="' + esc(f.t + (f.u ? '\n' + f.u : '')) + '">' +
      (f.folder ? icon('i-folder', 15, 'fav glyph') : f.f && !badIcons.has(f.f) ? '<img class="fav" src="' + esc(f.f) + '" alt="" draggable="false">' : icon('i-globe', 15, 'fav glyph')) + '<span class="cut">' + esc(f.t) + '</span></button>').join('') +
      '<button id="favmore" class="hov ib" style="height:26px;width:28px" title="' + esc(t('More favourites')) + '" aria-label="' + esc(t('More favourites')) + '" hidden>' + icon('i-chevd', 15) + '</button>';
    fitFavs();
  }
  let favCut = 0;
  function fitFavs() {
    const box = $('favbar');
    const more = $('favmore');
    if (!more) return;
    const list = [...box.querySelectorAll('.fv')];
    list.forEach((el) => { el.style.display = ''; });
    more.hidden = false;
    const room = box.clientWidth - 24 - 34;
    let x = 0;
    favCut = list.length;
    for (let i = 0; i < list.length; i++) { x += list[i].offsetWidth + 1; if (x > room) { favCut = i; break; } }
    if (favCut === list.length) more.hidden = true;
    else list.slice(favCut).forEach((el) => { el.style.display = 'none'; });
  }
  new ResizeObserver(fitFavs).observe($('favbar'));

  // ---------- sky ----------
  let keySky = '';
  function drawSky() {
    const x = active();
    const priv = !!(x && x.private);
    const key = JSON.stringify([ST.sky.phase, ST.sky.sunX, ST.look, ST.match.on, ST.fullscreen, priv, ST.platform]);
    if (key === keySky) return;
    keySky = key;
    SolbyTheme.apply(priv ? 'night' : ST.sky.phase, ST.look);
    document.body.classList.toggle('match', !!ST.match.on);
    document.body.classList.toggle('full', !!ST.fullscreen);
    document.body.classList.toggle('private', priv);
    document.body.classList.toggle('win', ST.platform === 'win32');
    $('glow').style.transform = 'translateX(' + (ST.sky.sunX - 50).toFixed(1) + 'vw)';
  }
  // Stars that don't repeat: the same sky on every start, never a grid.
  function stars() {
    const c = $('stars');
    const w = innerWidth, h = 120, r = devicePixelRatio || 1;
    c.width = w * r; c.height = h * r;
    const g = c.getContext('2d');
    g.scale(r, r);
    let s = 20261;
    const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
    for (let i = 0; i < 260; i++) {
      const x = rnd() * 3840, y = rnd() * h, m = rnd();
      if (x > w) continue;
      g.globalAlpha = 0.25 + 0.65 * m * m;
      g.fillStyle = m > 0.8 ? '#FFF1D6' : '#FFFFFF';
      g.beginPath();
      g.arc(x, y, m > 0.94 ? 1.1 : 0.4 + m * 0.4, 0, 7);
      g.fill();
    }
  }
  stars();
  window.addEventListener('resize', () => { if ($('stars').width !== innerWidth * (devicePixelRatio || 1)) stars(); });

  // ---------- two pages side by side: the grip between them ----------
  function drawSplit() {
    const sheet = $('sheet');
    sheet.classList.toggle('split', !!ST.split);
    let grip = $('grip');
    if (!ST.split) { if (grip) grip.remove(); return; }
    if (!grip) {
      grip = document.createElement('div');
      grip.id = 'grip';
      grip.setAttribute('role', 'separator');
      sheet.appendChild(grip);
      grip.addEventListener('pointerdown', (e) => { grip.setPointerCapture(e.pointerId); grip._on = true; });
      grip.addEventListener('pointermove', (e) => { if (grip._on) { const r = sheet.getBoundingClientRect(); solby.send('split', (e.clientX - r.left - 5) / (r.width - 10)); } });
      grip.addEventListener('pointerup', () => { grip._on = false; });
      grip.addEventListener('dblclick', () => solby.send('split', 0.5));
    }
    const r = sheet.getBoundingClientRect();
    grip.style.left = Math.round((r.width - 10) * ST.split.at) + 5 + 'px';
  }

  function render() {
    if (!ST || !ST.tabs) return;
    arrange();
    drawSky();
    drawSpaces();
    drawTabs();
    drawBar();
    drawAccount();
    drawFavs();
    drawSplit();
    const l = ST.layer;
    const item = l && l.kind === 'suggest' && l.data.moved ? l.data.items[l.data.hi] : null;
    const say = item ? [item.title, item.sub, item.tag].filter(Boolean).join(', ') : '';
    if ($('say').textContent !== say) $('say').textContent = say; // read aloud by screen readers
    document.body.classList.toggle('away', !ST.focused); // nobody is looking: nothing moves
    sendLayout();
  }

  // ---------- tabs: choose, close, move ----------
  const idOf = (el) => +el.dataset.id;
  $('spaces').addEventListener('click', (e) => { const b = e.target.closest('.space'); if (b) solby.send('space', b.dataset.id); });

  function onTabs(box) {
    const pins = box.id === 'pins';
    const itemOf = (e) => e.target.closest(pins ? '.pin' : '.tab');
    box.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || e.target.closest('[data-act]')) return;
      const el = itemOf(e);
      if (!el) return;
      solby.send('tab:select', idOf(el));
      const list = [...box.children];
      const r = el.getBoundingClientRect();
      drag = { el, id: idOf(el), box, list, i: list.indexOf(el), to: list.indexOf(el), x: e.clientX, y: e.clientY, pid: e.pointerId, w: r.width + 2, h: r.height + 2, on: false };
    });
    box.addEventListener('pointermove', (e) => {
      if (!drag || drag.box !== box || e.pointerId !== drag.pid) return;
      const side = document.body.classList.contains('side') && !pins;
      const d = side ? e.clientY - drag.y : e.clientX - drag.x;
      if (!drag.on) { if (Math.abs(d) < 6 || drag.list.length < 2) return; drag.on = true; box.setPointerCapture(drag.pid); drag.el.classList.add('drag'); }
      const size = side ? drag.h : drag.w;
      const ax = side ? 'Y' : 'X';
      const min = -drag.i * size, max = (drag.list.length - 1 - drag.i) * size;
      drag.el.style.transform = 'translate' + ax + '(' + Math.max(min, Math.min(max, d)) + 'px)';
      drag.to = Math.max(0, Math.min(drag.list.length - 1, drag.i + Math.round(d / size)));
      drag.list.forEach((el, i) => { if (el !== drag.el) el.style.transform = i > drag.i && i <= drag.to ? 'translate' + ax + '(' + -size + 'px)' : i < drag.i && i >= drag.to ? 'translate' + ax + '(' + size + 'px)' : ''; });
    });
    const end = (e) => {
      const g = drag;
      if (!g || g.box !== box) return;
      drag = null;
      if (!g.on) return;
      g.list.forEach((el) => { el.style.transition = 'none'; el.style.transform = ''; el.classList.remove('drag'); });
      requestAnimationFrame(() => g.list.forEach((el) => { el.style.transition = ''; }));
      keyTabs = '';
      if (e.type === 'pointerup' && g.to !== g.i) {
        const at = g.list.filter((el) => el !== g.el)[g.to] || null;
        box.insertBefore(g.el, at);
        solby.send('tab:move', { id: g.id, to: g.to });
      } else drawTabs();
    };
    box.addEventListener('pointerup', end);
    box.addEventListener('pointercancel', end);
    box.addEventListener('click', (e) => {
      const el = itemOf(e);
      if (!el) return;
      const act = e.target.closest('[data-act]');
      if (act && act.dataset.act === 'close') solby.send('tab:close', idOf(el));
      else if (act) solby.send('pop', { kind: 'vol', anchor: rect(act), data: { id: idOf(el) } });
      else if (e.detail === 0) solby.send('tab:select', idOf(el)); // keyboard and screen readers
    });
    box.addEventListener('mousedown', (e) => { if (e.button === 1) e.preventDefault(); });
    box.addEventListener('auxclick', (e) => { if (e.button !== 1) return; const el = itemOf(e); if (el) { e.preventDefault(); solby.send('tab:close', idOf(el)); } });
    box.addEventListener('contextmenu', (e) => { const el = itemOf(e); if (el) { e.preventDefault(); solby.send('tab:menu', { id: idOf(el), at: { x: e.clientX, y: e.clientY, w: 1, h: 1 } }); } });
    box.addEventListener('keydown', (e) => {
      const el = itemOf(e);
      const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
      if (!el || !step) return;
      e.preventDefault();
      const to = step > 0 ? el.nextElementSibling : el.previousElementSibling;
      const f = to && (pins ? to : to.querySelector('.tm'));
      if (f) f.focus();
    });
  }
  onTabs($('pins'));
  onTabs($('tabs'));
  $('tabs').addEventListener('wheel', (e) => { if (!document.body.classList.contains('side') && Math.abs(e.deltaY) > Math.abs(e.deltaX)) $('tabs').scrollLeft += e.deltaY; }, { passive: true });

  // ---------- buttons ----------
  // back: after the card closes the keyboard returns here, not to the page.
  let byKeys = false;
  window.addEventListener('keydown', () => { byKeys = true; }, true);
  window.addEventListener('pointerdown', () => { byKeys = false; }, true);
  const card = (kind, anchor, data) => solby.send('pop', { kind, anchor, data, back: typing || byKeys });
  const pop = (id, kind, data) => $(id).addEventListener('click', () => card(kind, rect($(id)), data));
  $('newtab').addEventListener('click', () => solby.send('tab:new'));
  $('newtab').addEventListener('auxclick', (e) => { if (e.button === 1) solby.send('tab:new'); });
  $('newtab').addEventListener('contextmenu', (e) => { e.preventDefault(); solby.send('private'); });
  $('cmin').addEventListener('click', () => solby.send('win', 'min'));
  $('cmax').addEventListener('click', () => solby.send('win', 'max'));
  $('cclose').addEventListener('click', () => solby.send('win', 'close'));
  $('back').addEventListener('click', () => solby.send('nav', 'back'));
  $('fwd').addEventListener('click', () => solby.send('nav', 'fwd'));
  $('reload').addEventListener('click', (e) => { const x = active(); solby.send('nav', x && x.loading ? 'stop' : e.shiftKey ? 'hard' : 'reload'); });
  $('site').addEventListener('click', () => { const x = active(); if (!x || x.internal) q.focus(); else card('site', rect($('site'))); });
  $('star').addEventListener('click', () => solby.send('star'));
  $('key').addEventListener('click', () => solby.send('pw', { act: 'keys' }));
  $('zoomchip').addEventListener('click', () => solby.send('zoom', 0));
  pop('ybtn', 'y'); pop('quiet', 'quiet'); pop('dl', 'dl'); pop('skybtn', 'sky'); pop('menubtn', 'menu'); pop('acctbtn', 'acct'); pop('pops', 'popups');
  pop('media', 'media');

  $('favbar').addEventListener('click', (e) => {
    const more = e.target.closest('#favmore');
    if (more) { solby.send('fav', { act: 'more', from: favCut, anchor: rect(more) }); return; }
    const b = e.target.closest('.fv');
    if (!b) return;
    if (b.dataset.folder) solby.send('fav', { act: 'folder', id: +b.dataset.fav, anchor: rect(b) });
    else solby.send('fav', { act: 'open', id: +b.dataset.fav, how: e.ctrlKey || e.metaKey ? 'tab' : '' });
  });
  $('favbar').addEventListener('auxclick', (e) => { const b = e.target.closest('.fv'); if (b && e.button === 1 && !b.dataset.folder) solby.send('fav', { act: 'open', id: +b.dataset.fav, how: 'tab' }); });
  $('favbar').addEventListener('contextmenu', (e) => { const b = e.target.closest('.fv'); if (b) { e.preventDefault(); const f = ST.favbar.find((x) => x.id === +b.dataset.fav); solby.send('pop', { kind: 'star', anchor: rect(b), data: { id: f.id, title: f.t, folder: 0, plain: true, folders: [] } }); } });
  let dragFav = 0;
  $('favbar').addEventListener('dragstart', (e) => { const b = e.target.closest('.fv'); if (!b) return; dragFav = +b.dataset.fav; e.dataTransfer.effectAllowed = 'move'; });
  $('favbar').addEventListener('dragover', (e) => { if (!dragFav) return; e.preventDefault(); const b = e.target.closest('.fv'); $('favbar').querySelectorAll('.drop').forEach((x) => x.classList.remove('drop')); if (b && +b.dataset.fav !== dragFav) b.classList.add('drop'); });
  $('favbar').addEventListener('drop', (e) => { e.preventDefault(); const b = e.target.closest('.fv'); if (dragFav && (!b || +b.dataset.fav !== dragFav)) solby.send('fav', b && b.dataset.folder ? { act: 'move', id: dragFav, p: +b.dataset.fav } : { act: 'move', id: dragFav, p: 0, before: b ? +b.dataset.fav : 0 }); });
  $('favbar').addEventListener('dragend', () => { dragFav = 0; $('favbar').querySelectorAll('.drop').forEach((x) => x.classList.remove('drop')); });

  // ---------- typing an address ----------
  let clickIn = false;
  $('omni').addEventListener('mousedown', (e) => { if (e.target === q || e.target === $('omni') || e.target === $('field')) clickIn = document.activeElement !== q || !document.hasFocus(); });
  q.addEventListener('focus', () => {
    render();
    if (typing) { solby.send('omni:input', q.value); return; } // back from another window: the text stays
    const x = active();
    q.value = x && x.url ? x.url : '';
    q.select();
    if (clickIn) solby.send('omni:input', ''); // a click shows the open tabs; a new tab just waits for typing
  });
  q.addEventListener('mouseup', (e) => { if (clickIn) { clickIn = false; if (q.selectionStart === q.selectionEnd) { e.preventDefault(); q.select(); } } }); // the first click selects all, the next one places the caret
  q.addEventListener('input', () => { typing = true; solby.send('omni:input', q.value); });
  q.addEventListener('keydown', (e) => {
    if (e.isComposing) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); solby.send('omni:move', 1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); solby.send('omni:move', -1); }
    else if (e.key === 'Enter') { e.preventDefault(); const text = q.value; typing = false; solby.send('omni:enter', { text, how: e.altKey ? 'tab' : e.ctrlKey ? 'com' : '' }); q.blur(); }
    else if (e.key === 'Escape') {
      e.preventDefault();
      const x = active();
      const url = x && x.url ? x.url : '';
      if (typing && q.value !== url) { typing = false; q.value = url; q.select(); solby.send('omni:input', ''); } else { typing = false; clickIn = false; q.blur(); solby.send('omni:leave'); }
    }
  });
  q.addEventListener('blur', () => { if (!q.value.trim()) typing = false; solby.send('omni:blur'); render(); });
  q.addEventListener('dragover', (e) => e.preventDefault());
  q.addEventListener('drop', (e) => { const s = (e.dataTransfer.getData('text/uri-list') || e.dataTransfer.getData('text')).trim(); if (s) { e.preventDefault(); typing = false; solby.send('omni:enter', { text: s, how: '' }); } });

  // A letter pressed before the bar got the focus (right after Ctrl+T) belongs there.
  window.addEventListener('keydown', (e) => { if (document.activeElement === document.body && e.key.length === 1 && e.key !== ' ' && !e.ctrlKey && !e.altKey && !e.metaKey) { typing = true; q.focus(); q.setSelectionRange(q.value.length, q.value.length); } });

  // From the new tab: focus, or carry on typing what was started there.
  solby.on('focus-omni', ({ text, fresh }) => {
    if (fresh && typing && document.activeElement === q) return; // already writing in the new tab
    if (text && typing && document.activeElement === q) { q.setRangeText(text, q.selectionStart, q.selectionEnd, 'end'); q.dispatchEvent(new Event('input')); return; }
    if (!text) typing = false;
    if (text) { typing = true; q.focus(); q.value = text; q.setSelectionRange(text.length, text.length); q.dispatchEvent(new Event('input')); } else if (document.activeElement === q) { const x = active(); q.value = x && x.url ? x.url : ''; q.select(); } else { clickIn = false; q.focus(); }
  });
  solby.on('state', (p) => {
    const lang = ST && ST.lang;
    if (!ST && !p.full) return; // a change that came before the whole picture
    ST = Object.assign(ST || {}, p);
    if (ST.lang !== lang) { L = SolbyI18n.make(ST.lang); t = L.t; words(); }
    render();
  });
  // The person clicked into the page: whatever was half typed in the bar is over, the bar shows the page again.
  solby.on('page-focus', () => { typing = false; if (document.activeElement === q) q.blur(); render(); });
  solby.on('relayout', () => { sentLayout = ''; sendLayout(); requestAnimationFrame(sendLayout); });
  words();
})();
