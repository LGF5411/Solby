'use strict';
// Sound and video: volume per tab and per site, what is playing where, picture in picture.
const { ipcMain, clipboard, ClipboardItem, app } = require('electron');
const path = require('path');
const fs = require('fs');
const C = require('./ctx');
const { S } = C;

// ---------- volume ----------
function applyVolume(t) {
  const wc = C.wcOf(t);
  if (!wc) return;
  const site = !t.private && C.settings.data.sites[C.hostOf(t.url)];
  if (!site && t.volHost !== C.hostOf(t.url)) { t.vol = 100; t.clear = false; }
  t.volHost = C.hostOf(t.url);
  const v = C.volOf(t);
  if (t.film) { C.film.tell(t, 'mute', { on: v.vol === 0 }); return; }
  wc.setAudioMuted(v.vol === 0);
  const msg = { gain: v.vol / 100, clear: v.clear };
  try { wc.mainFrame.framesInSubtree.forEach((f) => { try { f.send('solby:vol', msg); } catch (e) { /* frame gone */ } }); } catch (e) { /* page gone */ }
}

function setVolume(t, o) {
  const host = C.hostOf(t.url);
  const cur = C.volOf(t);
  const vol = o.vol != null && Number.isFinite(+o.vol) ? Math.max(0, Math.min(300, Math.round(o.vol / 5) * 5)) : cur.vol;
  const clear = o.clear != null ? !!o.clear : cur.clear;
  const keep = o.keep != null ? !!o.keep : cur.keep;
  if (cur.vol > 0) t.volBefore = cur.vol;
  t.vol = vol;
  t.clear = clear;
  t.volHost = host;
  if (!t.private) { if (keep && host) C.settings.data.sites[host] = { vol, clear }; else delete C.settings.data.sites[host]; C.settings.save(); }
  applyVolume(t);
  C.broadcast();
}

const toggleMute = (t) => setVolume(t, { vol: C.volOf(t).vol === 0 ? t.volBefore || 100 : 0 });

// ---------- what is playing ----------
function setupMedia() {
  // Also tells the page's preload which questions the person has answered with "Block" here.
  ipcMain.handle('vol:get', (e) => { const t = C.byWc.get(e.sender.id); if (!t) return null; const v = C.volOf(t); return { gain: v.vol / 100, clear: v.clear, no: C.blockedKinds(t, e.senderFrame ? e.senderFrame.url : '') }; });
  ipcMain.on('vol:limited', (e) => { const t = C.byWc.get(e.sender.id); if (t && !t.limited) { t.limited = true; C.broadcast(); } });
  // The page's players report through Solby's own preload; one entry per frame.
  ipcMain.on('media:state', (e, m) => {
    const t = C.byWc.get(e.sender.id);
    if (!t || !e.senderFrame || !m || typeof m !== 'object') return;
    const key = e.senderFrame.processId + ':' + e.senderFrame.routingId;
    const was = t.media[key];
    if (was && was.playing && !m.playing) t.seen = C.now(); // paused just now: not a forgotten tab
    if (!m.has) delete t.media[key];
    else t.media[key] = { playing: !!m.playing, video: !!m.video, pip: !!m.pip };
    C.broadcast();
  });
  ipcMain.on('page:touch', (e) => { const t = C.byWc.get(e.sender.id); if (t) t.touch = C.now(); const p = C.popups.get(e.sender.id); if (p) p.touch(); });
  // Each frame says whether it holds unfinished text.
  ipcMain.on('page:dirty', (e, yes) => {
    const t = C.byWc.get(e.sender.id);
    if (!t || !e.senderFrame) return;
    t.typedIn = t.typedIn || new Set();
    const key = e.senderFrame.processId + ':' + e.senderFrame.routingId;
    if (yes) t.typedIn.add(key); else t.typedIn.delete(key);
    t.dirty = t.typedIn.size > 0;
  });
}

function framesOf(t, want) {
  const wc = C.wcOf(t);
  if (!wc) return [];
  try { return wc.mainFrame.framesInSubtree.filter((f) => { const m = t.media[f.processId + ':' + f.routingId]; return m && want(m); }); } catch (e) { return []; }
}

// The biggest playing video of the frame floats above everything; a second call puts it back.
const PIP_ON = `(async()=>{if(document.pictureInPictureElement)return 'on';const v=[...document.querySelectorAll('video')].filter(x=>x.readyState>0&&x.videoWidth).sort((a,b)=>(b.paused?0:1e9)+b.clientWidth*b.clientHeight-(a.paused?0:1e9)-a.clientWidth*a.clientHeight)[0];if(!v)return 'none';v.disablePictureInPicture=false;v.removeAttribute('disablepictureinpicture');await v.requestPictureInPicture();return 'on'})().catch(e=>'no: '+e.message)`;
const PIP_OFF = `document.pictureInPictureElement?document.exitPictureInPicture().then(()=>'off').catch(()=>'no'):'off'`;

async function pip(t, want) {
  const on = Object.values(t.media).some((m) => m.pip);
  const to = want == null ? !on : want;
  let r = 'none';
  for (const f of framesOf(t, (m) => (to ? m.video : m.pip))) {
    r = await f.executeJavaScript(to ? PIP_ON : PIP_OFF, true).catch(() => 'no');
    if (r === 'on' && to) { t.autoPip = false; break; }
  }
  return r;
}

async function playPause(t) {
  const playing = framesOf(t, (m) => m.playing);
  const frames = playing.length ? playing : framesOf(t, () => true);
  for (const f of frames) { try { f.send('solby:media', playing.length ? 'pause' : 'play'); } catch (e) { /* frame gone */ } }
}

// Leaving a tab with a playing video: in spaces that ask for it, the video comes along in a small window.
function leaving(t) {
  const D = C.settings.data;
  // The manners of the place the video is in, not of the one the person goes to.
  if (!D.spaces[t.pinned ? S.fromSpace || D.space : t.space].pip || t.audible !== true) return;
  if (!Object.values(t.media).some((m) => m.playing && m.video)) return;
  pip(t, true).then((r) => { if (r === 'on') t.autoPip = true; });
}
function arriving(t) { if (t.autoPip) { t.autoPip = false; pip(t, false); } }

// ---------- picture of the page ----------
async function screenshot() {
  const t = C.activeTab();
  const wc = C.wcOf(t);
  if (!wc || C.film.cannot(t)) return;
  const img = await wc.capturePage();
  if (img.isEmpty()) return;
  const png = img.toPNG();
  await clipboard.write([new ClipboardItem({ 'image/png': new Blob([png], { type: 'image/png' }) })]).catch(() => {});
  const dir = path.join(app.getPath('pictures'), 'Solby');
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  const file = path.join(dir, 'Solby ' + d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + '-' + p(d.getMinutes()) + '-' + p(d.getSeconds()) + '.png');
  try {
    await fs.promises.mkdir(dir, { recursive: true });
    await fs.promises.writeFile(file, png);
    C.toast(C.t('Screenshot copied and saved'), 'i-shot', { label: C.t('Show in folder'), run: () => require('electron').shell.showItemInFolder(file) });
  } catch (e) { C.toast(C.t('Screenshot copied'), 'i-shot'); }
}

Object.assign(C, { applyVolume, setVolume, toggleMute, setupMedia, pip, playPause, leaving, arriving, screenshot });
