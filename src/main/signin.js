'use strict';
// Google sign-in. Google refuses to sign in browsers it doesn't recognise
// ("This browser or app may not be secure"). On its sign-in host Solby first drops the Chrome
// version from its name, the way other Chromium shells do. If Google still refuses, Solby retries
// once presenting itself like Firefox and remembers that. Everywhere else Solby keeps its usual name.

const SIGNIN_HOSTS = new Set(['accounts.google.com']);
// "Couldn't sign you in" pages: /v3/signin/rejected, /signin/v2/deniedsigninrejected …
const REJECTED = /\/signin\/(?:v\d\/)?[a-z]*rejected/i;
// Development only: lets the smoke test stand in a local server for Google.
const TEST = process.env.SOLBY_SMOKE && process.env.SOLBY_SIGNIN_TEST ? process.env.SOLBY_SIGNIN_TEST : '';

// The name Solby gives everywhere: Electron's, without the Electron and app tokens,
// and with the Chrome version reduced the way Chrome itself sends it (Chrome/156.0.0.0).
function reduceUA(ua) {
  return ua.replace(/ (Electron|solby|Solby)\/\S+/g, '').replace(/Chrome\/(\d+)\.[\d.]+/, 'Chrome/$1.0.0.0');
}

function chromeless(ua) {
  return ua.replace(/Chrome\/[\d.]+/, 'Chrome');
}

// A current Firefox: version 146 shipped on 9 Dec 2025 and a new one follows every four weeks.
function firefox(platform, now) {
  const v = 146 + Math.max(0, Math.floor((now - Date.UTC(2025, 11, 9)) / (28 * 86400000)));
  const os = platform === 'win32' ? 'Windows NT 10.0; Win64; x64' : platform === 'darwin' ? 'Macintosh; Intel Mac OS X 10.15' : 'X11; Linux x86_64';
  return 'Mozilla/5.0 (' + os + '; rv:' + v + '.0) Gecko/20100101 Firefox/' + v + '.0';
}

function parse(url) {
  try { return new URL(url); } catch (e) { return null; }
}

function isSignin(url) {
  const u = parse(url);
  return !!u && ((u.protocol === 'https:' && SIGNIN_HOSTS.has(u.hostname)) || (!!TEST && u.host === TEST));
}

function isRejected(url) {
  const u = parse(url);
  return !!u && isSignin(url) && REJECTED.test(u.pathname);
}

// Google's own services: Solby's restart of a navigation there is always a plain GET.
function isGoogleService(url) {
  const u = parse(url);
  return !!u && u.protocol === 'https:' && /(^|\.)(google\.[a-z]{2,3}(\.[a-z]{2})?|youtube\.com|gmail\.com)$/i.test(u.hostname);
}

// Where to start again after a refusal: the same Google service the person was signing in to.
function retryUrl(url) {
  const u = parse(url);
  const back = u && u.searchParams.get('continue');
  const base = TEST && u && u.host === TEST ? 'http://' + TEST + '/ServiceLogin' : 'https://accounts.google.com/ServiceLogin';
  if (back && /^https:\/\/([a-z0-9-]+\.)*google\.com\//i.test(back)) return base + '?continue=' + encodeURIComponent(back);
  return base;
}

// URL patterns for the request hook: only Google's sign-in host is touched.
function hookUrls() {
  return ['https://accounts.google.com/*'].concat(TEST ? ['http://' + TEST + '/*'] : []);
}

module.exports = { SIGNIN_HOSTS, reduceUA, chromeless, firefox, isSignin, isRejected, isGoogleService, retryUrl, hookUrls };
