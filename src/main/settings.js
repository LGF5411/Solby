'use strict';
// Every setting Solby has: its default and the values it accepts. Pages may only write through set(),
// so a broken or hostile value never reaches the file.
const sun = require('./sun');

const ENGINES = {
  google: { name: 'Google', url: 'https://www.google.com/search?q=', hints: 'https://www.google.com/complete/search?client=firefox&q=' },
  duckduckgo: { name: 'DuckDuckGo', url: 'https://duckduckgo.com/?q=', hints: 'https://duckduckgo.com/ac/?type=list&q=' },
  bing: { name: 'Bing', url: 'https://www.bing.com/search?q=', hints: 'https://api.bing.com/qsonhs.aspx?q=' },
  yandex: { name: 'Яндекс', url: 'https://yandex.com/search/?text=', hints: 'https://suggest.yandex.com/suggest-ff.cgi?part=' },
  brave: { name: 'Brave', url: 'https://search.brave.com/search?q=', hints: 'https://search.brave.com/api/suggest?q=' },
  ecosia: { name: 'Ecosia', url: 'https://www.ecosia.org/search?q=', hints: 'https://ac.ecosia.org/autocomplete?type=list&q=' },
  startpage: { name: 'Startpage', url: 'https://www.startpage.com/sp/search?query=', hints: 'https://www.startpage.com/osuggestions?q=' }
};

// Spaces: one browser, four occupations. Each keeps its own tabs and its own manners.
const SPACES = ['home', 'work', 'cinema', 'play'];
const SPACE_DEFAULTS = {
  home: { sky: 'auto', hush: false, pip: false, sleep: 60 },
  work: { sky: 'auto', hush: true, pip: false, sleep: 120 },
  cinema: { sky: 'night', hush: true, pip: true, sleep: 15 },
  play: { sky: 'auto', hush: true, pip: true, sleep: 10 }
};
const SLEEP = [0, 5, 10, 15, 30, 60, 120, 240];

const DEFAULTS = {
  v: 2,
  lang: 'auto', search: 'google', hints: true, startup: 'restore',
  skyPick: 'auto', place: 'auto',
  tabs: 'top', density: 'cozy', favbar: 'home', accent: 'sky', motion: 'full', darkPages: 'sky',
  showYesterday: true, showSky: true, showAccount: true, showSpaces: true,
  clock: 'big', scene: 'sky', image: '', showDetails: true, showSites: true, showFavs: true,
  space: 'home', spaces: SPACE_DEFAULTS,
  quietOn: true, support: [], allowHosts: [], guard: 'balanced', danger: true, httpsFirst: true, httpHosts: [], popHosts: [],
  sites: {}, perms: {}, zooms: {},
  matchAuto: true, matchDeep: false, memLimit: 0,
  sleepOn: true, neverSleep: [], rest: true, lastRest: 0,
  dlDir: '', dlAsk: false,
  film: true, filmOn: [], filmOff: [], filmTold: false,
  savePass: true, fillPass: true, pwChecked: 0, pwAside: '',
  hiddenSites: [], today: { date: '', ads: 0, trk: 0 }, welcomed: false
};

const oneOf = (...xs) => (v) => xs.includes(v);
const bool = (v) => typeof v === 'boolean';
const host = (v) => typeof v === 'string' && v.length < 254 && /^[a-z0-9.-]+$/i.test(v);
const hosts = (v) => Array.isArray(v) && v.length <= 2000 && v.every(host);

const RULES = {
  lang: oneOf('auto', 'en', 'ru', 'uk', 'et'),
  search: (v) => Object.prototype.hasOwnProperty.call(ENGINES, v),
  hints: bool, startup: oneOf('restore', 'newtab'),
  skyPick: oneOf('auto', 'dawn', 'day', 'dusk', 'night'),
  place: (v) => v === 'auto' || Object.prototype.hasOwnProperty.call(sun.PLACES, v),
  tabs: oneOf('top', 'side'), density: oneOf('cozy', 'compact'), favbar: oneOf('home', 'always', 'never'),
  accent: (v) => v === 'sky' || ACCENTS.includes(v),
  motion: oneOf('full', 'calm'), darkPages: oneOf('sky', 'light', 'dark'),
  showYesterday: bool, showSky: bool, showAccount: bool, showSpaces: bool,
  clock: oneOf('big', 'small', 'off'), scene: oneOf('sky', 'plain', 'image'), showDetails: bool, showSites: bool, showFavs: bool,
  quietOn: bool, support: hosts, allowHosts: hosts, httpHosts: hosts, popHosts: hosts, neverSleep: hosts,
  film: bool, filmOn: hosts, filmOff: hosts, filmTold: bool,
  guard: oneOf('calm', 'balanced', 'strict'), danger: bool, httpsFirst: bool,
  matchAuto: bool, matchDeep: bool, memLimit: oneOf(0, 1024, 2048, 4096, 8192), sleepOn: bool, rest: bool, dlAsk: bool, welcomed: bool, savePass: bool, fillPass: bool
};

// Accent colours; the actual shades live in renderer/theme.js.
const ACCENTS = ['coral', 'amber', 'green', 'teal', 'blue', 'violet', 'pink', 'graphite'];

const SPACE_RULES = { sky: oneOf('auto', 'dawn', 'day', 'dusk', 'night'), hush: bool, pip: bool, sleep: (v) => SLEEP.includes(v) };

function normalise(data) {
  const out = data;
  for (const k of Object.keys(DEFAULTS)) if (out[k] === undefined) out[k] = JSON.parse(JSON.stringify(DEFAULTS[k]));
  for (const [k, ok] of Object.entries(RULES)) if (!ok(out[k])) out[k] = JSON.parse(JSON.stringify(DEFAULTS[k]));
  const sp = {};
  for (const id of SPACES) {
    sp[id] = Object.assign({}, SPACE_DEFAULTS[id]);
    const own = (out.spaces && out.spaces[id]) || {};
    for (const [k, ok] of Object.entries(SPACE_RULES)) if (ok(own[k])) sp[id][k] = own[k];
  }
  out.spaces = sp;
  if (!SPACES.includes(out.space)) out.space = 'home';
  for (const k of ['sites', 'perms', 'zooms']) if (!out[k] || typeof out[k] !== 'object' || Array.isArray(out[k])) out[k] = {};
  if (!Array.isArray(out.hiddenSites)) out.hiddenSites = [];
  if (!Number.isFinite(out.pwChecked)) out.pwChecked = 0;
  if (typeof out.pwAside !== 'string') out.pwAside = '';
  if (typeof out.dlDir !== 'string') out.dlDir = '';
  if (typeof out.image !== 'string') out.image = '';
  if (!out.today || typeof out.today !== 'object') out.today = { date: '', ads: 0, trk: 0 };
  out.v = 2;
  return out;
}

// 'density' or 'spaces.play.sleep'. Returns true when the value was accepted.
function set(data, key, value) {
  const m = /^spaces\.([a-z]+)\.([a-z]+)$/.exec(String(key));
  if (m) {
    const rule = Object.prototype.hasOwnProperty.call(SPACE_RULES, m[2]) && SPACE_RULES[m[2]];
    if (!SPACES.includes(m[1]) || !rule || !rule(value)) return false;
    data.spaces[m[1]][m[2]] = value;
    return true;
  }
  if (!Object.prototype.hasOwnProperty.call(RULES, key) || !RULES[key](value)) return false;
  data[key] = value;
  return true;
}

module.exports = { DEFAULTS, ENGINES, SPACES, SPACE_DEFAULTS, SLEEP, ACCENTS, normalise, set };
