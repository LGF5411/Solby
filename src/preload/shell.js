'use strict';
// Bridge for Solby's own UI (the sky frame and the overlay). Only listed channels pass.
const { contextBridge, ipcRenderer } = require('electron');

const SEND = new Set([
  'layout', 'tab:new', 'tab:select', 'tab:close', 'tab:move', 'tab:menu', 'tab:act', 'space', 'split', 'nav', 'omni:input', 'omni:move', 'omni:enter', 'omni:blur', 'omni:leave', 'omni:pick',
  'pop', 'pop:close', 'overlay:size', 'overlay:box', 'film', 'win', 'yesterday', 'set', 'page', 'private', 'quiet:support', 'vol:set', 'media', 'match', 'summary:close', 'dl', 'perm', 'popups',
  'site:reset', 'site:clear', 'guard', 'find', 'zoom', 'star', 'fav', 'mem', 'toast', 'tool', 'quit', 'acct', 'pw'
]);
const ON = new Set(['state', 'focus-omni', 'relayout', 'page-focus', 'focus-card', 'pw-peek']);

contextBridge.exposeInMainWorld('solby', {
  send(channel, data) { if (SEND.has(channel)) ipcRenderer.send(channel, data); },
  on(channel, fn) {
    if (!ON.has(channel)) return () => {};
    const h = (_e, d) => fn(d);
    ipcRenderer.on(channel, h);
    return () => ipcRenderer.removeListener(channel, h);
  }
});
