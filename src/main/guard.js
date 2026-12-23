'use strict';
// Guard: spots addresses that pretend to be a known site, and files that can run programs.
const fs = require('fs');
const { domainToUnicode } = require('url');
const tldts = require('tldts');

// Brands people get phished for, with their real domains.
// anyTld: the brand owns its name in most countries. word: the name is also an ordinary word
// ("steam", "apple", "telegram"), so Solby needs a second clue (login, gift, trade…) before it warns.
const BRANDS = [
  { label: 'steamcommunity', name: 'Steam', domains: ['steamcommunity.com'] },
  { label: 'steampowered', name: 'Steam', domains: ['steampowered.com'] },
  { label: 'steam', name: 'Steam', word: true, domains: ['steampowered.com', 'steamcommunity.com', 'steam-chat.com', 'steamgames.com', 'steamstatic.com', 'steamusercontent.com', 'steamchina.com', 'steam.tv', 'steamdeck.com', 'valvesoftware.com'] },
  { label: 'discord', name: 'Discord', word: true, domains: ['discord.com', 'discord.gg', 'discordapp.com', 'discordapp.net', 'discord.media', 'discord.new', 'discord.gift', 'discord.dev', 'discord.co', 'discordstatus.com'] },
  { label: 'faceit', name: 'FACEIT', domains: ['faceit.com', 'faceit-cdn.net'] },
  { label: 'epicgames', name: 'Epic Games', domains: ['epicgames.com', 'epicgames.dev', 'unrealengine.com'] },
  { label: 'battle', name: 'Battle.net', word: true, domains: ['battle.net'] },
  { label: 'blizzard', name: 'Blizzard', word: true, domains: ['blizzard.com', 'battle.net'] },
  { label: 'riotgames', name: 'Riot Games', domains: ['riotgames.com'], anyTld: true },
  { label: 'leagueoflegends', name: 'League of Legends', domains: ['leagueoflegends.com'], anyTld: true },
  { label: 'playvalorant', name: 'Valorant', domains: ['playvalorant.com'] },
  { label: 'roblox', name: 'Roblox', domains: ['roblox.com', 'rbxcdn.com'] },
  { label: 'minecraft', name: 'Minecraft', domains: ['minecraft.net', 'minecraft.wiki'] },
  { label: 'ubisoft', name: 'Ubisoft', domains: ['ubisoft.com', 'ubi.com'] },
  { label: 'playstation', name: 'PlayStation', domains: ['playstation.com', 'playstation.net'], anyTld: true },
  { label: 'xbox', name: 'Xbox', domains: ['xbox.com'], anyTld: true },
  { label: 'twitch', name: 'Twitch', word: true, domains: ['twitch.tv'] },
  { label: 'youtube', name: 'YouTube', domains: ['youtube.com', 'youtu.be', 'youtube-nocookie.com', 'youtubekids.com'], anyTld: true },
  { label: 'google', name: 'Google', domains: ['google.com', 'google-analytics.com', 'googleusercontent.com', 'googleapis.com', 'googlevideo.com', 'googleadservices.com', 'googlesyndication.com', 'googletagmanager.com', 'google.dev', 'google.cloud'], anyTld: true },
  { label: 'gmail', name: 'Gmail', domains: ['gmail.com'] },
  { label: 'microsoft', name: 'Microsoft', domains: ['microsoft.com', 'microsoftstore.com', 'microsoftonline.com', 'microsoft365.com'], anyTld: true },
  { label: 'outlook', name: 'Outlook', word: true, domains: ['outlook.com', 'live.com', 'office.com', 'office365.com', 'microsoftonline.com', 'microsoft365.com'] },
  { label: 'apple', name: 'Apple', word: true, domains: ['apple.com', 'apple.news'], anyTld: true },
  { label: 'icloud', name: 'iCloud', domains: ['icloud.com', 'icloud.com.cn'] },
  { label: 'paypal', name: 'PayPal', domains: ['paypal.com', 'paypal.me', 'paypal-community.com', 'paypalobjects.com'], anyTld: true },
  { label: 'facebook', name: 'Facebook', domains: ['facebook.com', 'fb.com'], anyTld: true },
  { label: 'instagram', name: 'Instagram', domains: ['instagram.com'], anyTld: true },
  { label: 'whatsapp', name: 'WhatsApp', domains: ['whatsapp.com', 'whatsapp.net', 'wa.me'] },
  { label: 'telegram', name: 'Telegram', word: true, domains: ['telegram.org', 't.me', 'telegram.me', 'telegra.ph'] },
  { label: 'netflix', name: 'Netflix', domains: ['netflix.com', 'netflix.shop'], anyTld: true },
  { label: 'spotify', name: 'Spotify', domains: ['spotify.com', 'spotify.link', 'spotify.design'], anyTld: true },
  { label: 'amazon', name: 'Amazon', word: true, domains: ['amazon.com', 'amazon.jobs', 'amazon.science', 'amazon.dev'], anyTld: true },
  { label: 'github', name: 'GitHub', domains: ['github.com', 'github.io', 'githubusercontent.com', 'github.dev', 'github.blog', 'githubassets.com', 'githubstatus.com'] },
  { label: 'revolut', name: 'Revolut', domains: ['revolut.com', 'revolut.me'] },
  { label: 'binance', name: 'Binance', domains: ['binance.com', 'binance.vision'], anyTld: true },
  { label: 'swedbank', name: 'Swedbank', domains: ['swedbank.ee', 'swedbank.com'], anyTld: true },
  { label: 'luminor', name: 'Luminor', domains: ['luminor.ee'], anyTld: true },
  { label: 'privatbank', name: 'PrivatBank', domains: ['privatbank.ua', 'privat24.ua'], anyTld: true },
  { label: 'privat24', name: 'Privat24', domains: ['privat24.ua'] },
  { label: 'monobank', name: 'monobank', domains: ['monobank.ua'], anyTld: true },
  { label: 'smart-id', name: 'Smart-ID', domains: ['smart-id.com'] },
  { label: 'lobby-voice', name: 'Lobby', domains: ['lobby-voice.online'] }
];
const OFFICIAL = new Set(BRANDS.flatMap((b) => b.domains));
// Free hosting where anyone picks the subdomain: the part people read is that subdomain.
const HOSTED = new Set(['github.io', 'vercel.app', 'netlify.app', 'pages.dev', 'workers.dev', 'web.app', 'firebaseapp.com', 'herokuapp.com',
  'glitch.me', 'onrender.com', 'replit.app', 'repl.co', 'webflow.io', 'framer.website', 'framer.app', 'wixsite.com', 'weebly.com', 'blogspot.com',
  'notion.site', 'carrd.co', 'square.site', 'ngrok.io', 'ngrok-free.app', 'trycloudflare.com', 'azurewebsites.net', 'web.core.windows.net']);
// Words that turn a borrowed brand name into bait.
const BAIT = ['login', 'logon', 'signin', 'sign', 'verify', 'verification', 'secure', 'security', 'account', 'accounts', 'auth', 'support',
  'helpdesk', 'update', 'billing', 'payment', 'wallet', 'gift', 'gifts', 'nitro', 'free', 'giveaway', 'promo', 'bonus', 'reward', 'rewards',
  'prize', 'claim', 'unlock', 'unban', 'appeal', 'recover', 'recovery', 'reset', 'confirm', 'trade', 'tradeoffer', 'offer', 'skins', 'skin',
  'cases', 'drop', 'drops', 'market', 'inventory', 'password', 'official', 'community', 'store', 'id', '2fa', 'guard', 'bank', 'check', 'event'];
// ccTLDs and the classic endings: an ordinary-word brand name there is usually an ordinary site (telegram.com is a newspaper).
// Endings given away for nothing are the exception.
const CHEAP = /^(tk|ml|ga|cf|gq|cc|ws|pw|su)$/;
const PLAIN_SUFFIX = /^(com|net|org|edu|gov|info|[a-z]{2}|(co|com|org|net|ac|gov|edu)\.[a-z]{2})$/;

// Letters that look alike: Cyrillic and Greek twins, digits and pairs that read as one letter.
const TWINS = {
  'а': 'a', 'е': 'e', 'о': 'o', 'р': 'p', 'с': 'c', 'у': 'y', 'х': 'x', 'і': 'i', 'ј': 'j', 'ѕ': 's', 'ԁ': 'd',
  'ӏ': 'l', 'һ': 'h', 'ԛ': 'q', 'ԝ': 'w', 'ɡ': 'g', 'ı': 'i', 'ɩ': 'i', 'ℓ': 'l', 'ο': 'o', 'α': 'a', 'ε': 'e',
  'ν': 'v', 'κ': 'k', 'τ': 't', 'ι': 'i', 'ρ': 'p'
};

function skeleton(s) {
  let x = String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  x = Array.from(x).map((ch) => TWINS[ch] || ch).join('');
  return x.replace(/rn/g, 'm').replace(/vv/g, 'w').replace(/cl/g, 'd')
    .replace(/[1i|!]/g, 'l').replace(/0/g, 'o').replace(/3/g, 'e').replace(/[5$]/g, 's').replace(/@/g, 'a');
}

// Optimal-string-alignment distance: insert, delete, replace, swap neighbours.
function distance(a, b) {
  const m = a.length, n = b.length;
  if (Math.abs(m - n) > 2) return 3;
  const d = Array.from({ length: m + 1 }, (_, i) => [i].concat(new Array(n).fill(0)));
  for (let j = 1; j <= n; j++) d[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const c = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + c);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[m][n];
}

// Split two words into [same start, different middle, same end] so the UI can mark the difference.
function marks(fake, real) {
  let p = 0;
  while (p < fake.length && p < real.length && fake[p] === real[p]) p++;
  let s = 0;
  while (s < fake.length - p && s < real.length - p && fake[fake.length - 1 - s] === real[real.length - 1 - s]) s++;
  return {
    fake: [fake.slice(0, p), fake.slice(p, fake.length - s), fake.slice(fake.length - s)],
    real: [real.slice(0, p), real.slice(p, real.length - s), real.slice(real.length - s)]
  };
}

const BAIT_SKEL = BAIT.map((w) => skeleton(w));
function bait(skel) {
  const tokens = skel.split(/[^a-z0-9]+/).filter(Boolean);
  return BAIT_SKEL.some((w) => tokens.includes(w) || (w.length >= 5 && skel.includes(w)));
}

// One slip of the finger or eye away from the brand: a letter replaced, missing, doubled or swapped.
// The first letter must stay (twitch/switch, icloud/pcloud are different words), and a letter added at the end
// only counts when it doubles the last one (discordd, not twitchy). For ordinary-word brands only missing,
// doubled and swapped letters count (battle/bottle are both words).
function typo(a, b, word) {
  if (a === b) return false;
  const la = a.length, lb = b.length;
  let i = 0;
  while (i < Math.min(la, lb) && a[i] === b[i]) i++;
  if (i === 0) return false;
  if (la === lb) {
    if (a.slice(i + 1) === b.slice(i + 1)) return !word;
    return i + 1 < la && a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2);
  }
  if (la === lb + 1) {
    if (a.slice(i + 1) !== b.slice(i)) return false;
    if (i === lb) return a[i] === b[lb - 1];
    return !word || a[i] === a[i - 1] || a[i] === a[i + 1];
  }
  if (la === lb - 1) return a.slice(i) === b.slice(i + 1);
  return false;
}

// How one label (or subdomain) borrows a brand: 'domain' exact name, 'lookalike', or 'hyphen' (name plus other words).
function matchLabel(text, b, bs) {
  if (text === b.label) return 'domain';
  const skel = skeleton(text);
  if (skel === bs) return 'lookalike';
  if (b.label.length >= 6 && typo(skel, bs, b.word)) return 'lookalike';
  const words = text.split('-').filter(Boolean);
  if (words.length > 1) {
    const at = words.findIndex((w) => w === b.label || skeleton(w) === bs);
    if (at >= 0 && (!b.word || bait(skeleton(words.filter((_, j) => j !== at).join('-'))))) return 'hyphen';
  }
  if (b.label.includes('-') && skel.includes(bs)) return 'hyphen';
  if (b.label.length >= 5) {
    const k = skel.indexOf(bs);
    if (k >= 0 && bait(skel.slice(0, k) + '-' + skel.slice(k + bs.length))) return 'hyphen';
  }
  return null;
}

function checkHost(rawHost, allow) {
  const host = String(rawHost || '').toLowerCase().replace(/\.$/, '');
  if (!host || (allow && allow.includes(host))) return null;
  const p = tldts.parse(host);
  if (!p.domain || p.isIp) return null;
  const hosted = HOSTED.has(p.domain);
  if (OFFICIAL.has(p.domain) && !hosted) return null;
  const label = p.domainWithoutSuffix || '';
  const shown = label.includes('xn--') ? (domainToUnicode(p.domain) || p.domain).slice(0, -(p.publicSuffix.length + 1)) : label;
  const subs = (p.subdomain ? p.subdomain.split('.') : []).filter(Boolean).map((w) => (w.includes('xn--') ? domainToUnicode(w) || w : w));
  const hostBait = bait(skeleton(host));
  for (const b of BRANDS) {
    const bs = skeleton(b.label);
    let reason = null;
    if (!hosted) {
      if (label === b.label) {
        if ((b.anyTld || b.word) && PLAIN_SUFFIX.test(p.publicSuffix) && !CHEAP.test(p.publicSuffix)) return null;
        reason = 'domain';
      } else {
        reason = matchLabel(shown, b, bs);
        if (reason === 'domain') reason = null;
      }
    }
    // paypal.com.secure-check.ru, steamcommunity-trade.vercel.app
    for (let i = 0; i < subs.length && !reason; i++) {
      const r = matchLabel(subs[i], b, bs);
      if (!r) continue;
      if (r === 'hyphen') reason = 'subdomain';
      else if (b.label.length >= 5 && (!b.word || hostBait || /^(com|net|org)$/.test(subs[i + 1] || ''))) reason = 'subdomain';
      else if (hosted && r === 'lookalike') reason = 'subdomain';
    }
    if (!reason) continue;
    const real = b.domains[0];
    const realLabel = real.slice(0, real.indexOf('.'));
    return {
      host,
      brand: b.name,
      real,
      reason,
      suffix: '.' + p.publicSuffix,
      realSuffix: real.slice(real.indexOf('.')),
      marks: reason === 'lookalike' ? marks(shown, realLabel) : null,
      shown: shown + '.' + p.publicSuffix
    };
  }
  return null;
}

function check(url, allow) {
  if (!/^https?:/i.test(url || '')) return null;
  try { return checkHost(new URL(url).hostname, allow); } catch (e) { return null; }
}

// Files that can run code on Windows. A second extension before them ("photo.jpg.exe") is a disguise.
const RISKY = new Set(['exe', 'msi', 'msix', 'msixbundle', 'appx', 'appxbundle', 'appinstaller', 'msp', 'mst', 'bat', 'cmd', 'com', 'scr', 'pif', 'cpl', 'js', 'jse', 'vb', 'vbs', 'vbe', 'ws', 'wsf', 'wsc', 'wsh', 'sct', 'ps1', 'ps1xml', 'psm1', 'psd1',
  'hta', 'jar', 'lnk', 'url', 'website', 'scf', 'reg', 'inf', 'iso', 'img', 'vhd', 'vhdx', 'dll', 'ocx', 'sys', 'msc', 'application', 'appref-ms', 'chm', 'hlp', 'settingcontent-ms', 'library-ms', 'search-ms', 'searchconnector-ms', 'diagcab',
  'gadget', 'xll', 'xbap', 'job', 'themepack', 'rdp', 'py', 'pyw']);
// Ordinary installers and programs; everything else in RISKY is a script or a shortcut that people rarely mean to run.
const PROGRAMS = new Set(['exe', 'msi', 'msix', 'msixbundle', 'appx', 'appxbundle', 'iso', 'img']);
function risky(name) {
  const parts = String(name || '').toLowerCase().split('.').map((x) => x.trim());
  if (parts.length < 2) return null;
  const ext = parts[parts.length - 1];
  if (!RISKY.has(ext)) return null;
  const disguised = parts.length > 2 && /^(jpe?g|png|gif|webp|heic|avif|svg|bmp|tiff?|pdf|docx?|xlsx?|pptx?|odt|rtf|csv|txt|html?|mp[34]|m4[av]|mkv|avi|mov|webm|flac|wav|ogg|zip|rar|7z|tar|gz)$/.test(parts[parts.length - 2]);
  return { ext, disguised, script: !PROGRAMS.has(ext) };
}

// Publishers whose downloads are their own programs.
const PUBLISHERS = new Set(['steampowered.com', 'steamstatic.com', 'epicgames.com', 'battle.net', 'blizzard.com', 'riotgames.com', 'ea.com', 'ubisoft.com', 'gog.com', 'rockstargames.com', 'minecraft.net', 'roblox.com',
  'nvidia.com', 'amd.com', 'intel.com', 'logitech.com', 'logitechg.com', 'razer.com', 'steelseries.com', 'corsair.com', 'obsproject.com', 'videolan.org', '7-zip.org', 'microsoft.com', 'visualstudio.com', 'python.org', 'nodejs.org', 'zoom.us', 'spotify.com', 'lobby-voice.online']);
// Places where anyone can post a file: "try my game" in a chat is how accounts get stolen. Programs from here always ask.
const SHARED = new Set(['discord.com', 'discordapp.com', 'discordapp.net', 'telegram.org', 't.me', 'whatsapp.com', 'vk.com', 'steamcommunity.com', 'steamusercontent.com', 'mega.nz', 'mediafire.com', 'dropbox.com', 'dropboxusercontent.com',
  'google.com', 'googleusercontent.com', 'live.com', 'sharepoint.com', 'wetransfer.com', 'gofile.io', 'file.io', 'pixeldrain.com', 'anonfiles.com', 'yadi.sk', 'yandex.ru', 'mail.ru', 'github.com', 'githubusercontent.com', 'itch.io', 'pastebin.com', 'ipfs.io']);
// The real address of a known brand.
const known = (host) => OFFICIAL.has(domainOf(host)) && !HOSTED.has(domainOf(host));
const domainOf = (host) => tldts.getDomain(String(host || '')) || '';
const official = (host) => PUBLISHERS.has(domainOf(host));
const shared = (host) => SHARED.has(domainOf(host)) || HOSTED.has(domainOf(host));

// Mark of the Web: Windows SmartScreen and Defender treat the file as "from the internet".
function markOfTheWeb(file, url, referrer) {
  if (process.platform !== 'win32') return false;
  try {
    const clean = (u) => String(u || '').replace(/[\r\n]/g, '');
    fs.writeFileSync(file + ':Zone.Identifier', '[ZoneTransfer]\r\nZoneId=3\r\n' + (referrer ? 'ReferrerUrl=' + clean(referrer) + '\r\n' : '') + 'HostUrl=' + clean(url) + '\r\n');
    return true;
  } catch (e) {
    return false;
  }
}

module.exports = { check, checkHost, official, shared, known, skeleton, distance, typo, marks, risky, markOfTheWeb, BRANDS, RISKY: [...RISKY] };
