'use strict';
// The side list shared by Settings, History, Favourites and Passwords.
(function () {
  const { $, esc, icon, t, send } = Kit;
  const LIST = [
    ['@favourites', 'i-star', 'Favourites'], ['@history', 'i-history', 'History'], ['@passwords', 'i-key', 'Passwords'], [],
    ['look', 'i-palette', 'Look'], ['newtab', 'i-sun', 'New tab'], ['spaces', 'i-home', 'Spaces'], ['tabs', 'i-top', 'Tabs and memory'], ['play', 'i-gamepad', 'Games'], [],
    ['search', 'i-search', 'Search and start'], ['privacy', 'i-shield-ok', 'Safety and data'], ['downloads', 'i-download', 'Downloads'], ['import', 'i-import', 'Bring bookmarks'], [],
    ['keys', 'i-keyboard', 'Shortcuts'], ['about', 'i-info', 'About Solby']
  ];
  const page = location.hostname;
  Kit.nav = (current) => {
    $('nav').innerHTML = '<h1><svg width="22" height="22" aria-hidden="true"><use href="#f-solby"></use></svg><span>Solby</span></h1>' + LIST.map((x) => {
      if (!x.length) return '<div class="gap"></div>';
      const on = x[0] === current || x[0] === '@' + page;
      return '<a href="' + (x[0][0] === '@' ? 'solby://' + x[0].slice(1) + '/' : 'solby://settings/#' + x[0]) + '" data-to="' + x[0] + '" title="' + esc(t(x[2])) + '"' + (on ? ' aria-current="page"' : '') + '>' + icon(x[1], 17) + '<span class="cut">' + esc(t(x[2])) + '</span></a>';
    }).join('');
  };
  $('nav').addEventListener('click', (e) => {
    const a = e.target.closest('a');
    if (!a) return;
    e.preventDefault();
    const to = a.dataset.to;
    if (page === 'settings' && to[0] !== '@') { location.hash = to; return; }
    send('open', to[0] === '@' ? { page: to.slice(1) } : { page: 'settings', section: to });
  });
})();
