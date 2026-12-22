'use strict';
// Runs in its own process: downloads the filter lists and turns them into a ready engine.
// Parsing ten megabytes of rules takes seconds; here nobody waits for it.
const fs = require('fs');
const { net } = require('electron');
const { FiltersEngine } = require('@ghostery/adblocker');

process.parentPort.on('message', async (e) => {
  const { file, adsFile } = e.data;
  const get = (u, o) => net.fetch(u, o);
  const put = async (to, engine) => { await fs.promises.writeFile(to + '.tmp', engine.serialize()); await fs.promises.rename(to + '.tmp', to); };
  try {
    await put(file, await FiltersEngine.fromPrebuiltAdsAndTracking(get));
    await put(adsFile, await FiltersEngine.fromPrebuiltAdsOnly(get));
    process.parentPort.postMessage({ ok: true });
  } catch (err) {
    process.parentPort.postMessage({ ok: false, error: err.message });
  }
  setTimeout(() => process.exit(0), 100);
});
