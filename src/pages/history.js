'use strict';
// History: what was opened, by day. Search, open again, remove.
(function () {
  const { $, esc, icon, t, ask, send } = Kit;
  const lang = () => (Kit.lang === 'en' ? 'en-GB' : Kit.lang);
  const pad = (x) => String(x).padStart(2, '0');
  let q = '', items = [], total = 0, seq = 0;

  $('main').innerHTML = '<section><h2 data-t="History"></h2><div class="tools"><input class="txt" id="q" type="search" data-t-ph="Search history" spellcheck="false"><button class="btn bare" id="clear" data-t="Clear…"></button></div><div id="list"></div></section>';
  Kit.words();

  function dayName(ms) {
    const d = new Date(ms), now = new Date();
    const days = Math.round((new Date(now.toDateString()) - new Date(d.toDateString())) / 86400000);
    if (days === 0) return t('Today');
    if (days === 1) return t('Yesterday (day)');
    const s = d.toLocaleDateString(lang(), { weekday: 'long', day: 'numeric', month: 'long', year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric' });
    return s.charAt(0).toUpperCase() + s.slice(1);
  }
  function draw() {
    let day = '', html = '';
    items.forEach((x, i) => {
      const k = new Date(x.l).toDateString();
      if (k !== day) { html += (day ? '</div>' : '') + '<h3>' + esc(dayName(x.l)) + '</h3><div class="card">'; day = k; }
      const d = new Date(x.l);
      html += '<div class="item"><time>' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + '</time>' + Kit.fav(x.f) + '<button class="go" data-i="' + i + '" title="' + esc(x.u) + '"><span class="cut">' + esc(x.t || x.u) + '</span><span class="host cut">' + esc(Kit.host(x.u)) + '</span></button>' +
        '<button class="act" data-rm="' + i + '" title="' + esc(t('Remove')) + '" aria-label="' + esc(t('Remove')) + '">' + icon('i-x', 14) + '</button></div>';
    });
    $('list').innerHTML = items.length ? html + '</div>' + (items.length < total ? '<div style="text-align:center;margin-top:16px"><button class="btn" id="more">' + esc(t('Show older')) + '</button></div>' : '') : '<div class="empty">' + esc(q ? t('Nothing found for “{q}”.', { q }) : t('Pages you open will appear here. Private tabs are never listed.')) + '</div>';
  }
  async function load(more, same) {
    const mine = ++seq;
    const r = await ask('history', { q, from: more ? items.length : 0, size: same ? items.length : 0 });
    if (!r || mine !== seq) return;
    items = more ? items.concat(r.items) : r.items;
    total = r.total;
    const top = $('main').scrollTop;
    draw();
    if (more || same) $('main').scrollTop = top;
  }
  $('main').addEventListener('input', (e) => { if (e.target.id === 'q') { q = e.target.value.trim(); load(); } });
  $('main').addEventListener('click', (e) => {
    const go = e.target.closest('.go'), rm = e.target.closest('[data-rm]');
    if (go) { const c = e.ctrlKey || e.metaKey; send('go', { url: items[+go.dataset.i].u, tab: c || e.shiftKey, back: c }); }
    else if (rm) { const [x] = items.splice(+rm.dataset.rm, 1); total--; send('historyRemove', [x.u]); draw(); const next = $('list').querySelector('[data-rm="' + Math.min(+rm.dataset.rm, items.length - 1) + '"]'); if (next) next.focus(); }
    else if (e.target.closest('#more')) load(true);
    else if (e.target.closest('#clear')) send('open', { page: 'settings', section: 'privacy' });
  });
  $('main').addEventListener('auxclick', (e) => { const go = e.target.closest('.go'); if (go && e.button === 1) send('go', { url: items[+go.dataset.i].u, tab: true, back: true }); });
  async function follow() { const d = await ask('settings'); if (d) { Kit.follow(d); Kit.nav(''); draw(); } }
  Kit.nav('');
  Kit.onRefresh(follow);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) load(false, true); });
  load().then(() => { const el = $('q'); if (el && document.hasFocus()) el.focus(); });
})();
