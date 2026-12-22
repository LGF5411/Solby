'use strict';
// "Can't open this page": plain words first, the technical code last (handy for searching).
(async function () {
  const { $, t, ask, send } = Kit;
  const WHY = {
    '-105': 'There is no site at this address. Check the spelling.',
    '-137': 'There is no site at this address. Check the spelling.',
    '-106': 'You’re offline. Check Wi-Fi or the cable.',
    '-21': 'Your network changed while the page was loading.',
    '-102': 'The site refused to connect.',
    '-101': 'The connection was reset.',
    '-100': 'The site closed the connection.',
    '-109': 'The site can’t be reached from this network.',
    '-118': 'The site took too long to answer.',
    '-7': 'The site took too long to answer.',
    '-324': 'The site sent back an empty answer.',
    '-310': 'The page keeps redirecting in a loop. Clearing this site’s data may help: click the lock by the address.',
    '-300': 'This address isn’t valid.',
    '-200': 'The site’s certificate belongs to another address.',
    '-201': 'The site’s certificate has expired, or the clock on this computer is wrong.',
    '-202': 'Nobody Solby trusts has confirmed that this site is who it says it is.',
    '-206': 'The site’s certificate was revoked.'
  };
  $('retry').addEventListener('click', () => send('retry'));
  $('go').addEventListener('click', () => send('proceed'));
  const d = await ask('info');
  if (!d || !d.error) return;
  Kit.follow(d);
  const code = String(d.error.code);
  const crashed = /crash|killed|oom|abnormal|launch|integrity|memory/i.test(code);
  const cert = /^-2\d\d$/.test(code);
  const host = d.host || t('this page');
  $('title').textContent = crashed ? t('This tab stopped working') : cert ? t('{host} can’t prove who it is', { host }) : code === '-106' ? t('No internet') : t('Can’t open {host}', { host });
  $('why').textContent = crashed ? (/oom|memory/i.test(code) ? t('The page ran out of memory and closed. Trying again usually helps.') : t('Something on the page made it close. Trying again usually helps.'))
    : (WHY[code] ? t(WHY[code]) : cert ? t('The site’s certificate isn’t valid.') : t('The site didn’t answer. Check your connection and try again.')) + (cert ? ' ' + t('Someone may be listening in, so Solby stopped here.') : '');
  if (cert && code !== '-206' && !d.strict) { // a known bank, shop or mail with a bad certificate has no innocent explanation
    $('more').hidden = false;
    $('risk').textContent = t('A home router or your own server often looks like this. On a shop, bank or mail it means danger: anything you type can be read. Solby will remember your choice until you close it.');
  }
  if (d.plain) {
    $('more').hidden = false;
    $('more').querySelector('summary').textContent = t('Open without protection');
    $('risk').textContent = t('This site used to open over a protected connection, and now that does not work. It can be opened without protection: then others in this network can read and change the page.');
  }
  $('code').textContent = crashed ? '' : d.error.desc && /^ERR_/.test(d.error.desc) ? d.error.desc + ' (' + code + ')' : code;
  document.title = $('title').textContent;
  // The network is back: no need to press anything.
  if (code === '-106' || code === '-21') window.addEventListener('online', () => send('retry'));
})();
