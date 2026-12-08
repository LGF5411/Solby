'use strict';
// Sunrise, sunset and the sky phase for the chosen place (SunCalc-style maths, no network).

const PLACES = {
  tallinn: { name: 'Tallinn', lat: 59.437, lng: 24.745 },
  tartu: { name: 'Tartu', lat: 58.378, lng: 26.729 },
  narva: { name: 'Narva', lat: 59.377, lng: 28.19 },
  riga: { name: 'Riga', lat: 56.949, lng: 24.105 },
  helsinki: { name: 'Helsinki', lat: 60.169, lng: 24.938 },
  stockholm: { name: 'Stockholm', lat: 59.329, lng: 18.069 },
  kyiv: { name: 'Kyiv', lat: 50.45, lng: 30.523 },
  lviv: { name: 'Lviv', lat: 49.839, lng: 24.029 }
};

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
  const place = PLACES[key] || PLACES.tallinn;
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
  return { place, key: PLACES[key] ? key : 'tallinn', start, end, rise, set, phase, u, sunX };
}

module.exports = { PLACES, PICK_X, sunTimes, day };
