'use strict';
// "Can't reach this page": plain words first, the technical code last (handy for searching).
(async function () {
  const $ = (id) => document.getElementById(id);
  const WHY = {
    '-105': 'This address can’t be found. Check the spelling.',
    '-137': 'This address can’t be found. Check the spelling.',
    '-106': 'You’re offline. Check Wi-Fi or the cable.',
    '-21': 'Your network changed while the page was loading.',
    '-102': 'The site refused to connect.',
    '-101': 'The connection was reset.',
    '-100': 'The site closed the connection.',
    '-109': 'The site can’t be reached from this network.',
    '-118': 'The site took too long to answer.',
    '-7': 'The site took too long to answer.',
    '-324': 'The site sent back an empty answer.',
    '-310': 'The page keeps redirecting in a loop. Clearing this site’s cookies may help.',
    '-300': 'This address isn’t valid.',
    '-200': 'The site’s security certificate doesn’t match its address, so Solby stopped here.',
    '-201': 'The site’s security certificate has expired or isn’t valid yet, so Solby stopped here.',
    '-202': 'The site’s security certificate isn’t trusted, so Solby stopped here.',
    '-203': 'The site’s security certificate isn’t valid, so Solby stopped here.'
  };
  $('retry').addEventListener('click', () => window.solbyPage && window.solbyPage.retry());
  const d = window.solbyPage ? await window.solbyPage.info() : null;
  if (!d || !d.error) return;
  const code = String(d.error.code);
  const crashed = /crash|killed|oom|abnormal|launch|integrity|memory/i.test(code);
  const cert = /^-2\d\d$/.test(code);
  $('title').textContent = crashed ? 'This tab stopped working' : cert ? 'This connection isn’t private' : 'Solby can’t reach ' + (d.host || 'this page');
  $('why').textContent = crashed ? (/oom|memory/i.test(code) ? 'The page ran out of memory and closed. Trying again usually helps.' : 'Something on the page made it close. Trying again usually helps.')
    : (WHY[code] || 'The site didn’t answer. Check your connection and try again.');
  $('code').textContent = crashed ? '' : (d.error.desc && /^ERR_/.test(d.error.desc) ? d.error.desc + ' (' + code + ')' : 'Code ' + code);
  document.title = $('title').textContent;
})();
