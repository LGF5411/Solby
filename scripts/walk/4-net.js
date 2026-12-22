'use strict';
// https first, the way back to http, and certificates. Needs its own servers on ports 80 and 443 (Linux, root) and openssl;
// smoke.js sends *.solby-test.com to this computer. Elsewhere this part says that it was skipped.
const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');
const { execFileSync } = require('child_process');

module.exports = async ({ C, S, app, step, ok, until, page, shell, wait }) => {
  const dir = app.getPath('userData');
  const say = (title) => (q, r) => {
    if (/^loop\./.test(q.headers.host) && q.socket.encrypted) { r.writeHead(301, { Location: 'http://' + q.headers.host + q.url }); r.end(); return; }
    r.setHeader('content-type', 'text/html');
    r.end('<title>' + title + ' ' + q.headers.host + '</title><p>' + title);
  };
  let plain, safe;
  try {
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', path.join(dir, 'k.pem'), '-out', path.join(dir, 'c.pem'), '-days', '2', '-subj', '/CN=solby-test.com', '-addext', 'subjectAltName=DNS:*.solby-test.com'], { stdio: 'ignore' });
    plain = http.createServer(say('plain'));
    safe = https.createServer({ key: fs.readFileSync(path.join(dir, 'k.pem')), cert: fs.readFileSync(path.join(dir, 'c.pem')) }, say('safe'));
    await new Promise((res, rej) => plain.once('error', rej).listen(80, '127.0.0.1', res));
    await new Promise((res, rej) => safe.once('error', rej).listen(443, '127.0.0.1', res));
  } catch (e) { ok(true, 'network part skipped: ' + (e.code || e.message)); return; }
  const t = () => C.activeTab();
  const cert = async (host) => { C.go(t(), 'https://' + host + '/'); await until(() => t().error); };

  await step('n01-cert', async () => {
    C.addTab({ url: 'https://self.solby-test.com/' });
    ok(await until(() => t().error && t().error.code <= -200), 'an untrusted certificate stops the page', t().error);
    ok(await until(() => page('!document.getElementById("more").hidden')), 'with a way through for the person\'s own devices');
    await page('document.getElementById("go").click()');
    ok(await until(() => t().title === 'safe self.solby-test.com'), 'which opens the page', t().title);
    ok(t().badCert && await until(() => shell('document.getElementById("site").classList.contains("warn")')), 'and it stays marked as not secure');
    await cert('other.solby-test.com');
    ok(t().error && !S.certOk.has('other.solby-test.com'), 'other sites are still stopped');
  }, 0);

  await step('n02-https-first', async () => {
    S.certOk.set('both.solby-test.com', S.certSeen.print);
    C.go(t(), 'http://both.solby-test.com/');
    ok(await until(() => t().title === 'safe both.solby-test.com' && t().url.startsWith('https://')), 'an http link opens over https when the site has it', [t().title, t().url]);
    S.certOk.set('loop.solby-test.com', S.certSeen.print);
    C.go(t(), 'http://loop.solby-test.com/');
    ok(await until(() => t().title === 'plain loop.solby-test.com'), 'a site that insists on http gets http, without a loop', [t().title, t().url, t().error]);
  }, 0);

  await step('n03-http-only', async () => {
    await new Promise((r) => { safe.closeAllConnections(); safe.close(r); });
    await C.ses.closeAllConnections();
    C.omniEnter('old.solby-test.com', '');
    ok(await until(() => t().title === 'plain old.solby-test.com'), 'a typed site without https opens over http', [t().title, t().url, t().error]);
    ok(await until(() => shell('document.getElementById("sitetext").textContent').then((x) => /защищ|secure/i.test(x))), 'and says so');
    const urls = t().view.webContents.navigationHistory.getAllEntries().map((e) => e.url);
    ok(!urls.includes('https://old.solby-test.com/'), 'the failed attempt is not in the way of Back', urls);
    C.go(t(), 'https://old.solby-test.com/secret');
    await wait(300);
    ok(await until(() => t().error || t().title.startsWith('plain')), 'the page answers');
  }, 0);

  await step('n04-guard-redirect', async () => {
    C.danger.lists.cert = require('../../src/main/danger').build('evil.solby-test.com\n');
    C.go(t(), 'http://evil.solby-test.com/');
    ok(await until(() => t().blocked && t().blocked.reason === 'listed'), 'a listed address is stopped');
    ok(!t().view.webContents.getURL().includes('evil'), 'before it loads');
  }, 0);
  plain.close();
};
