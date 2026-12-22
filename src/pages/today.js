'use strict';
// New tab: the hour in the sky over the sea, then search, the sites the person uses and nothing else.
(function () {
  const { $, esc, icon, t, n, ask, send } = Kit;
  const pad = (x) => String(x).padStart(2, '0');
  const hm = (ms) => { const d = new Date(ms); return pad(d.getHours()) + ':' + pad(d.getMinutes()); };
  let data = null;

  // ---------- the clock: digits roll when they change ----------
  const clock = $('clock');
  clock.innerHTML = '<span class="cell"></span><span class="cell"></span><span class="colon">:</span><span class="cell"></span><span class="cell"></span>';
  const cells = clock.querySelectorAll('.cell');
  let first = true;
  function digit(cell, ch) {
    if (cell.dataset.v === ch) return;
    const old = cell.lastElementChild;
    const nu = document.createElement('span');
    nu.textContent = ch;
    if (!first && !document.hidden) nu.className = 'in';
    cell.appendChild(nu);
    if (old) { if (nu.className) { old.className = 'out'; setTimeout(() => old.remove(), 650); } else old.remove(); }
    cell.dataset.v = ch;
  }
  let tickTimer = null;
  function tick() {
    clearTimeout(tickTimer);
    if (document.hidden) return; // nobody is looking; visibilitychange starts it again
    const s = hm(Date.now());
    [s[0], s[1], s[3], s[4]].forEach((ch, i) => digit(cells[i], ch));
    clock.setAttribute('aria-label', s);
    first = false;
    try { $('date').textContent = new Date().toLocaleDateString(Kit.lang === 'en' ? 'en-GB' : Kit.lang, { weekday: 'long', day: 'numeric', month: 'long' }); } catch (e) { $('date').textContent = new Date().toDateString(); }
    sky();
    tickTimer = setTimeout(tick, 60000 - (Date.now() % 60000) + 30);
  }

  // ---------- sun or moon, and its path on the water ----------
  let SEA = 78; // the horizon, % from the top
  // The water starts below the sites, so no word ever lies on the horizon.
  function horizon() {
    const h = $('stage').offsetHeight;
    const foot = ['tiles', 'rested', 'offer'].map((id) => $(id)).filter((el) => !el.hidden && el.offsetHeight).reduce((a, el) => Math.max(a, el.offsetTop + el.offsetHeight), 0);
    SEA = Math.max(72, Math.min(94, 100 * (foot + 18) / h));
    $('sea').style.top = SEA + '%';
  }
  function sky() {
    if (!data || data.scene !== 'sky') return;
    horizon();
    const { rise, set } = data;
    const PICK = { dawn: rise + 1500000, day: (rise + set) / 2, dusk: set - 1500000, night: set + 4 * 3600000 };
    const now = data.pick && PICK[data.pick] != null ? PICK[data.pick] : Date.now();
    const moon = now < rise - 1800000 || now > set + 1800000;
    let x, y;
    if (!moon) {
      const u = Math.max(-0.05, Math.min(1.05, (now - rise) / (set - rise)));
      x = 12 + 76 * u;
      y = SEA - (SEA - 4.6) * Math.sin(Math.PI * Math.max(0, Math.min(1, u)));
    } else {
      const from = now > set ? set : set - 86400000;
      const to = now > set ? rise + 86400000 : rise;
      const v = Math.max(0, Math.min(1, (now - from) / (to - from)));
      x = 10 + 80 * v;
      y = 6 + 15 * Math.abs(0.5 - v) * 2;
      // A pale moon behind pale words would eat a letter: over the date and the clock it passes above them.
      const st = $('stage'), words = ['date', 'clock', 'meta'].map((id) => $(id)).filter((el) => el.offsetHeight);
      if (words.length) {
        const half = Math.max(...words.map((el) => el.offsetWidth)) / 2 + 36;
        if (Math.abs(x / 100 - 0.5) * st.offsetWidth < half) y = Math.min(y, 100 * Math.max(16, words[0].offsetTop - 22) / st.offsetHeight);
      }
    }
    ['sun', 'glow'].forEach((id) => { const el = $(id); el.classList.toggle('moon', moon); el.style.left = x.toFixed(2) + '%'; el.style.top = y.toFixed(2) + '%'; });
    const low = 1 - Math.min(1, (SEA - y) / SEA); // the lower the light, the longer and brighter its path
    let s = 17, html = '';
    const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
    for (let i = 0; i < 13; i++) {
      const w = (i * 0.9 + 3) * (0.6 + rnd()) * (moon ? 0.45 : 0.8);
      html += '<i style="top:' + (3 + i * 7.4).toFixed(1) + '%;left:' + (x + (rnd() - 0.5) * (1 + i * 0.5)).toFixed(2) + '%;width:' + w.toFixed(1) + '%;opacity:' + ((moon ? 0.5 : 0.35 + 0.65 * low) * (1 - i / 15)).toFixed(2) + '"></i>';
    }
    $('sea').innerHTML = html;
  }
  function stars() {
    const c = $('stars');
    const w = c.clientWidth, h = c.clientHeight, r = devicePixelRatio || 1;
    // No star behind the words: next to a letter it reads as a dot.
    const words = ['date', 'clock', 'meta'].map((id) => $(id)).filter((el) => el.offsetHeight).map((el) => [el.offsetLeft - 10, el.offsetTop - 2, el.offsetLeft + el.offsetWidth + 10, el.offsetTop + el.offsetHeight + 2]);
    const key = [w, h, r, words.map((b) => Math.round(b[0] / 24) + ':' + b[1])].join('|');
    if (!w || c.dataset.key === key) return;
    c.dataset.key = key;
    c.width = Math.round(w * r); c.height = Math.round(h * r);
    const g = c.getContext('2d');
    g.scale(r, r);
    let s = 4177;
    const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
    for (let i = 0; i < 420; i++) {
      const x = rnd() * 2560, y = rnd() * rnd() * 1100, m = rnd();
      if (x > w || y > h || words.some((b) => x > b[0] && x < b[2] && y > b[1] && y < b[3])) continue;
      g.globalAlpha = (0.2 + 0.75 * m * m) * (1 - 0.6 * y / h);
      g.fillStyle = m > 0.8 ? '#FFF1D6' : '#FFFFFF';
      g.beginPath();
      g.arc(x, y, m > 0.95 ? 1.4 : 0.45 + m * 0.5, 0, 7);
      g.fill();
    }
  }
  window.addEventListener('resize', () => { stars(); sky(); });

  // ---------- sites ----------
  const HUE = [12, 32, 88, 152, 188, 214, 248, 286, 326, 348];
  function letter(name, host) {
    let h = 0;
    for (const c of host) h = (h * 31 + c.charCodeAt(0)) % 9973;
    const hue = HUE[h % HUE.length];
    return '<span class="letter" style="background:linear-gradient(180deg,hsl(' + hue + ' 74% 95%),hsl(' + hue + ' 66% 88%));color:hsl(' + hue + ' 58% 30%)">' + esc((name || host).trim().charAt(0).toUpperCase()) + '</span>';
  }
  function tiles(d) {
    const favs = d.favs.map((f) => ({ url: f.u, title: f.t, host: f.host, favicon: f.f }));
    const have = new Set(favs.map((f) => f.host));
    let list = favs.concat(d.tiles.filter((x) => !have.has(x.host))).slice(0, 10);
    // Suggested sites only fill the first row.
    while (list.length > 5 && list[list.length - 1].starter) list = list.slice(0, -1);
    $('tiles').innerHTML = list.map((x, i) => '<div class="tile" style="animation-delay:' + (i * 0.025).toFixed(3) + 's"><button class="open" data-url="' + esc(x.url) + '" title="' + esc(x.title + '\n' + x.host) + '">' +
      '<span class="circ">' + (x.favicon ? '<img alt="" src="' + esc(x.favicon) + '" data-host="' + esc(x.host) + '" data-title="' + esc(x.title) + '">' : letter(x.title, x.host)) + '</span><span class="name cut">' + esc(x.title) + '</span></button>' +
      (x.origin ? '<button class="rm" data-origin="' + esc(x.origin) + '" aria-label="' + esc(t('Remove')) + ' ' + esc(x.title) + '" title="' + esc(t('Remove')) + '">' + icon('i-x', 12) + '</button>' : '') + '</div>').join('');
  }

  // ---------- customise, right on the page ----------
  function panel() {
    const d = data;
    const had = $('panel').contains(document.activeElement) && document.activeElement.dataset.set ? document.activeElement.dataset.set.split(':') : null;
    const seg = (key, opts) => '<span class="seg">' + opts.map(([v, name]) => '<button data-set="' + key + ':' + v + '" aria-pressed="' + (d[key] === v) + '">' + esc(t(name)) + '</button>').join('') + '</span>';
    const row = (name, right) => '<div class="prow"><span>' + esc(t(name)) + '</span>' + right + '</div>';
    const sw = (key, name, on) => '<button class="prow" style="width:100%" role="switch" aria-checked="' + on + '" data-set="' + key + ':' + !on + '"><span>' + esc(t(name)) + '</span><span class="sw"></span></button>';
    $('panel').innerHTML = row('Clock', seg('clock', [['big', 'Large'], ['small', 'Small'], ['off', 'None']])) + row('Background', seg('scene', [['sky', 'Sky'], ['plain', 'Plain'], ['image', 'Picture']])) +
      (d.scene === 'image' ? row('Your picture', '<button class="btn" style="height:30px;padding:0 11px" id="pic">' + esc(t('Choose…')) + '</button>') : '') +
      sw('showDetails', 'City, sunrise and sunset', d.showDetails) + sw('showSites', 'Sites you use', !!d.showSites) + sw('showFavs', 'Favourites', !!d.showFavs) + '<button class="prow" style="width:100%" id="all"><span>' + esc(t('All settings')) + '</span>' + icon('i-chev', 15) + '</button>';
    if (had) { const el = [...$('panel').querySelectorAll('[data-set]')].find((x) => { const [k, v] = x.dataset.set.split(':'); return k === had[0] && (x.getAttribute('role') === 'switch' || v === had[1]); }); if (el) el.focus(); }
  }
  function openPanel(on) { $('panel').hidden = !on; $('tune').setAttribute('aria-expanded', String(on)); if (on) panel(); }

  async function load() {
    const d = await ask('today');
    if (!d) return;
    data = d;
    Kit.follow(d);
    if (d.private) { $('stage').hidden = true; $('secret').hidden = false; document.title = t('Private tab'); return; }
    const root = document.documentElement;
    root.dataset.scene = d.scene;
    root.dataset.clock = d.clock;
    $('scene').style.backgroundImage = d.scene === 'image' ? 'url("solby://today/own-image?' + d.imageRev + '")' : '';
    clock.hidden = d.clock === 'off';
    $('date').hidden = d.clock === 'off';
    $('meta').hidden = !d.showDetails;
    $('place').textContent = d.place;
    $('rise').textContent = hm(d.rise);
    $('set').textContent = hm(d.set);
    $('searchtxt').textContent = t('Search {engine} or type an address', { engine: d.engine });
    const sig = JSON.stringify([d.tiles, d.favs, d.lang]);
    if (sig !== $('tiles').dataset.sig) { $('tiles').dataset.sig = sig; tiles(d); }
    $('rested').hidden = !d.yesterday;
    $('restedtxt').textContent = n(d.yesterday, 'tab rested');
    $('offer').hidden = !d.offer;
    if (d.offer) $('offertxt').textContent = t('Bring your bookmarks from {name}? There are {n}.', { name: d.offer.name, n: d.offer.count });
    if (!$('panel').hidden) panel();
    tick();
    stars();
    setTimeout(() => document.body.classList.remove('fresh'), 900);
  }

  document.addEventListener('click', async (e) => {
    const hit = (sel) => e.target.closest(sel);
    let el;
    if ((el = hit('.rm'))) { send('hide', el.dataset.origin); el.closest('.tile').remove(); setTimeout(load, 60); return; }
    if ((el = hit('.open'))) { send('go', { url: el.dataset.url, tab: e.ctrlKey || e.metaKey || e.shiftKey, back: e.ctrlKey || e.metaKey }); return; }
    if ((el = hit('[data-set]'))) {
      const [key, v] = el.dataset.set.split(':');
      if (key === 'scene' && v === 'image' && !(await ask('set', { key: 'scene', value: 'image' }) && (await ask('today')).scene === 'image')) await ask('pickImage');
      else if (key !== 'scene' || v !== 'image') await ask('set', { key, value: v === 'true' ? true : v === 'false' ? false : v });
      load();
      return;
    }
    if (hit('#pic')) { await ask('pickImage'); load(); return; }
    if (hit('#all')) { send('open', { page: 'settings', section: 'newtab' }); return; }
    if (hit('#restedbtn')) { send('yesterday'); return; }
    if (hit('#offeryes')) { await ask('import', { id: data.offer.id }); load(); return; }
    if (hit('#offerno')) { send('welcomed'); $('offer').hidden = true; return; }
    if (hit('#search')) { send('focus', ''); return; }
    if (hit('#tune')) { openPanel($('panel').hidden); return; }
    if (!hit('#panel')) openPanel(false);
  });
  document.addEventListener('auxclick', (e) => { const el = e.target.closest('.open'); if (el && e.button === 1) send('go', { url: el.dataset.url, tab: true, back: true }); });
  // Typing anywhere on the page goes to the address bar.
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { openPanel(false); return; }
    if (e.ctrlKey || e.metaKey || e.altKey || e.key.length !== 1 || !$('panel').hidden || (e.key === ' ' && e.target.closest('button'))) return;
    e.preventDefault();
    send('focus', e.key);
  });
  document.addEventListener('error', (e) => { const img = e.target; if (img && img.tagName === 'IMG' && img.closest('.circ')) img.outerHTML = letter(img.dataset.title, img.dataset.host || ''); }, true);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });
  Kit.onRefresh(load);
  load();
})();
