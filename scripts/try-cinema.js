'use strict';
// npx electron scripts/try-cinema.js <folder of solby-cinema.exe> <folder for pictures> — on a real Windows: does the engine
// of Edge play protected video in a window that lies over the page area, do Solby's cards show through it, does full
// screen work, do Netflix and Spotify open. Prints what it sees; the pictures are for the eyes.
const { app, BrowserWindow, screen } = require('electron');
const { spawn, execFile } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');
const readline = require('readline');

const args = process.argv.slice(process.argv.findIndex((a) => a.endsWith('try-cinema.js')) + 1);
const dir = path.resolve(args[0]), shots = path.resolve(args[1]);
fs.mkdirSync(shots, { recursive: true });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let bad = 0;
const say = (ok, what, more) => { if (!ok) bad++; console.log((ok ? '✓ ' : '✗ ') + what + (more === undefined ? '' : '  → ' + (typeof more === 'string' ? more : JSON.stringify(more)))); };
const shot = (name) => new Promise((res) => {
  const ps = "Add-Type -AssemblyName System.Windows.Forms,System.Drawing;$b=[System.Windows.Forms.Screen]::PrimaryScreen.Bounds;$m=New-Object System.Drawing.Bitmap $b.Width,$b.Height;[System.Drawing.Graphics]::FromImage($m).CopyFromScreen($b.Location,[System.Drawing.Point]::Empty,$b.Size);$m.Save('" + path.join(shots, name + '.png') + "')";
  execFile('powershell.exe', ['-NoProfile', '-Command', ps], () => res());
});

app.setPath('userData', path.join(os.tmpdir(), 'try-cinema-' + process.pid));
app.whenReady().then(async () => {
  setTimeout(() => { console.log('✗ took too long'); app.exit(1); }, 170000);
  const win = new BrowserWindow({ width: 980, height: 700, x: 20, y: 20, titleBarStyle: 'hidden', titleBarOverlay: true, backgroundColor: '#BFDcff', title: 'Solby' });
  const sheet = { x: 10, y: 86, w: 960, h: 604, radius: 12 };
  await win.loadURL('data:text/html,' + encodeURIComponent('<body style="margin:0;background:linear-gradient(120deg,#bfdcff,#ffe9d0);font:16px Segoe UI"><h3 style="margin:12px 20px">The frame of Solby</h3><div style="position:absolute;left:10px;top:86px;width:960px;height:604px;border-radius:12px;background:#111"></div><div style="position:absolute;left:620px;top:80px;width:320px;height:200px;border-radius:18px;background:white;box-shadow:0 10px 30px #0006;padding:16px;box-sizing:border-box">A card of Solby over the film</div></body>'));
  const owner = Number(win.getNativeWindowHandle().readBigUInt64LE());
  console.log('Screen', JSON.stringify(screen.getPrimaryDisplay().size), 'scale', screen.getPrimaryDisplay().scaleFactor);

  const p = spawn(path.join(dir, 'solby-cinema.exe'), [], { env: Object.assign({}, process.env, { SOLBY_CINEMA_DEBUG: '1' }), stdio: ['pipe', 'pipe', 'inherit'] });
  p.on('exit', (code) => console.log('helper left', code));
  const heard = [];
  readline.createInterface({ input: p.stdout }).on('line', (l) => { let m; try { m = JSON.parse(l); } catch (e) { console.log('?', l); return; } heard.push(m); if (!/value|icon|focus|history/.test(m.e)) console.log('  ', l.slice(0, 220)); });
  const tell = (m) => p.stdin.write(JSON.stringify(m) + '\n');
  const until = async (fn, ms = 15000) => { for (const end = Date.now() + ms; Date.now() < end;) { const x = await fn(); if (x) return x; await wait(100); } return null; };
  const hear = (e, fn = () => true, ms) => until(() => heard.findLast((m) => m.e === e && fn(m)), ms);
  let n = 0;
  const js = async (id, code) => { // waits for promises too
    const k = ++n;
    tell({ c: 'call', id, n: k, method: 'Runtime.evaluate', json: JSON.stringify({ expression: code, awaitPromise: true, returnByValue: true, userGesture: true }) });
    const m = await hear('value', (x) => x.n === k);
    if (!m) return null;
    const r = JSON.parse(m.json);
    return r.exceptionDetails ? 'threw ' + (r.exceptionDetails.exception || {}).description : r.result.value;
  };

  const hello = await hear('hello');
  say(hello && hello.engine, 'the engine of Edge is on this computer', hello);
  tell({ c: 'start', data: path.join(app.getPath('userData'), 'Cinema'), lang: 'ru' });
  say(await hear('ready'), 'it starts');
  const t0 = Date.now();
  tell(Object.assign({ c: 'open', id: 1, owner, url: 'https://castlabs.github.io/wv-vmp-lab/', show: true }, sheet));
  say(await hear('loading', (m) => m.id === 1 && m.on === false && m.ok), 'a page opens', (Date.now() - t0) + ' ms');
  console.log('UA', await js(1, 'navigator.userAgent+" | "+JSON.stringify(navigator.userAgentData.brands)'));
  const probe = (sys, robs) => `(async()=>{const out={};for(const rob of ${JSON.stringify(robs)}){try{const a=await navigator.requestMediaKeySystemAccess('${sys}',[{initDataTypes:['cenc'],videoCapabilities:[{contentType:'video/mp4;codecs="avc1.640028"',robustness:rob}],audioCapabilities:[{contentType:'audio/mp4;codecs="mp4a.40.2"'}]}]);await a.createMediaKeys();out[rob||'any']='yes'}catch(e){out[rob||'any']=e.name}}return JSON.stringify(out)})()`;
  console.log('Widevine ', await js(1, probe('com.widevine.alpha', ['', 'SW_SECURE_CRYPTO', 'SW_SECURE_DECODE', 'HW_SECURE_ALL'])));
  console.log('PlayReady', await js(1, probe('com.microsoft.playready.recommendation', ['', '2000', '3000'])));
  await js(1, `[...document.querySelectorAll('button')].find(b=>/load content/i.test(b.textContent)).click()`);
  await wait(3000);
  await js(1, 'document.querySelector("video").play().catch(e=>e.name)');
  const playing = await until(async () => { const v = await js(1, '(()=>{const v=document.querySelector("video");return v&&[v.currentTime,v.videoWidth,v.videoHeight]})()'); return Array.isArray(v) && v[0] > 2 && v; }, 25000);
  say(playing, 'protected video plays', playing);
  console.log('Verdict  ', (String(await js(1, 'document.body.innerText'))).split('\n').filter((l) => /LICENSE|PLATFORM/.test(l)).slice(0, 4).join(' // '));
  await shot('c1-docked');

  tell({ c: 'rect', id: 1, holes: [{ x: 616, y: 76, w: 330, h: 212 }] });
  await wait(700);
  await shot('c2-card');
  tell({ c: 'rect', id: 1, holes: [] });

  win.setPosition(150, 60);
  await wait(700);
  await shot('c3-moved');
  win.setSize(860, 640);
  tell(Object.assign({ c: 'rect', id: 1 }, sheet, { w: 840, h: 544 }));
  await wait(700);
  await shot('c4-resized');

  await js(1, 'document.querySelector("video").requestFullscreen().catch(e=>e.message)');
  say(await hear('full', (m) => m.on, 5000), 'full screen');
  await wait(1200);
  await shot('c5-full');
  await js(1, 'document.exitFullscreen()');
  await until(() => heard.findLast((m) => m.e === 'full' && !m.on), 5000);
  await wait(500);

  win.minimize();
  await wait(900);
  await shot('c6-minimised');
  win.restore();
  await wait(900);
  await shot('c7-restored');

  for (const [i, url] of [[2, 'https://www.netflix.com/'], [3, 'https://open.spotify.com/']]) {
    tell({ c: 'rect', id: i - 1, show: false });
    tell(Object.assign({ c: 'open', id: i, owner, url, show: true }, sheet, { w: 840, h: 544 }));
    say(await hear('loading', (m) => m.id === i && m.on === false && m.ok, 30000), url + ' opens');
    await wait(3500);
    console.log(' ', await js(i, 'document.title+" | "+location.href+" | "+document.body.innerText.replace(/\\s+/g," ").slice(0,160)'));
    await shot('c8-' + new URL(url).hostname);
  }
  p.stdin.end();
  say(await until(() => p.exitCode !== null, 8000), 'the helper ends when Solby lets go of it');
  console.log(bad ? bad + ' failed' : 'All good');
  app.exit(bad ? 1 : 0);
}).catch((e) => { console.log('✗ threw', e.stack); app.exit(1); });
