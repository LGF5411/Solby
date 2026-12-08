'use strict';
// The overlay: every window Solby itself opens hangs from the sky (stem + sky-tinted top).
// A page can only draw on the white sheet, so a fake "Solby" window inside a page is easy to spot.
(function () {
  const $ = (id) => document.getElementById(id);
  const root = $('root');
  const M = 28; // room for the card's shadow inside the overlay view
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const icon = (id, size, extra) => '<svg class="ic" width="' + size + '" height="' + size + '" aria-hidden="true"' + (extra ? ' style="' + extra + '"' : '') + '><use href="#' + id + '"></use></svg>';
  const bug = (size) => '<svg width="' + (size || 16) + '" height="' + (size || 16) + '" aria-hidden="true" style="flex:none"><use href="#f-lobby"></use></svg>';
  const check = '<svg class="ic chk" width="16" height="16" aria-hidden="true"><use href="#i-check"></use></svg>'; // picked one of several
  const sw = '<span class="sw" aria-hidden="true"></span>'; // on/off
  const fav = (t) => (t.favicon ? '<img class="fav16" src="' + esc(t.favicon) + '" alt="">' : icon('i-globe', 16));
  const pad = (n) => String(n).padStart(2, '0');
  const clock = (ms) => { const d = new Date(ms); return pad(d.getHours()) + ':' + pad(d.getMinutes()); };
  const ago = (ms) => { const x = Date.now() - ms; return x < 60000 ? 'just now' : x < 3600000 ? Math.floor(x / 60000) + ' min ago' : Math.floor(x / 3600000) + ' h ago'; };
  const bytes = (n) => (n >= 1073741824 ? (n / 1073741824).toFixed(1) + ' GB' : n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB');
  const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many);
  let ST = null;
  let shownSig = '';
  let sentRect = '';
  let volTimer = null;

  const tabOf = (id) => ST.tabs.find((t) => t.id === id) || null;
  const activeTab = () => tabOf(ST.activeId);

  function place(w0, a, lead) {
    const W = ST.win.w;
    const w = Math.min(Math.round(w0 * 1.18), W - 24); // cards are roomier than their base widths
    const cx = a ? a.x + a.w / 2 : W / 2;
    const left = Math.round(Math.max(12, Math.min(W - w - 12, lead ? cx - 32 : cx - w / 2)));
    const top = Math.round((a ? a.y + a.h : 90) + 9);
    const stem = Math.round(Math.max(14, Math.min(w - 26, cx - left - 6)));
    return { w, left, top, stem };
  }

  const row = (a, v, ico, label, extra, pressed) => '<button class="hov mrow' + (label.indexOf('class="two"') >= 0 ? ' tall' : '') + '" data-a="' + a + '"' + (v != null ? ' data-v="' + esc(v) + '"' : '') + (pressed != null ? ' aria-pressed="' + pressed + '"' : '') + '>' + ico + label + (extra || '') + '</button>';
  const two = (t1, t2) => '<span class="two"><span class="t1">' + t1 + '</span><small>' + t2 + '</small></span>';

  // ---------- layers ----------
  const PERM = {
    mic: ['i-mic', 'use your microphone'], cam: ['i-cam', 'use your camera'], camMic: ['i-cam', 'use your camera and microphone'],
    geo: ['i-pin', 'know your location'], notify: ['i-bell', 'show notifications'], screen: ['i-monitor', 'see your screen'],
    midi: ['i-wave', 'control MIDI devices'], clipboard: ['i-note', 'read what you copied']
  };

  const LAYERS = {
    suggest(L) {
      const a = ST.anchors.omni || { x: 120, y: 52, w: 700, h: 38 };
      const items = L.data.items || [];
      return {
        at: { left: Math.round(a.x), top: Math.round(a.y + a.h + 6), w: Math.round(a.w) }, stem: false, cls: 'flat', role: 'listbox', label: 'Suggestions',
        sig: JSON.stringify(items.map((x) => x.url)) + L.data.hi,
        html: '<div style="padding:6px">' + items.map((x, i) => '<button class="sugg" role="option" data-i="' + i + '" aria-selected="' + (i === L.data.hi) + '">' +
          (x.favicon ? '<img class="fav16" src="' + esc(x.favicon) + '" alt="">' : icon(x.icon || 'i-globe', 16, 'color:var(--sub)')) +
          '<span class="two"><span class="t1" style="font-size:14px;font-weight:500">' + esc(x.title) + '</span><small>' + esc(x.sub) + '</small></span>' +
          '<span class="tag">' + icon(x.tagIcon || 'i-arrow', 13) + esc(x.tag || '') + '</span></button>').join('') + '</div>'
      };
    },

    y() {
      const list = ST.yesterday;
      return {
        w: 360, anchor: ST.anchors.y, label: 'Rested yesterday', sig: JSON.stringify(list.map((y) => y.id)),
        html: '<div style="padding:8px"><div class="head">' + icon('i-history', 15) + 'Rested yesterday<span class="aside">' + list.length + '</span></div>' +
          list.map((y) => '<div style="display:flex;align-items:center;gap:10px;min-height:52px;padding:0 4px 0 10px;border-top:1px solid var(--line)">' + fav(y) +
            '<span class="two"><span class="t1" style="font-weight:500">' + esc(y.title) + '</span><small>' + esc(y.host) + '</small></span>' +
            '<button class="hov qbtn" style="height:32px;padding:0 10px;font-size:12.5px" data-a="restore" data-v="' + esc(y.id) + '">' + icon('i-restore', 14) + 'Bring back</button></div>').join('') +
          (list.length ? '' : '<p class="note" style="border-top:1px solid var(--line);margin:0">Nothing is resting — everything is back in your tabs.</p>') +
          '<div class="note" style="border-top:1px solid var(--line)">' + icon('i-moon', 13) + '<span>' + (ST.rest ? 'Tabs left unopened for 2 h 30 min fade, then rest here at 04:00. You can turn this off in the menu.' : 'Resting is off — faded tabs stay open.') + '</span></div></div>'
      };
    },

    sky() {
      const s = ST.sky;
      const opts = [['auto', 'Follow the sun', 'auto'], ['dawn', 'Dawn', 'sunrise'], ['day', 'Day', 'sun'], ['dusk', 'Dusk', 'sunset'], ['night', 'Night', 'moon']];
      return {
        w: 300, anchor: ST.anchors.sky, label: 'Sky', sig: s.pick + s.placeKey,
        html: '<div style="padding:8px"><div style="padding:8px 10px 6px"><div style="font-size:13.5px;font-weight:600">Sky</div><div style="margin-top:2px;font-size:12px;color:var(--sub)">' +
          (s.pick === 'auto' ? 'Follows the sun in ' + esc(s.place) : 'Pinned to ' + esc(SolbyTheme.T[s.pick].name)) + '</div></div>' +
          opts.map((o) => row('sky', o[0], icon('i-' + o[2], 17), '<span style="flex:1">' + o[1] + '</span>', check, s.pick === o[0])).join('') +
          '<label class="mrow" style="gap:12px">' + icon('i-pin', 17) + '<span style="flex:1">Place</span><select id="place" style="font:inherit;font-size:13px;color:var(--ink);background:transparent;border:0;outline:none">' +
          ST.places.map((p) => '<option value="' + p.key + '"' + (p.key === s.placeKey ? ' selected' : '') + '>' + esc(p.name) + '</option>').join('') + '</select></label>' +
          '<div style="display:flex;flex-wrap:wrap;gap:6px 16px;margin-top:4px;padding:10px 10px 4px;border-top:1px solid var(--line);font-size:12px;color:var(--sub);font-variant-numeric:tabular-nums">' +
          '<span style="display:flex;align-items:center;gap:6px">' + icon('i-sunrise', 14) + 'Sunrise ' + clock(s.rise) + '</span><span style="display:flex;align-items:center;gap:6px">' + icon('i-sunset', 14) + 'Sunset ' + clock(s.set) + '</span></div></div>'
      };
    },

    menu() {
      const t = activeTab();
      const zoom = t ? t.zoom : 100;
      const m = ST.match;
      const key = (k) => '<kbd>' + k + '</kbd>';
      const title = (txt) => '<div class="glabel">' + txt + '</div>';
      return {
        w: 340, anchor: ST.anchors.menu, label: 'Settings and more', sig: JSON.stringify([m.on, m.auto, ST.quiet.on, ST.rest, ST.search, zoom, ST.yesterday.length, ST.downloads.length]),
        html: '<div class="pad">' +
          row('new', null, icon('i-plus', 18), '<span style="flex:1">New tab</span>', key('Ctrl+T')) +
          row('open-y', null, icon('i-history', 18), '<span style="flex:1">Rested yesterday</span>', '<span class="count">' + ST.yesterday.length + '</span>') +
          (ST.downloads.length ? row('open-dl', null, icon('i-download', 18), '<span style="flex:1">Downloads</span>', '<span class="count">' + ST.downloads.length + '</span>') : '') +
          '<div class="sep2"></div>' + title('While you play') +
          '<button class="hov mrow tall" data-a="' + (m.on ? 'match-end' : 'match-start') + '">' + icon('i-gamepad', 18) + two(m.on ? 'End match mode' : 'Start match mode', m.on ? 'Tabs wake up, downloads continue' : 'Tabs sleep, Lobby stays on') + key('Ctrl+Shift+M') + '</button>' +
          row('match-auto', null, icon('i-monitor', 18), two('Start it by itself', m.watch ? 'When a game goes full screen' : 'When a game goes full screen (Windows)'), sw, m.auto) +
          '<div class="sep2"></div>' + title('Calm and safe') +
          row('quiet', null, icon('i-shield', 18), two('Quiet', 'Blocks ads and trackers'), sw, ST.quiet.on) +
          row('rest', null, icon('i-moon', 18), two('Rest faded tabs', 'Every night at 04:00, into Yesterday'), sw, ST.rest) +
          '<div class="sep2"></div>' + title('Search with') + '<div class="seg">' +
          ST.engines.map((e) => '<button class="hov" data-a="search" data-v="' + e.key + '" aria-pressed="' + (ST.search === e.key) + '">' + esc(e.name) + '</button>').join('') + '</div>' +
          (t && !t.internal ? '<div class="mrow">' + icon('i-search', 18) + '<span style="flex:1">Zoom</span><button class="hov qbtn sq" data-a="zoom" data-v="-0.5" aria-label="Zoom out">' + icon('i-min', 16) + '</button><span class="zoomv">' + zoom + '%</span><button class="hov qbtn sq" data-a="zoom" data-v="0.5" aria-label="Zoom in">' + icon('i-plus', 16) + '</button></div>' : '') +
          '<div class="sep2"></div>' +
          (ST.platform === 'win32' ? row('default', null, icon('i-globe', 18), '<span style="flex:1">Make Solby your default browser</span>', icon('i-ext', 15, 'color:var(--sub)')) : '') +
          row('devtools', null, icon('i-chip', 18), '<span style="flex:1">Developer tools</span>', key('F12')) +
          '<div class="mrow about"><svg width="18" height="18" aria-hidden="true"><use href="#f-solby"></use></svg><span style="flex:1">Solby ' + esc(ST.version) + ' · a sibling of Lobby</span></div></div>'
      };
    },

    acct() {
      const a = ST.account;
      const lobby = '<div class="sep2"></div><div class="glabel">Lobby</div>' + row('acct', 'lobby', bug(18), two('Open Lobby', 'Voice chat for your team, pinned in Solby'), icon('i-arrow', 16, 'color:var(--sub)'));
      if (!a) {
        return {
          w: 340, anchor: ST.anchors.acct, label: 'Google account', sig: 'out',
          html: '<div class="pad"><div class="head">' + icon('i-user', 20) + 'Google account</div>' +
            '<p class="lead">Sign in once, and Gmail, YouTube and Drive open signed in. Your password goes only to Google; Solby never sees it.</p>' +
            '<div class="acts" style="border-top:0;padding-top:2px"><button class="pbtn" data-a="acct" data-v="signin">' + icon('i-user', 17) + 'Sign in to Google</button></div>' + lobby + '</div>'
        };
      }
      const letter = (a.name || a.email || 'G').trim().charAt(0).toUpperCase();
      const face = a.photo ? '<img class="face" alt="" src="' + esc(a.photo) + '">' : '<span class="face letter">' + esc(letter) + '</span>';
      return {
        w: 340, anchor: ST.anchors.acct, label: 'Google account', sig: JSON.stringify(a),
        html: '<div class="pad"><div class="who">' + face + '<span class="two"><span class="t1">' + esc(a.name || 'Google account') + '</span><small>' + esc(a.email || 'Signed in') + (a.more ? ' · and ' + a.more + ' more' : '') + '</small></span></div>' +
          row('acct', 'gmail', icon('i-mail', 18), '<span style="flex:1">Gmail</span>') +
          row('acct', 'youtube', icon('i-play', 18), '<span style="flex:1">YouTube</span>') +
          row('acct', 'drive', icon('i-folder', 18), '<span style="flex:1">Google Drive</span>') +
          row('acct', 'manage', icon('i-user', 18), '<span style="flex:1">Manage your Google account</span>') +
          '<div class="sep2"></div>' + row('acct', 'signout', icon('i-logout', 18), '<span style="flex:1">Sign out of Google</span>') + lobby + '</div>'
      };
    },

    quiet() {
      const t = activeTab() || { host: '', ads: 0, trk: 0, supported: false };
      const q = ST.quiet;
      const head = !q.on ? 'Quiet is off' : t.supported ? 'Supporting ' + t.host : 'Quiet on ' + t.host;
      const lead = !q.on ? 'Ads and trackers load as usual. Turn Quiet back on in the menu.' : t.supported ? 'This site’s ads are allowed. Trackers are still blocked.' : 'Solby removes ads and trackers before they load, so pages stay calm and open faster.';
      const lists = q.ready ? (q.updatedAt ? 'Filter lists updated ' + ago(q.updatedAt) : 'Filter lists ready') : 'Downloading filter lists…';
      return {
        w: 330, anchor: ST.anchors.quiet, label: head, sig: JSON.stringify([q.on, t.supported, t.id]),
        update(box) { box.querySelector('[data-k=ads]').textContent = t.supported ? 0 : t.ads; box.querySelector('[data-k=trk]').textContent = t.trk; box.querySelector('[data-k=day]').textContent = q.ads + ' ads · ' + q.trk + ' trackers'; },
        html: '<div style="padding:8px 8px 6px"><div class="head">' + icon(!q.on ? 'i-shield' : t.supported ? 'i-heart' : 'i-shield-ok', 16) + esc(head) + '</div><p class="lead">' + lead + '</p>' +
          '<div class="srow">' + icon('i-ban', 16) + '<span style="flex:1">Ads removed</span><span class="num" data-k="ads">' + (t.supported ? 0 : t.ads) + '</span></div>' +
          '<div class="srow">' + icon('i-eyeoff', 16) + '<span style="flex:1">Trackers blocked</span><span class="num" data-k="trk">' + t.trk + '</span></div>' +
          '<div class="srow">' + icon('i-clock', 16) + '<span style="flex:1">Today in Solby</span><span class="soft" data-k="day">' + q.ads + ' ads · ' + q.trk + ' trackers</span></div>' +
          (q.on ? '<button class="hov mrow tall" data-a="support" aria-pressed="' + !!t.supported + '">' + icon('i-heart', 16) + two('Support ' + esc(t.host), 'Allow this site’s ads') + sw + '</button>' : '') +
          '<div class="note" style="border-top:1px solid var(--line);padding-bottom:4px">' + icon('i-reload', 13) + '<span>' + lists + '</span></div></div>'
      };
    },

    vol(L) {
      const t = tabOf(L.data.id) || activeTab();
      if (!t) return null;
      const v = t.vol;
      const fill = (x) => (x > 100 ? 'linear-gradient(90deg,var(--acc) 0%,var(--acc) ' + (10000 / x).toFixed(1) + '%,#FF9A5C 100%)' : 'var(--acc)');
      const note = (x) => (x > 100 ? 'Boosted ' + String(x / 100).replace(/\.0+$/, '') + '× — a limiter keeps it from crackling.' : x === 0 ? 'Muted. Slide up to bring the sound back.' : 'Past 100% Solby boosts the sound, and a limiter keeps it from crackling.');
      const paint = (box, x) => {
        box.querySelector('.fill').style.cssText = 'width:' + (x / 3).toFixed(2) + '%;background:' + fill(x);
        box.querySelector('.thumb').style.left = (x / 3).toFixed(2) + '%';
        box.querySelector('[data-k=val]').textContent = x + '%';
        box.querySelector('[data-k=note]').textContent = note(x);
        const input = box.querySelector('input');
        input.setAttribute('aria-valuetext', x + ' percent');
      };
      return {
        w: 330, anchor: L.anchor, label: 'Volume for ' + (t.host || t.title), sig: JSON.stringify([t.id, t.clear, t.keep, t.limited]), focus: 'input',
        mount(box) {
          const input = box.querySelector('input');
          input.value = v;
          paint(box, v);
          input.addEventListener('input', () => {
            const x = Math.round(+input.value / 5) * 5;
            paint(box, x);
            clearTimeout(volTimer);
            volTimer = setTimeout(() => solby.send('vol:set', { id: t.id, vol: x }), 40);
          });
        },
        update(box) { const input = box.querySelector('input'); if (document.activeElement !== input) { input.value = t.vol; paint(box, t.vol); } },
        html: '<div style="padding:8px 8px 6px"><div class="head" style="padding-bottom:0">' + fav(t) + '<span style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + esc(t.host) + '</span><span style="display:flex;align-items:center;gap:6px;font-variant-numeric:tabular-nums">' + icon('i-vol', 15) + '<span data-k="val">' + v + '%</span></span></div>' +
          '<div class="rng"><span class="track"></span><span class="fill"></span><span class="mark"></span><span class="thumb"></span><input type="range" min="0" max="300" step="5" aria-label="Volume for ' + esc(t.host) + '"></div>' +
          '<div class="scale" aria-hidden="true"><span style="left:0">0</span><span style="left:33.333%;transform:translateX(-50%)">100%</span><span style="right:0">300%</span></div>' +
          '<div class="note" style="margin-top:8px;border-top:1px solid var(--line)">' + icon('i-limit', 15) + '<span data-k="note"></span></div>' +
          (t.limited ? '<div class="note" style="padding-top:0">' + icon('i-info', 15, 'color:var(--warn)') + '<span>This player does not let Solby change its sound beyond 100%. Muting still works.</span></div>' : '') +
          '<button class="hov mrow tall" data-a="clear" data-v="' + t.id + '" aria-pressed="' + !!t.clear + '">' + icon('i-wave', 16) + two('Clearer voice', 'Less bass, more speech on laptop speakers') + sw + '</button>' +
          (t.host ? '<button class="hov mrow" data-a="keep" data-v="' + t.id + '" aria-pressed="' + !!t.keep + '">' + icon('i-tack', 16) + '<span style="flex:1">Remember for ' + esc(t.host) + '</span>' + sw + '</button>' : '') + '</div>'
      };
    },

    site() {
      const t = activeTab();
      if (!t) return null;
      const P = { mic: 'Microphone', cam: 'Camera', camMic: 'Camera and microphone', geo: 'Location', notify: 'Notifications', screen: 'Screen', midi: 'MIDI devices', clipboard: 'Clipboard' };
      const perms = ST.sitePerms || [];
      return {
        w: 340, anchor: ST.anchors.site, lead: true, label: 'About ' + (t.host || t.title), sig: JSON.stringify([t.id, t.secure, t.local, perms]),
        html: '<div style="padding:8px 8px 6px"><div class="head">' + (t.local ? icon('i-file', 16) + esc(t.title) : fav(t) + esc(t.host)) + '</div>' +
          '<div class="note" style="padding-top:2px">' + (t.local ? icon('i-folder', 15) + '<span>A file on this computer. Nothing is sent over the internet to show it.</span>' :
            t.secure ? icon('i-lock', 15, 'color:var(--ok)') + '<span>Connection is secure. What you send stays between you and ' + esc(t.host) + '.</span>' : icon('i-lock-open', 15, 'color:var(--warn)') + '<span>Not secure. Don’t type passwords or card numbers here.</span>') + '</div>' +
          (perms.length ? perms.map((p) => '<div class="srow">' + icon((PERM[p.kind] || ['i-ext'])[0], 16) + '<span style="flex:1">' + esc(P[p.kind] || (p.kind.startsWith('external:') ? 'Open ' + p.kind.slice(9) + ' links' : p.kind)) + '</span><span class="soft">' + (p.value === 'allow' ? 'Allowed' : 'Blocked') + '</span></div>').join('') +
            '<div class="acts"><button class="hov qbtn" data-a="site-reset">' + icon('i-restore', 15) + 'Reset permissions</button></div>' :
            '<div class="srow">' + icon('i-shield-ok', 16) + '<span style="flex:1;color:var(--sub);font-size:12.5px">This site has no extra permissions.</span></div>') + '</div>'
      };
    },

    dl() {
      const list = ST.downloads;
      return {
        w: 380, anchor: ST.anchors.dl, label: 'Downloads', sig: JSON.stringify(list.map((d) => [d.id, d.state])),
        update(box) { list.forEach((d) => { const el = box.querySelector('[data-p="' + d.id + '"]'); if (el) el.style.width = (d.total ? Math.round(100 * d.got / d.total) : 0) + '%'; const s = box.querySelector('[data-s="' + d.id + '"]'); if (s) s.textContent = status(d); }); },
        html: '<div style="padding:8px 8px 6px"><div class="head">' + icon('i-download', 16) + 'Downloads</div>' +
          list.map((d) => '<div style="display:flex;align-items:center;gap:10px;padding:8px 6px 8px 10px;border-top:1px solid var(--line)">' + icon(d.risky ? 'i-alert' : 'i-file', 18, d.risky ? 'color:var(--warn)' : '') +
            '<span class="two"><span class="t1" style="font-weight:500">' + esc(d.name) + '</span><small data-s="' + d.id + '">' + status(d) + '</small>' +
            (d.state === 'progressing' || d.state === 'paused' ? '<span class="prog"><span data-p="' + d.id + '" style="width:' + (d.total ? Math.round(100 * d.got / d.total) : 0) + '%"></span></span>' : '') + '</span>' +
            (d.state === 'completed' ? '<button class="hov qbtn" style="height:32px;padding:0 10px;font-size:12.5px" data-a="dl" data-v="open:' + d.id + '">Open</button><button class="hov qbtn" style="height:32px;width:32px;padding:0;justify-content:center" title="Show in folder" aria-label="Show ' + esc(d.name) + ' in folder" data-a="dl" data-v="show:' + d.id + '">' + icon('i-folder', 15) + '</button>' :
              d.state === 'progressing' || d.state === 'paused' ? '<button class="hov qbtn" style="height:32px;width:32px;padding:0;justify-content:center" title="Cancel" aria-label="Cancel ' + esc(d.name) + '" data-a="dl" data-v="cancel:' + d.id + '">' + icon('i-x', 14) + '</button>' : '') + '</div>').join('') +
          '<div class="acts"><button class="hov qbtn" data-a="dl" data-v="clear:0">' + icon('i-trash', 15) + 'Clear finished</button></div></div>'
      };
      function status(d) {
        if (d.state === 'progressing') return bytes(d.got) + (d.total ? ' of ' + bytes(d.total) : '') + ' · ' + esc(d.host);
        if (d.state === 'paused') return 'Paused · ' + bytes(d.got);
        if (d.state === 'asking') return 'Waiting for your answer';
        if (d.state === 'completed') return bytes(d.total || d.got) + ' · ' + esc(d.host);
        if (d.state === 'cancelled') return 'Cancelled';
        return 'Stopped — the connection broke';
      }
    },

    perm() {
      const p = ST.perm;
      if (!p) return null;
      const ext = p.kind.startsWith('external:') ? p.kind.slice(9) : '';
      const what = ext ? ['i-ext', 'open an app on your computer (' + esc(ext) + ' link)'] : PERM[p.kind] || ['i-info', 'use a device'];
      return {
        w: 380, anchor: ST.anchors.site, lead: true, label: 'Permission request', role: 'alertdialog', sig: String(p.id), takeFocus: true,
        html: '<div style="padding:14px 14px 12px"><div style="display:flex;align-items:flex-start;gap:12px">' + icon(what[0], 18, 'margin-top:1px') +
          '<div style="flex:1;min-width:0"><div style="font-size:14px;font-weight:600;line-height:1.4">' + esc(p.host) + ' wants to ' + what[1] + '</div>' +
          (p.kind === 'screen' ? '<p style="margin:4px 0 0;font-size:12.5px;line-height:1.45;color:var(--sub)">Solby will share your whole screen. Stop sharing on the site when you’re done.</p>' :
            '<label style="display:flex;align-items:center;gap:8px;margin-top:8px;font-size:12.5px;color:var(--sub)"><input id="remember" type="checkbox" checked> Remember for this site</label>') +
          '<div style="display:flex;gap:8px;margin-top:12px"><button class="pbtn" data-a="perm" data-v="1">Allow</button><button class="hov qbtn" data-a="perm" data-v="0">Block</button></div></div></div></div>'
      };
    },

    guard() {
      const t = activeTab();
      const v = t && t.blocked;
      if (!v) return null;
      const diff = v.marks;
      const mark = (parts) => esc(parts[0]) + '<mark>' + (esc(parts[1]) || '&nbsp;') + '</mark>' + esc(parts[2]);
      const title = v.reason === 'domain' ? 'This isn’t ' + esc(v.brand) + '’s address' : 'This might be a fake';
      const why = v.reason === 'lookalike' ? esc(v.shown) + ' looks like ' + esc(v.real) + ', but the letters differ. Copies like this are made to steal accounts and items.' :
        v.reason === 'domain' ? esc(v.host) + ' uses the name ' + esc(v.brand) + ', but ' + esc(v.brand) + ' lives at ' + esc(v.real) + '.' :
          esc(v.host) + ' borrows the name ' + esc(v.brand) + '. The real ' + esc(v.brand) + ' lives at ' + esc(v.real) + '.';
      return {
        w: 540, anchor: ST.anchors.site, lead: true, label: title, role: 'alertdialog', sig: v.host,
        html: '<div style="padding:22px 24px 18px"><div style="display:flex;align-items:center;gap:8px;font-size:12.5px;font-weight:600;color:var(--warn)">' + icon('i-alert', 17) + 'Solby stopped before the page loaded</div>' +
          '<h2 style="margin:12px 0 0;font-size:22px;line-height:1.25;font-weight:600;letter-spacing:-0.01em">' + title + '</h2>' +
          '<p style="margin:8px 0 0;font-size:14px;line-height:1.55;color:var(--sub)">' + why + '</p>' +
          (diff ? '<div style="display:grid;grid-template-columns:auto minmax(0,1fr);gap:10px 16px;align-items:baseline;margin-top:16px;padding:14px 0;border-top:1px solid var(--line);border-bottom:1px solid var(--line)">' +
            '<span style="font-size:12px;color:var(--sub)">This link</span><span class="mono">' + mark(diff.fake) + esc(v.suffix) + '</span>' +
            '<span style="font-size:12px;color:var(--sub)">Real site</span><span class="mono">' + mark(diff.real) + esc(v.realSuffix) + '</span></div>' : '') +
          '<div style="display:flex;flex-wrap:wrap;align-items:center;gap:10px;margin-top:16px"><button class="pbtn" data-a="guard" data-v="real">' + icon('i-shield-ok', 16) + 'Go to ' + esc(v.real) + '</button>' +
          '<button class="hov qbtn" data-a="guard" data-v="close">Close tab</button><button class="hov qbtn" data-a="guard" data-v="anyway" style="color:var(--sub)">Open anyway</button></div>' +
          '<p style="display:flex;align-items:center;gap:8px;margin:14px 0 0;font-size:12px;color:var(--sub)">' + icon('i-shield', 14) + 'Solby checks every address before a page loads.</p></div>'
      };
    },

    dlask(L) {
      const d = ST.downloads.find((x) => x.id === L.data.id);
      if (!d) return null;
      return {
        w: 380, anchor: ST.anchors.dl && ST.anchors.dl.w ? ST.anchors.dl : ST.anchors.menu, label: 'This file can run programs', role: 'alertdialog', sig: String(d.id), takeFocus: true,
        html: '<div style="padding:14px 14px 12px"><div style="display:flex;align-items:flex-start;gap:12px">' + icon('i-alert', 18, 'margin-top:1px;color:var(--warn)') +
          '<div style="flex:1;min-width:0"><div style="font-size:14px;font-weight:600">This file can run programs</div>' +
          '<p style="margin:4px 0 0;font-size:12.5px;line-height:1.5;color:var(--sub)"><b style="color:var(--ink);font-weight:500">' + esc(d.name) + '</b>' + (d.host ? ' from ' + esc(d.host) : '') + '. Keep it only if you trust where it came from.' +
          (d.risky && d.risky.disguised ? ' Its name hides the real type — it is a .' + esc(d.risky.ext) + ' program.' : '') + '</p>' +
          '<div style="display:flex;gap:8px;margin-top:12px"><button class="pbtn" data-a="dl" data-v="discard:' + d.id + '">' + icon('i-trash', 15) + 'Delete</button><button class="hov qbtn" data-a="dl" data-v="keep:' + d.id + '">Keep</button></div></div></div></div>'
      };
    },

    summary() {
      const s = ST.summary;
      if (!s) return null;
      const rows = [
        ['i-moon', plural(s.slept, 'tab slept', 'tabs slept'), 'They woke up just as you left them'],
        ['i-chip', s.freedMB > 0 ? 'About ' + s.freedMB + ' MB of memory freed for the game' : 'Memory was already lean', 'Sleeping tabs gave back what they could'],
        ['i-shield-ok', plural(s.ads, 'ad', 'ads') + ' and ' + plural(s.trk, 'tracker', 'trackers') + ' blocked', 'Quiet kept working in the background']
      ];
      if (s.dl) rows.push(['i-download', plural(s.dl, 'download', 'downloads') + ' waited', 'They continue now']);
      rows.push(['f-lobby', 'Lobby stayed awake', 'Voice never went to sleep']);
      return {
        w: 380, anchor: ST.anchors.bar ? { x: ST.anchors.bar.x + ST.anchors.bar.w / 2 - 1, y: ST.anchors.bar.y, w: 2, h: ST.anchors.bar.h - 4 } : null, label: 'While you played', sig: JSON.stringify(s), takeFocus: true,
        html: '<div style="padding:8px 8px 10px"><div class="head">' + icon('i-gamepad', 16) + 'While you played<span class="aside">' + s.mins + ' min</span></div>' +
          rows.map((r) => '<div class="srow" style="min-height:50px;padding-top:6px;padding-bottom:6px">' + (r[0] === 'f-lobby' ? bug(16) : icon(r[0], 16)) + two(r[1], r[2]) + '</div>').join('') +
          '<div class="acts" style="padding-bottom:0"><button class="pbtn" data-a="summary-done">Done</button></div></div>'
      };
    },

    matchbar() {
      const m = ST.match;
      return {
        autoWidth: true, at: centerTop(560, -8), label: 'Match mode', role: 'status', stem: false, sig: JSON.stringify([m.slept, m.freed]),
        html: '<div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:center;gap:6px 18px;padding:8px 8px 8px 16px">' +
          '<span style="display:flex;align-items:center;gap:8px;font-size:13.5px;font-weight:600">' + icon('i-gamepad', 16) + 'Match · Solby is asleep</span>' +
          '<span style="display:flex;align-items:center;gap:6px;font-size:12.5px;color:var(--sub)">' + icon('i-moon', 14) + plural(m.slept, 'tab asleep', 'tabs asleep') + '</span>' +
          (m.freed ? '<span style="display:flex;align-items:center;gap:6px;font-size:12.5px;color:var(--sub)">' + icon('i-chip', 14) + m.freed + ' MB freed</span>' : '') +
          '<button class="hov qbtn" style="height:32px" data-a="match-end">End match</button></div>'
      };
    },

    toast() {
      const t = ST.toast;
      if (!t) return null;
      return {
        autoWidth: true, label: t.text, role: 'status', stem: false, cls: 'flat', sig: String(t.id), at: centerTop(460, 6),
        html: '<div style="display:flex;align-items:center;gap:10px;padding:10px 16px;font-size:13.5px">' + (t.icon === 'f-lobby' ? bug(16) : icon(t.icon, 16)) + '<span>' + esc(t.text) + '</span></div>'
      };
    },

    find() {
      const f = ST.find || { text: '', at: 0, of: 0 };
      const menu = ST.anchors.menu || { x: ST.win.w - 60, y: 52, w: 36, h: 36 };
      const w = 360;
      return {
        w, at: { left: Math.round(Math.max(12, menu.x + menu.w - w)), top: Math.round(menu.y + menu.h + 9), w, stem: Math.round(w - menu.w / 2 - 6) }, label: 'Find in page', sig: 'find', takeFocus: true, focus: 'input',
        update(box) { box.querySelector('.count').textContent = f.text ? f.at + '/' + f.of : ''; },
        mount(box) {
          const input = box.querySelector('input');
          input.value = f.text;
          input.addEventListener('input', () => solby.send('find', { text: input.value }));
          input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); solby.send('find', { text: input.value, next: true, dir: e.shiftKey ? -1 : 1 }); } });
          setTimeout(() => { input.focus(); input.select(); }, 0);
        },
        html: '<div class="findbox">' + icon('i-search', 15, 'color:var(--sub)') + '<input aria-label="Find in page" placeholder="Find in page" spellcheck="false"><span class="count"></span>' +
          '<button class="hov qbtn" style="height:30px;width:30px;padding:0;justify-content:center" data-a="find-prev" aria-label="Previous match"><svg class="ic" width="14" height="14" aria-hidden="true" style="transform:rotate(90deg)"><use href="#i-back"></use></svg></button>' +
          '<button class="hov qbtn" style="height:30px;width:30px;padding:0;justify-content:center" data-a="find-next" aria-label="Next match"><svg class="ic" width="14" height="14" aria-hidden="true" style="transform:rotate(90deg)"><use href="#i-fwd"></use></svg></button>' +
          '<button class="hov qbtn" style="height:30px;width:30px;padding:0;justify-content:center" data-a="find-close" aria-label="Close find">' + icon('i-x', 14) + '</button></div>'
      };
    }
  };

  function centerTop(w, dy) {
    const bar = ST.anchors.bar;
    const W = ST.win.w;
    return { left: Math.round((W - Math.min(w, W - 24)) / 2), top: Math.round((bar ? bar.y + bar.h : 96) + dy), w: Math.min(w, W - 24) };
  }

  // ---------- draw ----------
  function render() {
    if (!ST) return;
    SolbyTheme.apply(ST.sky.phase);
    const L = ST.layer;
    const spec = L && LAYERS[L.kind] ? LAYERS[L.kind](L) : null;
    if (!spec) { root.innerHTML = ''; shownSig = ''; sentRect = ''; return; }
    const modal = L.mode === 'modal';
    document.body.classList.toggle('modal', modal);
    const stem = spec.stem !== false;
    const sig = ST.layerKey + '|' + (spec.sig || '');
    if (sig !== shownSig) {
      shownSig = sig;
      const p = spec.at ? Object.assign({ stem: 20 }, spec.at) : place(spec.w, spec.anchor, spec.lead);
      const top = stem ? 7 : 4;
      const width = spec.autoWidth ? 'width:max-content;max-width:' + (ST.win.w - 24) + 'px' : 'width:' + p.w + 'px';
      const style = modal ? 'left:' + p.left + 'px;top:' + p.top + 'px;' + width : 'left:' + M + 'px;top:' + top + 'px;' + width;
      root.innerHTML = (modal ? '<div id="backdrop"></div>' : '') + '<div class="kpop ' + (spec.cls || '') + '" id="box" role="' + (spec.role || 'dialog') + '" aria-label="' + esc(spec.label || '') + '" tabindex="-1" style="' + style + '">' +
        (stem ? '<span class="kstem" style="left:' + p.stem + 'px"></span>' : '') + spec.html + '</div>';
      root.dataset.left = p.left;
      root.dataset.top = p.top;
      root.dataset.pad = top;
      sentRect = '';
      const box = $('box');
      if (spec.mount) spec.mount(box);
      // The card takes focus (Tab walks into it), so no ring flashes on the first button after a mouse click.
      if (modal) { const f = spec.focus ? box.querySelector(spec.focus) : null; (f || box).focus({ preventScroll: true }); }
    } else if (spec.update) {
      spec.update($('box'));
    }
    if (!modal) {
      const box = $('box');
      const r = box.getBoundingClientRect();
      const pad = +root.dataset.pad;
      if (spec.autoWidth) root.dataset.left = Math.round((ST.win.w - r.width) / 2);
      const rect = { key: ST.layerKey, x: +root.dataset.left - M, y: +root.dataset.top - pad, w: Math.ceil(r.width) + 2 * M, h: Math.ceil(r.height) + pad + M, focus: !!spec.takeFocus };
      const s = JSON.stringify(rect);
      if (s !== sentRect) { sentRect = s; solby.send('overlay:size', rect); }
    }
  }

  // ---------- actions ----------
  function act(a, v) {
    const send = solby.send;
    switch (a) {
      case 'close': return send('pop:close');
      case 'new': send('pop:close'); return send('tab:new');
      case 'open-y': return send('pop', { kind: 'y', anchor: ST.anchors.y });
      case 'acct': return send('acct', { action: v });
      case 'open-dl': return send('pop', { kind: 'dl', anchor: ST.anchors.dl });
      case 'restore': return send('yesterday:restore', v);
      case 'sky': return send('sky:set', v);
      case 'search': return send('search:set', v);
      case 'quiet': return send('quiet:toggle');
      case 'support': return send('quiet:support');
      case 'rest': return send('rest:toggle');
      case 'match-start': return send('match', true);
      case 'match-end': return send('match', false);
      case 'match-auto': return send('match:auto');
      case 'zoom': return send('zoom', +v);
      case 'devtools': send('pop:close'); return send('devtools');
      case 'default': send('pop:close'); return send('default-browser');
      case 'site-reset': send('site:reset'); return send('pop:close');
      case 'clear': { const t = tabOf(+v); return t && send('vol:set', { id: t.id, clear: !t.clear }); }
      case 'keep': { const t = tabOf(+v); return t && send('vol:set', { id: t.id, keep: !t.keep }); }
      case 'perm': { const r = $('remember'); return ST.perm && send('perm', { id: ST.perm.id, allow: v === '1', remember: r ? r.checked : false }); }
      case 'guard': return send('guard', v);
      case 'dl': { const [action, id] = String(v).split(':'); return send('dl', { action, id: +id }); }
      case 'summary-done': return send('summary:close');
      case 'find-next': case 'find-prev': { const i = root.querySelector('.findbox input'); return send('find', { text: i ? i.value : '', next: true, dir: a === 'find-prev' ? -1 : 1 }); }
      case 'find-close': return send('find:close');
      default: return undefined;
    }
  }

  root.addEventListener('click', (e) => {
    if (e.target.id === 'backdrop') { solby.send('pop:close'); return; }
    const b = e.target.closest('[data-a]');
    if (b) act(b.dataset.a, b.dataset.v);
  });
  root.addEventListener('mousedown', (e) => {
    const s = e.target.closest('.sugg');
    if (s) { e.preventDefault(); solby.send('omni:pick', +s.dataset.i); }
  });
  root.addEventListener('change', (e) => { if (e.target.id === 'place') solby.send('place:set', e.target.value); });
  document.addEventListener('error', (e) => {
    const el = e.target;
    if (el && el.tagName === 'IMG') { const s = document.createElement('span'); s.innerHTML = icon('i-globe', 16); el.replaceWith(s.firstChild); }
  }, true);

  solby.on('state', (s) => { ST = s; render(); });
})();
