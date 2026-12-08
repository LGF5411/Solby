'use strict';
// Bridge for Solby's own UI (the sky frame and the overlay). Only listed channels pass.
const { contextBridge, ipcRenderer } = require('electron');

const SEND = new Set([
  'layout', 'tab:new', 'tab:select', 'tab:close', 'tab:pin', 'nav', 'omni:input', 'omni:hi', 'omni:enter', 'omni:blur', 'omni:pick',
  'pop', 'pop:close', 'overlay:size', 'win', 'yesterday:restore', 'sky:set', 'place:set', 'search:set', 'quiet:toggle', 'quiet:support',
  'vol:set', 'match', 'match:auto', 'rest:toggle', 'summary:close', 'dl', 'perm', 'site:reset', 'guard', 'find', 'find:close', 'zoom', 'devtools', 'default-browser', 'acct'
]);
const ON = new Set(['state', 'focus-omni', 'relayout']);

contextBridge.exposeInMainWorld('solby', {
  send(channel, data) { if (SEND.has(channel)) ipcRenderer.send(channel, data); },
  on(channel, fn) {
    if (!ON.has(channel)) return () => {};
    const h = (_e, d) => fn(d);
    ipcRenderer.on(channel, h);
    return () => ipcRenderer.removeListener(channel, h);
  }
});
