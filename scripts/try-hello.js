'use strict';
// npx electron scripts/try-hello.js [report.json]: tries src/main/hello.js on this very computer and prints what Windows
// answered, as JSON. Made for GitHub's Windows machine, where no face, finger or PIN is set up: ask() stops there before
// the question, so the question itself is put directly (raw.verify). On a computer with a PIN real questions appear.
const fs = require('fs');
const os = require('os');
const { app, BrowserWindow, clipboard } = require('electron');
const hello = require('../src/main/hello');

const report = { os: process.platform + ' ' + os.release(), electron: process.versions.electron, checks: [] };
const ok = (pass, what) => { report.checks.push((pass ? 'ok: ' : 'FAILED: ') + what); if (!pass) process.exitCode = 1; };
const nap = (ms) => new Promise((r) => setTimeout(r, ms));
const windows = process.platform === 'win32';

function finish() {
  const text = JSON.stringify(report, null, 2);
  const file = process.argv.slice(2).find((a) => a.endsWith('.json'));
  if (file) fs.writeFileSync(file, text);
  console.log(text);
  app.exit(process.exitCode || 0);
}

// Runs a question and says what came back. heldMs: how long the browser stood still for it.
async function tell(start) {
  const from = performance.now();
  const answer = start();
  const held = performance.now() - from;
  const { hr, status, value } = await answer.catch((e) => ({ hr: 0, status: e.message }));
  return { hr: hello.raw.hex(hr), status: ['started', 'completed', 'canceled', 'error'][status] || status, value, heldMs: Math.round(held), tookMs: Math.round(performance.now() - from) };
}

const windowOf = (hwnd) => ({ isDestroyed: () => false, getNativeWindowHandle: () => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(hwnd || 0)); return b; } });

async function question(win) {
  report.check = await tell(() => hello.raw.check());
  report.available = await hello.available();
  const shell = require('koffi').load('user32.dll').func('void * __stdcall GetShellWindow()')();
  const limit = 15000;
  report.verify = await tell(() => hello.raw.verify(win, 'Solby', { named: true, limit }));
  report.verifyWindows10 = await tell(() => hello.raw.verify(win, 'Solby', { named: false, limit }));
  // Only to know: what Windows says to a window of another program, and to a window that does not exist.
  report.verifyOtherProgram = await tell(() => hello.raw.verify(windowOf(shell), 'Solby', { named: true, limit }));
  report.verifyNoSuchWindow = await tell(() => hello.raw.verify(windowOf(0x7ffffff0), 'Solby', { named: true, limit }));

  ok(report.check.status === 'completed', 'Windows says whether it can ask');
  ok(report.available !== 'error', 'available() → ' + report.available);
  ok(report.verify.status === 'completed', 'Windows takes the question for our window and answers');
  const [first, second] = await Promise.all([hello.ask(win, 'Solby'), hello.ask(win, 'Solby')]);
  report.ask = first;
  ok(first === (report.available === 'none' ? 'none' : 'ok'), 'ask() → ' + first);
  ok(second === 'no', 'a second question at the same time is refused');
  if (report.available === 'none') ok(report.verify.value > 0 && report.verify.value < 4, 'the question itself also ends with "nothing to ask with"');
  let answers = 0;
  for (let i = 0; i < 50; i++) if ((await hello.raw.check()).status === 1) answers++;
  ok(answers === 50, answers + ' of 50 more checks were answered');
}

// Reads the clipboard as any other program would: { name or number of the format: bytes }.
function onClipboard() {
  const koffi = require('koffi');
  const user32 = koffi.load('user32.dll'), kernel32 = koffi.load('kernel32.dll');
  const next = user32.func('uint32_t __stdcall EnumClipboardFormats(uint32_t format)');
  const nameOf = user32.func('int __stdcall GetClipboardFormatNameW(uint32_t format, _Out_ uint16_t *name, int max)');
  const get = user32.func('void * __stdcall GetClipboardData(uint32_t format)');
  const size = kernel32.func('size_t __stdcall GlobalSize(void *data)');
  const lock = kernel32.func('void * __stdcall GlobalLock(void *data)');
  const unlock = kernel32.func('int __stdcall GlobalUnlock(void *data)');
  const out = {};
  if (!user32.func('int __stdcall OpenClipboard(void *owner)')(null)) return out;
  for (let f = next(0); f; f = next(f)) {
    const name = new Uint16Array(100);
    const n = nameOf(f, name, 100);
    const data = get(f);
    const at = data && lock(data);
    out[n ? String.fromCharCode(...name.subarray(0, n)) : f] = at ? Buffer.from(koffi.decode(at, koffi.array('uint8_t', Number(size(data)), 'Typed'))) : null;
    if (at) unlock(data);
  }
  user32.func('int __stdcall CloseClipboard()')();
  return out;
}

async function copies() {
  const secret = 'Пароль-\u{1F511}-1"%';
  const before = hello.clipboardSeq();
  ok(hello.copySecret(secret), 'copySecret() → true');
  const mine = hello.clipboardSeq();
  const now = onClipboard();
  report.clipboard = Object.fromEntries(Object.entries(now).map(([k, v]) => [k, v && v.toString('hex')]));
  ok(now[13] && now[13].toString('utf16le').split('\0')[0] === secret, 'the text arrived whole');
  for (const name of ['ExcludeClipboardContentFromMonitorProcessing', 'CanIncludeInClipboardHistory', 'CanUploadToCloudClipboard']) ok(now[name] && now[name].length >= 4 && now[name].readUInt32LE() === 0, name + ' = 0');
  ok(await clipboard.readText() === secret, 'Electron reads the same');
  await nap(1500);
  report.seq = [before, mine, hello.clipboardSeq()];
  ok(mine > before && report.seq[2] === mine, 'the counter moves with our copy and then stands still');
  await clipboard.writeText('something else');
  ok(hello.clipboardSeq() > mine, 'and moves when something else is copied');
}

app.whenReady().then(async () => {
  setTimeout(() => { ok(false, 'too long'); finish(); }, 120000);
  const win = new BrowserWindow({ width: 500, height: 300 });
  if (windows) { await question(win); await copies(); } else {
    ok(await hello.available() === 'none' && await hello.ask(win, 'Solby') === 'none', 'nobody to ask here');
    ok(!hello.copySecret('x') && hello.clipboardSeq() === 0, 'no private copy here');
  }
}).catch((e) => ok(false, e.stack)).then(finish);
