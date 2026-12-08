'use strict';
// New tab: the day as a sun arc, the tabs you opened on it, and what rested last night.
(function () {
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const pad = (n) => String(n).padStart(2, '0');
  const clock = (ms) => { const d = new Date(ms); return pad(d.getHours()) + ':' + pad(d.getMinutes()); };

  async function load() {
    if (!window.solbyPage) return;
    const d = await window.solbyPage.today();
    if (!d) return;
    window.SolbyTheme.apply(d.phase);
    const { rise, set, start, end } = d;
    // A sky picked by hand shows that moment of the day; "Follow the sun" shows the real one.
    const PICK = { dawn: rise, day: (rise + set) / 2, dusk: set, night: set + 3 * 3600000 };
    const now = d.pick && PICK[d.pick] != null ? PICK[d.pick] : d.now;
    const X = (x) => (x < rise ? 40 + 210 * Math.max(0, (x - start) / (rise - start)) : x <= set ? 250 + 500 * (x - rise) / (set - rise) : 750 + 210 * Math.min(1, (x - set) / (end - set)));
    const Y = (x) => (x >= rise && x <= set ? 230 - 120 * Math.sin(Math.PI * (x - rise) / (set - rise)) : 230);
    const pts = (u) => { let p = ''; for (let i = 0; i <= 48; i++) { const v = u * i / 48; p += ' L' + (250 + 500 * v).toFixed(1) + ' ' + (230 - 120 * Math.sin(Math.PI * v)).toFixed(1); } return p; };
    const u = Math.max(0, Math.min(1, (now - rise) / (set - rise)));
    $('full').setAttribute('d', 'M40 230 L250 230' + pts(1) + ' L960 230');
    $('done').setAttribute('d', now < rise ? 'M40 230 L' + X(now).toFixed(1) + ' 230' : now <= set ? 'M40 230 L250 230' + pts(u) : 'M40 230 L250 230' + pts(1) + ' L' + X(now).toFixed(1) + ' 230');
    // Up to an hour around sunrise and sunset the sun sits on the horizon; deeper in the night the moon takes over.
    const moon = now < rise - 3600000 || now > set + 3600000;
    const sx = (X(now) / 10).toFixed(2) + '%', sy = moon ? '22%' : (Y(now) / 3).toFixed(2) + '%';
    ['glow', 'disc', 'refl'].forEach((id) => { $(id).classList.toggle('moon', moon); $(id).style.left = sx; });
    ['glow', 'disc'].forEach((id) => { $(id).style.top = sy; });
    $('disc').title = moon ? 'Moon' : 'Sun';
    $('dots').innerHTML = d.dots.map((t) => '<button class="dot" data-id="' + t.id + '" style="left:' + (X(t.at) / 10).toFixed(2) + '%;top:' + (Y(t.at) / 3).toFixed(2) + '%" title="' + esc(t.title) + ' · opened ' + clock(t.at) + '" aria-label="Open ' + esc(t.title) + '"><span>' +
      (t.favicon ? '<img src="' + esc(t.favicon) + '" alt="">' : '<svg class="ic" width="13" height="13" aria-hidden="true"><use href="#i-globe"></use></svg>') + '</span></button>').join('');

    const h = new Date(d.now).getHours();
    $('greet').textContent = h < 5 ? 'Good night' : h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : h < 22 ? 'Good evening' : 'Good night';
    try { $('date').textContent = new Date(d.now).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' }); } catch (e) { $('date').textContent = new Date(d.now).toDateString(); }
    $('place').textContent = d.place;
    const lm = Math.round((set - rise) / 60000);
    $('light').textContent = Math.floor(lm / 60) + ' h ' + (lm % 60) + ' min of daylight';
    $('rise').textContent = clock(rise);
    $('set').textContent = clock(set);
    $('restline').textContent = d.rest ? 'At 04:00 faded tabs rest in Yesterday. One click brings them back.' : 'Resting is off, so faded tabs stay open.';
    $('quietline').textContent = d.quiet.on ? 'Quiet removed ' + d.quiet.ads + ' ads and ' + d.quiet.trk + ' trackers today, before they loaded.' : 'Quiet is off — turn it on in the menu to block ads and trackers.';

    $('ycount').textContent = String(d.yesterday.length);
    $('yempty').hidden = d.yesterday.length > 0;
    $('ylist').innerHTML = d.yesterday.map((y) => '<div class="yrow">' + (y.favicon ? '<img src="' + esc(y.favicon) + '" alt="">' : '<svg class="ic g" width="18" height="18" aria-hidden="true"><use href="#i-globe"></use></svg>') +
      '<span class="two"><span class="t">' + esc(y.title) + '</span><small>' + esc(y.host) + '</small></span>' +
      '<button data-y="' + esc(y.id) + '" aria-label="Bring back ' + esc(y.title) + '"><svg class="ic" width="15" height="15" aria-hidden="true"><use href="#i-restore"></use></svg>Bring back</button></div>').join('');
  }

  document.addEventListener('click', (e) => {
    const dot = e.target.closest('.dot');
    if (dot) { window.solbyPage.openTab(+dot.dataset.id); return; }
    const y = e.target.closest('[data-y]');
    if (y) { window.solbyPage.restore(y.dataset.y); setTimeout(load, 200); return; }
    if (e.target.closest('#search')) window.solbyPage.focusOmni();
  });
  document.addEventListener('error', (e) => { if (e.target.tagName === 'IMG') e.target.style.visibility = 'hidden'; }, true);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });
  if (window.solbyPage && window.solbyPage.onRefresh) window.solbyPage.onRefresh(load);
  setInterval(load, 30000);
  load();
})();
