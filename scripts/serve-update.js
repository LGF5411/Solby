'use strict';
// node scripts/serve-update.js <port> — for scripts/try-installed.ps1: pretends that a newer Solby is out.
// It serves the installer from ./release under a higher version number, so the real updater has something to do.
const http = require('http');
const fs = require('fs');
const path = require('path');

const dir = path.join(__dirname, '..', 'release');
const { version } = require('../package.json');
http.createServer((req, res) => {
  const name = path.basename(decodeURIComponent(req.url.split('?')[0]));
  const file = path.join(dir, name);
  console.log(req.method + ' ' + req.url);
  if (name === 'latest.yml') {
    res.setHeader('content-type', 'text/yaml');
    return res.end(fs.readFileSync(file, 'utf8').replace(/^version: .*$/m, 'version: ' + version.split('.')[0] + '.999.0'));
  }
  if (!name || !fs.existsSync(file)) { res.statusCode = 404; return res.end(); }
  res.setHeader('content-length', fs.statSync(file).size);
  fs.createReadStream(file).pipe(res);
}).listen(+process.argv[2], '127.0.0.1');
