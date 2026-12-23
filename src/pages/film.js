'use strict';
// What lies under a film (main/film.js). Usually only a dark sheet; it speaks when Windows has no engine that could play it.
(function () {
  const { $, ask, send, onRefresh } = Kit;
  const look = async () => { const d = await ask('film'); if (!d) return; Kit.follow(d); $('box').hidden = d.state !== 'missing'; };
  for (const id of ['engine', 'again', 'plain']) $(id).addEventListener('click', () => send('filmAct', id));
  onRefresh(look);
  look();
})();
