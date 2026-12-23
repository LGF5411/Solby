'use strict';
// Drives Solby in development (SOLBY_DEV=scripts/walk.js): walks through the screens, checks that things really happen
// and, when SOLBY_SHOTS names a folder, takes a picture of every step (ImageMagick "import").
const fs = require('fs');
const path = require('path');
const http = require('http');
const { pathToFileURL } = require('url');

module.exports = ({ C, app }) => {
  const { S } = C;
  const out = process.env.SOLBY_OUT || path.join(app.getPath('userData'), 'walk.json');
  const dir = process.env.SOLBY_SHOTS || '';
  const only = (process.env.SOLBY_ONLY || '').split(',').filter(Boolean);
  const log = [];
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const until = async (fn, ms = 6000) => { for (const end = Date.now() + ms; Date.now() < end;) { try { if (await fn()) return true; } catch (e) { /* not yet */ } await wait(60); } return false; };
  const shot = (name) => new Promise((res) => { if (!dir) return res(); if (process.platform !== 'win32') return require('child_process').execFile('import', ['-window', 'root', path.join(dir, name + '.png')], () => res());
    // Windows: .NET takes the picture, so the system's own caption buttons are in it too.
    const ps = "Add-Type -AssemblyName System.Windows.Forms,System.Drawing;$b=[System.Windows.Forms.Screen]::PrimaryScreen.Bounds;$m=New-Object System.Drawing.Bitmap $b.Width,$b.Height;[System.Drawing.Graphics]::FromImage($m).CopyFromScreen($b.Location,[System.Drawing.Point]::Empty,$b.Size);$m.Save('" + path.join(dir, name + '.png') + "')";
    return require('child_process').execFile('powershell.exe', ['-NoProfile', '-Command', ps], () => res()); });
  const shell = (js) => C.win.webContents.executeJavaScript(js, true);
  const over = (js) => C.overlay.webContents.executeJavaScript(js, true);
  const page = (js, t) => (t || C.activeTab()).view.webContents.executeJavaScript(js, true);
  const ok = (cond, what, more) => { log.push({ ok: !!cond, what, more: cond ? undefined : more }); if (!cond) console.log('  ✗ ' + what + (more !== undefined ? '  → ' + JSON.stringify(more) : '')); };
  const step = async (name, fn, ms = 700) => {
    if (only.length && !only.some((o) => name.startsWith(o))) return;
    try { await fn(); } catch (e) { ok(false, name + ' threw: ' + e.message); }
    await wait(ms);
    await shot(name);
  };
  const key = (k, mods = [], code) => C.handleKey({ type: 'keyDown', key: k, code: code || '', control: mods.includes('ctrl'), shift: mods.includes('shift'), alt: mods.includes('alt'), meta: false }, 'page');
  const T = (list) => (list || S.tabs).map((t) => t.title || t.url);

  // A small internet of its own, so the walk needs no network.
  const pages = {
    '/': '<title>Tallinn winter notes</title><style>body{font:17px/1.6 Georgia,serif;margin:0;color:#222}header{height:220px;background:linear-gradient(135deg,#2c3e66,#8fa6d8)}main{max-width:720px;margin:40px auto;padding:0 24px;height:3000px}</style><header></header><main><h1>Tallinn in December</h1><p>The sun rises a little after nine and sets before half past three.</p><p><a id="l" href="/two" target="_blank">Second page</a> <input id="i"></p></main>',
    '/two': '<title>Second page</title><h1>Two</h1><a href="/">one</a>',
    '/long': '<title>A very long page title that never seems to end, with news about games and films</title><h1>Long</h1>',
    '/ask': '<title>Asks</title><h1>Asks to show notifications</h1><script>Notification.requestPermission().then(r=>document.title="answer "+r)</script>',
    '/closer': '<title>Closer</title><script>setTimeout(()=>window.close(),600)</script>',
    '/pop': '<title>Pops</title><script>setTimeout(()=>{window.r=window.open("/two")},200)</script>',
    '/unload': '<title>Unload</title><input id=i><script>onbeforeunload=e=>{e.preventDefault();e.returnValue="x"}</script>',
    '/media': '<title>Film</title><body style="background:#111"><video id=v width=640 height=360 loop></video><script>const c=document.createElement("canvas");c.width=640;c.height=360;const g=c.getContext("2d");let n=0;setInterval(()=>{g.fillStyle="hsl("+(n++%360)+" 60% 40%)";g.fillRect(0,0,640,360)},40);const a=new AudioContext(),o=a.createOscillator(),d=a.createMediaStreamDestination(),q=a.createGain();q.gain.value=.05;o.connect(q);q.connect(d);o.start();const s=c.captureStream(25);d.stream.getAudioTracks().forEach(t=>s.addTrack(t));v.srcObject=s;v.play().catch(e=>document.title=e.message)</script>'
  };
  // Sign-in pages: the answer depends on the password, as on a real site.
  const login = (title, more) => '<title>' + title + '</title><style>body{font:16px system-ui;margin:0;display:grid;place-items:center;height:100vh;background:#eef1f6}form{background:#fff;padding:28px;border-radius:14px;display:grid;gap:10px;width:300px}input{height:38px;padding:0 10px;border:1px solid #bcc4d2;border-radius:8px}button{height:40px}</style><form method="post" action="/in"><h1>Sign in</h1>' + (more || '') + '<input name="email" type="email" id="u" autocomplete="username"><input name="pass" type="password" id="p" autocomplete="current-password"><button id="go">Sign in</button></form>';
  Object.assign(pages, {
    '/login': login('Login'),
    '/framed': '<title>Framed</title><p style="height:90px">Shop</p><iframe id="f" src="/login" style="width:420px;height:420px;border:0"></iframe>',
    '/low': login('Low').replace('place-items:center', 'place-items:end center'),
    '/window': '<title>Window</title><button id="b" style="height:60px">Sign in with a window</button><script>b.onclick=()=>window.open("/pop-login","","width=420,height=520")</script>',
    '/pop-login': login('Pop login').replace('action="/in"', 'action="/in-close"'),
    '/change': '<title>Change</title><form method="post" action="/in"><input type="password" id="o" autocomplete="current-password"><input name="pass" type="password" id="p" autocomplete="new-password"><input type="password" id="p2" autocomplete="new-password"><button id="go">Change</button></form>',
    '/iconed': login('Iconed').replace('</title>', '</title><link rel="icon" href="/icon.svg">'),
    // Refusals: the same form again, or something else.
    '/change-again': '<title>Change it</title><form method="post" action="/again"><input type="password" id="o" autocomplete="current-password"><input name="pass" type="password" id="p" autocomplete="new-password"><input type="password" id="p2" autocomplete="new-password"><button id="go">Change</button></form><a id="home" href="/window">My account</a>',
    '/change-named': '<title>Change named</title><form method="post" action="/in"><input name="email" type="email" id="u" autocomplete="username" value="boris@x.ee"><input type="password" id="o" autocomplete="current-password"><input name="pass" type="password" id="p" autocomplete="new-password"><input type="password" id="p2" autocomplete="new-password"><button id="go">Change</button></form>',
    '/change-err': '<title>Change err</title><form method="post" action="/err"><input type="password" id="o" autocomplete="current-password"><input name="pass" type="password" id="p" autocomplete="new-password"><input type="password" id="p2" autocomplete="new-password"><button id="go">Change</button></form>',
    '/join-known': '<title>Join known</title><form method="post" action="/known"><input name="email" type="email" id="u" autocomplete="username"><input name="pass" type="password" id="p" autocomplete="new-password"><button id="go">Join</button></form>',
    '/join-err': '<title>Join err</title><form method="post" action="/err"><input name="email" type="email" id="u" autocomplete="username"><input name="pass" type="password" id="p" autocomplete="new-password"><button id="go">Join</button></form>',
    '/spa-saving': '<title>App saving</title><div id="box"><input type="password" id="o" autocomplete="current-password"><input type="password" id="p" autocomplete="new-password"><input type="password" id="p2" autocomplete="new-password"><button id="go">Change password</button></div><p id="say"></p><script>go.onclick=()=>{box.style.display="none";say.textContent="Saving";setTimeout(()=>{box.style.display="";say.textContent="Too long"},2500)}</script>',
    '/game': '<title>Game</title><h1>Arrows and Enter</h1><form method="post" action="/in"><input name="email" type="email" id="u" autocomplete="username"><input name="pass" type="password" id="p" autocomplete="current-password"></form><button id="play">Play</button><script>play.onclick=()=>setTimeout(()=>u.focus(),1200)</script>',
    '/spa-change': '<title>Settings of an app</title><div id="box"><input type="password" id="o" autocomplete="current-password"><input type="password" id="p" autocomplete="new-password"><input type="password" id="p2" autocomplete="new-password"><button id="go">Change password</button><p id="say"></p></div><script>go.onclick=()=>setTimeout(()=>{o.value=p.value=p2.value="";say.textContent="Password changed"},300)</script>',
    '/spa-lost': '<title>App lost</title><div id="box"><input id="u" placeholder="Login"><input id="p" type="password"><button id="go">Log in</button><p id="err"></p><button id="lost">Forgot the password?</button></div><script>go.onclick=()=>setTimeout(()=>{err.textContent="Wrong password"},300);lost.onclick=()=>{document.title="Reset";box.innerHTML="<input type=email placeholder=E-mail>"}</script>',
    '/both': '<title>Both</title><div style="display:flex;gap:40px"><form method="post" action="/in"><h2>Log in</h2><input name="email" type="email" id="u" autocomplete="username"><input name="pass" type="password" id="p" autocomplete="current-password"><button id="go">Log in</button></form><form method="post" action="/in-both"><h2>Register</h2><input name="email" type="email" id="u2" autocomplete="username"><input name="pass" type="password" id="p2" autocomplete="new-password"><button id="go2">Register</button></form></div>',
    '/users': '<title>Users</title><h1>Add a user</h1><div><input id="u" placeholder="User name"><input id="p" type="password" placeholder="Password" autocomplete="new-password"><span id="add" style="cursor:pointer;padding:9px">Add</span></div><ul id="l"></ul><script>add.onclick=()=>{l.innerHTML+="<li>"+u.value;u.value=p.value=""}</script>',
    '/spa-slow': '<title>App slow</title><div id="box"><input id="u" placeholder="Login"><input id="p" type="password"><button id="go">Log in</button></div><script>let n=0;go.onclick=()=>{if(!n++)setTimeout(()=>{box.remove();document.title="Inside"},1700)}</script>',
    '/refuse': '<title>Refuse</title><form method="post" action="/in-refuse"><input name="email" type="email" id="u" autocomplete="username"><input name="pass" type="password" id="p" autocomplete="new-password"><button id="go">Join</button></form>',
    '/short': '<title>Short</title><form method="post" action="/in"><input name="email" type="email" id="u" autocomplete="username"><input name="pass" type="password" id="p" autocomplete="new-password"><button id="go">Join</button></form><script>p.addEventListener("input",()=>{if(p.value.length>16)p.value=p.value.slice(0,16)})</script>',
    '/spa-wrong': '<title>App wrong</title><div id="box"><input id="u" placeholder="Login"><input id="p" type="password"><button id="go">Log in</button><p id="err"></p><a id="lost" href="/two">Forgot the password?</a></div><script>go.onclick=()=>setTimeout(()=>{err.textContent="Wrong password"},300)</script>',
    '/signup': '<title>Sign up</title><form method="post" action="/in"><input name="email" type="email" id="u" autocomplete="username"><input name="pass" type="password" id="p" autocomplete="new-password"><input type="password" id="p2" autocomplete="new-password"><button id="go">Join</button></form>',
    '/spa': '<title>App</title><div id="box"><input id="u" placeholder="Login"><input id="p" type="password"><div role="button" id="go" style="padding:10px;background:#ddd">Enter</div></div><script>go.onclick=()=>setTimeout(()=>{box.remove();document.title="Inside"},150)</script>'
  });
  const files = { '/photo.jpg.exe': 'MZ test', '/setup.exe': 'MZ test', '/notes.txt': 'hello '.repeat(200) };
  const srv = http.createServer((q, r) => {
    const u = q.url.split('?')[0];
    if (files[u]) { r.setHeader('content-type', 'application/octet-stream'); r.setHeader('content-disposition', 'attachment'); r.end(files[u]); return; }
    r.setHeader('content-type', 'text/html; charset=utf-8');
    if (u === '/icon.svg') { r.setHeader('content-type', 'image/svg+xml'); r.end('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><rect width="16" height="16" rx="4" fill="#0a7d4f"/></svg>'); return; }
    if (u === '/again') { q.resume(); r.end('<!doctype html>' + pages['/change-again'].replace('Change it', 'Change it again')); return; }
    if (u === '/err') { q.resume(); r.end('<!doctype html><title>Sorry</title><h1>That did not work. Go back and try again.</h1>'); return; }
    if (u === '/known') { q.resume(); r.end('<!doctype html>' + login('Known', '<p>This e-mail is already registered</p>')); return; }
    if (u === '/in-both') { q.resume(); r.end('<!doctype html>' + pages['/both'].replace('Both', 'Both again')); return; }
    if (u === '/in-refuse') { q.resume(); r.end('<!doctype html>' + pages['/refuse'].replace('Refuse', 'Refuse again')); return; }
    if (u === '/in-close') { q.resume(); r.end('<!doctype html><title>Done</title><script>setTimeout(()=>close(),200)</script>'); return; }
    if (u === '/in' && q.method === 'POST') { let b = ''; q.on('data', (d) => { b += d; }); q.on('end', () => r.end('<!doctype html>' + (/pass=wrong/.test(b) ? login('Login again', '<p>Wrong password</p>') : '<title>Welcome</title><h1>Welcome</h1>'))); return; }
    if (!pages[u]) r.statusCode = 404;
    r.end('<!doctype html>' + (pages[u] || '<title>404</title>'));
  });

  (async () => {
    await new Promise((r) => srv.listen(0, '127.0.0.1', r));
    const base = 'http://localhost:' + srv.address().port;
    fs.mkdirSync(path.join(app.getPath('userData'), 'dl'), { recursive: true });
    C.settings.data.dlDir = path.join(app.getPath('userData'), 'dl');
    C.settings.data.lang = process.env.SOLBY_LANG || 'ru';
    C.useLang();
    C.settings.data.place = 'tallinn';
    const sky = (s) => { C.settings.data.skyPick = s; S.pageKey = ''; C.broadcast(); };
    sky(process.env.SOLBY_SKY || 'day');
    const seed = [['https://mail.google.com/mail/u/0/', 'Входящие - Gmail', 9], ['https://www.youtube.com/', 'YouTube', 8], ['https://github.com/LGF5411/lobby', 'LGF5411/lobby', 6], ['https://app.lobby-voice.online/', 'Lobby', 6], ['https://store.steampowered.com/', 'Welcome to Steam', 5], ['https://www.err.ee/', 'ERR uudised', 4], ['https://bolt.eu/et-ee/', 'Bolt', 3], ['https://www.figma.com/files', 'Figma', 3], ['https://en.wikipedia.org/wiki/Tallinn', 'Tallinn - Wikipedia', 2], ['https://www.rimi.ee/', 'Rimi', 2]];
    seed.forEach(([u, t, v]) => C.hist.by.set(u, { u, t, v, l: Date.now() - v * 5 * 3600000 }));
    C.refreshPages();
    ok(await until(() => S.overlayReady && S.sheet, 25000), 'the frame and the overlay loaded');
    ok(S.tabs.length === 2 && S.tabs[0].pinned && S.tabs[0].url === C.LOBBY_URL, 'first start: Lobby is pinned next to a new tab', T());

    for (const f of fs.readdirSync(path.join(__dirname, 'walk')).filter((x) => x.endsWith('.js') && (!process.env.SOLBY_PART || x === process.env.SOLBY_PART)).sort()) {
      await require(path.join(__dirname, 'walk', f))({ C, S, app, base, step, ok, wait, until, shell, over, page, key, sky, T, srv, pathToFileURL });
    }

    const miss = new Set(Object.keys(require('../src/renderer/i18n').missing));
    for (const wc of [C.win.webContents, C.overlay.webContents]) (await wc.executeJavaScript('Object.keys(SolbyI18n.missing)')).forEach((k) => miss.add(k));
    ok(!miss.size, 'every phrase shown is translated', [...miss]);
    fs.writeFileSync(out, JSON.stringify(log, null, 1));
    S.quitting = true;
    app.quit();
  })().catch((e) => { log.push({ ok: false, what: 'walk stopped: ' + e.stack }); console.log(e.stack); fs.writeFileSync(out, JSON.stringify(log, null, 1)); S.quitting = true; app.quit(); });
};
