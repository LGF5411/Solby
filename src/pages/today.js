'use strict';
// New tab: a big live clock in the sky, the date and place under it, the horizon,
// then search, your most opened sites and what rested last night.
(function () {
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const pad = (n) => String(n).padStart(2, '0');
  const hm = (ms) => { const d = new Date(ms); return pad(d.getHours()) + ':' + pad(d.getMinutes()); };
  let data = null;

  // ---------- the clock: digits roll when they change ----------
  const clock = $('clock');
  clock.innerHTML = '<span class="cell"></span><span class="cell"></span><span class="colon">:</span><span class="cell"></span><span class="cell"></span>';
  const cells = clock.querySelectorAll('.cell');
  function setDigit(cell, ch, animate) {
    if (cell.dataset.v === ch) return;
    const old = cell.lastElementChild;
    const nu = document.createElement('span');
    nu.textContent = ch;
    if (animate) nu.className = 'in';
    cell.appendChild(nu);
    if (old) { if (animate) { old.className = 'out'; setTimeout(() => old.remove(), 650); } else old.remove(); }
    cell.dataset.v = ch;
  }
  let first = true;
  function tick() {
    const t = hm(Date.now());
    [t[0], t[1], t[3], t[4]].forEach((ch, i) => setDigit(cells[i], ch, !first));
    clock.setAttribute('aria-label', t);
    first = false;
    setTimeout(tick, 60000 - (Date.now() % 60000) + 30);
  }
  tick();

  // ---------- sun or moon over the horizon ----------
  function sky() {
    if (!data) return;
    const { rise, set } = data;
    const PICK = { dawn: rise, day: (rise + set) / 2, dusk: set, night: set + 3 * 3600000 };
    const now = data.pick && PICK[data.pick] != null ? PICK[data.pick] : Date.now();
    const moon = now < rise - 3600000 || now > set + 3600000;
    let x, y;
    if (!moon) {
      const u = Math.max(-0.08, Math.min(1.08, (now - rise) / (set - rise)));
      x = 14 + 72 * u;
      y = 100 - 88 * Math.sin(Math.PI * Math.max(0, Math.min(1, u))); // noon sits above the clock
    } else {
      const from = now > set ? set : set - 86400000;
      const to = now > set ? rise + 86400000 : rise;
      const v = Math.max(0, Math.min(1, (now - from) / (to - from)));
      // The moon keeps to the upper edge of the sky, clear of the clock.
      x = 8 + 84 * v;
      y = 11 + 5 * Math.abs(0.5 - v) * 2;
    }
    ['sun', 'glow'].forEach((id) => { const el = $(id); el.classList.toggle('moon', moon); el.style.left = x.toFixed(2) + '%'; el.style.top = y.toFixed(2) + '%'; });
  }

  // ---------- your sites ----------
  const tint = (host) => { let h = 0; for (const c of host) h = (h * 31 + c.charCodeAt(0)) % 360; return h; };
  function letter(t) {
    const h = tint(t.host);
    return '<span class="letter" style="background:hsl(' + h + ' 62% 92%);color:hsl(' + h + ' 42% 36%)">' + esc((t.title || t.host).trim().charAt(0).toUpperCase()) + '</span>';
  }
  function tiles(list) {
    $('tiles').innerHTML = list.map((t, i) => '<div class="tile" style="animation-delay:' + (0.2 + i * 0.04).toFixed(2) + 's">' +
      '<button class="open" data-url="' + esc(t.url) + '" title="' + esc(t.title + ' · ' + t.host) + '">' +
      '<span class="circ">' + (t.favicon ? '<img alt="" src="' + esc(t.favicon) + '" data-host="' + esc(t.host) + '" data-title="' + esc(t.title) + '">' : letter(t)) + '</span>' +
      '<span class="name">' + esc(t.title) + '</span></button>' +
      '<button class="rm" data-origin="' + esc(t.origin) + '" aria-label="Remove ' + esc(t.title) + '" title="Remove"><svg class="ic" width="13" height="13" aria-hidden="true"><use href="#i-x"></use></svg></button></div>').join('');
    $('empty').hidden = list.length > 0;
  }

  async function load() {
    if (!window.solbyPage) return;
    const d = await window.solbyPage.today();
    if (!d) return;
    data = d;
    window.SolbyTheme.apply(d.phase);
    try { $('date').textContent = new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' }); } catch (e) { $('date').textContent = new Date().toDateString(); }
    $('place').textContent = d.place;
    $('rise').textContent = hm(d.rise);
    $('set').textContent = hm(d.set);
    $('searchtxt').textContent = 'Search ' + (d.engine || 'the web') + ' or type a web address';
    const sig = JSON.stringify(d.tiles);
    if (sig !== $('tiles').dataset.sig) { $('tiles').dataset.sig = sig; tiles(d.tiles); }
    $('rested').hidden = !d.yesterday;
    $('restedtxt').textContent = d.yesterday === 1 ? '1 tab rested last night' : d.yesterday + ' tabs rested last night';
    sky();
  }

  document.addEventListener('click', (e) => {
    const rm = e.target.closest('.rm');
    if (rm) { window.solbyPage.hide(rm.dataset.origin); rm.closest('.tile').remove(); $('empty').hidden = !!document.querySelector('.tile'); return; }
    const open = e.target.closest('.open');
    if (open) { window.solbyPage.go(open.dataset.url, e.ctrlKey || e.metaKey || e.shiftKey); return; }
    if (e.target.closest('#restedbtn')) { window.solbyPage.yesterday(); return; }
    if (e.target.closest('#search')) window.solbyPage.focusOmni('');
  });
  document.addEventListener('auxclick', (e) => { const open = e.target.closest('.open'); if (open && e.button === 1) window.solbyPage.go(open.dataset.url, true); });
  // Typing anywhere on the page goes to the address bar.
  document.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.key.length !== 1 || e.target.closest('input,textarea')) return;
    e.preventDefault();
    window.solbyPage.focusOmni(e.key);
  });
  document.addEventListener('error', (e) => {
    const img = e.target;
    if (img.tagName === 'IMG' && img.closest('.circ')) img.outerHTML = letter({ host: img.dataset.host || '', title: img.dataset.title || '' });
  }, true);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });
  if (window.solbyPage && window.solbyPage.onRefresh) window.solbyPage.onRefresh(load);
  setInterval(sky, 60000);
  load();
})();
