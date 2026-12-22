// Sky themes from the Koit v4 concept. Shared by the frame, the overlay and Solby's own pages.
(function () {
  var T = {
    dawn: { name: 'Dawn', icon: 'sunrise', ink: '#2A1D38', sub: '#5E4769', line: 'rgba(42,29,56,.13)', acc: '#EE5F55', glow: 'rgba(238,95,85,.4)', glass: 'rgba(255,255,255,.62)', edge: 'rgba(255,255,255,.82)', sunc: 'rgba(255,186,152,.8)', sh: 'rgba(130,48,72,.30)', hover: 'rgba(42,29,56,.07)', pick: 'rgba(238,95,85,.10)', pal: '#FFFFFF', hero: 'linear-gradient(180deg,#FFD8C8 0%,#FDD0DF 56%,#F2DDF2 76.7%)', sea: 'linear-gradient(180deg,#E8D2F1 0%,#D6C2EC 100%)', refl: 'rgba(255,226,212,.85)', wave: 'rgba(255,255,255,.5)', disc: '#FFF6EE', pgbg: '#FFFFFF', pgink: '#2A1D38', pgsub: '#5E4769', pgline: 'rgba(42,29,56,.10)', pghover: 'rgba(42,29,56,.06)', popsky: '#FFE8DF', btn: '#B8392F', btnink: '#FFFFFF', warn: '#9A4309', ok: '#1D6E46', mark: 'rgba(255,170,90,.38)', under: '#F8F2F4' },
    day: { name: 'Day', icon: 'sun', ink: '#13253A', sub: '#4A5E72', line: 'rgba(19,37,58,.13)', acc: '#3F76F2', glow: 'rgba(63,118,242,.36)', glass: 'rgba(255,255,255,.66)', edge: 'rgba(255,255,255,.9)', sunc: 'rgba(255,248,214,.95)', sh: 'rgba(28,62,120,.26)', hover: 'rgba(19,37,58,.07)', pick: 'rgba(63,118,242,.09)', pal: '#FFFFFF', hero: 'linear-gradient(180deg,#CBE4FF 0%,#E0F0FA 60%,#F2F8F1 76.7%)', sea: 'linear-gradient(180deg,#BDE0EC 0%,#A6D1E4 100%)', refl: 'rgba(255,255,236,.9)', wave: 'rgba(255,255,255,.55)', disc: '#FFFDF4', pgbg: '#FFFFFF', pgink: '#13253A', pgsub: '#4A5E72', pgline: 'rgba(19,37,58,.10)', pghover: 'rgba(19,37,58,.06)', popsky: '#E2F0FF', btn: '#2B5BCC', btnink: '#FFFFFF', warn: '#9A4309', ok: '#1D6E46', mark: 'rgba(255,190,90,.40)', under: '#F1F5FA' },
    dusk: { name: 'Dusk', icon: 'sunset', ink: '#2B1A33', sub: '#5C3F5A', line: 'rgba(43,26,51,.13)', acc: '#D6457F', glow: 'rgba(214,69,127,.38)', glass: 'rgba(255,255,255,.56)', edge: 'rgba(255,255,255,.78)', sunc: 'rgba(255,148,116,.78)', sh: 'rgba(120,28,84,.32)', hover: 'rgba(43,26,51,.07)', pick: 'rgba(214,69,127,.09)', pal: '#FFFFFF', hero: 'linear-gradient(180deg,#FFC7AE 0%,#F7B0C9 56%,#D9BEEF 76.7%)', sea: 'linear-gradient(180deg,#B9A5E5 0%,#9C8BD8 100%)', refl: 'rgba(255,190,165,.8)', wave: 'rgba(255,255,255,.4)', disc: '#FFEFE6', pgbg: '#FFFFFF', pgink: '#2B1A33', pgsub: '#5C3F5A', pgline: 'rgba(43,26,51,.10)', pghover: 'rgba(43,26,51,.06)', popsky: '#FBDDE7', btn: '#A82E60', btnink: '#FFFFFF', warn: '#9A4309', ok: '#1D6E46', mark: 'rgba(255,170,90,.38)', under: '#F8F0F5' },
    night: { name: 'Night', icon: 'moon', ink: '#F3EEFF', sub: '#C4BADF', line: 'rgba(243,238,255,.14)', acc: '#FFC46B', glow: 'rgba(255,196,107,.32)', glass: 'rgba(255,255,255,.10)', edge: 'rgba(255,255,255,.14)', sunc: 'rgba(255,224,176,.20)', sh: 'rgba(0,0,0,.55)', hover: 'rgba(255,255,255,.09)', pick: 'rgba(255,255,255,.08)', pal: '#221C42', hero: 'linear-gradient(180deg,#120F2C 0%,#1F1945 60%,#2B2257 76.7%)', sea: 'linear-gradient(180deg,#1A1640 0%,#100D26 100%)', refl: 'rgba(255,238,205,.24)', wave: 'rgba(255,255,255,.1)', disc: '#EEE9FF', pgbg: '#18142E', pgink: '#F3EEFF', pgsub: '#C4BADF', pgline: 'rgba(243,238,255,.12)', pghover: 'rgba(255,255,255,.07)', popsky: '#2D2656', btn: '#FFC46B', btnink: '#24180A', warn: '#FFC46B', ok: '#7EE0A8', mark: 'rgba(255,196,107,.30)', under: '#16122B' }
  };
  var VARS = { ink: '--ink', sub: '--sub', line: '--line', acc: '--acc', glow: '--accglow', glass: '--glass', edge: '--edge', sunc: '--sunc', sh: '--sh', hover: '--hover', pick: '--pick', pal: '--palbg', hero: '--hero', sea: '--sea', refl: '--refl', wave: '--wave', disc: '--disc', pgbg: '--pgbg', pgink: '--pgink', pgsub: '--pgsub', pgline: '--pgline', pghover: '--pghover', popsky: '--popsky', btn: '--btn', btnink: '--btnink', warn: '--warn', ok: '--ok', mark: '--mark', under: '--under' };
  // Accent colours: [on a light sky, at night]. Text on a filled button: white by day, near-black at night.
  var A = {
    coral: ['#C9443A', '#FF8A7E'], amber: ['#9A5B00', '#FFC46B'], green: ['#1B7649', '#6FDDA0'], teal: ['#0A6F78', '#63D6E0'],
    blue: ['#2B5BCC', '#86B2FF'], violet: ['#6A4BD8', '#B9A2FF'], pink: ['#B92E69', '#FF96C0'], graphite: ['#4A4658', '#CFCAE0']
  };
  function rgba(hex, a) { var n = parseInt(hex.slice(1), 16); return 'rgba(' + (n >> 16) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + a + ')'; }
  var done = '';
  // look: { accent, motion, density } — how the person set Solby up.
  function apply(phase, look) {
    var t = T[phase] || T.day;
    var l = look || {};
    var key = [phase, l.accent, l.motion, l.density].join('|');
    if (key === done) return t;
    done = key;
    var root = document.documentElement;
    var st = root.style;
    for (var k in VARS) st.setProperty(VARS[k], t[k]);
    var night = phase === 'night';
    if (A[l.accent]) {
      var c = A[l.accent][night ? 1 : 0];
      st.setProperty('--acc', c);
      st.setProperty('--btn', c);
      st.setProperty('--btnink', night ? '#17131F' : '#FFFFFF');
      st.setProperty('--accglow', rgba(c, night ? 0.32 : 0.34));
      st.setProperty('--pick', rgba(c, night ? 0.16 : 0.10));
    }
    st.colorScheme = night ? 'dark' : 'light';
    root.setAttribute('data-phase', phase in T ? phase : 'day');
    root.setAttribute('data-motion', l.motion === 'calm' ? 'calm' : 'full');
    root.setAttribute('data-density', l.density === 'compact' ? 'compact' : 'cozy');
    return t;
  }
  window.SolbyTheme = { T: T, A: A, apply: apply };
})();
