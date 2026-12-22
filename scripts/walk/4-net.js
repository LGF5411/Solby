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
  const got = [];
  const say = (title) => (q, r) => {
    if (/^accounts\./.test(q.headers.host)) { got.push([q.method, q.headers['user-agent']]); r.setHeader('content-type', 'text/html'); r.end('<title>accounts ' + q.method + '</title><script>document.title += " " + (navigator.userAgent === ' + JSON.stringify(q.headers['user-agent']) + ' ? "same name" : "two names")</script>'); return; }
    if (/^nas\./.test(q.headers.host) && q.headers.authorization !== 'Basic ' + Buffer.from('me:secret').toString('base64')) { r.writeHead(401, { 'WWW-Authenticate': 'Basic realm="Disk"' }); r.end('no'); return; }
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

  await step('n04-was-safe', async () => {
    C.omniEnter('both.solby-test.com', '');
    ok(await until(() => t().error && /both\./.test(t().error.url)), 'a site that was safe before does not quietly open without protection', [t().title, t().url, t().error]);
    ok(await until(() => page('!document.getElementById("more").hidden')), 'the person may still do it');
    await page('document.getElementById("go").click()').catch(() => {});
    ok(await until(() => t().title === 'plain both.solby-test.com'), 'and then it opens', [t().title, t().url, t().error]);
  }, 0);

  await step('n05-signin', async () => {
    S.httpOk.add('accounts.solby-test.com');
    S.httpOk.add('work.solby-test.com');
    C.go(t(), 'http://work.solby-test.com/');
    await until(() => t().title.startsWith('plain work'));
    await page('location.href="http://accounts.solby-test.com/start"').catch(() => {});
    ok(await until(() => t().title === 'accounts GET same name'), 'a link into the sign-in page starts under the sign-in name', [t().title, got]);
    ok(/ Chrome Safari/.test(got[0][1]) && !t().error, 'which has no version in it', got);
    C.go(t(), 'http://work.solby-test.com/');
    await until(() => t().title.startsWith('plain work'));
    await page('const f=document.createElement("form");f.method="post";f.action="http://accounts.solby-test.com/saml";document.body.append(f);f.submit()').catch(() => {});
    ok(await until(() => t().title.startsWith('accounts POST')), 'a company sign-in keeps its posted answer', [t().title, got]);
  }, 0);

  await step('n06-login', async () => {
    S.httpOk.add('nas.solby-test.com');
    C.go(t(), 'http://nas.solby-test.com/');
    ok(await until(() => S.perms.some((p) => p.kind === 'auth')), 'a device that wants a password gets a card');
    const p = S.perms.find((x) => x.kind === 'auth');
    ok(p.auth.host === 'nas.solby-test.com' && p.auth.open, 'with its name and a word about the open line', p.auth);
    C.answerPerm({ id: p.id, allow: true, name: 'me', pass: 'wrong' });
    ok(await until(() => S.perms.some((x) => x.kind === 'auth' && x.id !== p.id && x.auth.again)), 'a wrong password is asked for again, and the card says so');
    C.answerPerm({ id: S.perms.find((x) => x.kind === 'auth').id, allow: true, name: 'me', pass: 'secret' });
    ok(await until(() => t().title === 'plain nas.solby-test.com'), 'and opens with the right one', t().title);
  }, 0);

  await step('n04-guard-redirect', async () => {
    C.danger.lists.cert = require('../../src/main/danger').build('evil.solby-test.com\n');
    C.go(t(), 'http://evil.solby-test.com/');
    ok(await until(() => t().blocked && t().blocked.reason === 'listed'), 'a listed address is stopped');
    ok(!t().view.webContents.getURL().includes('evil'), 'before it loads');
  }, 0);
  plain.close();
};
