'use strict';
// The Google account button. Signed in = Google's session cookie is in Solby. Name, address and photo come from
// the list of signed-in accounts that Chrome reads too; if that list can't be read, the button still shows "signed in".
const C = require('./ctx');
const { S } = C;

let timer = null;
function refreshAccount() {
  clearTimeout(timer);
  timer = setTimeout(() => check().catch(() => {}), 500);
}

async function check() {
  if (!C.ses) return;
  const jar = await C.ses.cookies.get({ domain: 'google.com' }).catch(() => []);
  if (!jar.some((c) => /^(SID|__Secure-1PSID|__Secure-3PSID)$/.test(c.name))) { setAccount(null); return; }
  let info = { name: '', email: '', photo: null, more: 0 };
  try {
    const r = await C.ses.fetch('https://accounts.google.com/ListAccounts?gpsia=1&source=ChromiumBrowser&json=standard', { credentials: 'include', cache: 'no-store' });
    const j = JSON.parse((await r.text()).replace(/^\)\]\}'\s*/, ''));
    const list = (Array.isArray(j) && Array.isArray(j[1]) ? j[1] : []).filter((a) => Array.isArray(a) && a[3]);
    const a = list[0];
    if (a) {
      const photo = /^https:\/\/[a-z0-9.-]+\.googleusercontent\.com\//i.test(String(a[4] || '')) ? String(a[4]).replace(/=s\d+(-c)?$/, '') + '=s96-c' : null;
      info = { name: String(a[2] || ''), email: String(a[3] || ''), photo, more: Math.max(0, list.length - 1) };
    }
  } catch (e) { /* the button still knows you are signed in */ }
  setAccount(info);
}

function setAccount(a) {
  if (JSON.stringify(a) === JSON.stringify(S.account)) return;
  S.account = a;
  C.broadcast();
}

function watch() {
  C.ses.cookies.on('changed', (_e, c) => { if (/(^|\.)google\.com$/.test(String(c.domain || '')) && /SID$/.test(c.name)) refreshAccount(); });
  refreshAccount();
}

const URLS = {
  signin: 'https://accounts.google.com/ServiceLogin?continue=' + encodeURIComponent('https://myaccount.google.com/'),
  gmail: 'https://mail.google.com/mail/', youtube: 'https://www.youtube.com/', drive: 'https://drive.google.com/', calendar: 'https://calendar.google.com/',
  manage: 'https://myaccount.google.com/', signout: 'https://accounts.google.com/Logout?continue=' + encodeURIComponent('https://www.google.com/')
};

function act(a) {
  C.closePop();
  if (Object.prototype.hasOwnProperty.call(URLS, a)) C.addTab({ url: URLS[a], private: false });
  else if (a === 'lobby') {
    const t = S.tabs.find((x) => C.hostOf(x.url) === C.LOBBY_HOST);
    if (t) C.select(t.id); else C.addTab({ url: C.LOBBY_URL, title: 'Lobby', pinned: true });
  }
}

Object.assign(C, { refreshAccount, setAccount, watchAccount: watch, accountAct: act });
