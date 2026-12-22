'use strict';
// Runs in its own process: downloads the block lists and the lists of dangerous sites and turns them into ready files.
// Parsing hundreds of thousands of lines takes seconds; here nobody waits for it.
const fs = require('fs');
const { net } = require('electron');

const get = (u, o) => net.fetch(u, o);
const put = async (to, data) => { await fs.promises.writeFile(to + '.tmp', data); await fs.promises.rename(to + '.tmp', to); };

const JOBS = {
  async quiet({ file, adsFile }) {
    const { FiltersEngine } = require('@ghostery/adblocker');
    await put(file, (await FiltersEngine.fromPrebuiltAdsAndTracking(get)).serialize());
    await put(adsFile, (await FiltersEngine.fromPrebuiltAdsOnly(get)).serialize());
  },
  async danger({ lists }) {
    const { build } = require('./danger');
    const failed = [];
    for (const l of lists) {
      try {
        const r = await get(l.url, { cache: 'no-store', signal: AbortSignal.timeout(90000) });
        if (!r.ok) throw new Error('HTTP ' + r.status);
        const arr = build(await r.text());
        // An empty, strangely huge or suddenly tiny answer is a broken server, not good news.
        if (arr.length < 50 || arr.length > 2000000 || arr.length < l.had / 4) throw new Error(arr.length + ' rows');
        await put(l.file, Buffer.from(arr.buffer, arr.byteOffset, arr.byteLength));
      } catch (e) { failed.push(l.id + ': ' + e.message); }
    }
    if (failed.length === lists.length) throw new Error(failed.join('; '));
  }
};

process.parentPort.on('message', async (e) => {
  try {
    await JOBS[e.data.job](e.data);
    process.parentPort.postMessage({ ok: true });
  } catch (err) {
    process.parentPort.postMessage({ ok: false, error: err.message });
  }
  setTimeout(() => process.exit(0), 100);
});
