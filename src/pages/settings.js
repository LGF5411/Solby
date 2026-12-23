'use strict';
// Settings: every choice in plain words, applied at once. Rows are described as data, so a new setting is one line.
(function () {
  const { $, esc, icon, t, n, ask, send } = Kit;
  let S = null; // what the main process says
  let cur = '';

  // ---------- rows ----------
  const text = (name, sub) => '<span class="txtcol">' + esc(t(name)) + (sub ? '<small>' + esc(sub) + '</small>' : '') + '</span>';
  const get = (key) => key.split('.').reduce((o, k) => (o == null ? o : o[k]), S.data);
  const sw = (key, name, sub) => '<button class="set" role="switch" aria-checked="' + !!get(key) + '" data-set="' + key + '" data-v="' + !get(key) + '">' + text(name, sub && t(sub)) + '<span class="sw"></span></button>';
  const seg = (key, name, opts, sub) => '<div class="set wrap">' + text(name, sub && t(sub)) + '<span class="seg" role="group" aria-label="' + esc(t(name)) + '">' + opts.map(([v, label]) => '<button data-set="' + key + '" data-v="' + v + '" aria-pressed="' + (get(key) === v) + '">' + esc(t(label)) + '</button>').join('') + '</span></div>';
  const sel = (key, name, opts, sub) => '<label class="set">' + text(name, sub) + '<select data-key="' + key + '">' + opts.map(([v, label]) => '<option value="' + esc(v) + '"' + (get(key) === v ? ' selected' : '') + '>' + esc(label) + '</option>').join('') + '</select></label>';
  const go = (act, name, sub, label) => '<div class="set">' + text(name, sub) + '<button class="btn" data-act="' + act + '">' + esc(t(label)) + '</button></div>';
  const card = (...rows) => '<div class="card">' + rows.filter(Boolean).join('') + '</div>';
  const h3 = (s) => '<h3>' + esc(t(s)) + '</h3>';
  const foot = (s) => '<p class="foot">' + esc(s) + '</p>';
  const title = (name, intro) => '<h2>' + esc(t(name)) + '</h2>' + (intro ? '<p class="intro">' + esc(t(intro)) + '</p>' : '');
  const listOf = (key, name, empty) => '<div class="set"><span class="txtcol">' + esc(t(name)) + (get(key).length ? '' : '<small>' + esc(t(empty)) + '</small>') + '</span></div>' + (get(key).length ? '<div class="chips">' + get(key).map((x) => '<span class="chipx">' + esc(x) + '<button data-drop="' + key + '" data-v="' + esc(x) + '" aria-label="' + esc(t('Remove')) + ' ' + esc(x) + '">' + icon('i-x', 12) + '</button></span>').join('') + '</div>' : '');
  const when = (ms) => (ms ? new Date(ms).toLocaleString(Kit.lang === 'en' ? 'en-GB' : Kit.lang, { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }) : t('not yet'));
  const sleepName = (m) => (m ? (m < 60 ? t('after {n} min', { n: m }) : t('after {n} h', { n: m / 60 })) : t('never'));

  const SPACE = { home: ['f-solby', 'Home', 'Everyday things'], work: ['i-work', 'Work', 'Mail, documents, calls'], cinema: ['i-film', 'Cinema', 'Films, series, streams'], play: ['i-gamepad', 'Play', 'Stores, guides, clips'] };
  const SKY = [['auto', 'As everywhere'], ['dawn', 'Dawn'], ['day', 'Day'], ['dusk', 'Dusk'], ['night', 'Night']];

  // ---------- sections ----------
  const PAGES = {
    look: () => title('Look') +
      card('<div class="previews" role="radiogroup" aria-label="' + esc(t('Tabs')) + '">' +
        '<button class="preview" role="radio" aria-checked="' + (S.data.tabs === 'top') + '" data-set="tabs" data-v="top"><span class="mini top"><i class="tb"></i><i></i><i></i><i></i><i class="bar"></i><i class="pg"></i></span>' + esc(t('Tabs at the top')) + '</button>' +
        '<button class="preview" role="radio" aria-checked="' + (S.data.tabs === 'side') + '" data-set="tabs" data-v="side"><span class="mini sidev"><i class="col"><i class="tb"></i><i></i><i></i><i></i></i><i></i><i class="pg"></i></span>' + esc(t('Tabs at the side')) + '</button></div>') +
      h3('Sky') + card(seg('skyPick', 'Sky colour', [['auto', 'By the sun'], ['dawn', 'Dawn'], ['day', 'Day'], ['dusk', 'Dusk'], ['night', 'Night']]),
        sel('place', 'City', [['auto', t('By this computer’s time zone ({city})', { city: S.placeNow })]].concat(S.places.map((p) => [p.key, p.name])), t('Sunrise and sunset are counted for it, without the internet.')),
        seg('darkPages', 'Dark version of sites', [['sky', 'With the night sky'], ['light', 'Never'], ['dark', 'Always']], 'For sites that have one.')) +
      h3('Details') + card('<div class="set wrap">' + text('Accent colour') + '<span class="swatches" role="radiogroup" aria-label="' + esc(t('Accent colour')) + '">' + ['sky'].concat(S.accents).map((a) => '<button class="swatch' + (a === 'sky' ? ' sky' : '') + '" role="radio" aria-checked="' + (S.data.accent === a) + '" data-set="accent" data-v="' + a + '" title="' + esc(t(a === 'sky' ? 'From the sky' : a)) + '" aria-label="' + esc(t(a === 'sky' ? 'From the sky' : a)) + '"' + (a === 'sky' ? '' : ' style="background:' + SolbyTheme.A[a][S.phase === 'night' ? 1 : 0] + '"') + '></button>').join('') + '</span></div>',
        seg('density', 'Size of the frame', [['cozy', 'Roomy'], ['compact', 'Compact']], 'Compact leaves more height to the page.'),
        seg('favbar', 'Favourites bar', [['home', 'On the new tab'], ['always', 'Always'], ['never', 'Never']]),
        seg('motion', 'Movement', [['full', 'On'], ['calm', 'Off']])) +
      h3('Buttons in the frame') + card(sw('showSpaces', 'Spaces'), sw('showSky', 'Sky'), sw('showAccount', 'Google account'), sw('showYesterday', 'Yesterday', 'Appears only when something is resting there.')) +
      h3('Language') + card(sel('lang', 'Language of Solby', [['auto', t('As in Windows')], ['ru', 'Русский'], ['en', 'English'], ['uk', 'Українська'], ['et', 'Eesti']])),

    newtab: () => title('New tab') + card(seg('clock', 'Clock', [['big', 'Large'], ['small', 'Small'], ['off', 'None']]), seg('scene', 'Background', [['sky', 'Sky'], ['plain', 'Plain'], ['image', 'Picture']]),
      S.data.scene === 'image' ? go('pickImage', 'Your picture', S.image || t('Not chosen yet'), 'Choose…') : '',
      sw('showDetails', 'City, sunrise and sunset'), sw('showSites', 'Sites you use', 'Up to ten, by how often you open them. In each space its own.'), sw('showFavs', 'Favourites', 'Links that lie on the favourites bar come first.')) +
      (S.data.hiddenSites.length ? card(go('sitesBack', 'Sites you removed', n(S.data.hiddenSites.length, 'site'), 'Bring back')) : ''),

    spaces: () => title('Spaces', 'Four places for four occupations. Each has its own tabs and its own manners, so work does not get mixed with films. Switch with Alt+1…4.') +
      ['home', 'work', 'cinema', 'play'].map((id) => { const [ic, name, sub] = SPACE[id]; return '<h3 style="display:flex;align-items:center;gap:9px">' + (ic === 'f-solby' ? '<svg width="18" height="18" aria-hidden="true"><use href="#f-solby"></use></svg>' : icon(ic, 18)) + esc(t(name)) + '<span style="font-weight:400;color:var(--pgsub)">' + esc(t(sub)) + '</span></h3>' +
        card(sel('spaces.' + id + '.sky', 'Sky', SKY.map(([v, l]) => [v, t(l)])), sw('spaces.' + id + '.hush', 'Hold back site notifications', id === 'home' ? '' : 'Lobby still gets through.'), sw('spaces.' + id + '.pip', 'Take the video along', 'When you leave a tab with a playing video, it stays in a small window on top.'),
          S.data.sleepOn ? sel('spaces.' + id + '.sleep', 'Tabs fall asleep', S.sleeps.map((m) => [m, sleepName(m)])) : ''); }).join(''),

    tabs: () => title('Tabs and memory') + card(seg('startup', 'When Solby starts', [['restore', 'Open the same tabs'], ['newtab', 'Start with a new tab']], 'With a new tab, the old ones wait in Yesterday.')) +
      h3('Sleep') + card(sw('sleepOn', 'Unused tabs fall asleep', 'They give their memory back and load again, at the same place, when you open them. Playing, recording and half-filled forms never sleep.'),
        seg('memLimit', 'Memory limit for Solby', [[0, 'None'], [1024, '1'], [2048, '2'], [4096, '4'], [8192, '8']].map(([v, l]) => [v, v ? l + ' ' + t('GB') : l]), 'Over the limit, the tabs you have not used the longest fall asleep first.'), listOf('neverSleep', 'Never put to sleep', 'Add a site below.'),
        '<form class="set" data-form="neverSleep"><input class="txt" style="flex:1" placeholder="example.com" aria-label="' + esc(t('Never put to sleep')) + '"><button class="btn">' + esc(t('Add')) + '</button></form>') +
      h3('Yesterday') + card(sw('rest', 'Clear away old tabs at night', 'Tabs left unopened for 2 h 30 min lose their colour and move to Yesterday at 04:00. One click brings them back.')),

    play: () => title('Games', 'Match mode gives the computer to the game: tabs sleep, downloads wait, Lobby stays on.') +
      card(sw('matchAuto', 'Start with a full-screen game', S.watch ? '' : 'Works on Windows.'), sw('matchDeep', 'Unload tabs completely', 'Frees the most memory. Off: only tabs you have not opened for a while are unloaded, the rest just freeze.')) + foot(t('By hand: Ctrl+Shift+M.')),

    search: () => title('Search and start') + card(sel('search', 'Search with', S.engines.map((e) => [e.key, e.name])), sw('hints', 'Finish my words', 'What you type goes to the search engine while you type. Never in private tabs.')) +
      (S.film ? h3('Protected films and music') + card(sw('film', 'Play Netflix, Spotify and the like', 'They open in the same tab, but with the engine of Edge that Windows keeps up to date: only it has the key to protected video. There you sign in separately, Microsoft SmartScreen checks the addresses, and Solby does not block ads or fill passwords.'),
        S.data.filmOn.length ? listOf('filmOn', 'Sites you added', '') : '', S.data.filmOff.length ? listOf('filmOff', 'Open as ordinary pages', '') : '') + foot(t('Any other site: click the lock by its address.')) : '') +
      (S.platform === 'win32' ? h3('Default browser') + card(go('defaultBrowser', 'Open links from other apps in Solby', t('Windows will show its own page: choose Solby there.'), 'Open')) : ''),

    privacy: () => title('Safety and data', 'Solby stops you only when something is really dangerous. Everything can be opened anyway: the last word is yours.') +
      card(seg('guard', 'How careful', [['calm', 'Relaxed'], ['balanced', 'Balanced'], ['strict', 'Strict']], { calm: 'Stops known dangerous sites and exact fakes. Asks only about disguised programs and scripts.', balanced: 'Stops dangerous sites and fakes of known names. Asks about programs from chats and unfamiliar sites.', strict: 'Asks about every program you download.' }[S.data.guard]),
        sw('danger', 'List of dangerous sites'), sw('httpsFirst', 'Encrypted connection first', 'If a site has none, it opens anyway, marked “Not secure”.'), sw('quietOn', 'Quiet: no ads or trackers')) +
      foot(!S.lists.danger ? t('Will be downloaded in a moment.') : t('{n} dangerous addresses, updated {when}. They are compared on this computer: the sites you visit are not sent anywhere. Sources: CERT Polska, URLhaus, discord-phishing-links.', { n: S.lists.dangerSize.toLocaleString(Kit.lang), when: when(S.lists.danger) })) +
      h3('Clear data') + card('<div class="set wrap">' + text('What to clear') + '</div>' + [['history', n(S.counts.history, 'page in history'), true], ['cookies', t('Cookies and site data (signs you out)'), false], ['cache', t('Saved copies of pages'), true], ['downloads', t('List of downloads (files stay)'), false], ['perms', t('Site permissions'), false]].map(([k, l, on]) => '<label class="set" style="min-height:42px"><input type="checkbox" data-clear="' + k + '"' + (on ? ' checked' : '') + '><span class="txtcol">' + esc(l) + '</span></label>').join('') +
        '<div class="set wrap"><label class="txtcol" style="display:flex;align-items:center;gap:10px"><span>' + esc(t('History for')) + '</span><select id="range">' + [['hour', 'the last hour'], ['day', 'the last day'], ['week', 'the last week'], ['all', 'all time']].map(([v, l]) => '<option value="' + v + '"' + (v === 'all' ? ' selected' : '') + '>' + esc(t(l)) + '</option>').join('') + '</select></label><button class="pbtn" data-act="clear">' + esc(t('Clear')) + '</button></div>') +
      h3('What sites may do') + card(S.perms.length ? S.perms.map((p) => '<div class="set">' + '<span class="txtcol">' + esc(p.host) + '<small>' + esc(kind(p.kind)) + ': ' + esc(t(p.value === 'allow' ? 'allowed' : 'blocked')) + '</small></span><button class="btn bare" data-tell="permRemove" data-v="' + esc(p.key) + '">' + esc(t('Forget')) + '</button></div>').join('') : '<div class="set">' + text('No site has been allowed anything yet.') + '</div>') +
      h3('Exceptions') + card(listOf('allowHosts', 'Opened despite a warning', 'None'), listOf('popHosts', 'May open windows by themselves', 'None'), listOf('support', 'May show their ads', 'None'), listOf('httpHosts', 'Always without encryption', 'None')) +
      (S.sites.length ? h3('Remembered volume') + card(...S.sites.map((s) => '<div class="set"><span class="txtcol">' + esc(s.host) + '<small>' + s.vol + '%' + (s.clear ? ', ' + esc(t('Clearer voice')) : '') + '</small></span><button class="btn bare" data-tell="siteRemove" data-v="' + esc(s.host) + '">' + esc(t('Forget')) + '</button></div>')) : ''),

    downloads: () => title('Downloads') + card(go('pickFolder', 'Save files to', S.dlDir, 'Change…'), sw('dlAsk', 'Ask where to save each file')),

    import: () => title('Bring from another browser', 'Bookmarks are read from the files of other browsers on this computer. Nothing is sent anywhere.') +
      card(...(S.browsers.length ? S.browsers.map((b) => '<div class="set">' + '<span class="txtcol">' + esc(b.name) + '<small>' + esc(n(b.count, 'bookmark')) + '</small></span><button class="btn" data-import="' + b.id + '">' + esc(t('Bring over')) + '</button></div>') : ['<div class="set">' + text('No other browsers with bookmarks were found.') + '</div>'])) +
      card(go('importFile', 'From a file', t('Every browser can export bookmarks as an HTML file.'), 'Choose…'), go('exportFile', 'Save my favourites to a file', n(S.counts.favs, 'link'), 'Save…')) + h3('Passwords') + card(go('bringPasswords', 'Bring passwords over', t('From a file that the other browser makes.'), 'Open')) + '<p class="foot" id="result" role="status"></p>',

    keys: () => title('Shortcuts', 'They work on any keyboard layout.') + KEYS.map(([name, rows]) => h3(name) + card(...rows.map(([label, ...keys]) => '<div class="set" style="min-height:42px"><span class="txtcol">' + esc(t(label)) + '</span><span class="keys">' + keys.map((k) => '<kbd>' + esc(k) + '</kbd>').join('') + '</span></div>'))).join(''),

    about: () => '<div style="display:flex;align-items:center;gap:20px;margin:6px 0 22px"><svg width="72" height="72" aria-hidden="true"><use href="#f-solby"></use></svg><div><h2 style="margin:0">Solby</h2><p class="intro" style="margin:2px 0 0">' + esc(t('Version {v}, engine Chromium {c}', { v: S.version, c: S.chrome.split('.')[0] })) + '</p></div></div>' +
      card('<div class="set">' + text('Updates', !S.updates ? t('The installed Windows version updates by itself.') : S.update.phase === 'ready' ? t('Version {v} is ready. It installs when you close Solby.', { v: S.update.version }) : S.update.phase === 'downloading' ? t('Version {v} is being downloaded.', { v: S.update.version }) : S.update.phase === 'stuck' ? t('Version {v} did not install by itself.', { v: S.update.version }) : t('Solby updates by itself, quietly. This is the latest version it knows of.')) + (S.update.phase === 'ready' ? '<button class="pbtn" data-tell="update">' + esc(t('Restart now')) + '</button>' : S.update.phase === 'stuck' ? '<button class="pbtn" data-tell="update">' + esc(t('Download')) + '</button>' : '') + '</div>', go('site', 'All versions', 'GitHub', 'Open')) +
      foot(t('Ad and tracker lists: EasyList, EasyPrivacy, uBlock filters, updated {when}.', { when: when(S.lists.quiet) }) + ' ' + t('Font: Onest, SIL Open Font License.'))
  };
  const KIND = { mic: 'Microphone', cam: 'Camera', camMic: 'Camera and microphone', geo: 'Location', notify: 'Notifications', midi: 'MIDI devices', clipboard: 'Clipboard', idle: 'Presence', files: 'Files', vr: 'VR', lan: 'Home network' };
  const kind = (k) => (KIND[k] ? t(KIND[k]) : k.startsWith('external:') ? t('Open {app} links', { app: k.slice(9) }) : k);
  const KEYS = [
    ['Tabs', [['New tab', 'Ctrl', 'T'], ['Close tab', 'Ctrl', 'W'], ['Reopen closed tab', 'Ctrl', 'Shift', 'T'], ['New private tab', 'Ctrl', 'Shift', 'N'], ['Next tab', 'Ctrl', 'Tab'], ['Tab by number', 'Ctrl', '1…9'], ['Space by number', 'Alt', '1…4'], ['Two pages side by side', 'Ctrl', 'Shift', 'E'], ['Mute this tab', 'Ctrl', 'M']]],
    ['Page', [['Address bar', 'Ctrl', 'L'], ['Open what I typed in a new tab', 'Alt', 'Enter'], ['Back and forward', 'Alt', '← →'], ['Reload', 'Ctrl', 'R'], ['Find in page', 'Ctrl', 'F'], ['Zoom', 'Ctrl', '+ − 0'], ['Full screen', 'F11'], ['Print…', 'Ctrl', 'P'], ['Take a screenshot', 'Ctrl', 'Shift', 'S'], ['Developer tools', 'F12']]],
    ['Solby', [['Add to favourites', 'Ctrl', 'D'], ['Favourites', 'Ctrl', 'Shift', 'O'], ['Show or hide the favourites bar', 'Ctrl', 'Shift', 'B'], ['History', 'Ctrl', 'H'], ['Downloads', 'Ctrl', 'J'], ['Yesterday', 'Ctrl', 'Shift', 'Y'], ['Match mode', 'Ctrl', 'Shift', 'M'], ['Memory by tab', 'Shift', 'Esc'], ['Clear data', 'Ctrl', 'Shift', 'Del'], ['Settings', 'Ctrl', ',']]]
  ];

  // ---------- draw ----------
  function draw(keepScroll) {
    const id = Object.prototype.hasOwnProperty.call(PAGES, location.hash.slice(1)) ? location.hash.slice(1) : 'look';
    const main = $('main');
    // What was ticked or half typed survives a redraw.
    const kept = keepScroll && id === cur ? [...main.querySelectorAll('[data-clear],#range,form input')].map((x) => [x.dataset.clear ? '[data-clear=' + x.dataset.clear + ']' : x.id ? '#' + x.id : 'form[data-form=' + x.form.dataset.form + '] input', x.type === 'checkbox' ? x.checked : x.value]) : [];
    const top = keepScroll && id === cur ? main.scrollTop : 0;
    const f = document.activeElement && document.activeElement.dataset ? Object.entries(document.activeElement.dataset).filter(([k]) => k !== 'v' || document.activeElement.getAttribute('role') !== 'switch') : [];
    cur = id;
    Kit.nav(id);
    main.innerHTML = '<section>' + PAGES[id]() + '</section>';
    kept.forEach(([sel, v]) => { const x = main.querySelector(sel); if (x) { if (x.type === 'checkbox') x.checked = v; else x.value = v; } });
    main.scrollTop = top;
    if (f.length) { const el = [...main.querySelectorAll('button,select')].find((x) => f.every(([k, v]) => x.dataset[k] === v)); if (el) el.focus({ preventScroll: true }); }
  }
  async function load() {
    const d = await ask('settings');
    if (!d) return;
    const same = S && JSON.stringify(S) === JSON.stringify(d);
    S = d;
    Kit.follow(d);
    if (!same) draw(true);
  }
  const typed = (key, v) => (v === 'true' ? true : v === 'false' ? false : /^\d+$/.test(v) && typeof get(key) === 'number' ? +v : v);
  const put = async (key, v) => { await ask('set', { key, value: v }); load(); };

  $('main').addEventListener('click', async (e) => {
    const el = e.target.closest('button');
    if (!el) return;
    const d = el.dataset;
    if (d.set) { if (d.set === 'scene' && d.v === 'image' && !S.image) { await ask('pickImage'); load(); } else put(d.set, typed(d.set, d.v)); }
    else if (d.drop) put(d.drop, get(d.drop).filter((x) => x !== d.v));
    else if (d.tell) { send(d.tell, d.v); setTimeout(load, 80); }
    else if (d.import) { const c = await ask('import', { id: +d.import }); await load(); done(c); }
    else if (d.act === 'clear') {
      const what = { range: $('range').value };
      document.querySelectorAll('[data-clear]').forEach((x) => { what[x.dataset.clear] = x.checked; });
      el.disabled = true;
      await ask('clear', what);
      await load();
      const b = document.querySelector('[data-act=clear]');
      if (b) { b.textContent = t('Cleared'); setTimeout(() => { b.textContent = t('Clear'); }, 2200); }
    } else if (d.act === 'defaultBrowser' || d.act === 'site' || d.act === 'sitesBack' || d.act === 'bringPasswords') { send(d.act); setTimeout(load, 80); }
    else if (d.act) { const r = await ask(d.act); await load(); if (d.act === 'importFile' && r !== null) done(r); }
  });
  function done(c) { const r = $('result'); if (r) r.textContent = c ? n(c, 'link was added') : t('Nothing new was found.'); }
  $('main').addEventListener('change', (e) => { const k = e.target.dataset.key; if (k) put(k, typed(k, e.target.value)); });
  $('main').addEventListener('submit', (e) => {
    e.preventDefault();
    const key = e.target.dataset.form;
    const v = e.target.querySelector('input').value.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').split('/')[0];
    if (v && !get(key).includes(v)) put(key, get(key).concat(v));
  });
  window.addEventListener('hashchange', () => { if (!S) return; const byNav = $('nav').contains(document.activeElement); draw(); if (byNav) { const a = $('nav').querySelector('[aria-current]'); if (a) a.focus(); } });
  Kit.onRefresh(load);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });
  load();
})();
