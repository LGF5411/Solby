'use strict';
// The overlay: every window Solby itself opens hangs from the sky (a small stem and a sky-tinted top).
// A page can only draw on the sheet, so a fake "Solby" window inside a page is easy to spot.
(function () {
  const $ = (id) => document.getElementById(id);
  const root = $('root');
  const M = 28; // room for the card's shadow inside the overlay view
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const icon = (id, size, extra) => '<svg class="ic" width="' + size + '" height="' + size + '" aria-hidden="true"' + (extra ? ' style="' + extra + '"' : '') + '><use href="#' + id + '"></use></svg>';
  const bug = (size) => '<svg width="' + (size || 16) + '" height="' + (size || 16) + '" aria-hidden="true" style="flex:none"><use href="#f-lobby"></use></svg>';
  const chk = '<svg class="ic chk" width="16" height="16" aria-hidden="true"><use href="#i-check"></use></svg>'; // picked one of several
  const sw = '<span class="sw" aria-hidden="true"></span>'; // on/off
  const fav = (x, alt) => (x.favicon ? '<img class="fav16" src="' + esc(x.favicon) + '" alt="">' : icon(alt || 'i-globe', 16));
  const pad = (n) => String(n).padStart(2, '0');
  const clock = (ms) => { const d = new Date(ms); return pad(d.getHours()) + ':' + pad(d.getMinutes()); };
  const boot = window.SOLBY || { phase: 'day', look: {}, lang: 'en' };
  let L = SolbyI18n.make(boot.lang);
  let t = L.t;
  let ST = null;
  let shownSig = '', shownKey = '', sentRect = '', sentBox = '', volTimer = null;
  let draft = { id: 0, user: '' }; // the name being corrected in the "Save?" card: it outlives whatever covers or redraws the card

  const ago = (ms) => { const x = Date.now() - ms; return x < 60000 ? t('just now') : x < 3600000 ? t('{n} min ago', { n: Math.floor(x / 60000) }) : x < 172800000 ? t('{n} h ago', { n: Math.floor(x / 3600000) }) : t('{n} days ago', { n: Math.floor(x / 86400000) }); };
  const dec = (x, d) => x.toLocaleString(ST.lang, { minimumFractionDigits: d, maximumFractionDigits: d });
  const bytes = (n) => (n >= 1073741824 ? dec(n / 1073741824, 1) + ' ' + t('GB') : n >= 1048576 ? dec(n / 1048576, n < 10485760 ? 1 : 0) + ' ' + t('MB') : Math.max(1, Math.round(n / 1024)) + ' ' + t('KB'));
  const mb = (n) => (n >= 1024 ? dec(n / 1024, 1) + ' ' + t('GB') : n + ' ' + t('MB'));
  const tabOf = (id) => ST.tabs.find((x) => x.id === id) || null;
  const activeTab = () => tabOf(ST.activeId);

  function place(w0, a, lead) {
    const W = ST.win.w;
    const w = Math.min(w0, W - 24);
    const cx = a ? a.x + a.w / 2 : W / 2;
    const left = Math.round(Math.max(12, Math.min(W - w - 12, lead ? cx - 30 : cx - w / 2)));
    const top = Math.round((a ? a.y + a.h : 90) + 8);
    const stem = Math.round(Math.max(16, Math.min(w - 28, cx - left - 6)));
    return { w, left, top, stem };
  }

  // One row of a card. o: { v: value, key: shortcut, sub: second line, on: switch state, pick: chosen of several, after: html, bad }
  function row(a, ico, label, o = {}) {
    const attr = ' data-a="' + a + '"' + (o.v != null ? ' data-v="' + esc(o.v) + '"' : '') + (o.off ? ' disabled' : '');
    const role = o.on != null ? ' role="switch" aria-checked="' + !!o.on + '"' : o.pick != null ? ' role="menuitemradio" aria-checked="' + !!o.pick + '"' : '';
    const text = o.sub ? '<span class="two"><span class="t1">' + esc(label) + '</span><small>' + esc(o.sub) + '</small></span>' : '<span class="grow cut">' + esc(label) + '</span>';
    return '<button class="hov mrow' + (o.sub ? ' tall' : '') + (o.bad ? ' bad' : '') + '"' + attr + role + '>' + (ico ? (ico[0] === '<' ? ico : icon(ico, 17)) : '<span style="width:17px"></span>') + text +
      (o.key ? '<kbd>' + esc(o.key) + '</kbd>' : '') + (o.after || '') + (o.on != null ? sw : '') + (o.pick != null ? chk : '') + '</button>';
  }
  const head = (ico, text, aside) => '<div class="head">' + ico + '<span class="grow cut">' + esc(text) + '</span>' + (aside != null ? '<span class="aside">' + esc(aside) + '</span>' : '') + '</div>';
  const sep = '<div class="sep2"></div>';
  const label = (s) => '<div class="glabel">' + esc(s) + '</div>';
  const note = (ico, text, color) => '<p class="note">' + icon(ico, 15, color ? 'color:var(--' + color + ')' : '') + '<span>' + esc(text) + '</span></p>';
  const btn = (a, v, text, cls) => '<button class="' + (cls || 'hov qbtn') + '" data-a="' + a + '" data-v="' + esc(v) + '">' + esc(text) + '</button>';

  const doubt = (d) => (d.fake ? note('i-alert', t('This site could not prove who it is. The password may reach a stranger.'), 'warn') : d.open ? note('i-lock-open', t('Not encrypted. Others in this network can read the password.'), 'warn') : '');

  const PERM = {
    mic: ['i-mic', 'use your microphone', 'Microphone'], cam: ['i-cam', 'use your camera', 'Camera'], camMic: ['i-cam', 'use your camera and microphone', 'Camera and microphone'],
    geo: ['i-pin', 'know your location', 'Location'], notify: ['i-bell', 'show notifications', 'Notifications'], screen: ['i-monitor', 'see your screen', 'Screen'],
    midi: ['i-wave', 'control MIDI devices', 'MIDI devices'], clipboard: ['i-note', 'read what you copied', 'Clipboard'], idle: ['i-clock', 'know when you step away', 'Presence'],
    files: ['i-file', 'change the file you chose', 'Files'], vr: ['i-monitor', 'use your VR headset', 'VR'], lan: ['i-globe', 'reach devices on your home network', 'Home network']
  };

  // Each layer returns { html, w, anchor | at, sig (what makes it redraw), update (small changes in place) }.
  const LAYERS = {
    suggest(l) {
      const a = ST.anchors.omni || { x: 120, y: 52, w: 700, h: 38 };
      const items = l.data.items || [];
      return {
        at: { left: Math.round(a.x), top: Math.round(a.y + a.h + 6), w: Math.round(a.w) }, stem: false, cls: 'flat', role: 'listbox', label: t('Suggestions'), still: true,
        sig: JSON.stringify([items.map((x) => x.url + x.title), a.w]),
        update(box) { box.querySelectorAll('.sugg').forEach((el, i) => { el.setAttribute('aria-selected', String(i === l.data.hi)); if (i === l.data.hi) el.scrollIntoView({ block: 'nearest' }); }); },
        html: '<div class="pad">' + items.map((x, i) => '<button class="sugg' + (x.kind === 'switch' ? ' tagged' : '') + '" role="option" tabindex="-1" data-i="' + i + '" aria-selected="' + (i === l.data.hi) + '">' +
          (x.favicon ? '<img class="fav16" src="' + esc(x.favicon) + '" alt="">' : icon(x.icon || 'i-globe', 16)) +
          '<span class="two"><span class="t1">' + esc(x.title) + '</span>' + (x.sub ? '<small>' + esc(x.sub) + '</small>' : '') + '</span>' + (x.tag ? '<span class="tag">' + esc(x.tag) + '</span>' : '') + '</button>').join('') + '</div>'
      };
    },

    y() {
      const list = ST.yesterday;
      return {
        w: 380, anchor: ST.anchors.y, label: t('Rested yesterday'), sig: JSON.stringify(list.map((y) => y.id)),
        html: '<div class="pad">' + head(icon('i-moon', 17), t('Rested yesterday'), list.length || null) +
          list.map((y) => '<button class="hov mrow tall" data-a="restore" data-v="' + esc(y.id) + '">' + fav(y) + '<span class="two"><span class="t1">' + esc(y.title || y.host) + '</span><small class="cut">' + esc(y.host) + '</small></span>' + icon('i-restore', 15, 'color:var(--sub)') + '</button>').join('') +
          (list.length ? '<div class="acts">' + btn('restore', 'all', t('Bring all back')) + btn('restore', 'clear', t('Clear'), 'hov qbtn bare') + '</div>' : '') +
          note('i-info', ST.rest ? t('Tabs left unopened for 2 h 30 min fade, then rest here at 04:00. You can turn this off in Settings.') : t('Resting is off: faded tabs stay open.')) + '</div>'
      };
    },

    sky() {
      const s = ST.sky;
      const opts = [['auto', 'Follow the sun', 'i-auto'], ['dawn', 'Dawn', 'i-sunrise'], ['day', 'Day', 'i-sun'], ['dusk', 'Dusk', 'i-sunset'], ['night', 'Night', 'i-moon']];
      return {
        w: 300, anchor: ST.anchors.sky, label: t('Sky and look'), sig: JSON.stringify([s.pick, s.own, s.placeKey, ST.look, ST.space]),
        html: '<div class="pad">' + head(icon('i-sun', 17), t('Sky')) +
          (s.own !== 'auto' ? note('i-info', t('This space keeps its own sky: {sky}.', { sky: t(SolbyTheme.T[s.own].name) })) : '') +
          opts.map((o) => row('set', o[2], t(o[1]), { v: 'skyPick:' + o[0], pick: s.pick === o[0] })).join('') +
          '<div class="srow" style="min-height:36px;font-size:13px;color:var(--sub)">' + icon('i-pin', 15) + '<span class="grow cut">' + esc(s.place) + '</span><span>' + clock(s.rise) + ' – ' + clock(s.set) + '</span></div>' +
          sep + label(t('Tabs')) + '<div class="seg">' + [['top', 'At the top', 'i-top'], ['side', 'At the side', 'i-side']].map((x) => '<button class="hov" data-a="set" data-v="tabs:' + x[0] + '" aria-pressed="' + (ST.look.tabs === x[0]) + '">' + icon(x[2], 16) + esc(t(x[1])) + '</button>').join('') + '</div>' +
          row('page', 'i-palette', t('More looks'), { v: 'settings:look', after: icon('i-chev', 15, 'color:var(--sub)') }) + '</div>'
      };
    },

    menu() {
      const x = activeTab();
      const zoom = x ? x.zoom : 100;
      const web = !!(x && !x.internal);
      const m = ST.match;
      return {
        w: 348, anchor: ST.anchors.menu, label: t('Menu'), sig: JSON.stringify([m.on, ST.quiet.on, web, ST.update, ST.split ? 1 : 0, ST.yesterday.length]),
        update(box) { const z = box.querySelector('.zoomv'); if (z) z.textContent = zoom + '%'; },
        html: '<div class="pad">' +
          (ST.update.phase === 'ready' ? row('tool', 'i-restore', t('Solby {v} is ready', { v: ST.update.version }), { v: 'update', sub: t('Installs when you close Solby. Click to restart now.') }) + sep
            : ST.update.phase === 'stuck' ? row('tool', 'i-download', t('Solby {v} is out', { v: ST.update.version }), { v: 'update', sub: t('It did not install by itself. Click to download it.') }) + sep : '') +
          row('new', 'i-plus', t('New tab'), { key: 'Ctrl+T' }) + row('private', 'i-mask', t('New private tab'), { key: 'Ctrl+Shift+N' }) + sep +
          row('page', 'i-star', t('Favourites'), { v: 'favourites', key: 'Ctrl+Shift+O' }) + row('page', 'i-history', t('History'), { v: 'history', key: 'Ctrl+H' }) + row('page', 'i-key', t('Passwords'), { v: 'passwords' }) +
          row('open', 'i-download', t('Downloads'), { v: 'dl', key: 'Ctrl+J' }) + (ST.yesterday.length ? row('open', 'i-moon', t('Rested yesterday'), { v: 'y', after: '<span class="count">' + ST.yesterday.length + '</span>' }) : '') + sep +
          row(m.on ? 'match-end' : 'match-start', 'i-gamepad', m.on ? t('End match mode') : t('Match mode'), { key: 'Ctrl+Shift+M' }) + row('open', 'i-gauge', t('Memory by tab'), { v: 'mem', key: 'Shift+Esc' }) +
          row('set', 'i-shield', t('Quiet: no ads or trackers'), { v: 'quietOn:' + !ST.quiet.on, on: ST.quiet.on }) + sep +
          (web ? '<div class="mrow">' + icon('i-search', 17) + '<span class="grow">' + esc(t('Zoom')) + '</span><button class="hov qbtn sq bare" data-a="zoom" data-v="-0.5" aria-label="' + esc(t('Zoom out')) + '">' + icon('i-min', 15) + '</button><span class="zoomv">' + zoom + '%</span><button class="hov qbtn sq bare" data-a="zoom" data-v="0.5" aria-label="' + esc(t('Zoom in')) + '">' + icon('i-plus', 15) + '</button><button class="hov qbtn sq bare" data-a="tool" data-v="full" title="' + esc(t('Full screen')) + ' (F11)" aria-label="' + esc(t('Full screen')) + '">' + icon('i-full', 16) + '</button></div>' : '') +
          row('split', 'i-split', ST.split ? t('Back to one page') : t('Two pages side by side'), { key: 'Ctrl+Shift+E' }) +
          (web ? row('tool', 'i-lang', t('Translate page'), { v: 'translate' }) + row('tool', 'i-shot', t('Take a screenshot'), { v: 'shot', key: 'Ctrl+Shift+S' }) + row('tool', 'i-search', t('Find in page'), { v: 'find', key: 'Ctrl+F' }) + row('tool', 'i-print', t('Print…'), { v: 'print', key: 'Ctrl+P' }) : '') + sep +
          row('page', 'i-gear', t('Settings'), { v: 'settings', key: 'Ctrl+,' }) + '</div>'
      };
    },

    ctx(l) {
      const d = l.data;
      return {
        w: 264, at: { left: Math.max(8, Math.min(ST.win.w - 272, l.anchor.x)), top: Math.max(8, Math.min(ST.win.h - 60, l.anchor.y + 2)), w: 264, stem: 0 }, stem: false, cls: 'flat', label: t('Tab'), sig: 'ctx', fitUp: true,
        html: '<div class="pad">' + d.items.map((i) => (i.sep ? sep : row('tabact', i.icon, i.label, { v: d.tab + ':' + i.id, key: i.key }))).join('') + '</div>'
      };
    },

    star(l) {
      const d = l.data;
      const f = (d.folders || []);
      return {
        w: 300, anchor: l.anchor || ST.anchors.star, label: t('Favourite'), sig: 'star' + d.id, focus: d.plain ? null : '#favt',
        mount(box) { box.querySelector('#favt').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); act('fav-save', d.id); } }); const s = box.querySelector('#favp'); if (s) s.addEventListener('change', () => { $('favn').hidden = s.value !== 'new'; if (s.value === 'new') $('favn').querySelector('input').focus(); }); },
        html: '<div class="pad">' + head(icon('i-star-f', 17, 'color:var(--acc)'), d.fresh ? t('Added to favourites') : t('Favourite')) +
          '<label class="fld">' + esc(t('Name')) + '<input class="txt" id="favt" maxlength="300" value="' + esc(d.title) + '"></label>' +
          (d.plain ? '' : '<label class="fld">' + esc(t('Folder')) + '<select class="txt" id="favp"><option value="0">' + esc(t('Favourites bar')) + '</option>' + f.map((x) => '<option value="' + x.id + '"' + (x.id === d.folder ? ' selected' : '') + '>' + esc(x.t) + '</option>').join('') + '<option value="new">' + esc(t('New folder…')) + '</option></select></label>' +
          '<label class="fld" id="favn" hidden>' + esc(t('Folder name')) + '<input class="txt" maxlength="100"></label>') +
          '<div class="acts">' + btn('fav-save', d.id, t('Done'), 'pbtn') + btn('fav-remove', d.id, t('Remove')) + '</div></div>'
      };
    },

    folder(l) {
      const d = l.data;
      return {
        w: 290, anchor: l.anchor, lead: true, label: d.title, sig: 'f' + d.id,
        html: '<div class="pad">' + head(icon(d.id ? 'i-folder' : 'i-star', 17), d.title) + (d.items.length ? d.items.map((x) => '<button class="hov mrow" data-a="' + (x.folder ? 'fav-folder' : 'fav-open') + '" data-v="' + x.id + '" title="' + esc(x.u) + '">' + (x.folder ? icon('i-folder', 16) : fav({ favicon: x.f })) + '<span class="grow cut">' + esc(x.t) + '</span>' + (x.folder ? icon('i-chev', 15, 'color:var(--sub)') : '') + '</button>').join('') : note('i-info', t('This folder is empty.'))) + '</div>'
      };
    },

    acct() {
      const a = ST.account;
      const lobby = sep + row('acct', bug(17), t('Open Lobby'), { v: 'lobby', sub: t('Voice chat for your team') });
      if (!a) {
        return {
          w: 340, anchor: ST.anchors.acct, label: t('Google account'), sig: 'out',
          html: '<div class="pad">' + head(icon('i-user', 18), t('Google account')) + '<p class="lead">' + esc(t('Sign in once, and Gmail, YouTube and Drive open signed in. Your password goes only to Google; Solby never sees it.')) + '</p>' +
            '<div class="acts" style="padding-top:0">' + btn('acct', 'signin', t('Sign in to Google'), 'pbtn') + '</div>' + lobby + '</div>'
        };
      }
      const letter = (a.name || a.email || 'G').trim().charAt(0).toUpperCase();
      const face = a.photo ? '<img class="face" alt="" src="' + esc(a.photo) + '">' : '<span class="face letter">' + esc(letter) + '</span>';
      return {
        w: 320, anchor: ST.anchors.acct, label: t('Google account'), sig: JSON.stringify(a),
        html: '<div class="pad"><div class="who">' + face + '<span class="two"><span class="t1">' + esc(a.name || t('Google account')) + '</span><small class="cut">' + esc(a.email || t('Signed in')) + '</small></span></div>' + sep +
          row('acct', 'i-mail', 'Gmail', { v: 'gmail' }) + row('acct', 'i-play', 'YouTube', { v: 'youtube' }) + row('acct', 'i-folder', 'Google Drive', { v: 'drive' }) + row('acct', 'i-cal', t('Calendar'), { v: 'calendar' }) + sep +
          row('acct', 'i-user', t('Manage your Google account'), { v: 'manage' }) + row('acct', 'i-logout', t('Sign out of Google'), { v: 'signout' }) + lobby + '</div>'
      };
    },

    quiet() {
      const x = activeTab() || { host: '', ads: 0, trk: 0, supported: false };
      const q = ST.quiet;
      const title = !q.on ? t('Quiet is off') : x.supported ? t('Supporting this site') : t('Quiet');
      const lead = !q.on ? t('Ads and trackers load as usual.') : x.supported ? t('This site may show its ads. Trackers stay blocked.') : t('Ads and trackers are removed before they load, so pages open faster and stay calm.');
      const lists = q.ready ? (q.updatedAt ? t('Filter lists updated {when}', { when: ago(q.updatedAt) }) : t('Filter lists ready')) : t('Downloading filter lists…');
      return {
        w: 330, anchor: ST.anchors.quiet, label: title, sig: JSON.stringify([q.on, x.supported, x.id, q.ready]),
        update(box) { box.querySelector('[data-k=ads]').textContent = x.supported ? 0 : x.ads; box.querySelector('[data-k=trk]').textContent = x.trk; box.querySelector('[data-k=day]').textContent = q.ads + q.trk; },
        html: '<div class="pad">' + head(icon(!q.on ? 'i-shield' : x.supported ? 'i-heart' : 'i-shield-ok', 17), title) + '<p class="lead">' + esc(lead) + '</p>' +
          '<div class="srow"><span class="grow">' + esc(t('Ads removed')) + '</span><span class="num" data-k="ads">' + (x.supported ? 0 : x.ads) + '</span></div>' +
          '<div class="srow"><span class="grow">' + esc(t('Trackers blocked')) + '</span><span class="num" data-k="trk">' + x.trk + '</span></div>' +
          '<div class="srow"><span class="grow">' + esc(t('Today in Solby')) + '</span><span class="soft" data-k="day">' + (q.ads + q.trk) + '</span></div>' + sep +
          (q.on && x.host ? row('support', 'i-heart', t('Support this site'), { sub: t('Let {host} show its ads', { host: x.host }), on: x.supported }) : '') + row('set', 'i-shield', t('Quiet everywhere'), { v: 'quietOn:' + !q.on, on: q.on }) + note('i-info', lists) + '</div>'
      };
    },

    vol(l) {
      const x = tabOf(l.data.id) || activeTab();
      if (!x) return null;
      const fill = (n) => (n > 100 ? 'linear-gradient(90deg,var(--acc) 0%,var(--acc) ' + (10000 / n).toFixed(1) + '%,#FF9A5C 100%)' : 'var(--acc)');
      const words = (n) => (n > 100 ? t('Louder than the site allows; a limiter keeps it clean.') : n === 0 ? t('Muted.') : t('Past 100% Solby makes quiet sound louder.'));
      const paint = (box, n) => {
        box.querySelector('.fill').style.cssText = 'width:' + (n / 3).toFixed(2) + '%;background:' + fill(n);
        box.querySelector('.thumb').style.left = (n / 3).toFixed(2) + '%';
        box.querySelector('[data-k=val]').textContent = n + '%';
        box.querySelector('[data-k=note]').textContent = words(n);
        box.querySelector('input').setAttribute('aria-valuetext', n + '%');
      };
      return {
        w: 330, anchor: l.anchor, label: t('Volume'), sig: JSON.stringify([x.id, x.clear, x.keep, x.limited]), focus: 'input',
        mount(box) {
          const input = box.querySelector('input');
          input.value = x.vol;
          paint(box, x.vol);
          input.addEventListener('input', () => { const n = Math.round(+input.value / 5) * 5; paint(box, n); clearTimeout(volTimer); volTimer = setTimeout(() => solby.send('vol:set', { id: x.id, vol: n }), 40); });
        },
        update(box) { const input = box.querySelector('input'); if (document.activeElement !== input && +input.value !== x.vol) { input.value = x.vol; paint(box, x.vol); } },
        html: '<div class="pad"><div class="head">' + fav(x) + '<span class="grow cut">' + esc(x.host || x.title) + '</span><span class="aside" data-k="val" style="color:var(--ink);font-variant-numeric:tabular-nums"></span></div>' +
          '<div class="rng"><span class="track"></span><span class="fill"></span><span class="mark"></span><span class="thumb"></span><input type="range" min="0" max="300" step="5" aria-label="' + esc(t('Volume')) + '"></div>' +
          '<div class="scale" aria-hidden="true"><span style="left:0">0</span><span style="left:33.333%;transform:translateX(-50%)">100%</span><span style="right:0">300%</span></div>' +
          '<p class="note"><span data-k="note"></span></p>' + (x.limited ? note('i-info', t('This player does not let Solby go beyond 100%. Muting still works.'), 'warn') : '') + sep +
          row('clear', 'i-wave', t('Clearer voice'), { v: x.id, sub: t('Less bass, more speech on small speakers'), on: x.clear }) + (x.host && !x.private ? row('keep', 'i-tack', t('Remember for this site'), { v: x.id, on: x.keep }) : '') + '</div>'
      };
    },

    media() {
      const list = ST.tabs.filter((x) => x.media);
      return {
        w: 360, anchor: ST.anchors.media, label: t('Sound and video'), sig: JSON.stringify(list.map((x) => [x.id, x.title, x.media, x.vol === 0])),
        html: '<div class="pad">' + head(icon('i-wave', 17), t('Sound and video')) + (list.length ? list.map((x) => '<div class="mrow tall" style="gap:4px">' + fav(x) + '<button class="two" data-a="media" data-v="go:' + x.id + '" style="padding-left:8px"><span class="t1">' + esc(x.title) + '</span><small class="cut">' + esc(x.host) + '</small></button>' +
          '<button class="hov qbtn sq bare" data-a="media" data-v="play:' + x.id + '" aria-label="' + esc(x.media.on ? t('Pause') : t('Play')) + '" title="' + esc(x.media.on ? t('Pause') : t('Play')) + '">' + icon(x.media.on ? 'i-pause' : 'i-play', 16) + '</button>' +
          (x.media.video ? '<button class="hov qbtn sq bare" data-a="media" data-v="pip:' + x.id + '" aria-label="' + esc(t('Picture in picture')) + '" title="' + esc(t('Picture in picture')) + '"' + (x.media.pip ? ' aria-pressed="true" style="color:var(--acc)"' : '') + '>' + icon('i-pip', 16) + '</button>' : '') +
          '<button class="hov qbtn sq bare" data-a="media" data-v="mute:' + x.id + '" aria-label="' + esc(x.vol === 0 ? t('Unmute') : t('Mute')) + '" title="' + esc(x.vol === 0 ? t('Unmute') : t('Mute')) + '">' + icon(x.vol === 0 ? 'i-mute' : 'i-vol', 16) + '</button></div>').join('') : note('i-info', t('Nothing is playing.'))) + '</div>'
      };
    },

    mem(l) {
      const d = l.data.list;
      if (!d) { if (!l.asked) { l.asked = true; setTimeout(() => solby.send('mem', { act: 'list' }), 0); } return { w: 380, anchor: ST.anchors.menu, label: t('Memory by tab'), sig: 'wait', html: '<div class="pad">' + head(icon('i-gauge', 17), t('Memory by tab')) + note('i-info', t('Counting…')) + '</div>' }; }
      const can = d.tabs.filter((x) => x.can);
      return {
        w: 380, anchor: ST.anchors.menu, label: t('Memory by tab'), sig: JSON.stringify([d.tabs.map((x) => [x.id, x.mb, x.asleep, x.can]), d.total]), still: true,
        html: '<div class="pad">' + head(icon('i-gauge', 17), t('Memory by tab'), mb(d.total)) + '<div class="meter"><span style="width:' + Math.min(100, Math.max(1, Math.round(100 * d.total / d.computer))) + '%"></span></div>' +
          '<p class="lead">' + esc(t('Solby uses {n} of {all}. Free on this computer: {free}.', { n: mb(d.total), all: mb(d.computer), free: mb(d.free) })) + '</p>' +
          d.tabs.slice(0, 60).map((x) => '<div class="mrow" style="gap:8px">' + (x.internal ? icon('i-sun', 16) : fav(x)) + '<button class="grow cut" data-a="mem" data-v="go:' + x.id + '"' + (x.asleep ? ' style="color:var(--sub)"' : '') + '>' + esc(x.title) + '</button><span class="count">' + (x.asleep ? esc(t('asleep')) : mb(x.mb)) + '</span>' +
            (x.can ? '<button class="hov qbtn sq bare" data-a="mem" data-v="sleep:' + x.id + '" title="' + esc(t('Put to sleep')) + '" aria-label="' + esc(t('Put to sleep')) + ' ' + esc(x.title) + '">' + icon('i-moon', 15) + '</button>' : '<span style="width:32px"></span>') + '</div>').join('') +
          (can.length ? '<div class="acts">' + btn('mem', 'all:0', t('Put all other tabs to sleep'), 'pbtn') + '</div>' : '') + note('i-info', t('A sleeping tab keeps its place, its history and typed text. It loads again when you open it.')) + '</div>'
      };
    },

    popups() {
      const x = activeTab();
      return {
        w: 340, anchor: ST.anchors.pops, label: t('Stopped windows'), sig: 'p' + (x ? x.stopped : 0),
        html: '<div class="pad">' + head(icon('i-windows', 17), t('Stopped windows'), x ? x.stopped : 0) + '<p class="lead">' + esc(t('{host} tried to open windows without your click.', { host: x ? x.host : '' })) + '</p><div class="acts" style="padding-top:0">' + btn('popups', 'open', t('Open the last one')) + btn('popups', 'always', t('Always allow here'), 'hov qbtn bare') + '</div></div>'
      };
    },

    site() {
      const x = activeTab();
      if (!x) return null;
      const perms = ST.sitePerms || [];
      const safe = x.local ? ['i-folder', t('A file on this computer. Nothing is sent over the internet to show it.'), '']
        : x.odd ? ['i-alert', t('This address imitates a known site. You chose to open it: don’t type passwords here.'), 'warn']
          : x.badCert ? ['i-lock-open', t('Its certificate is not trusted. You allowed it until Solby closes.'), 'warn']
            : x.secure ? ['i-lock', t('The connection is encrypted: only you and the site see what you send.'), 'ok'] : ['i-lock-open', t('Not encrypted. Don’t type passwords or card numbers here.'), 'warn'];
      return {
        w: 340, anchor: ST.anchors.site, lead: true, label: t('About this site'), sig: JSON.stringify([x.id, x.url, x.secure, x.odd, x.film, perms]),
        html: '<div class="pad"><div class="head">' + (x.local ? icon('i-file', 17) : fav(x)) + '<span class="grow cut">' + esc(x.local ? x.title : x.host) + '</span></div>' + note(safe[0], safe[1], safe[2]) +
          (x.private ? note('i-mask', t('Private tab: nothing of this visit stays in Solby.')) : '') +
          (x.film ? note('i-film', t('Shown by the engine of Edge that is part of Windows: it can play protected video and music. It has its own sign-in, Microsoft SmartScreen checks its addresses, and Solby does not block ads or fill passwords here.')) : '') +
          (perms.length ? sep + label(t('Permissions')) + perms.map((p) => '<div class="srow" style="border:0;min-height:34px">' + icon((PERM[p.kind] || ['i-ext'])[0], 16) + '<span class="grow cut">' + esc(PERM[p.kind] ? t(PERM[p.kind][2]) : p.kind.startsWith('external:') ? t('Open {app} links', { app: p.kind.slice(9) }) : p.kind) + '</span><span class="soft">' + esc(p.value === 'allow' ? t('Allowed') : t('Blocked')) + '</span></div>').join('') : '') +
          (x.local ? '' : sep + (perms.length || x.odd ? row('site-reset', 'i-restore', t('Reset permissions')) : '') + row('site-clear', 'i-trash', t('Clear this site’s data'), { sub: t('Cookies and storage; you will be signed out') }) +
            (ST.film && x.secure && !x.odd && !x.internal ? (x.film ? row('film', 'i-globe', t('Open as an ordinary page'), { v: '0', sub: t('With Solby’s own engine, protected video will not play') }) : row('film', 'i-film', t('The video does not play?'), { v: '1', sub: t('Open this site with the engine of Edge') })) : '')) + '</div>'
      };
    },

    dl() {
      const list = ST.downloads;
      const status = (d) => {
        if (d.state === 'progressing') return bytes(d.got) + (d.total ? ' / ' + bytes(d.total) : '') + (d.speed ? ' · ' + bytes(d.speed) + '/' + t('s') + (d.total ? ' · ' + left(d) : '') : '');
        if (d.state === 'paused') return t('Paused') + ' · ' + bytes(d.got);
        if (d.state === 'asking') return t('Waiting for your answer');
        if (d.missing) return t('The file was moved or deleted');
        if (d.state === 'completed') return bytes(d.total || d.got) + (d.host ? ' · ' + d.host : '');
        if (d.state === 'cancelled') return t('Cancelled');
        return t('Stopped: the connection broke');
      };
      const left = (d) => { const s = Math.max(1, Math.round((d.total - d.got) / d.speed)); return s < 60 ? t('{n} s left', { n: s }) : s < 3600 ? t('{n} min left', { n: Math.round(s / 60) }) : t('{n} h left', { n: dec(s / 3600, 1) }); };
      const b = (a, id, ic, name) => '<button class="hov qbtn sq bare" data-a="dl" data-v="' + a + ':' + id + '" title="' + esc(name) + '" aria-label="' + esc(name) + '">' + icon(ic, 15) + '</button>';
      return {
        w: 400, anchor: ST.anchors.dl, label: t('Downloads'), sig: JSON.stringify(list.map((d) => [d.id, d.state, d.missing])),
        update(box) { list.forEach((d) => { const el = box.querySelector('[data-p="' + d.id + '"]'); if (el) el.style.width = (d.total ? Math.round(100 * d.got / d.total) : 0) + '%'; const s = box.querySelector('[data-s="' + d.id + '"]'); if (s) s.textContent = status(d); }); },
        html: '<div class="pad">' + head(icon('i-download', 17), t('Downloads')) + (list.length ? '' : note('i-info', t('Files you download will be listed here.'))) +
          list.map((d) => '<div class="mrow tall" style="gap:4px">' + icon(d.state === 'asking' ? 'i-alert' : 'i-file', 17, d.state === 'asking' ? 'color:var(--warn)' : '') +
            (d.state === 'completed' ? '<button class="two" data-a="dl" data-v="open:' + d.id + '" style="padding-left:8px">' : '<span class="two" style="padding-left:8px">') + '<span class="t1">' + esc(d.name) + '</span><small class="cut" data-s="' + d.id + '">' + esc(status(d)) + '</small>' +
            (/progressing|paused/.test(d.state) ? '<span class="prog"><span data-p="' + d.id + '" style="width:' + (d.total ? Math.round(100 * d.got / d.total) : 0) + '%"></span></span>' : '') + (d.state === 'completed' ? '</button>' : '</span>') +
            (d.state === 'completed' ? b('show', d.id, 'i-folder', t('Show in folder')) : d.state === 'progressing' ? b('pause', d.id, 'i-pause', t('Pause')) + b('cancel', d.id, 'i-x', t('Cancel')) : d.state === 'paused' ? b('resume', d.id, 'i-play', t('Resume')) + b('cancel', d.id, 'i-x', t('Cancel')) :
              d.state === 'asking' ? b('discard', d.id, 'i-trash', t('Delete')) + b('keep', d.id, 'i-check', t('Keep')) : b('retry', d.id, 'i-reload', t('Try again'))) + '</div>').join('') +
          '<div class="acts">' + btn('dl', 'folder:0', t('Open the folder')) + (list.length ? btn('dl', 'clear:0', t('Clear the list'), 'hov qbtn bare') : '') + '</div></div>'
      };
    },

    perm() {
      const p = ST.perm;
      if (!p) return null;
      const ext = p.kind.startsWith('external:') ? p.kind.slice(9) : '';
      const what = ext ? ['i-ext', ''] : PERM[p.kind] || ['i-info', 'use a device'];
      const text = ext ? t('{host} wants to open the app for “{app}” links', { host: p.host, app: ext }) : t('{host} wants to {what}', { host: p.host, what: t(what[1]) });
      return {
        w: 380, anchor: ST.anchors.site, lead: true, label: text, role: 'alertdialog', sig: 'p' + p.id,
        html: '<div class="pad" style="padding:13px 14px 12px"><div style="display:flex;gap:12px">' + icon(what[0], 18, 'margin-top:2px') + '<div class="grow"><div style="font-weight:600">' + esc(text) + '</div>' +
          '<label style="display:flex;align-items:center;gap:8px;margin-top:8px;font-size:13px;color:var(--sub)"><input id="remember" type="checkbox"' + (ext ? '' : ' checked') + '>' + esc(t('Remember for this site')) + '</label>' +
          '<div style="display:flex;gap:8px;margin-top:12px">' + btn('perm', '1', t('Allow'), 'pbtn') + btn('perm', '0', t('Block')) + '</div></div></div></div>'
      };
    },

    share(l) {
      const p = ST.perm;
      if (!p || !p.shots) return null;
      const pick = l.pick || (p.shots.find((s) => s.screen) || p.shots[0]).id;
      return {
        w: 560, anchor: ST.anchors.site, lead: true, label: t('Share your screen'), role: 'alertdialog', sig: 'sh' + p.id,
        mount(box) { box.addEventListener('click', (e) => { const s = e.target.closest('.shotb'); if (s) box.querySelectorAll('.shotb').forEach((x) => x.setAttribute('aria-pressed', String(x === s))); }); },
        html: '<div class="pad">' + head(icon('i-monitor', 17), t('What should {host} see?', { host: p.host })) + '<div class="shots">' + p.shots.map((s) => '<button class="hov shotb" data-shot="' + esc(s.id) + '" aria-pressed="' + (s.id === pick) + '"><img alt="" src="' + s.img + '"><span class="cut" style="display:block">' + esc(s.screen ? t('Whole screen') + (p.shots.filter((x) => x.screen).length > 1 ? ' ' + s.name.replace(/\D+/g, '') : '') : s.name) + '</span></button>').join('') + '</div>' +
          (ST.platform === 'win32' ? '<label style="display:flex;align-items:center;gap:8px;padding:2px 11px;font-size:13px;color:var(--sub)"><input id="sound" type="checkbox">' + esc(t('Share the computer’s sound too')) + '</label>' : '') +
          '<div class="acts">' + btn('perm', '1', t('Share'), 'pbtn') + btn('perm', '0', t('Don’t share')) + '</div></div>'
      };
    },

    cert() {
      const p = ST.perm;
      if (!p || !p.certs) return null;
      return {
        w: 420, anchor: ST.anchors.site, lead: true, label: t('Certificate'), role: 'alertdialog', sig: 'c' + p.id,
        html: '<div class="pad">' + head(icon('i-key', 17), t('{host} asks who you are', { host: p.host })) + '<p class="lead">' + esc(t('A certificate tells the site your real name, sometimes your personal code. Choose one only if you came here to identify yourself.')) + '</p>' +
          p.certs.map((c) => row('cert', 'i-user', c.name, { v: c.id, sub: c.by })).join('') + '<div class="acts">' + btn('perm', '0', t('Continue without'), 'pbtn') + '</div></div>'
      };
    },

    login() {
      const p = ST.perm;
      if (!p || !p.auth) return null;
      const a = p.auth;
      return {
        w: 360, anchor: ST.anchors.site, lead: true, label: t('Sign in'), role: 'dialog', sig: 'l' + p.id, takeFocus: true,
        mount(box) { box.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.tagName === 'INPUT') { e.preventDefault(); act('login', '1'); } }); setTimeout(() => $('lname').focus(), 60); },
        html: '<div class="pad">' + head(icon('i-key', 17), a.host) + '<p class="lead">' + esc(a.proxy ? t('The proxy of your network asks for a name and password.') : t('This device or site asks for a name and password.')) + (a.realm ? ' «' + esc(a.realm) + '»' : '') + '</p>' + (a.again ? note('i-alert', t('That name or password did not fit. Try again.'), 'warn') : '') + (a.open ? note('i-lock-open', t('Not encrypted. Others in this network can read the password.'), 'warn') : '') +
          '<label class="fld">' + esc(t('User name')) + '<input class="txt" id="lname" autocomplete="off" spellcheck="false"></label><label class="fld">' + esc(t('Password')) + '<input class="txt" id="lpass" type="password" autocomplete="off"></label>' +
          '<div class="acts">' + btn('login', '1', t('Sign in'), 'pbtn') + btn('perm', '0', t('Cancel')) + '</div></div>'
      };
    },

    // Under a sign-in field: saved names, or a new strong password. The field keeps the keyboard.
    pw(l) {
      const d = l.data;
      const r = d.at;
      const list = d.items.map((x) => row('pw', 'i-user', x.user || t('No name'), { v: 'pick:' + x.id, sub: x.host }).replace('@', '<wbr>@')).join(''); // a long name breaks at the sign that tells accounts apart
      const own = d.pass ? '<div class="mrow tall" style="gap:4px;padding-right:6px">' + icon('i-key', 17) + '<button class="hov two" data-a="pw" data-v="make" style="margin:-3px 0;padding:6px 8px;border-radius:10px"><span class="t1">' + esc(t('Use a strong password')) + '</span><small class="secret">' + esc(d.pass) + '</small></button><button class="hov ib sm" data-a="pw" data-v="again" title="' + esc(t('Another one')) + '" aria-label="' + esc(t('Another one')) + '">' + icon('i-reload', 15) + '</button></div>' : '';
      return {
        at: r ? { left: Math.round(Math.max(12, Math.min(ST.win.w - 12 - 280, r.x))), top: Math.round(r.y + r.h + 4), w: Math.round(Math.max(280, Math.min(420, r.w))) } : undefined, over: r ? r.y : 0, roof: d.top + 4,
        w: 320, anchor: r ? undefined : ST.anchors.key, stem: !r, cls: r ? 'flat' : '', still: true, label: t('Saved passwords'), role: 'menu', sig: JSON.stringify([d.items, d.pass, d.host, d.fake, r]),
        html: '<div class="pad">' + (d.host ? note('i-info', t('For {host}, inside this page', { host: d.host })) : '') + own + (own && list ? sep : '') + list +
          doubt(d) + sep + row('pw', 'i-key', t('All passwords'), { v: 'all' }) + '</div>'
      };
    },

    // After a sign-in that worked.
    pwsave(l) {
      const d = l.data;
      const same = (a, b) => a === b || (/@/.test(a) && a.toLowerCase() === b.toLowerCase()); // as the vault sees it
      const words = (box) => {
        const up = d.known.some((u) => same(u, $('pwuser').value.trim()));
        box.querySelector('.head .grow').textContent = up ? t('Update the password?') : t('Save the password?');
        box.querySelector('[data-v=save]').textContent = up ? t('Update') : t('Save');
      };
      return {
        w: 404, anchor: ST.anchors.key || ST.anchors.site, label: t('Save the password?'), role: 'dialog', sig: 's' + d.id,
        mount(box) {
          words(box);
          $('pwuser').addEventListener('input', () => { draft = { id: d.id, user: $('pwuser').value }; words(box); });
          box.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.id === 'pwuser') { e.preventDefault(); act('pw', 'save'); } });
        },
        html: '<div class="pad">' + head(icon('i-key', 17), ' ', d.host) +
          '<label class="fld">' + esc(t('User name')) + '<input class="txt" id="pwuser" autocomplete="off" spellcheck="false" value="' + esc(draft.id === d.id ? draft.user : d.user) + '" placeholder="' + esc(t('Name or e-mail')) + '"></label>' +
          '<div class="fld">' + esc(t('Password')) + '<div class="txt pwline"><span class="secret grow cut" id="pwpass">••••••••••</span><button class="hov ib sm" data-a="pw" data-v="peek" title="' + esc(t('Show the password')) + '" aria-label="' + esc(t('Show the password')) + '">' + icon('i-eye', 16) + '</button></div></div>' +
          (d.open ? note('i-lock-open', t('Not encrypted. Others in this network can read the password.'), 'warn') : '') +
          '<div class="acts">' + btn('pw', 'save', t('Save'), 'pbtn') + btn('pw', 'later', t('Not now')) + btn('pw', 'never', t('Never here'), 'hov qbtn bare') + '</div></div>'
      };
    },

    // The key in the address bar.
    keys(l) {
      const d = l.data;
      return {
        w: 348, anchor: ST.anchors.key, label: t('Saved passwords'), sig: JSON.stringify(d.items),
        html: '<div class="pad">' + head(icon('i-key', 17), t('Passwords'), d.host) + d.items.map((x) => '<div class="mrow" style="gap:4px;padding:0 3px 0 0">' + '<button class="hov mrow' + (x.host ? ' tall' : '') + '" style="flex:1;min-width:0" data-a="pw" data-v="pick:' + esc(x.id) + '" title="' + esc(t('Fill in on this page')) + '">' + icon('i-user', 17) + '<span class="two"><span class="t1">' + esc(x.user || t('No name')).replace('@', '<wbr>@') + '</span>' + (x.host ? '<small class="cut">' + esc(x.host) + '</small>' : '') + '</span></button>' +
          '<button class="hov ib sm" data-a="pw" data-v="pass:' + esc(x.id) + '" title="' + esc(t('Copy the password')) + '" aria-label="' + esc(t('Copy the password')) + ' ' + esc(x.user) + '">' + icon('i-copy', 15) + '</button></div>').join('') + doubt(d) + '<div class="acts">' + btn('pw', 'all', t('All passwords')) + '</div></div>'
      };
    },

    guard() {
      const x = activeTab();
      const v = x && x.blocked;
      if (!v) return null;
      const diff = v.marks;
      const mark = (parts) => esc(parts[0]) + '<mark>' + (esc(parts[1]) || '&nbsp;') + '</mark>' + esc(parts[2]);
      const o = { fake: v.shown || v.host, real: v.real, host: v.host, brand: v.brand };
      const title = v.reason === 'listed' ? (v.kind === 'malware' ? t('This site spreads viruses') : t('This site steals passwords')) : v.reason === 'domain' ? t('This isn’t {brand}’s address', o) : t('This looks like a fake');
      const why = v.reason === 'listed' ? t('{host} is on the list of dangerous sites. Solby checked it on your computer and stopped the page before it loaded.', o)
        : v.reason === 'lookalike' ? t('{fake} looks like {real}, but the letters differ. Copies like this are made to steal accounts and items.', o)
          : v.reason === 'domain' ? t('{host} uses the name {brand}, but {brand} lives at {real}.', o) : t('{host} borrows the name {brand}. The real {brand} lives at {real}.', o);
      return {
        w: 610, anchor: ST.anchors.site, lead: true, label: title, role: 'alertdialog', sig: v.host, takeFocus: true,
        html: '<div style="padding:22px 24px 20px"><h2 style="display:flex;align-items:center;gap:12px;margin:0;font-size:23px;line-height:1.2;font-weight:650;letter-spacing:-.022em">' + icon('i-alert', 24, 'color:var(--warn)') + esc(title) + '</h2>' +
          '<p style="margin:10px 0 0;font-size:14.5px;line-height:1.5;color:var(--sub);overflow-wrap:anywhere">' + esc(why) + '</p>' +
          (diff ? '<div style="display:grid;grid-template-columns:auto minmax(0,1fr);gap:8px 16px;align-items:baseline;margin-top:16px;padding:14px 0;border-top:1px solid var(--line);border-bottom:1px solid var(--line)">' +
            '<span style="font-size:12.5px;color:var(--sub)">' + esc(t('This link')) + '</span><span class="mono">' + mark(diff.fake) + esc(v.suffix) + '</span>' +
            '<span style="font-size:12.5px;color:var(--sub)">' + esc(t('Real site')) + '</span><span class="mono">' + mark(diff.real) + esc(v.realSuffix) + '</span></div>' : '') +
          '<div style="display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-top:18px">' + (v.real ? btn('guard', 'real', t('Go to {real}', o), 'pbtn') + btn('guard', 'close', t('Close tab')) : btn('guard', 'close', t('Close tab'), 'pbtn')) + '<span class="grow"></span><button class="hov qbtn bare" data-a="guard" data-v="anyway" style="color:var(--sub);font-weight:400">' + esc(t('Open anyway')) + '</button></div></div>'
      };
    },

    dlask(l) {
      const d = ST.downloads.find((x) => x.id === l.data.id);
      if (!d) return null;
      const r = d.risky || {};
      const title = r.listed ? t('This file comes from a dangerous site') : r.disguised ? t('This file hides that it is a program') : t('This file can run programs');
      const why = r.listed ? t('The address is on the list of sites that spread viruses.') : r.disguised ? t('The name looks like a document, but it is a .{ext} program.', { ext: r.ext }) : t('Keep it only if you know who made it and why you need it.');
      const strong = r.listed || r.disguised;
      return {
        w: 400, anchor: ST.anchors.dl, label: title, role: 'alertdialog', sig: 'd' + d.id,
        html: '<div class="pad" style="padding:14px 15px 13px"><div style="display:flex;gap:12px">' + icon('i-alert', 18, 'margin-top:1px;color:var(--warn)') + '<div class="grow"><div style="font-weight:600">' + esc(title) + '</div>' +
          '<p style="margin:4px 0 0;font-size:13px;line-height:1.45;color:var(--sub);overflow-wrap:anywhere"><span style="color:var(--ink)">' + esc(d.name) + '</span>' + (d.host ? ' · ' + esc(d.host) : '') + '<br>' + esc(why) + '</p>' +
          '<div style="display:flex;gap:8px;margin-top:12px">' + btn('dl', 'discard:' + d.id, t('Delete'), strong ? 'pbtn' : 'hov qbtn') + btn('dl', 'keep:' + d.id, t('Keep'), strong ? 'hov qbtn bare' : 'pbtn') + '</div></div></div></div>'
      };
    },

    quit() {
      const n = ST.downloads.filter((d) => d.state === 'progressing' || d.state === 'paused').length;
      return {
        w: 400, at: Object.assign(centerTop(400, 8), { stem: 0 }), stem: false, label: t('A download is still running'), role: 'alertdialog', sig: 'q', takeFocus: true,
        html: '<div class="pad" style="padding:16px 17px 15px"><div style="font-size:17px;font-weight:650;letter-spacing:-.015em">' + esc(L.n(n, 'download is still running')) + '</div><p style="margin:5px 0 14px;font-size:13px;color:var(--sub)">' + esc(t('If you close Solby now, it will have to start again.')) + '</p><div style="display:flex;gap:8px">' + btn('quit', '0', t('Keep downloading'), 'pbtn') + btn('quit', '1', t('Close anyway')) + '</div></div>'
      };
    },

    summary() {
      const s = ST.summary;
      if (!s) return null;
      const rows = [];
      if (s.slept) rows.push(['i-moon', L.n(s.slept, 'tab slept')]);
      if (s.freedMB > 20) rows.push(['i-chip', t('{n} freed for the game', { n: mb(s.freedMB) })]);
      if (s.ads + s.trk) rows.push(['i-shield-ok', L.n(s.ads + s.trk, 'ad or tracker blocked')]);
      if (s.dl) rows.push(['i-download', L.n(s.dl, 'download waited, running again')]);
      if (!rows.length) rows.push(['i-check', t('Everything is as you left it')]);
      return {
        w: 340, anchor: ST.anchors.sky, label: t('While you played'), sig: JSON.stringify(s),
        html: '<div class="pad">' + head(icon('i-gamepad', 17), t('While you played'), t('{n} min', { n: s.mins })) + rows.map((r) => '<div class="srow">' + icon(r[0], 16) + '<span class="grow">' + esc(r[1]) + '</span></div>').join('') + '<div class="acts">' + btn('summary-done', '', t('Done'), 'pbtn') + '</div></div>'
      };
    },

    matchbar() {
      const m = ST.match;
      return {
        autoWidth: true, at: centerTop(560, -4), label: t('Match mode'), role: 'status', stem: false, sig: JSON.stringify([m.slept, m.freed]),
        html: '<div style="display:flex;flex-wrap:wrap;align-items:center;gap:4px 14px;padding:6px 6px 6px 15px"><span style="display:flex;align-items:center;gap:8px;font-weight:600">' + icon('i-gamepad', 16) + esc(t('Match mode')) + '</span>' +
          '<span style="font-size:13px;color:var(--sub)">' + esc(L.n(m.slept, 'tab asleep') + (m.freed > 20 ? ', ' + t('{n} freed', { n: mb(m.freed) }) : '')) + '</span><button class="hov qbtn sm" data-a="match-end">' + esc(t('End')) + '</button></div>'
      };
    },

    toast() {
      const x = ST.toast;
      if (!x) return null;
      return {
        autoWidth: true, label: x.text, role: 'status', stem: false, cls: 'flat', sig: String(x.id), at: ST.fullscreen ? { left: 0, top: 18, w: 520 } : centerTop(520, 6),
        html: '<div style="display:flex;align-items:center;gap:10px;padding:' + (x.act ? '5px 5px 5px 15px' : '10px 16px') + '">' + icon(x.icon, 16) + '<span style="max-width:460px;overflow-wrap:anywhere">' + esc(x.text) + '</span>' + (x.act ? '<button class="hov qbtn sm" data-a="toast" style="margin-left:4px">' + esc(x.act.label) + '</button>' : '') + '</div>'
      };
    },

    find(l) {
      const f = ST.find || { text: '', at: 0, of: 0 };
      const menu = ST.anchors.menu || { x: ST.win.w - 60, y: 52, w: 36, h: 36 };
      const w = Math.min(380, ST.win.w - 24);
      return {
        w, at: { left: Math.round(Math.max(12, menu.x + menu.w - w)), top: Math.round(menu.y + menu.h + 8), w, stem: Math.round(w - menu.w / 2 - 6) }, label: t('Find in page'), sig: 'find', takeFocus: !l.seen, // back after another card: the person is typing in the page by now
        update(box) { const c = box.querySelector('.count'); c.textContent = f.text ? (f.of ? f.at + ' / ' + f.of : t('No matches')) : ''; },
        mount(box) {
          const input = box.querySelector('input');
          input.value = f.text;
          input.addEventListener('input', () => solby.send('find', { text: input.value }));
          input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); solby.send('find', { text: input.value, next: true, dir: e.shiftKey ? -1 : 1 }); } });
          if (!l.seen) setTimeout(() => { input.focus(); input.select(); if (input.value) solby.send('find', { text: input.value }); }, 0);
        },
        html: '<div class="findbox">' + icon('i-search', 15, 'color:var(--sub)') + '<input aria-label="' + esc(t('Find in page')) + '" placeholder="' + esc(t('Find in page')) + '" spellcheck="false"><span class="count" role="status"></span>' +
          [['find-prev', 'Previous match', 'i-back', 'rotate(90deg)'], ['find-next', 'Next match', 'i-back', 'rotate(-90deg)'], ['close', 'Close', 'i-x', '']].map((b) => '<button class="hov qbtn sq bare" data-a="' + b[0] + '" aria-label="' + esc(t(b[1])) + '" title="' + esc(t(b[1])) + '">' + icon(b[2], 14, b[3] ? 'transform:' + b[3] : '') + '</button>').join('') + '</div>'
      };
    }
  };

  function centerTop(w, dy) {
    const bar = ST.anchors.bar;
    const W = ST.win.w;
    const cx = bar ? bar.x + bar.w / 2 : W / 2;
    const ww = Math.min(w, W - 24);
    return { left: Math.round(Math.max(12, cx - ww / 2)), top: Math.round((bar ? bar.y + bar.h : 96) + dy), w: ww };
  }

  // A card that does not fit under its button moves up; from the side column it opens to the right of it.
  function fitIn(box, p, spec, modal) {
    const scroll = box.querySelector('.scroll');
    scroll.style.maxHeight = ST.win.h - 24 + 'px';
    const h = box.offsetHeight;
    if (p.top + h <= ST.win.h - 12) return;
    if (spec.over && spec.over - h - 4 > spec.roof) { p.top = spec.over - h - 4; root.dataset.top = p.top; return; } // above the field, never on it
    const room = ST.win.h - p.top - 12;
    const a = spec.anchor;
    const side = ST.look.tabs === 'side' && a && a.x + a.w < 300 && a.y > 120;
    if (!spec.fitUp && !side && room > Math.min(h, 300)) { scroll.style.maxHeight = room + 'px'; return; } // enough to scroll in
    p.top = Math.max(12, ST.win.h - 12 - h);
    if (side) p.left = Math.round(a.x + a.w + 10);
    root.dataset.top = p.top;
    root.dataset.left = p.left;
    if (modal) { box.style.top = p.top + 'px'; box.style.left = p.left + 'px'; }
    const stem = box.querySelector('.kstem');
    if (stem) stem.remove();
  }

  // ---------- draw ----------
  function render() {
    if (!ST || !ST.tabs) return;
    const x = activeTab();
    SolbyTheme.apply(x && x.private ? 'night' : ST.sky.phase, ST.look);
    const l = ST.layer;
    const spec = l && LAYERS[l.kind] ? LAYERS[l.kind](l) : null;
    if (!spec) { root.innerHTML = ''; shownSig = ''; shownKey = ''; sentRect = ''; sentBox = ''; return; }
    const modal = l.mode === 'modal';
    document.body.classList.toggle('modal', modal);
    const stem = spec.stem !== false;
    const sig = [ST.layerKey, ST.lang, ST.win.w, ST.win.h, JSON.stringify(spec.anchor || spec.at || 0), spec.sig || ''].join('|');
    if (sig !== shownSig) {
      const same = shownKey === ST.layerKey; // the same card changed: no entrance again, the focus and the scroll stay
      const old = same && $('box');
      const keep = old && old.contains(document.activeElement) && document.activeElement.dataset ? { a: document.activeElement.dataset.a, v: String(document.activeElement.dataset.v || '').replace(/:(true|false)$/, ':') } : null;
      const el = document.activeElement; // the window changed its size in the middle of a word
      const line = old && !modal && old.contains(el) && el.matches('#pwuser, .findbox input') ? { v: el.value, a: el.selectionStart, b: el.selectionEnd } : null;
      const scroll = old ? old.querySelector('.scroll').scrollTop : 0;
      shownSig = sig;
      shownKey = ST.layerKey;
      const p = spec.at ? Object.assign({ stem: 20 }, spec.at) : place(spec.w, spec.anchor, spec.lead);
      const top = stem ? 8 : 5;
      const max = Math.max(120, ST.win.h - p.top - 12);
      const width = spec.autoWidth ? 'width:max-content;max-width:' + (ST.win.w - 24) + 'px' : 'width:' + p.w + 'px';
      const style = (modal ? 'left:' + p.left + 'px;top:' + p.top + 'px;' : 'left:' + M + 'px;top:' + top + 'px;') + width + ';--ox:' + (stem ? p.stem + 6 + 'px' : '50%');
      root.innerHTML = (modal ? '<div id="backdrop"></div>' : '') + '<div class="kpop ' + (spec.cls || '') + (same || spec.still ? ' still' : '') + '" id="box" role="' + (spec.role || 'dialog') + '" aria-label="' + esc(spec.label || '') + '" tabindex="-1" style="' + style + '">' +
        (stem ? '<span class="kstem" style="left:' + p.stem + 'px"></span>' : '') + '<div class="scroll" style="max-height:' + max + 'px">' + spec.html + '</div></div>';
      root.dataset.left = p.left;
      root.dataset.top = p.top;
      root.dataset.pad = top;
      sentRect = '';
      const box = $('box');
      if (spec.role !== 'listbox') fitIn(box, p, spec, modal);
      if (scroll) box.querySelector('.scroll').scrollTop = scroll;
      if (spec.mount) spec.mount(box);
      if (line) { const i = box.querySelector('#pwuser, .findbox input'); i.value = line.v; i.focus({ preventScroll: true }); i.setSelectionRange(line.a, line.b); }
      if (spec.update) spec.update(box);
      // The card takes focus (Tab walks into it), so no ring flashes on the first button after a mouse click.
      if (modal) {
        let f = spec.focus ? box.querySelector(spec.focus) : null;
        if (keep && keep.a) f = [...box.querySelectorAll('[data-a="' + keep.a + '"]')].find((el) => String(el.dataset.v || '').replace(/:(true|false)$/, ':') === keep.v) || f;
        (f || box).focus({ preventScroll: true });
        if (f && f.select && !keep) f.select();
      }
    } else if (spec.update) spec.update($('box'));
    if (!modal) {
      const box = $('box');
      const r = { width: box.offsetWidth, height: box.offsetHeight };
      const p = +root.dataset.pad;
      if (spec.autoWidth) { const c = spec.at.left + spec.at.w / 2; root.dataset.left = Math.round(ST.fullscreen ? (ST.win.w - r.width) / 2 : Math.max(12, c - r.width / 2)); }
      const o = { key: ST.layerKey, x: +root.dataset.left - M, y: +root.dataset.top - p, w: r.width + 2 * M, h: r.height + p + M, focus: !!spec.takeFocus };
      const s = JSON.stringify(o);
      if (s !== sentRect) { sentRect = s; solby.send('overlay:size', o); }
    }
    tellBox();
  }

  // Where the card itself is: a film lies in a window above this one and has to leave the place free (main/film.js).
  // Asked again whenever the card grows or shrinks: pictures arrive, a list gets longer.
  let watched = null;
  const watch = new ResizeObserver(() => tellBox());
  function tellBox() {
    const box = $('box');
    if (box !== watched) { watch.disconnect(); watched = box; if (box) watch.observe(box); }
    if (!box || !ST.film || !ST.layer) return;
    const modal = ST.layer.mode === 'modal';
    const st = box.querySelector('.kstem');
    const o = { key: ST.layerKey, x: modal ? box.offsetLeft : +root.dataset.left, y: modal ? box.offsetTop : +root.dataset.top, w: box.offsetWidth, h: box.offsetHeight, r: Math.min(26, parseFloat(getComputedStyle(box).borderTopLeftRadius) || 0, box.offsetHeight / 2), stem: st ? st.offsetLeft + st.offsetWidth / 2 : 0 };
    const s = JSON.stringify(o);
    if (s !== sentBox) { sentBox = s; solby.send('overlay:box', o); }
  }

  // ---------- actions ----------
  const eye = (open) => { const b = root.querySelector('[data-v=peek]'); const s = open ? t('Hide the password') : t('Show the password'); b.innerHTML = icon(open ? 'i-eyeoff' : 'i-eye', 16); b.title = s; b.setAttribute('aria-label', s); };
  const typed = (s) => (s === 'true' ? true : s === 'false' ? false : s);
  function act(a, v, keys) {
    const send = solby.send;
    const [first, second] = String(v == null ? '' : v).split(/:(.*)/s);
    const box = $('box');
    switch (a) {
      case 'close': return send('pop:close');
      case 'new': send('pop:close'); return send('tab:new');
      case 'private': return send('private');
      case 'page': return send('page', { page: first, section: second });
      case 'open': return send('pop', { kind: v, anchor: v === 'mem' ? ST.anchors.menu : ST.anchors[v] });
      case 'set': return send('set', { key: first, value: typed(second) });
      case 'split': send('pop:close'); return send('split');
      case 'tool': return send('tool', v);
      case 'tabact': return send('tab:act', { tab: +first, id: second });
      case 'acct': return send('acct', { action: v });
      case 'restore': return send('yesterday', v);
      case 'support': return send('quiet:support');
      case 'match-start': return send('match', true);
      case 'match-end': return send('match', false);
      case 'zoom': return send('zoom', +v);
      case 'media': return send('media', { act: first, id: +second });
      case 'mem': return send('mem', { act: first, id: +second });
      case 'popups': return send('popups', { act: v, i: Math.max(0, (activeTab() || { stopped: 1 }).stopped - 1) });
      case 'site-reset': send('site:reset'); return send('pop:close');
      case 'site-clear': return send('site:clear');
      case 'film': return send('film', v === '1');
      case 'clear': { const x = tabOf(+v); return x && send('vol:set', { id: x.id, clear: !x.clear }); }
      case 'keep': { const x = tabOf(+v); return x && send('vol:set', { id: x.id, keep: !x.keep }); }
      case 'perm': {
        const p = ST.perm;
        if (!p) return undefined;
        const shot = box.querySelector('.shotb[aria-pressed=true]');
        return send('perm', { id: p.id, allow: v === '1', remember: !!($('remember') && $('remember').checked), shot: shot ? shot.dataset.shot : '', sound: !!($('sound') && $('sound').checked) });
      }
      case 'login': return ST.perm && send('perm', { id: ST.perm.id, allow: true, name: $('lname').value, pass: $('lpass').value });
      case 'pw': {
        const id = ST.layer.data && ST.layer.data.id;
        if (first === 'peek') { const el = $('pwpass'); if (el.dataset.open) { delete el.dataset.open; el.textContent = '••••••••••'; eye(false); return undefined; } }
        if (first === 'pass') return send('pw', { act: 'copy', id: second, what: first });
        return send('pw', { act: first, keys: !!keys, id: second || id, user: $('pwuser') ? $('pwuser').value : '' });
      }
      case 'cert': return ST.perm && send('perm', { id: ST.perm.id, allow: true, cert: v });
      case 'guard': return send('guard', v);
      case 'dl': return send('dl', { action: first, id: +second });
      case 'fav-save': {
        const p = $('favp');
        const name = $('favn') && !$('favn').hidden ? $('favn').querySelector('input').value.trim() : '';
        return send('fav', { act: 'edit', id: +v, title: $('favt').value, folder: p ? (p.value === 'new' ? 0 : +p.value) : undefined, make: name });
      }
      case 'fav-remove': return send('fav', { act: 'remove', id: +v });
      case 'fav-open': return send('fav', { act: 'open', id: +v });
      case 'fav-folder': return send('fav', { act: 'folder', id: +v, anchor: ST.layer.anchor });
      case 'summary-done': return send('summary:close');
      case 'toast': return send('toast');
      case 'quit': return send('quit', v === '1');
      case 'find-next': case 'find-prev': return send('find', { text: box.querySelector('input').value, next: true, dir: a === 'find-prev' ? -1 : 1 });
      default: return undefined;
    }
  }

  root.addEventListener('click', (e) => {
    if (e.target.id === 'backdrop') { solby.send('pop:close'); return; }
    const b = e.target.closest('[data-a]');
    if (b && b.dataset.a === 'fav-open' && (e.ctrlKey || e.metaKey)) { solby.send('fav', { act: 'open', id: +b.dataset.v, how: 'tab' }); return; }
    if (b && !b.disabled) act(b.dataset.a, b.dataset.v, e.detail === 0); // detail 0: pressed with Enter or the space bar
  });
  root.addEventListener('auxclick', (e) => { const b = e.target.closest('[data-a=fav-open]'); if (b && e.button === 1) solby.send('fav', { act: 'open', id: +b.dataset.v, how: 'tab' }); });
  root.addEventListener('contextmenu', (e) => { if (e.target.id === 'backdrop') { e.preventDefault(); solby.send('pop:close'); } });
  // Picked on the press: a slow click would come after the address bar has lost the focus and closed the list.
  root.addEventListener('mousedown', (e) => { const s = e.target.closest('.sugg'); if (s) e.preventDefault(); if (s && e.button < 2) solby.send('omni:pick', { i: +s.dataset.i, how: e.button === 1 || e.ctrlKey ? 'tab' : '' }); });
  // Arrows walk through a card's rows, like in any menu.
  root.addEventListener('keydown', (e) => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key) || e.target.closest('input:not([type=checkbox]),select')) return;
    const list = [...root.querySelectorAll('button[data-a]:not(:disabled)')].filter((el) => el.offsetParent);
    if (!list.length) return;
    e.preventDefault();
    const i = list.indexOf(document.activeElement);
    const to = e.key === 'Home' ? 0 : e.key === 'End' ? list.length - 1 : e.key === 'ArrowDown' ? (i + 1) % list.length : (i <= 0 ? list.length : i) - 1;
    list[to].focus();
  });
  document.addEventListener('error', (e) => {
    const el = e.target;
    if (el && el.tagName === 'IMG' && el.classList.contains('fav16')) { const s = document.createElement('span'); s.innerHTML = icon('i-globe', 16); el.replaceWith(s.firstChild); }
  }, true);

  solby.on('focus-card', () => { const b = $('box'); if (b) (ST.layer && ST.layer.kind === 'pw' ? b.querySelector('button[data-a]') : b).focus(); });
  solby.on('pw-peek', (d) => { const el = $('pwpass'); if (el && ST.layer && ST.layer.data && ST.layer.data.id === d.id) { el.dataset.open = '1'; el.textContent = d.pass; eye(true); } });
  solby.on('state', (p) => {
    const lang = ST && ST.lang;
    if (!ST && !p.full) return;
    ST = Object.assign(ST || {}, p);
    if (ST.lang !== lang) { L = SolbyI18n.make(ST.lang); t = L.t; document.documentElement.lang = ST.lang; }
    render();
  });
})();
