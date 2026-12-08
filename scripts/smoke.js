'use strict';
// npm run smoke — opens Solby with a throwaway profile, walks through the main screens and quits.
// On Linux with ImageMagick ("import") it also saves a screenshot of every step to ./smoke-shots
// (run it under xvfb-run on a machine without a screen).
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const electron = require('electron');

const root = path.join(__dirname, '..');
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'solby-smoke-'));
const report = path.join(profile, 'smoke.json');
const shots = process.platform === 'linux' ? path.join(root, 'smoke-shots') : '';
if (shots) fs.mkdirSync(shots, { recursive: true });

const env = Object.assign({}, process.env, { SOLBY_SMOKE: '1', SOLBY_USERDATA: profile, SOLBY_SMOKE_OUT: report, SOLBY_SMOKE_SHOTS: shots });
const args = [root].concat(process.platform === 'linux' ? ['--no-sandbox'] : []);
const child = spawn(electron, args, { env, stdio: 'inherit' });
child.on('exit', () => {
  let r = null;
  try { r = JSON.parse(fs.readFileSync(report, 'utf8')); } catch (e) { /* no report */ }
  if (!r) { console.error('Smoke run gave no report.'); process.exit(1); }
  const bad = r.log.filter((s) => s.error);
  r.log.forEach((s) => console.log((s.error ? '✗ ' : '✓ ') + s.name.padEnd(16) + (s.layer || '—') + (s.error ? '  ' + s.error : '')));
  if (shots) console.log('Screenshots: ' + shots);
  process.exit(bad.length ? 1 : 0);
});
