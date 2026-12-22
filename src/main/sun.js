'use strict';
// Sunrise, sunset and the sky phase for the chosen place (SunCalc-style maths, no network).

// tz: used once, to guess the place from the computer's own time zone (no location request, no network).
const PLACES = {
  tallinn: { name: 'Tallinn', lat: 59.437, lng: 24.745, tz: 'Europe/Tallinn' },
  tartu: { name: 'Tartu', lat: 58.378, lng: 26.729 },
  narva: { name: 'Narva', lat: 59.377, lng: 28.19 },
  parnu: { name: 'Pärnu', lat: 58.385, lng: 24.497 },
  riga: { name: 'Riga', lat: 56.949, lng: 24.105, tz: 'Europe/Riga' },
  vilnius: { name: 'Vilnius', lat: 54.687, lng: 25.28, tz: 'Europe/Vilnius' },
  helsinki: { name: 'Helsinki', lat: 60.169, lng: 24.938, tz: 'Europe/Helsinki' },
  stockholm: { name: 'Stockholm', lat: 59.329, lng: 18.069, tz: 'Europe/Stockholm' },
  oslo: { name: 'Oslo', lat: 59.914, lng: 10.752, tz: 'Europe/Oslo' },
  copenhagen: { name: 'Copenhagen', lat: 55.676, lng: 12.568, tz: 'Europe/Copenhagen' },
  kyiv: { name: 'Kyiv', lat: 50.45, lng: 30.523, tz: 'Europe/Kyiv' },
  lviv: { name: 'Lviv', lat: 49.839, lng: 24.029 },
  odesa: { name: 'Odesa', lat: 46.482, lng: 30.723 },
  kharkiv: { name: 'Kharkiv', lat: 49.993, lng: 36.23 },
  dnipro: { name: 'Dnipro', lat: 48.464, lng: 35.046 },
  warsaw: { name: 'Warsaw', lat: 52.23, lng: 21.012, tz: 'Europe/Warsaw' },
  prague: { name: 'Prague', lat: 50.075, lng: 14.437, tz: 'Europe/Prague' },
  berlin: { name: 'Berlin', lat: 52.52, lng: 13.405, tz: 'Europe/Berlin' },
  vienna: { name: 'Vienna', lat: 48.208, lng: 16.373, tz: 'Europe/Vienna' },
  chisinau: { name: 'Chișinău', lat: 47.01, lng: 28.864, tz: 'Europe/Chisinau' },
  bucharest: { name: 'Bucharest', lat: 44.427, lng: 26.103, tz: 'Europe/Bucharest' },
  istanbul: { name: 'Istanbul', lat: 41.008, lng: 28.978, tz: 'Europe/Istanbul' },
  amsterdam: { name: 'Amsterdam', lat: 52.368, lng: 4.904, tz: 'Europe/Amsterdam' },
  paris: { name: 'Paris', lat: 48.857, lng: 2.352, tz: 'Europe/Paris' },
  london: { name: 'London', lat: 51.507, lng: -0.128, tz: 'Europe/London' },
  dublin: { name: 'Dublin', lat: 53.35, lng: -6.26, tz: 'Europe/Dublin' },
  madrid: { name: 'Madrid', lat: 40.417, lng: -3.704, tz: 'Europe/Madrid' },
  lisbon: { name: 'Lisbon', lat: 38.722, lng: -9.139, tz: 'Europe/Lisbon' },
  rome: { name: 'Rome', lat: 41.903, lng: 12.496, tz: 'Europe/Rome' },
  athens: { name: 'Athens', lat: 37.984, lng: 23.728, tz: 'Europe/Athens' },
  minsk: { name: 'Minsk', lat: 53.904, lng: 27.562, tz: 'Europe/Minsk' },
  moscow: { name: 'Moscow', lat: 55.756, lng: 37.617, tz: 'Europe/Moscow' },
  tbilisi: { name: 'Tbilisi', lat: 41.716, lng: 44.783, tz: 'Asia/Tbilisi' },
  yerevan: { name: 'Yerevan', lat: 40.179, lng: 44.499, tz: 'Asia/Yerevan' },
  baku: { name: 'Baku', lat: 40.409, lng: 49.867, tz: 'Asia/Baku' },
  almaty: { name: 'Almaty', lat: 43.238, lng: 76.946, tz: 'Asia/Almaty' },
  tashkent: { name: 'Tashkent', lat: 41.299, lng: 69.24, tz: 'Asia/Tashkent' },
  telaviv: { name: 'Tel Aviv', lat: 32.085, lng: 34.782, tz: 'Asia/Jerusalem' },
  dubai: { name: 'Dubai', lat: 25.205, lng: 55.271, tz: 'Asia/Dubai' },
  newyork: { name: 'New York', lat: 40.713, lng: -74.006, tz: 'America/New_York' },
  chicago: { name: 'Chicago', lat: 41.878, lng: -87.63, tz: 'America/Chicago' },
  losangeles: { name: 'Los Angeles', lat: 34.052, lng: -118.244, tz: 'America/Los_Angeles' },
  toronto: { name: 'Toronto', lat: 43.653, lng: -79.383, tz: 'America/Toronto' },
  tokyo: { name: 'Tokyo', lat: 35.677, lng: 139.65, tz: 'Asia/Tokyo' },
  sydney: { name: 'Sydney', lat: -33.869, lng: 151.209, tz: 'Australia/Sydney' }
};

// The city of this computer's time zone; when the zone is not in the list, the listed city whose clock agrees.
function guess(zone, offsetMinutes) {
  const z = zone === 'Europe/Kiev' ? 'Europe/Kyiv' : zone;
  const keys = Object.keys(PLACES);
  const exact = keys.find((k) => PLACES[k].tz === z);
  if (exact) return exact;
  if (typeof offsetMinutes !== 'number') return 'tallinn';
  const want = offsetMinutes / 4; // degrees of longitude
  return keys.reduce((a, k) => (Math.abs(PLACES[k].lng - want) < Math.abs(PLACES[a].lng - want) ? k : a), 'tallinn');
}

let guessed = '';
function resolve(key) {
  if (PLACES[key]) return key;
  if (!guessed) {
    let zone = '';
    try { zone = Intl.DateTimeFormat().resolvedOptions().timeZone; } catch (e) { /* no zone data */ }
    guessed = guess(zone, -new Date().getTimezoneOffset());
  }
  return guessed;
}

// Where the sun stands across the window when a sky is picked by hand.
const PICK_X = { dawn: 14, day: 50, dusk: 86, night: 78 };

function sunTimes(ms, lat, lng) {
  const PI = Math.PI, rad = PI / 180, J1970 = 2440588, J2000 = 2451545, day = 86400000;
  const lw = rad * -lng, phi = rad * lat;
  const d = ms / day - 0.5 + J1970 - J2000;
  const n = Math.round(d - 0.0009 - lw / (2 * PI));
  const ds = 0.0009 + lw / (2 * PI) + n;
  const M = rad * (357.5291 + 0.98560028 * ds);
  const L = M + rad * (1.9148 * Math.sin(M) + 0.02 * Math.sin(2 * M) + 0.0003 * Math.sin(3 * M)) + rad * 102.9372 + PI;
  const dec = Math.asin(Math.sin(rad * 23.4397) * Math.sin(L));
  const noon = J2000 + ds + 0.0053 * Math.sin(M) - 0.0069 * Math.sin(2 * L);
  const cw = (Math.sin(rad * -0.833) - Math.sin(phi) * Math.sin(dec)) / (Math.cos(phi) * Math.cos(dec));
  const w = Math.acos(Math.max(-1, Math.min(1, cw)));
  const set = J2000 + 0.0009 + (w + lw) / (2 * PI) + n + 0.0053 * Math.sin(M) - 0.0069 * Math.sin(2 * L);
  const rise = noon - (set - noon);
  const toMs = (j) => (j + 0.5 - J1970) * day;
  return { rise: toMs(rise), set: toMs(set) };
}

// A Solby day starts at 04:00, so late nights still belong to "today".
function day(now, key) {
  const at = resolve(key);
  const place = PLACES[at];
  const m = 60000;
  const d0 = new Date(now);
  d0.setHours(4, 0, 0, 0);
  let start = d0.getTime();
  if (now < start) start -= 86400000;
  const end = start + 86400000;
  const { rise, set } = sunTimes(start + 8 * 3600000, place.lat, place.lng);
  let phase = 'night';
  if (now >= rise - 60 * m && now < rise + 150 * m) phase = 'dawn';
  else if (now >= rise + 150 * m && now < set - 90 * m) phase = 'day';
  else if (now >= set - 90 * m && now < set + 75 * m) phase = 'dusk';
  const u = Math.max(0, Math.min(1, (now - rise) / (set - rise)));
  const sunX = phase === 'night' ? 78 : now < rise ? 8 : now > set ? 92 : 12 + 76 * u;
  return { place, key: at, start, end, rise, set, phase, u, sunX };
}

module.exports = { PLACES, PICK_X, sunTimes, day, guess, resolve };
