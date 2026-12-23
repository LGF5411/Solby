'use strict';
// npm run smoke — opens Solby with throwaway profiles, walks through it (scripts/walk/*.js) and reports what works.
// Each part runs in its own browser, side by side. On Linux with ImageMagick the parts with screens, passwords and films also save pictures to
// ./smoke-shots; without a screen every part gets its own virtual one (xvfb-run).
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const electron = require('electron');

const root = path.join(__dirname, '..');
const parts = fs.readdirSync(path.join(__dirname, 'walk')).filter((f) => f.endsWith('.js') && (!process.argv[2] || f.includes(process.argv[2]))).sort();
const headless = process.platform === 'linux' && !process.env.DISPLAY;
const shots = process.env.SOLBY_SHOTS !== undefined ? process.env.SOLBY_SHOTS : process.platform === 'linux' ? path.join(root, 'smoke-shots') : '';
if (shots) fs.mkdirSync(shots, { recursive: true });

const run = (part) => new Promise((done) => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'solby-smoke-'));
  const report = path.join(profile, 'walk.json');
  const env = Object.assign({}, process.env, { SOLBY_DEV: path.join(__dirname, 'walk.js'), SOLBY_PART: part, SOLBY_USERDATA: profile, SOLBY_OUT: report, SOLBY_SHOTS: /screens|passwords|film/.test(part) ? shots : '' });
  if (/film-live/.test(part)) env.SOLBY_CINEMA_DEBUG = '1';
  if (/9-film|film-safe/.test(part)) Object.assign(env, { SOLBY_FILM_HELPER: path.join(__dirname, 'fake-cinema.js'), SOLBY_FILM_NODE: process.execPath, SOLBY_FILM_LOG: path.join(profile, 'film.log') });
  const net = /net/.test(part);
  const named = net || /passwords|film/.test(part); // sites with names of their own: *.solby-test.com is this computer
  if (net) Object.assign(env, { SOLBY_SMOKE: '1', SOLBY_SIGNIN_TEST: 'accounts.solby-test.com' });
  if (named) env.NO_PROXY = env.no_proxy = [env.NO_PROXY || env.no_proxy, '.solby-test.com'].filter(Boolean).join(',');
  const args = (named ? ['--host-resolver-rules=MAP *.solby-test.com 127.0.0.1'] : []).concat([root], process.platform === 'linux' ? ['--no-sandbox'] : []);
  const child = headless ? spawn('xvfb-run', ['-a', '-s', '-screen 0 1360x860x24', electron].concat(args), { env, stdio: ['ignore', 'pipe', 'pipe'] }) : spawn(electron, args, { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let said = '';
  const hear = (d) => { said += d; };
  child.stdout.on('data', hear);
  child.stderr.on('data', hear);
  const limit = setTimeout(() => { said += '\n[too long]'; child.kill('SIGKILL'); }, /film-live/.test(part) ? 330000 : 150000); // the live films wait for Windows itself
  child.on('exit', () => {
    clearTimeout(limit);
    let r = null;
    try { r = JSON.parse(fs.readFileSync(report, 'utf8')); } catch (e) { r = [{ ok: false, what: part + ' gave no report', more: said.slice(-1500) }]; }
    const errors = said.split('\n').filter((l) => /^\[(ipc|page|store|quiet|danger)\]|Uncaught|UnhandledPromise|TypeError|ReferenceError/.test(l));
    if (errors.length) r.push({ ok: false, what: part + ': errors in the log', more: errors.slice(0, 6) });
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
    done({ part, r });
  });
});

// On Windows all browsers share one screen and one keyboard focus, so there they take turns.
const together = process.platform !== 'win32';
const runAll = async () => { if (together) return Promise.all(parts.map(run)); const out = []; for (const p of parts) out.push(await run(p)); return out; };
runAll().then((all) => {
  let bad = 0, sum = 0;
  for (const { part, r } of all) {
    console.log('\n' + part);
    r.forEach((s) => { sum++; if (!s.ok) bad++; console.log((s.ok ? '  ✓ ' : '  ✗ ') + s.what + (s.ok || s.more === undefined ? '' : '  → ' + JSON.stringify(s.more))); });
  }
  console.log(bad ? '\n' + bad + ' of ' + sum + ' failed' : '\nAll ' + sum + ' checks passed');
  if (shots) console.log('Pictures: ' + shots);
  process.exit(bad ? 1 : 0);
});
