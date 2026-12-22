'use strict';
// One job for lists-worker.js. Resolves to true when the files are ready.
const path = require('path');

function run(job) {
  const { utilityProcess } = require('electron');
  return new Promise((done) => {
    const w = utilityProcess.fork(path.join(__dirname, 'lists-worker.js'), [], { serviceName: 'Solby lists' });
    let ok = false;
    w.on('message', (m) => { ok = !!(m && m.ok); if (!ok) console.warn('[lists] ' + job.job + ' not updated:', m && m.error); });
    w.once('exit', () => done(ok));
    w.postMessage(job);
  });
}

module.exports = { run };
