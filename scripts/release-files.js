'use strict';
// npm run release-files, after a Windows build: checks that latest.yml describes exactly the files that were
// built and puts everything a release needs into ./release. A release with a wrong hash would break updates for all.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const root = path.join(__dirname, '..'), dist = path.join(root, 'dist'), out = path.join(root, 'release');
const { version } = require('../package.json');
const web = !process.argv.includes('--full-only');
const full = 'Solby-Full-Setup-' + version + '.exe';
const files = { [full]: dist, [full + '.blockmap']: dist, 'latest.yml': dist };
if (web) { files['Solby-Setup.exe'] = path.join(dist, 'nsis-web'); files['solby-' + version + '-x64.nsis.7z'] = path.join(dist, 'nsis-web'); }

const fail = (m) => { console.error('✗ ' + m); process.exit(1); };
const sha = (f) => crypto.createHash('sha512').update(fs.readFileSync(f)).digest('base64');
for (const [name, dir] of Object.entries(files)) if (!fs.existsSync(path.join(dir, name))) fail('missing ' + name);

const yml = fs.readFileSync(path.join(dist, 'latest.yml'), 'utf8');
const get = (key) => (yml.match(new RegExp('^\\s*(?:- )?' + key + ': [\'"]?([^\'"\\r\\n]+)', 'm')) || [])[1];
if (get('version') !== version) fail('latest.yml is for ' + get('version') + ', package.json says ' + version);
if ((yml.match(/^\s*- url:/gm) || []).length !== 1 || get('url') !== full || /^packages:/m.test(yml)) fail('latest.yml must list only ' + full);
if (get('sha512') !== sha(path.join(dist, full))) fail('sha512 in latest.yml does not match ' + full);

// Without these four Netflix and the like would silently open as ordinary pages that can't play.
for (const f of ['solby-cinema.exe', 'solby-cinema.exe.config', 'Microsoft.Web.WebView2.Core.dll', 'WebView2Loader.dll']) if (!fs.existsSync(path.join(dist, 'win-unpacked', 'resources', 'cinema', f))) fail('the film window is not packed: ' + f);

const mb = (f) => fs.statSync(f).size / 1e6;
if (mb(path.join(dist, full)) > 130) fail(full + ' grew over 130 MB');
if (web && mb(path.join(dist, 'nsis-web', 'Solby-Setup.exe')) > 1.5) fail('the small installer is not small');

// The line in package.json proves nothing: read the locks from the program that was really built.
async function locks() {
  const { getCurrentFuseWire, FuseV1Options: F } = require('@electron/fuses');
  const { FuseState } = require('@electron/fuses/dist/constants');
  const want = require('../package.json').build.electronFuses;
  const names = { runAsNode: F.RunAsNode, enableCookieEncryption: F.EnableCookieEncryption, enableNodeOptionsEnvironmentVariable: F.EnableNodeOptionsEnvironmentVariable, enableNodeCliInspectArguments: F.EnableNodeCliInspectArguments, enableEmbeddedAsarIntegrityValidation: F.EnableEmbeddedAsarIntegrityValidation, onlyLoadAppFromAsar: F.OnlyLoadAppFromAsar, grantFileProtocolExtraPrivileges: F.GrantFileProtocolExtraPrivileges };
  const wire = await getCurrentFuseWire(path.join(dist, 'win-unpacked', 'Solby.exe'));
  for (const [k, on] of Object.entries(want)) if (wire[names[k]] !== (on ? FuseState.ENABLE : FuseState.DISABLE)) fail('the built Solby.exe has ' + k + ' set wrong');
  console.log('✓ ' + Object.keys(want).length + ' locks of Solby.exe are as they should be');
}
locks().catch((e) => fail('the locks of Solby.exe can\'t be read: ' + e.message));

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out);
for (const [name, dir] of Object.entries(files)) { fs.copyFileSync(path.join(dir, name), path.join(out, name)); console.log('✓ ' + name.padEnd(42) + mb(path.join(out, name)).toFixed(2) + ' MB'); }
