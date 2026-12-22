'use strict';
// "Your sites" on the new tab: the sites you open most, like the shortcuts on Chrome's new tab.
// One tile per site (origin); it opens the page of that site you visit most.

// A short name for the tile: the part of the page title that names the site ("Inbox - Gmail" → "Gmail",
// "Welcome to Steam" → "Steam"), otherwise the site's own address without www./app./store.
function siteName(title, host) {
  const bare = host.replace(/^www\./, '');
  const labels = bare.split('.');
  const words = labels.slice(0, -1).flatMap((l) => l.split('-')).filter((w) => w.length > 2).map((w) => w.toLowerCase());
  const flat = (x) => x.toLowerCase().replace(/[^a-z0-9]/g, '');
  const names = (x) => x.length <= 24 && words.some((w) => flat(x).includes(w) || (flat(x).length >= 4 && w.includes(flat(x))));
  const clean = String(title || '').replace(/^\(\d+\+?\)\s*/, '').trim();
  const parts = clean.split(/\s+[-–—|·•]\s+/).map((x) => x.trim()).filter(Boolean);
  const nameWord = (x) => x.split(/\s+/).find((w) => flat(w).length >= 4 && words.some((h) => h.includes(flat(w)) || flat(w).includes(h)));
  let pick = [parts[parts.length - 1], parts[0], clean].find((x) => x && names(x));
  // A longer phrase, or a title that only mentions the site: keep just the word that is the site's name.
  if (!pick || pick.split(/\s+/).length > 2) {
    const word = nameWord(pick || clean);
    if (word) pick = word.replace(/[^\p{L}\p{N}-]/gu, '');
  }
  if (pick) return pick;
  // No name in the title: the registrable part of the address (lobby-voice.online, steampowered.com).
  const two = labels.length > 2 && labels[labels.length - 2].length <= 3 ? 3 : 2;
  return labels.slice(-two).join('.');
}

// What a new space starts with, until the person's own sites take over. Removed ones stay removed.
const STARTERS = {
  home: [['https://www.youtube.com/', 'YouTube'], ['https://mail.google.com/mail/', 'Gmail'], ['https://www.wikipedia.org/', 'Wikipedia'], ['https://app.lobby-voice.online/', 'Lobby'], ['https://www.google.com/maps', 'Maps']],
  work: [['https://mail.google.com/mail/', 'Gmail'], ['https://calendar.google.com/', 'Calendar'], ['https://docs.google.com/document/', 'Docs'], ['https://drive.google.com/', 'Drive'], ['https://www.notion.so/', 'Notion']],
  cinema: [['https://www.youtube.com/', 'YouTube'], ['https://www.twitch.tv/', 'Twitch'], ['https://vimeo.com/', 'Vimeo'], ['https://letterboxd.com/', 'Letterboxd'], ['https://www.imdb.com/', 'IMDb']],
  play: [['https://store.steampowered.com/', 'Steam'], ['https://www.twitch.tv/', 'Twitch'], ['https://discord.com/app', 'Discord'], ['https://app.lobby-voice.online/', 'Lobby'], ['https://www.faceit.com/', 'FACEIT']]
};

// o.space: in a space other than Home only the sites used there count.
function top(items, opts) {
  const o = opts || {};
  const own = o.space && o.space !== 'home' ? o.space : '';
  const now = o.now || Date.now();
  const hidden = o.hidden || [];
  const by = new Map();
  for (const x of items || []) {
    let u;
    try { u = new URL(x.u); } catch (e) { continue; }
    if (!/^https?:$/.test(u.protocol) || hidden.includes(u.origin)) continue;
    if (/^accounts\.google\./.test(u.hostname)) continue; // sign-in pages are not places to return to
    if (/\/search$/.test(u.pathname) && u.searchParams.has('q')) continue; // search results
    const days0 = x.k === undefined ? Math.min(x.v || 1, 3) : x.k; // pages that only changed their own address don't count
    const visits = !days0 ? 0 : own ? (x.s && x.s[own]) || 0 : Math.min(x.v || 1, days0 * 5);
    if (!visits) continue;
    const days = Math.max(0, (now - (x.l || 0)) / 86400000);
    const w = visits * (days < 1 ? 1 : days < 7 ? 0.7 : days < 30 ? 0.4 : 0.15);
    let s = by.get(u.origin);
    if (!s) { s = { origin: u.origin, host: u.hostname, score: 0, best: x, l: 0, f: null }; by.set(u.origin, s); }
    s.score += w;
    s.l = Math.max(s.l, x.l || 0);
    if ((x.v || 0) > (s.best.v || 0) || ((x.v || 0) === (s.best.v || 0) && (x.l || 0) > (s.best.l || 0))) s.best = x;
    if (!s.f && x.f) s.f = x.f;
  }
  const list = [...by.values()]
    .sort((a, b) => b.score - a.score || b.l - a.l)
    .slice(0, o.limit || 10)
    .map((s) => ({ origin: s.origin, url: s.best.u, title: siteName(s.best.t, s.host), host: s.host.replace(/^www\./, ''), favicon: s.f }));
  if (o.starters) {
    const want = Math.min(5, o.limit || 10);
    for (const [url, title] of STARTERS[o.space || 'home'] || []) {
      const u = new URL(url);
      if (list.length >= want) break;
      if (hidden.includes(u.origin) || list.some((t) => t.origin === u.origin)) continue;
      list.push({ origin: u.origin, url, title, host: u.hostname.replace(/^www\./, ''), favicon: null, starter: true });
    }
  }
  return list;
}

module.exports = { top, siteName };
