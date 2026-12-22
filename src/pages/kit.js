'use strict';
// Shared by Solby's pages: the bridge, the words, icons and a few small builders.
(function () {
  const boot = window.SOLBY || { phase: 'day', look: {}, lang: 'en' };
  let L = SolbyI18n.make(boot.lang);
  SolbyTheme.apply(boot.phase, boot.look);
  document.documentElement.lang = boot.lang;
  const api = window.solbyPage || { ask: async () => null, send() {}, onRefresh() {} };
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const icon = (id, size) => '<svg class="ic" width="' + (size || 17) + '" height="' + (size || 17) + '" aria-hidden="true"><use href="#' + id + '"></use></svg>';
  const K = window.Kit = {
    $: (id) => document.getElementById(id), esc, icon, ask: (what, data) => api.ask(what, data), send: (what, data) => api.send(what, data), onRefresh: (fn) => api.onRefresh(fn),
    t: (s, v) => L.t(s, v), n: (c, s) => L.n(c, s), lang: boot.lang,
    // The sky, the look or the language may change while the page is open.
    follow(d) { if (!d) return; SolbyTheme.apply(d.private ? 'night' : d.phase, d.look); if (d.lang && d.lang !== K.lang) { K.lang = d.lang; L = SolbyI18n.make(d.lang); document.documentElement.lang = d.lang; K.words(); } },
    words() {
      document.querySelectorAll('[data-t]').forEach((el) => { el.textContent = L.t(el.dataset.t); });
      document.querySelectorAll('[data-t-ph]').forEach((el) => { el.placeholder = L.t(el.dataset.tPh); el.setAttribute('aria-label', el.placeholder); });
      document.querySelectorAll('[data-t-label]').forEach((el) => { el.title = L.t(el.dataset.tLabel); el.setAttribute('aria-label', el.title); });
      if (document.body.dataset.title) document.title = L.t(document.body.dataset.title);
    },
    fav: (f, alt) => (f ? '<img src="' + esc(f) + '" alt="" loading="lazy">' : icon(alt || 'i-globe', 17)),
    host: (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch (e) { return ''; } }
  };
  document.addEventListener('error', (e) => { const el = e.target; if (el && el.tagName === 'IMG' && el.closest('.item')) { const s = document.createElement('span'); s.innerHTML = icon('i-globe', 17); el.replaceWith(s.firstChild); } }, true);
  K.words();
})();
