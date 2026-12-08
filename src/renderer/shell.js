'use strict';
// The sky frame: tab strip, address bar, sky. State comes from the main process; this file only draws and reports clicks.
(function () {
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const icon = (id, size, cls) => '<svg class="ic' + (cls ? ' ' + cls : '') + '" width="' + size + '" height="' + size + '" aria-hidden="true"><use href="#' + id + '"></use></svg>';
  const LOBBY = '<span class="lobby" aria-hidden="true"><svg width="16" height="16"><use href="#f-lobby"></use></svg></span>';
  const q = $('q');
  let ST = null;
  let keyTabs = '';
  let keyPins = '';

  const rect = (el) => { const r = el.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; };
  const active = () => (ST ? ST.tabs.find((t) => t.id === ST.activeId) || null : null);

  function sendLayout() {
    solby.send('layout', {
      sheet: rect($('sheet')),
      anchors: { omni: rect($('omni')), site: rect($('site')), quiet: rect($('quiet')), menu: rect($('menubtn')), acct: rect($('acctbtn')), sky: rect($('skybtn')), dl: rect($('dl')), y: rect($('ybtn')), bar: rect($('bar')) }
    });
  }
  new ResizeObserver(sendLayout).observe($('sheet'));
  new ResizeObserver(sendLayout).observe($('bar'));
  window.addEventListener('resize', sendLayout);

  // ---------- drawing ----------
  function fav(t) {
    if (t.lobby) return LOBBY;
    if (t.loading && !t.pinned) return '<span class="spin" aria-hidden="true"></span>';
    if (t.blocked) return icon('i-alert', 16, 'fav glyph warnc');
    if (t.error) return icon('i-info', 16, 'fav glyph');
    if (t.internal) return icon('i-sun', 16, 'fav glyph');
    if (t.favicon) return '<img class="fav" src="' + esc(t.favicon) + '" alt="">';
    return icon('i-globe', 16, 'fav glyph');
  }

  function display(t) {
    if (!t || !t.url) return '';
    if (/^https:\/\//i.test(t.url)) return t.url.replace(/^https:\/\/(www\.)?/i, '').replace(/\/$/, '');
    return t.url;
  }

  function drawPins() {
    const pins = ST.tabs.filter((t) => t.pinned);
    const key = JSON.stringify(pins.map((t) => [t.id, t.active, t.favicon, t.lobby, t.title, t.audible, t.blocked ? 1 : 0]));
    if (key === keyPins) return;
    keyPins = key;
    $('pins').innerHTML = pins.map((t) => '<button class="hov pin' + (t.active ? ' on' : '') + '" role="tab" aria-selected="' + t.active + '" data-id="' + t.id + '" title="' + esc(t.title) + ' · pinned" aria-label="' + esc(t.title) + ', pinned">' +
      (t.lobby ? LOBBY : fav(t).replace('class="fav"', 'class="fav"')) + (t.audible ? '<span class="dot" aria-hidden="true"></span>' : '') + '</button>').join('');
    document.querySelector('.sep').style.display = pins.length ? '' : 'none';
  }

  function drawTabs() {
    const tabs = ST.tabs.filter((t) => !t.pinned);
    const key = JSON.stringify(tabs.map((t) => [t.id, t.title, t.active, t.favicon, t.loading, t.audible, t.vol, t.fading, t.asleep, t.blocked ? 1 : 0, t.error ? 1 : 0, t.lobby, t.internal]));
    if (key === keyTabs) return;
    keyTabs = key;
    $('tabs').innerHTML = tabs.map((t) => {
      const sound = t.audible || t.vol === 0;
      let tip = t.title;
      if (t.asleep) tip += ' — asleep during the match';
      else if (t.fading) tip += ' — not opened for a while' + (ST.rest ? ', rests in Yesterday at 04:00' : '');
      if (sound) tip += ' — volume ' + t.vol + '%';
      return '<div class="tab' + (t.active ? ' on' : '') + (t.fading ? ' fading' : '') + (t.asleep ? ' asleep' : '') + '" data-id="' + t.id + '" title="' + esc(tip) + '">' +
        '<button class="hov tm" role="tab" aria-selected="' + t.active + '">' + fav(t) + (sound ? '<span class="gap"></span>' : '') + '<span class="ttl">' + esc(t.title) + '</span></button>' +
        (sound ? '<button class="hov vol' + (t.vol === 0 ? ' muted' : t.vol > 100 ? ' boost' : '') + '" data-act="vol" aria-label="Volume for ' + esc(t.host) + ', ' + t.vol + '%" title="Volume ' + t.vol + '%">' + (t.vol === 0 ? icon('i-mute', 14) : '<i></i><i></i><i></i>') + '</button>' : '') +
        '<button class="hov x" data-act="close" aria-label="Close ' + esc(t.title) + '" title="Close tab (Ctrl+W)">' + icon('i-x', 13) + '</button></div>';
    }).join('');
    const on = $('tabs').querySelector('.tab.on');
    if (on) on.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  // Signed out: a person icon and "Sign in". Signed in: the Google photo (or first letter), like Chrome.
  let acctSig = '';
  function drawAccount() {
    const a = ST.account;
    const sig = JSON.stringify(a);
    if (sig === acctSig) return;
    acctSig = sig;
    const b = $('acctbtn');
    const letter = a ? (a.name || a.email || 'G').trim().charAt(0).toUpperCase() : '';
    b.classList.toggle('in', !!a);
    b.title = a ? 'Google account' + (a.email ? ' · ' + a.email : '') : 'Sign in to Google';
    b.setAttribute('aria-label', b.title);
    b.innerHTML = !a ? '<svg class="ic" width="18" height="18" aria-hidden="true"><use href="#i-user"></use></svg><span id="acctlbl" class="hideS">Sign in</span>'
      : a.photo ? '<img class="face" alt="" src="' + a.photo.replace(/"/g, '') + '">' : '<span class="face letter">' + letter.replace(/[<>&"]/g, '') + '</span>';
    const img = b.querySelector('img');
    if (img) img.onerror = () => { img.replaceWith(Object.assign(document.createElement('span'), { className: 'face letter', textContent: letter })); };
  }

  function drawBar() {
    const t = active();
    const th = SolbyTheme.T[ST.sky.phase] || SolbyTheme.T.day;
    $('back').disabled = !(t && t.canBack);
    $('fwd').disabled = !(t && t.canFwd);
    $('reloadicon').setAttribute('href', t && t.loading ? '#i-x' : '#i-reload');
    $('reload').title = t && t.loading ? 'Stop' : 'Reload (Ctrl+R)';
    $('reload').setAttribute('aria-label', t && t.loading ? 'Stop' : 'Reload');

    const site = !t || t.internal ? 'i-search' : t.blocked ? 'i-alert' : t.error ? 'i-info' : t.local ? 'i-file' : t.secure ? 'i-lock' : 'i-lock-open';
    $('siteicon').setAttribute('href', '#' + site);
    $('site').classList.toggle('warn', !!(t && (t.blocked || (!t.secure && !t.internal && !t.local))));
    $('site').title = !t || t.internal ? 'Search or type a web address' : t.blocked ? 'Possible fake' : t.local ? 'File on this computer' : t.secure ? 'Connection is secure' : 'Not secure';
    if (document.activeElement !== q) q.value = display(t);

    const showQ = !!(t && !t.internal && !t.blocked && !t.error);
    $('quiet').hidden = !showQ;
    if (showQ) {
      $('quieticon').setAttribute('href', !ST.quiet.on ? '#i-shield' : t.supported ? '#i-heart' : '#i-shield-ok');
      $('quietn').textContent = ST.quiet.on ? String((t.supported ? 0 : t.ads) + t.trk) : 'Off';
      $('quiet').setAttribute('aria-label', ST.quiet.on ? 'Quiet: ' + t.ads + ' ads and ' + t.trk + ' trackers blocked' : 'Quiet is off');
    }
    const showPin = !!(t && !t.internal && !t.blocked);
    $('pin').hidden = !showPin;
    if (showPin) {
      $('pin').setAttribute('aria-pressed', t.pinned ? 'true' : 'false');
      $('pinicon').setAttribute('href', t.pinned ? '#i-tack-f' : '#i-tack');
      $('pintext').textContent = t.pinned ? 'Pinned' : 'Pin';
      $('pin').title = t.pinned ? 'Unpin tab' : 'Pin tab';
    }

    const dls = ST.downloads || [];
    $('dl').hidden = !dls.length;
    const running = dls.filter((d) => d.state === 'progressing' && d.total > 0);
    const bar = $('dl').querySelector('.bar');
    bar.hidden = !running.length;
    if (running.length) bar.firstChild.style.width = Math.round(100 * running.reduce((a, d) => a + d.got, 0) / running.reduce((a, d) => a + d.total, 0)) + '%';

    $('skyicon').setAttribute('href', '#i-' + (ST.match.on ? 'gamepad' : th.icon));
    $('skyname').textContent = ST.match.on ? 'Match' : th.name;
    drawAccount();
    $('ycount').textContent = String(ST.yesterday.length);
    $('ybtn').setAttribute('aria-label', 'Rested yesterday, ' + ST.yesterday.length);
    const pop = ST.pop ? ST.pop.kind : '';
    [['ybtn', 'y'], ['site', 'site'], ['quiet', 'quiet'], ['dl', 'dl'], ['skybtn', 'sky'], ['acctbtn', 'acct'], ['menubtn', 'menu']].forEach(([id, k]) => $(id).setAttribute('aria-expanded', pop === k ? 'true' : 'false'));
  }

  function drawSky() {
    const th = SolbyTheme.apply(ST.sky.phase);
    document.body.classList.toggle('match', !!ST.match.on);
    document.body.classList.toggle('full', !!ST.fullscreen);
    $('glow').style.transform = 'translateX(' + (ST.sky.sunX - 50).toFixed(1) + 'vw)';
    const dx = ((50 - ST.sky.sunX) * 0.5).toFixed(1);
    $('sheet').style.boxShadow = '0 0 0 1px ' + th.edge + ',' + dx + 'px 26px 64px -24px ' + th.sh + ',0 2px 8px rgba(20,10,40,.06)';
  }

  function render() {
    if (!ST) return;
    drawSky();
    drawPins();
    drawTabs();
    drawBar();
  }

  // Broken favicons fall back to the globe.
  document.addEventListener('error', (e) => {
    const el = e.target;
    if (el && el.tagName === 'IMG' && el.classList.contains('fav')) {
      const span = document.createElement('span');
      span.innerHTML = icon('i-globe', 16, 'fav glyph');
      el.replaceWith(span.firstChild);
    }
  }, true);

  // ---------- input ----------
  $('pins').addEventListener('click', (e) => { const b = e.target.closest('.pin'); if (b) solby.send('tab:select', +b.dataset.id); });
  $('tabs').addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    const tm = e.target.closest('.tm');
    const tab = e.target.closest('.tab');
    if (tm && tab) solby.send('tab:select', +tab.dataset.id);
  });
  $('tabs').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    const tab = e.target.closest('.tab');
    if (!b || !tab) return;
    const id = +tab.dataset.id;
    if (b.dataset.act === 'close') solby.send('tab:close', id);
    else if (b.dataset.act === 'vol') solby.send('pop', { kind: 'vol', anchor: rect(b), data: { id } });
  });
  $('tabs').addEventListener('mousedown', (e) => { if (e.button === 1) e.preventDefault(); });
  $('tabs').addEventListener('auxclick', (e) => {
    if (e.button !== 1) return;
    const tab = e.target.closest('.tab');
    if (tab) { e.preventDefault(); solby.send('tab:close', +tab.dataset.id); }
  });
  $('tabs').addEventListener('wheel', (e) => { if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) $('tabs').scrollLeft += e.deltaY; }, { passive: true });

  $('newtab').addEventListener('click', () => solby.send('tab:new'));
  $('ybtn').addEventListener('click', () => solby.send('pop', { kind: 'y', anchor: rect($('ybtn')) }));
  $('cmin').addEventListener('click', () => solby.send('win', 'min'));
  $('cmax').addEventListener('click', () => solby.send('win', 'max'));
  $('cclose').addEventListener('click', () => solby.send('win', 'close'));
  $('back').addEventListener('click', () => solby.send('nav', 'back'));
  $('fwd').addEventListener('click', () => solby.send('nav', 'fwd'));
  $('reload').addEventListener('click', () => { const t = active(); solby.send('nav', t && t.loading ? 'stop' : 'reload'); });
  $('site').addEventListener('click', () => { const t = active(); if (!t || t.internal) q.focus(); else solby.send('pop', { kind: 'site', anchor: rect($('site')) }); });
  $('quiet').addEventListener('click', () => solby.send('pop', { kind: 'quiet', anchor: rect($('quiet')) }));
  $('pin').addEventListener('click', () => { if (ST) solby.send('tab:pin', ST.activeId); });
  $('dl').addEventListener('click', () => solby.send('pop', { kind: 'dl', anchor: rect($('dl')) }));
  $('skybtn').addEventListener('click', () => solby.send('pop', { kind: 'sky', anchor: rect($('skybtn')) }));
  $('menubtn').addEventListener('click', () => solby.send('pop', { kind: 'menu', anchor: rect($('menubtn')) }));
  $('acctbtn').addEventListener('click', () => solby.send('pop', { kind: 'acct', anchor: rect($('acctbtn')) }));

  q.addEventListener('focus', () => {
    const t = active();
    q.value = t && t.url ? t.url : '';
    q.select();
    solby.send('omni:input', '');
  });
  q.addEventListener('input', () => solby.send('omni:input', q.value));
  q.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); solby.send('omni:hi', 1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); solby.send('omni:hi', -1); }
    else if (e.key === 'Enter') { e.preventDefault(); solby.send('omni:enter', q.value); q.blur(); }
    else if (e.key === 'Escape') { e.preventDefault(); solby.send('pop:close'); q.blur(); }
  });
  q.addEventListener('blur', () => { solby.send('omni:blur'); render(); });

  // From the new tab: focus, or carry on typing what was started there.
  solby.on('focus-omni', (text) => {
    q.focus();
    if (text) { q.value = text; q.setSelectionRange(text.length, text.length); q.dispatchEvent(new Event('input')); } else q.select();
  });
  solby.on('state', (s) => { ST = s; render(); });
  solby.on('relayout', () => { sendLayout(); requestAnimationFrame(sendLayout); });
  sendLayout();
})();
