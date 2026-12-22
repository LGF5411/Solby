'use strict';
// Favourites: links and folders. Drag to arrange, search, edit in place.
(function () {
  const { $, esc, icon, t, n, ask, send } = Kit;
  let all = [], q = '', at = 0, edit = 0, drag = 0, room = 200, wait = null;

  $('main').innerHTML = '<section><h2 data-t="Favourites"></h2><div class="tools"><input class="txt" id="q" type="search" data-t-ph="Search favourites" spellcheck="false"><button class="btn" id="mk"><svg class="ic" width="16" height="16" aria-hidden="true"><use href="#i-folder"></use></svg><span data-t="New folder"></span></button><button class="btn bare" id="bring" data-t="Bring from another browser"></button></div><div id="path" class="tools" style="margin:0 0 10px"></div><div id="list"></div></section>';
  Kit.words();
  const get = (id) => all.find((x) => x.id === id);

  function draw() {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    const list = words.length ? all.filter((x) => x.u && words.every((w) => (x.t + ' ' + x.u).toLowerCase().includes(w))) : all.filter((x) => x.p === at);
    const more = list.length > room;
    list.length = Math.min(list.length, room);
    const path = [];
    for (let f = get(at); f; f = get(f.p)) path.unshift(f);
    $('path').hidden = !path.length || !!words.length;
    $('path').innerHTML = '<button class="btn bare" data-up="0">' + esc(t('Favourites bar')) + '</button>' + path.map((f) => icon('i-chev', 14) + '<button class="btn bare" data-up="' + f.id + '">' + esc(f.t) + '</button>').join('');
    $('list').innerHTML = list.length ? '<div class="card">' + list.map((x) => (x.id === edit
      ? '<form class="item" data-id="' + x.id + '" style="padding:9px 12px;gap:8px;flex-wrap:wrap"><input class="txt" name="t" style="flex:1;min-width:160px" value="' + esc(x.t) + '" aria-label="' + esc(t('Name')) + '">' + (x.u ? '<input class="txt" name="u" style="flex:1.4;min-width:200px" value="' + esc(x.u) + '" aria-label="' + esc(t('Address')) + '">' : '') + '<button class="pbtn">' + esc(t('Done')) + '</button></form>'
      : '<div class="item" draggable="true" data-id="' + x.id + '">' + (x.u ? Kit.fav(x.f) : icon('i-folder', 17)) + '<button class="go" title="' + esc(x.u) + '"><span class="cut">' + esc(x.t) + '</span><span class="host cut">' + esc(x.u ? Kit.host(x.u) : n(all.filter((y) => y.p === x.id).length, 'item')) + '</span></button>' +
        '<button class="act" data-edit="' + x.id + '" title="' + esc(t('Edit')) + '" aria-label="' + esc(t('Edit')) + ' ' + esc(x.t) + '">' + icon('i-edit', 15) + '</button><button class="act" data-rm="' + x.id + '" title="' + esc(t('Remove')) + '" aria-label="' + esc(t('Remove')) + ' ' + esc(x.t) + '">' + icon('i-trash', 15) + '</button></div>')).join('') + '</div>' + (more ? '<div style="text-align:center;margin-top:16px"><button class="btn" id="more">' + esc(t('Show more')) + '</button></div>' : '')
      : '<div class="empty">' + esc(q ? t('Nothing found for “{q}”.', { q }) : at ? t('This folder is empty. Drag links here.') : t('Press the star in the address bar, and the page will be here.')) + '</div>';
    const f = $('list').querySelector('form input');
    if (f) { f.focus(); f.select(); }
  }
  async function load() { const r = await ask('favs'); if (!r) return; all = r; if (at && !get(at)) at = 0; if (!drag && !(edit && document.activeElement && document.activeElement.closest('form'))) draw(); }

  $('main').addEventListener('input', (e) => { if (e.target.id === 'q') { q = e.target.value.trim(); room = 200; clearTimeout(wait); wait = setTimeout(draw, 80); } });
  $('main').addEventListener('submit', (e) => { e.preventDefault(); const f = e.target; const id = +f.dataset.id; edit = 0; document.activeElement.blur(); send('favEdit', { id, t: f.t.value, u: f.u ? f.u.value.trim() : undefined }); setTimeout(load, 60); });
  $('main').addEventListener('keydown', (e) => { if (e.key === 'Escape' && edit) { edit = 0; document.activeElement.blur(); draw(); } });
  $('main').addEventListener('click', (e) => {
    const hit = (s) => e.target.closest(s);
    let el;
    if ((el = hit('[data-up]'))) { at = +el.dataset.up; room = 200; draw(); }
    else if (hit('#more')) { room += 400; draw(); }
    else if ((el = hit('[data-edit]'))) { edit = +el.dataset.edit; draw(); }
    else if ((el = hit('[data-rm]'))) { const row = [...$('list').querySelectorAll('[data-rm]')].indexOf(el); send('favRemove', +el.dataset.rm); setTimeout(async () => { await load(); const list = $('list').querySelectorAll('[data-rm]'); if (list.length) list[Math.min(row, list.length - 1)].focus(); }, 60); }
    else if (hit('#mk')) { send('favAdd', { t: t('New folder'), p: at }); setTimeout(async () => { const r = await ask('favs'); all = r || all; const mine = all.filter((x) => !x.u && x.p === at); edit = mine.length ? mine[mine.length - 1].id : 0; draw(); }, 60); }
    else if (hit('#bring')) send('open', { page: 'settings', section: 'import' });
    else if ((el = hit('.go'))) { const x = get(+el.closest('.item').dataset.id); if (!x) return; if (!x.u) { at = x.id; draw(); } else { const c = e.ctrlKey || e.metaKey; send('go', { url: x.u, tab: c || e.shiftKey, back: c }); } }
  });
  $('main').addEventListener('auxclick', (e) => { const el = e.target.closest('.go'); const x = el && get(+el.closest('.item').dataset.id); if (x && x.u && e.button === 1) send('go', { url: x.u, tab: true, back: true }); });

  // ---------- drag: above a row to reorder, onto a folder to put inside, onto the path to take out ----------
  const list = $('main');
  const clear = () => list.querySelectorAll('.over,.into,.under').forEach((x) => x.classList.remove('over', 'into', 'under'));
  const spot = (e) => {
    const up = e.target.closest('[data-up]');
    if (up) return { el: up, into: +up.dataset.up };
    const all0 = [...$('list').querySelectorAll('.item')];
    const row = e.target.closest('.item') || (e.target.closest('.main') && all0.length && e.clientY > all0[all0.length - 1].getBoundingClientRect().bottom ? all0[all0.length - 1] : null);
    if (!row || +row.dataset.id === drag) return null;
    const x = get(+row.dataset.id);
    const r = row.getBoundingClientRect();
    if (row === all0[all0.length - 1] && e.clientY > r.top + r.height * (x && !x.u ? 0.75 : 0.5)) return { el: row, last: true };
    return x && !x.u && e.clientY > r.top + r.height * 0.28 ? { el: row, into: x.id } : { el: row, before: +row.dataset.id };
  };
  list.addEventListener('dragstart', (e) => { const r = e.target.closest('.item'); if (!r) return; drag = +r.dataset.id; e.dataTransfer.effectAllowed = 'move'; const x = get(drag); if (x && x.u) e.dataTransfer.setData('text/uri-list', x.u); });
  list.addEventListener('dragover', (e) => { if (!drag) return; const s = spot(e); clear(); if (s) { e.preventDefault(); s.el.classList.add(s.last ? 'under' : s.before ? 'over' : 'into'); } });
  list.addEventListener('drop', (e) => { if (!drag) return; e.preventDefault(); const s = spot(e); if (s) send('favMove', { id: drag, p: s.last ? at : s.before ? (get(s.before) || { p: at }).p : s.into, before: s.before }); drag = 0; clear(); setTimeout(load, 60); });
  list.addEventListener('dragend', () => { drag = 0; clear(); });

  async function follow() { const d = await ask('settings'); if (d) { Kit.follow(d); Kit.nav(''); } load(); }
  Kit.nav('');
  Kit.onRefresh(follow);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });
  load();
})();
