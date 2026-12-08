'use strict';
// npm run check — syntax of every script, Guard and sun tests, icons and files the pages ask for.
// Runs in plain Node (no Electron), so it also runs on GitHub Actions before the installer is built.
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { domainToASCII } = require('url');

const ROOT = path.join(__dirname, '..');
const SRC = path.join(ROOT, 'src');
let failed = 0, passed = 0;
const ok = (cond, what) => { if (cond) passed++; else { failed++; console.log('  ✗ ' + what); } };
const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
const files = walk(SRC);

console.log('Syntax');
for (const f of files.filter((x) => x.endsWith('.js')).concat([__filename])) {
  const r = spawnSync(process.execPath, ['--check', f], { encoding: 'utf8' });
  ok(r.status === 0, path.relative(ROOT, f) + '\n' + r.stderr);
}

console.log('Guard: fakes are caught');
const guard = require('../src/main/guard');
const cyr = domainToASCII('pаypal.com'); // Cyrillic "а"
const FAKE = {
  'steamcommunlty.com': 'lookalike', 'steamcommnuity.com': 'lookalike', 'stearncommunity.com': 'lookalike', 'steamcomunity.com': 'lookalike',
  'steamcommunity.ru': 'domain', 'steamcommunity-trade.com': 'hyphen', 'steamcommunitytrade.com': 'hyphen',
  'steamcommunity.com.tradeoffer.ru': 'subdomain', 'steam-trade.ru': 'hyphen', 'steamtrade.ru': 'hyphen', 'steam-community.com': 'lookalike',
  'discord-nitro.gift': 'hyphen', 'discordnitro.com': 'hyphen', 'dlscord.com': 'lookalike', 'dicsord.com': 'lookalike', 'discord.gifts': 'domain',
  'paypa1.com': 'lookalike', [cyr]: 'lookalike', 'paypal.com.secure-login.ru': 'subdomain', 'apple-id-verify.com': 'hyphen',
  'apple.com-verify.ru': 'subdomain', 'gooogle.com': 'lookalike', 'rnicrosoft.com': 'lookalike', 'swedbank-login.ee': 'hyphen',
  'steamcommunity-trade.vercel.app': 'subdomain', 'steamcomunity.netlify.app': 'subdomain', 'faceit.gg': 'domain', 'lobby-voice.com': 'domain',
  'lobby-voice-download.com': 'hyphen', 'batttle.net': 'lookalike', 'batle.net': 'lookalike', 'roblox.gift': 'domain', 'privat24-ua.com': 'hyphen'
};
for (const [host, reason] of Object.entries(FAKE)) {
  const v = guard.checkHost(host);
  ok(v && v.reason === reason, host + ' → expected ' + reason + ', got ' + (v ? v.reason + ' (' + v.brand + ')' : 'nothing'));
}

console.log('Guard: real sites pass');
const REAL = ['steamcommunity.com', 'store.steampowered.com', 'help.steampowered.com', 'discord.com', 'discord.gg', 'cdn.discordapp.com', 'discord.gift',
  'paypal.com', 'www.paypal.com', 'paypal.de', 'google.com', 'google.ee', 'mail.google.com', 'youtube.com', 'm.youtube.com', 'apple.com', 'apple.ee',
  'github.com', 'andrii.github.io', 'gitlab.com', 'twitchy.com', 'switch.ch', 'cloud.com', 'pcloud.com', 'bottle.com', 'telegram.com', 'telegra.ph',
  'minecraft.wiki', 'leagueoflegends.co.kr', 'discordbotlist.com', 'apple-cloudkit.com', 'big-apple-pizza.com', 'steam-punk.com', 'steamstat.us',
  'lobby-voice.online', 'app.lobby-voice.online', 'rimi.ee', 'bolt.eu', 'err.ee', 'delfi.ee', 'en.wikipedia.org', 'lh3.googleusercontent.com',
  's3.amazonaws.com', 'outlook.live.com', 'login.microsoftonline.com', 'icloud.com.cn', 'binance.us', 'static.faceit-cdn.net', 'steam.example.com',
  'my-portfolio.vercel.app', 'localhost', '192.168.1.1', 'monobank.ua', 'privat24.ua', 'swedbank.ee', 'www.swedbank.lv', 'twitch.tv', 'outlook.com'];
for (const host of REAL) {
  const v = guard.checkHost(host);
  ok(!v, host + ' → should pass, flagged as ' + (v && v.reason + ' of ' + v.brand));
}
ok(guard.check('solby://today/') === null && guard.check('file:///C:/x.html') === null, 'non-web addresses are ignored');
ok(guard.checkHost('steamcommunlty.com', ['steamcommunlty.com']) === null, 'a site the person trusted passes');
const m = guard.checkHost('steamcommunlty.com').marks;
ok(m && m.fake.join('') === 'steamcommunlty' && m.fake[1] === 'l' && m.real[1] === 'i', 'the differing letter is marked');

console.log('Guard: risky downloads');
const r1 = guard.risky('photo.jpg.exe'), r2 = guard.risky('Setup.EXE'), r3 = guard.risky('invoice.pdf.scr');
ok(r1 && r1.disguised, 'photo.jpg.exe is a disguised program');
ok(r2 && r2.ext === 'exe' && !r2.disguised, 'Setup.EXE is a program');
ok(r3 && r3.disguised, 'invoice.pdf.scr is a disguised program');
ok(!guard.risky('report.pdf') && !guard.risky('song.mp3') && !guard.risky('noext'), 'documents and media are not risky');
ok(guard.risky('game.iso') && guard.risky('run.ps1') && guard.risky('link.lnk'), 'iso, ps1 and lnk are risky');

console.log('Google sign-in');
const si = require('../src/main/signin');
const eUA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) solby/0.1.0 Chrome/156.0.8078.129 Electron/45.6.1 Safari/537.36';
const nUA = si.reduceUA(eUA);
ok(nUA === 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36', 'usual name: no Electron, reduced Chrome version → ' + nUA);
ok(si.chromeless(nUA) === 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome Safari/537.36', 'sign-in name drops the Chrome version');
const ff = si.firefox('win32', Date.parse('2026-12-08T12:00:00Z'));
ok(/^Mozilla\/5\.0 \(Windows NT 10\.0; Win64; x64; rv:(\d+)\.0\) Gecko\/20100101 Firefox\/\1\.0$/.test(ff) && +ff.match(/rv:(\d+)/)[1] >= 158, 'Firefox name is current: ' + ff);
ok(si.isSignin('https://accounts.google.com/v3/signin/identifier?x') && !si.isSignin('https://mail.google.com/mail/') && !si.isSignin('http://accounts.google.com/'), 'only https://accounts.google.com is the sign-in host');
ok(si.isRejected('https://accounts.google.com/v3/signin/rejected?continue=x') && si.isRejected('https://accounts.google.com/signin/v2/deniedsigninrejected?x') && !si.isRejected('https://accounts.google.com/v3/signin/challenge/pwd'), 'the "couldn\u2019t sign you in" page is recognised');
ok(si.retryUrl('https://accounts.google.com/v3/signin/rejected?continue=' + encodeURIComponent('https://mail.google.com/mail/')) === 'https://accounts.google.com/ServiceLogin?continue=' + encodeURIComponent('https://mail.google.com/mail/'), 'retry goes back to the same Google service');
ok(si.retryUrl('https://accounts.google.com/v3/signin/rejected?continue=' + encodeURIComponent('https://evil.example/')) === 'https://accounts.google.com/ServiceLogin', 'retry never follows a non-Google continue address');
ok(si.isGoogleService('https://mail.google.com/mail/') && si.isGoogleService('https://www.google.co.uk/') && si.isGoogleService('https://www.youtube.com/') && !si.isGoogleService('https://lobby-voice.online/') && !si.isGoogleService('https://google.com.evil.ru/'), 'Google services are told apart from other sites');

console.log('Your sites');
const tl = require('../src/main/tiles');
const names = [['Inbox (3) - andrii@gmail.com - Gmail', 'mail.google.com', 'Gmail'], ['(1) YouTube', 'www.youtube.com', 'YouTube'], ['ERR uudised', 'www.err.ee', 'ERR uudised'],
  ['Welcome to Steam', 'store.steampowered.com', 'Steam'], ['Lobby', 'app.lobby-voice.online', 'Lobby'], ['Tallinn - Wikipedia', 'en.wikipedia.org', 'Wikipedia'],
  ['LGF5411/lobby: voice for gamers', 'github.com', 'github.com'], ['', 'news.bbc.co.uk', 'bbc.co.uk']];
for (const [t, h, want] of names) ok(tl.siteName(t, h) === want, 'tile name for ' + h + ' → ' + tl.siteName(t, h) + ' (want ' + want + ')');
const tnow = Date.now(), DAY = 86400000;
const tops = tl.top([{ u: 'https://www.youtube.com/watch?v=1', t: 'Clip - YouTube', v: 3, l: tnow - DAY / 2 }, { u: 'https://www.youtube.com/', t: 'YouTube', v: 5, l: tnow - 2 * DAY, f: 'https://www.youtube.com/favicon.ico' },
  { u: 'https://mail.google.com/mail/u/0/', t: 'Inbox - Gmail', v: 9, l: tnow }, { u: 'https://www.google.com/search?q=x', t: 'x - Google Search', v: 20, l: tnow },
  { u: 'https://accounts.google.com/v3/signin', t: 'Sign in', v: 4, l: tnow }, { u: 'https://err.ee/', t: 'ERR', v: 1, l: tnow - 40 * DAY }], { now: tnow, hidden: ['https://err.ee'] });
ok(tops.map((x) => x.title).join() === 'Gmail,YouTube', 'sites ranked by use, search results, sign-in pages and removed sites left out: ' + tops.map((x) => x.title).join());
ok(tops[1].url === 'https://www.youtube.com/' && tops[1].favicon, 'a site opens its most visited page, with its icon');

console.log('Sun');
const sun = require('../src/main/sun');
const local = (ms) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Tallinn', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(ms));
const mins = (hhmm) => +hhmm.slice(0, 2) * 60 + +hhmm.slice(3);
const near = (ms, want, tol) => Math.abs(mins(local(ms)) - mins(want)) <= tol;
const winter = sun.day(Date.parse('2026-12-08T10:00:00Z'), 'tallinn');
ok(near(winter.rise, '09:12', 20) && near(winter.set, '15:19', 20), 'Tallinn 8 Dec: sunrise ' + local(winter.rise) + ', sunset ' + local(winter.set));
ok(winter.phase === 'day', 'Tallinn 8 Dec 12:00 is day, got ' + winter.phase);
const summer = sun.day(Date.parse('2026-06-21T10:00:00Z'), 'tallinn');
ok(near(summer.rise, '04:02', 25) && near(summer.set, '22:43', 25), 'Tallinn 21 Jun: sunrise ' + local(summer.rise) + ', sunset ' + local(summer.set));
const late = sun.day(Date.parse('2026-12-08T21:00:00Z'), 'tallinn');
ok(late.phase === 'night', 'Tallinn 8 Dec 23:00 is night, got ' + late.phase);
ok(Object.keys(sun.PLACES).length >= 8, 'places to pick from');

console.log('Pages and icons');
const sprite = fs.readFileSync(path.join(SRC, 'renderer', 'icons.js'), 'utf8');
const ids = new Set([...sprite.matchAll(/id=\\"([a-z0-9-]+)\\"/g)].map((x) => x[1]));
for (const f of files.filter((x) => /\.(js|html)$/.test(x) && !x.endsWith('icons.js'))) {
  const text = fs.readFileSync(f, 'utf8');
  for (const [, id] of text.matchAll(/['"#](i-[a-z0-9-]+)['"]/g)) ok(ids.has(id), path.relative(ROOT, f) + ' uses a missing icon ' + id);
  if (f.endsWith('.html')) {
    for (const [, ref] of text.matchAll(/(?:src|href)="([^"#:]+)"/g)) ok(fs.existsSync(path.join(path.dirname(f), ref)), path.relative(ROOT, f) + ' links a missing file ' + ref);
    for (const [, ref] of text.matchAll(/solby:\/\/assets\/([^"]+)"/g)) ok(fs.existsSync(path.join(SRC, 'renderer', ref)), path.relative(ROOT, f) + ' links a missing asset ' + ref);
  }
}
const pkg = require('../package.json');
ok(fs.existsSync(path.join(ROOT, pkg.main)), 'package.json main exists');
ok(fs.existsSync(path.join(ROOT, 'build', 'icon.ico')) && fs.existsSync(path.join(ROOT, 'build', 'icon.png')), 'app icon exists');

console.log(failed ? '\n' + failed + ' failed, ' + passed + ' passed' : '\nAll ' + passed + ' checks passed');
process.exit(failed ? 1 : 0);
