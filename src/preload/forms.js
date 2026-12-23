'use strict';
// Runs in every frame of every site, in an isolated world, beside page.js. It knows the fields people sign in with: it tells
// the main process which of them has the caret, fills them when it is told to, and notices that the person signs in.
// - Pages without such fields hardly pay for it: listeners for what people do by hand, and one observer that sleeps most of the time.
// - Nothing is ever filled by itself, and an order is obeyed only on the address it was given for.
// - A page can't hear any of this and learns nothing from it: messages go only to the main process, and what is in them the
//   page has already (its own fields). Events made by scripts don't count. A text becomes "a password" only when a person
//   typed it into a field that was a password field when they came to it, so a page can't pass off its own value or a chat
//   line that was typed before. The worst it can do is to make Solby ask "Save this password?" for nothing.
// Fields inside closed shadow roots can't be reached.
const { ipcRenderer, webFrame } = require('electron');

if (/^https?:$/.test(location.protocol)) {
  // ---------- words ----------
  // How fields and buttons are called: English, Russian, Ukrainian, Estonian and a little of the big neighbours.
  const USER = /user|login|log ?in|sign ?in|account|nick|handle|логин|логін|пользовател|користувач|kasutaja|tunnus|benutzer|anmelde|utilisateur|usuario/;
  const MAIL = /e.?mail|почт|пошт|e.?post|\bmeil/;
  const PHONE = /phone|mobile|\btel\b|телефон|telefon|mobiil/;
  const CLIENT = /client|customer|member|ident|personal.?(code|id|number)|клиент|клієнт|klien|isikukood/;
  const OTHER = /search|query|newsletter|subscri|coupon|promo|captcha|first.?name|last.?name|full.?name|surname|family.?name|given.?name|birth|street|\bcity|\bzip|post.?code|postal|comment|message|subject|amount|iban|поиск|пошук|рассыл|розсил|подпис|підпис|капч|фамили|прізвищ|отчеств|город|индекс|комментар|коментар|\botsi|uudiski|eesnimi|perekonnanimi|\blinn|sõnum/;
  const CODE = /(^|[^a-z])(otp|totp|2fa|mfa|pin|cvc|cvv|cvn|csc|tan|sms)\d?([^a-z]|$)|one.?time|(security|card|verif\w*|auth\w*|confirm\w*).?code|(^|[^а-яёіїє])(пин|пін|смс|код)([^а-яёіїє]|$)|одноразов|(kinnitus|turva|pin|sms).?kood|ühekord/;
  const LONE = /(^|[^a-z])(code|kood|smscode)([^a-z]|$)/; // only for a password field: a text field "client code" is a login name
  const NEW = /(^|[^a-z])new([^a-z]|$|pass|pwd)|creat|choose|нов(ый|ий|ого)|придума|вигада|\buu(s|t|e)\b/;
  const OLD = /(^|[^a-z])(old|current|curr|existing)([^a-z]|$|pass|pwd)|текущ|стар(ый|ий|ого)|нынешн|действующ|поточн|чинн|praegu|\bvana|kehtiv|senine/;
  const REPEAT = /confirm|repeat|again|re.?(type|enter)|verify|(pass\w*|pwd|parool|пароль).?2|повтор|подтвер|підтвер|(ещё|еще|ще) раз|korda|kinnita|uuesti|wiederhol/;
  const LOGIN = /log.?(in|on)\b|sign.?(in|on)\b|войти|вход|увійти|вхід|logi sisse|sisene|anmelden|einloggen|connexion|connecter|iniciar|entrar|zaloguj|accedi/;
  const JOIN = /sign.?up|regist|creat|\bjoin|зарегистр|регистр|зареєстр|реєстр|создать|створ|loo konto|liitu/;
  const SAVE = /save|change|update|reset|\bset\b|apply|сохран|смен|измен|обнов|зберег|змін|онов|salvesta|muuda|uuenda|vaheta/;
  const GO = /submit|continue|\benter\b|next|proceed|confirm|unlock|\bok\b|\bgo\b|done|далее|далі|продолж|продовж|отправ|надіс|подтверд|підтверд|готово|edasi|jätka|saada|kinnita|[→›»➜]/;
  const NOT = /\b(show|hide|toggle|reveal|peek|eye|forgot|forgotten|lost|recover|trouble|unable|cancel|close|dismiss|back|clear|generate|help|guest|another|different|switch|language|resend|search|google|facebook|apple|passkey|qr)\b|\bcan.?t\b|\bwith (?!e.?mail|pass|phone)|через (?!e.?mail|почт|пошт|тел|парол)|git ?hub|visib|captcha|smart.?id|mobiil.?id|показ|скры|прихов|забы|забу|восстан|віднов|не мо(гу|жу)|проблем|отмен|скасув|закры|закри|назад|очист|найти|поиск|пошук|näita|peida|unust|tühista|sulge|tagasi|\botsi|^[×✕✖x]$/;
  // The same in names inside the code and in addresses, where words stick together and "create" may well mean a session.
  const LOGIN_ID = /log.?in|logon|(?<![a-z])sign.?(in|on)|session/;
  const JOIN_ID = /sign.?up|regist|enrol|(creat\w*|new).{0,3}(account|user|profile)|\bjoin\b/;
  const PLACE = /(^|[^a-z])(log.?[io]n|sign.?[io]n|auth(?!or)\w*|sso|identifier|passport|sisse\w*|vhod)([^a-z]|$)|^(accounts?|id|idp)\./;

  const get = Element.prototype.getAttribute;
  const has = Element.prototype.hasAttribute;
  // Through the prototype, because in a form <input name="id"> hides form.id, and <input name="action"> form.action.
  const attr = (el, name) => get.call(el, name) || '';
  const low = (s) => s.replace(/([a-zа-я])([A-ZА-Я])/g, '$1 $2').replace(/[\s_-]+/g, ' ').trim().toLowerCase();
  const say = (n) => (n && !(n.childElementCount > 7) ? n.textContent.slice(0, 200).trim().slice(0, 60) : '');
  const auto = (el) => attr(el, 'autocomplete').toLowerCase();
  // Past the form: a field named "parentNode" stands in front of the real one, and the way up would never end.
  const parent = Object.getOwnPropertyDescriptor(Node.prototype, 'parentNode').get;
  const up = (n) => parent.call(n) || n.host || null;
  const holds = (box, n) => { while (n && n !== box) n = up(n); return !!n; };

  // The words just before a field, for pages without labels: "Login: [    ]", or the neighbouring cell of a table.
  const before = (el) => {
    for (let n = el, i = 0; n && n !== document.body && i < 3; n = n.parentElement, i++) {
      for (let p = n.previousSibling; p; p = p.previousSibling) {
        if (p.nodeType === 1 && (p.localName === 'input' || p.querySelector('input'))) return '';
        const s = p.nodeType === 3 || (p.nodeType === 1 && !/^(script|style)$/.test(p.localName)) ? say(p) : '';
        if (s) return s;
      }
    }
    return '';
  };
  // What a field is called: its attributes and its label.
  const names = (el) => {
    let label = [...(el.labels || [])].map(say).join(' ') + ' ' + attr(el, 'placeholder') + ' ' + attr(el, 'aria-label');
    if (!label.trim()) label = before(el);
    return low([attr(el, 'name'), attr(el, 'id'), attr(el, 'title'), label].join(' '));
  };
  // A button is judged by what the person reads on it; only when it is a mere picture, by its names in the code.
  const label = (b) => {
    const seen = (b.localName === 'input' ? b.value : say(b)) || attr(b, 'aria-label') || attr(b, 'title') || attr(b, 'alt');
    return low(seen.trim() || [b, b.firstElementChild].filter(Boolean).map((x) => attr(x, 'id') + ' ' + attr(x, 'class') + ' ' + attr(x, 'data-testid')).join(' '));
  };

  // ---------- fields ----------
  const TEXT = /^(text|email|tel|number)$/;
  const roots = new Set();          // open shadow roots found so far
  const typed = new Map();          // password field → what the person typed into it (or had Solby fill in)
  const secret = new WeakSet();     // was a password field when it was used: "show password" turns it into plain text

  const isPass = (el) => el.type === 'password' || (el.type === 'text' && secret.has(el));
  // Card codes, codes from messages, PINs and boxes for one digit are not passwords to remember.
  const isCode = (el) => {
    const ac = auto(el);
    if (/cc-|one-time-code/.test(ac) || (el.maxLength > 0 && el.maxLength < 5)) return true;
    if (/(current|new)-password/.test(ac)) return false;
    return attr(el, 'inputmode') === 'numeric' || /^(\[0-9\]|\\d)/.test(attr(el, 'pattern')) || CODE.test(names(el)) || (el.type === 'password' && LONE.test(names(el)) && ((el.maxLength > 0 && el.maxLength < 9) || !alone(el)));
  };
  // "User name" and "Access code": the only secret beside a name is a password, however it is called.
  const alone = (el) => { const near = [...(el.form || document).querySelectorAll('input')].filter((x) => x !== el && x.checkVisibility()); return !near.some((x) => x.type === 'password') && near.some((x) => TEXT.test(x.type) && !x.readOnly && !x.disabled && rank(x) > 0 && order(x, el) < 0); };

  // Every text and password field of this frame in reading order, shadow roots included.
  const chain = (n) => { const c = []; while (n) { c.unshift(n); n = n.getRootNode().host; } return c; };
  const order = (a, b) => { const x = chain(a), y = chain(b); let i = 0; while (x[i] === y[i]) i++; return x[i].compareDocumentPosition(y[i]) & 4 ? -1 : 1; };
  const fields = () => {
    const out = [...document.querySelectorAll('input')];
    const light = out.length;
    for (const r of roots) out.push(...r.querySelectorAll('input'));
    if (out.length > light && out.length < 500) out.sort(order);
    return out.filter((x) => x.type === 'password' || TEXT.test(x.type));
  };
  const contains = Node.prototype.contains;
  const within = (box, h) => { while (h && !contains.call(box, h)) h = h.getRootNode().host; return !!h; };
  const deep = (box, sel) => [box, ...[...roots].filter((r) => within(box, r.host))].flatMap((r) => [...r.querySelectorAll(sel)]);
  const isForm = (n) => n instanceof HTMLFormElement;
  const formOf = (el) => { let n = el.form || el; while (n && !isForm(n)) n = up(n); return n; };
  const active = () => { let a = document.activeElement; while (a && a.shadowRoot && a.shadowRoot.activeElement) a = a.shadowRoot.activeElement; return a; };

  const apart = (a, b) => a.right <= b.left || a.left >= b.right || a.bottom <= b.top || a.top >= b.bottom;
  // Can the person see this field? Traps for robots are tiny, transparent, cut away or far outside, and a page could hide
  // a field in the same ways to collect what it should not get.
  const shown = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width < 12 || r.height < 8 || !el.checkVisibility({ visibilityProperty: true })) return false;
    const x = r.left + r.width / 2, y = r.top + r.height / 2;
    const screen = { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
    const inside = x >= 0 && y >= 0 && x < innerWidth && y < innerHeight;
    if (inside && !el.getRootNode().elementsFromPoint(x, y).includes(el)) return false;
    let alpha = 1;
    for (let n = el; n && n.nodeType !== 9; n = up(n)) {
      if (n.nodeType !== 1) continue;
      const s = getComputedStyle(n);
      alpha *= s.opacity;
      if (inside || n === el || parent.call(n) === document || n === document.body) continue;
      if (/hidden|clip/.test(s.overflow) && apart(r, n.getBoundingClientRect())) return false;
      if (s.position === 'fixed' && apart(screen, n.getBoundingClientRect())) return false;
    }
    if (alpha < 0.2) return false;
    const page = document.scrollingElement || document.documentElement;
    return inside || (r.right + scrollX > 0 && r.bottom + scrollY > 0 && r.left + scrollX < Math.max(page.scrollWidth, innerWidth));
  };
  // What the person has typed into can't be a trap, so it is not measured as strictly.
  const alive = (el) => (typed.has(el) ? el.checkVisibility() : shown(el));

  // ---------- which fields belong together ----------
  // How much a text field looks like the place for a login name. Below zero: certainly something else.
  const rank = (el) => {
    const ac = auto(el), s = names(el), cls = low(attr(el, 'class'));
    if (/username|webauthn/.test(ac)) return 100;
    if (/cc-|one-time|name|street|address|postal|country|bday|organization/.test(ac) || /searchbox/.test(attr(el, 'role'))) return -1;
    if (OTHER.test(s) || /search|newsletter|subscri/.test(cls) || (CODE.test(s) && !CLIENT.test(s))) return -1;
    return (el.type === 'email' || /email/.test(ac) ? 50 : 0) + (el.type === 'tel' || /\btel/.test(ac) ? 30 : 0)
      + (USER.test(s) ? 40 : 0) + (MAIL.test(s) ? 30 : 0) + (PHONE.test(s) ? 25 : 0) + (CLIENT.test(s) ? 25 : 0) + (USER.test(cls) ? 10 : 0);
  };

  const BUTTON = 'button, input[type=submit], input[type=image], input[type=button], [role=button], [type=submit]';
  const isSubmit = (b) => (b.localName === 'button' || b.localName === 'input' ? /^(submit|image)$/.test(b.type) : attr(b, 'type') === 'submit');
  // The button that sends the form: the first proper one after the field, or else the first at all.
  const mainButton = (box, el) => {
    const all = deep(box, BUTTON + ', a');
    const best = (list) => {
      const fit = list.slice(0, 40).filter((b) => !NOT.test(label(b)));
      return fit.find(isSubmit) || fit.find((b) => { const s = label(b); return LOGIN.test(s) || JOIN.test(s) || SAVE.test(s) || GO.test(s); });
    };
    return best(all.filter((b) => order(el, b) < 0)) || best(all);
  };
  // What a form says about itself, the surest sign first: its button, its heading, its names in the code, the address.
  const signs = (box, el) => {
    const b = mainButton(box, el);
    const head = box.querySelector('h1, h2, h3, legend');
    const own = box.nodeType === 1 ? ['id', 'class', 'name', 'action', 'aria-label'].map((n) => attr(box, n)).join(' ') : '';
    return [b ? label(b) : '', low(say(head)), low(own), low(location.pathname)];
  };
  // Does the person make something new here (an account, a password), rather than sign in?
  const joining = (box, el) => {
    const found = signs(box, el).map((s, i) => {
      const a = (i < 2 ? LOGIN : LOGIN_ID).test(s), b = (i < 2 ? JOIN : JOIN_ID).test(s) || /(set|new|reset|change).{0,8}pass/.test(s);
      return a === b ? null : b;
    });
    return found.find((x) => x !== null) ?? null;
  };

  // Without a <form> the fields' nearest common parent takes its place.
  const boxOf = (el, all) => {
    const form = formOf(el);
    if (form) return form;
    const texts = all.filter((x) => x !== el && !isPass(x)).map((x) => [x, rank(x)]).filter(([x, n]) => n >= 0 && shown(x));
    const count = (n) => all.filter((x) => isPass(x) && holds(n, x)).length;
    const users = (n) => texts.filter(([x]) => holds(n, x)).length;
    let near = null;
    for (let n = up(el), i = 0; n && n.nodeType !== 9; n = up(n), i++) {
      if (texts.some(([x, r]) => (r > 0 || i < 6) && holds(n, x))) {
        // "Repeat the password" may sit in the next row.
        for (let p = up(n), k = 0; p && p.nodeType !== 9 && k < 3; p = up(p), k++) if (users(p) === users(n) && count(p) > count(n)) n = p;
        return n;
      }
      if (n.nodeType === 1 && (n.localName === 'dialog' || attr(n, 'role') === 'dialog')) return n;
      if (!near && deep(n, BUTTON).length) near = n;
    }
    return near || up(el);
  };

  // Which of the password fields in a row is the current one, the new one and its repeat.
  const roles = (run, box) => {
    const r = run.map((el, i) => {
      const ac = auto(el), s = names(el);
      if (/current-password/.test(ac)) return 'old';
      if (i && REPEAT.test(s)) return 'repeat';
      return /new-password/.test(ac) || NEW.test(s) ? 'new' : OLD.test(s) ? 'old' : '';
    });
    const join = joining(box, run[run.length - 1]);
    if (run.length === 1) {
      // Many ordinary sign-in forms say "new-password" only to keep password managers away.
      if (r[0] === 'new' && join === false && !NEW.test(names(run[0]))) return ['old'];
      return [r[0] || (join ? 'new' : 'old')];
    }
    const [a, b] = run.map((el) => typed.get(el));
    let at = r.indexOf('new');
    if (at < 0) at = r.indexOf('repeat') - 1;
    if (at < 0) at = r[0] === 'old' || run.length > 2 || (!join && a && b && a !== b) ? 1 : 0;
    return r.map((x, i) => (i === at ? 'new' : i < at || x === 'old' ? 'old' : 'repeat'));
  };

  // Some pages show the password by swapping its field for another one with the same text: it is the same password.
  const inherit = (all) => {
    for (const [el, value] of typed) {
      if (el.isConnected && el.checkVisibility()) continue;
      const heir = all.find((x) => x.value === value && !typed.has(x) && /text|password/.test(x.type) && x.checkVisibility());
      if (heir) { typed.delete(el); typed.set(heir, value); secret.add(heir); }
    }
  };

  // The sign-in, sign-up and change forms that can be seen now: { box, user, run, cur, fresh, again, step, quiet }.
  // step: only a name is asked here, the password comes on the next step. quiet: the first step of a sign-up, where there is
  // nothing to offer, but the name is worth remembering for the password that follows.
  const groups = () => {
    const all = fields();
    inherit(all);
    const out = [];
    const pass = all.filter((x) => isPass(x) && !isCode(x));
    const taken = new Set();
    for (const p of pass.slice(0, 20)) {
      if (taken.has(p) || !alive(p)) continue;
      const box = boxOf(p, all);
      const i = all.indexOf(p);
      const near = all.slice(Math.max(0, i - 15), i + 15).filter((x) => holds(box, x) || x.form === box);
      const at = near.indexOf(p);
      const run = [p];
      const after = [];
      let next = near.length;
      for (let k = at + 1; k < near.length; k++) {
        const x = near[k];
        if (isPass(x)) { if (after.length) { next = k; break; } if (!isCode(x) && alive(x)) run.push(x); }
        else if (rank(x) > 0 && shown(x)) after.push(x);
      }
      run.forEach((x) => taken.add(x));
      const first = near.slice(0, at).findLastIndex((x) => taken.has(x)) + 1;
      const texts = near.slice(first, at).filter((x) => !isPass(x) && shown(x));
      let user = null, best = 0;
      // The name stands before the password, mostly right before it; after it only when nothing else asks for it.
      texts.forEach((x, k) => { const n = rank(x); const sum = n < 0 ? -1 : n + (k === texts.length - 1 ? 15 : 5); if (sum > 0 && sum >= best) { best = sum; user = x; } });
      if (!user && next === near.length) user = after[0] || null;
      const role = roles(run, box);
      const pick = (r) => run[role.indexOf(r)] || null;
      const g = { box, user, run, cur: pick('old'), fresh: pick('new'), again: pick('repeat'), step: false };
      // A form that asks for much more than a name makes or edits an account, even when nothing says so.
      const more = texts.filter((x) => x !== user).length + deep(box, 'textarea').filter((x) => x.checkVisibility()).length;
      if (g.cur && !g.fresh && run.length === 1 && !/current-password/.test(auto(p)) && joining(box, p) === null && more > 1) { g.fresh = g.cur; g.cur = null; }
      out.push(g);
    }
    if (all.length > 60) return out;
    const lone = all.filter((x) => !isPass(x) && !x.disabled && !x.readOnly && !out.some((g) => holds(g.box, x) || x.form === g.box));
    for (const x of lone) {
      const n = rank(x);
      if (n < 30) continue;
      const box = boxOf(x, []);
      const s = signs(box, x);
      if (OTHER.test(s[0] + ' ' + s[2])) continue;
      const waits = pass.some((p) => holds(box, p) || p.form === box);
      const here = LOGIN.test(s[0]) || LOGIN.test(s[1]) || LOGIN_ID.test(s[2]) || PLACE.test(s[2]) || PLACE.test(low(location.hostname + location.pathname));
      const quiet = n >= 50 && !out.length && joining(box, x) === true;
      if ((quiet || n >= 100 || waits || (here && !out.length)) && shown(x)) out.push({ box, user: x, run: [], cur: null, fresh: null, again: null, step: true, quiet });
    }
    return out;
  };
  const groupOf = (el) => groups().find((g) => g.user === el || g.run.includes(el));

  // ---------- telling which field has the caret ----------
  const inner = window !== window.top;
  let field = null;     // the input with the caret, of any sort
  let last = null;      // the login field that had it last: a fill order goes there
  let left = null;      // the field that lost it only because the whole page did
  let by = 'page';
  let hand = false;     // the person came to this field: an arrow or a letter pressed in a field the page chose is no such sign (a game)
  let anew = false;     // a new focus or a new click, not only a change of place or text
  let sent = '';        // what the main process knows; '' = no field
  let asked = false;
  let rest = 0;
  let tap = null, tab = 0, came = 0, lost = 0, spot = null;

  const hush = (away) => { if (sent) { sent = ''; ipcRenderer.send('pw:blur', away ? { away: true } : {}); } };
  // Once per frame at most, and after the browser has scrolled the field into view.
  const tell = () => { if (!asked) { asked = true; requestAnimationFrame(report); } };
  const report = () => {
    asked = false;
    const el = field;
    const g = el && el.isConnected && groups().find((x) => (x.user === el || x.run.includes(el)) && !x.quiet);
    follow(g ? el : null);
    if (!g || (el === g.again && g.fresh && g.fresh.value)) return hush(); // the repeat of a password the person made up
    last = el;
    const r = el.getBoundingClientRect();
    const y = r.top + r.height / 2;
    if (y < 0 || y > innerHeight || r.right < 0 || r.left > innerWidth || el.disabled || el.readOnly || !alive(el)) return hush();
    const kind = el === g.user ? 'user' : el === g.cur ? 'pass' : 'new';
    const max = kind !== 'user' ? Math.min(...[g.fresh || g.cur, g.again].filter((x) => x && x.maxLength > 0).map((x) => x.maxLength)) : 0;
    const m = {
      kind, rect: { x: r.x, y: r.y, w: r.width, h: r.height }, text: kind === 'user' ? el.value.slice(0, 200) : '', filled: !!el.value, by, hand,
      off: inner ? spot : null, max: Number.isFinite(max) ? max : 0, user: kind === 'user' ? '' : userOf(g).slice(0, 200), joins: !!g.fresh, again: !anew
    };
    const sig = JSON.stringify([kind, m.rect, m.text, m.filled]);
    if (!anew && sig === sent) return;
    anew = false;
    sent = sig;
    ipcRenderer.send('pw:focus', m);
  };

  // The card hangs on the field, so it goes when the page starts to scroll and comes back when the page rests.
  const moved = (e) => {
    if (e.type === 'scroll' && (e.target === field || (e.target.nodeType !== 9 && !holds(e.target, field)))) return;
    hush();
    clearTimeout(rest);
    rest = setTimeout(tell, 160);
  };
  const aim = (e) => { if (e.isTrusted) { const z = webFrame.getZoomFactor(); spot = { x: e.screenX - e.clientX * z, y: e.screenY - e.clientY * z }; } };
  let followed = [], pulse = 0, was = 0;
  const follow = (el) => {
    // Pictures and fonts that come late push the field down without any event. Watched only while it has the caret.
    clearInterval(pulse);
    if (el) pulse = setInterval(() => { if (!sent || !field) return; const r = field.getBoundingClientRect(), now = r.x + r.y * 7919 + r.width * 31; if (now !== was) { was = now; tell(); } }, 250);
    const want = el ? [window, el.getRootNode()].filter((x) => x !== document) : [];
    if (want.length === followed.length && want.every((x, i) => x === followed[i])) return;
    const hear = (what, list) => list.forEach((x) => {
      ['scroll', 'resize'].forEach((n) => x[what](n, moved, { capture: true, passive: true }));
      ['transitionend', 'animationend'].forEach((n) => x[what](n, tell, true));
      if (inner) x[what]('pointermove', aim, { capture: true, passive: true });
    });
    hear('removeEventListener', followed);
    followed = want;
    hear('addEventListener', followed);
  };

  // element.focus() called by the page gives a real focus event, so what the hands did just before tells who did it.
  const how = (el) => {
    const now = performance.now();
    if (tap && tap.at > tab && now - tap.at < 1000) {
      // On the field, on its label, or on the frame that the page draws around it.
      const r = el.getBoundingClientRect();
      const at = tap.x > r.left - 12 && tap.x < r.right + 12 && tap.y > r.top - 12 && tap.y < r.bottom + 12;
      if ((at && holds(tap.on, el)) || [...(el.labels || [])].some((l) => holds(l, tap.on))) return 'click';
    }
    return tab && now - tab < 500 ? 'key' : 'page';
  };
  const isField = (el) => el.localName === 'input' && (el.type === 'password' || TEXT.test(el.type));
  const adopt = (path) => { const found = path.filter((n) => n.nodeType === 11 && n.host && !roots.has(n)); found.forEach((r) => { roots.add(r); listen(r); }); if (found.length) later(); };

  const onFocus = (e) => {
    if (!e.isTrusted) return;
    const path = e.composedPath();
    const el = path[0];
    if (el === field) return; // heard twice: in its shadow root and at the window
    adopt(path);
    if (!el || !isField(el)) { field = null; follow(null); return hush(); }
    if (el.type === 'password') secret.add(el);
    const way = how(el);
    anew = left !== el || (way === 'click' && tap.at > lost); // the press may come before the page has the keyboard again
    left = null;
    field = el;
    by = anew ? way : 'page';
    if (anew) hand = way !== 'page';
    came = performance.now();
    if (document.readyState !== 'loading' || by !== 'page') tell();
  };
  const onBlur = (e) => {
    const el = e.composedPath()[0];
    if (!e.isTrusted || el !== field) return;
    // The page itself keeps the caret when the person goes to another window, or to Solby's own card.
    left = active() === el ? el : null;
    lost = performance.now();
    field = null;
    follow(null);
    hush(!!left);
  };

  // ---------- noticing a sign-in ----------
  // act: the last thing done by hand that may send the form. What was in the fields is taken at that moment, because the page
  // may empty, scramble or remove them right after. A sure sign (Enter, "Log in", a submit event) is told at once; a doubtful
  // one (a click on something nameless) only when the page goes away or the password field disappears.
  let act = null;
  let said = { key: '', at: 0 };
  let named = '';
  let waits = false; // a password was sent from here

  const looksLikeName = (s) => /^\S+@\S+\.\S+$/.test(s) || /^\+?\d[\d ()-]{5,}$/.test(s);
  const userOf = (g) => {
    if (g.user) return g.user.value.trim();
    // The second step shows the name as text and often repeats it in a hidden field, for password managers.
    const kept = deep(g.box, 'input').find((x) => x !== g.user && !isPass(x) && x.value && (/username|email/.test(auto(x)) || (/hidden|email|text|tel/.test(x.type) && looksLikeName(x.value.trim()) && (USER.test(names(x)) || MAIL.test(names(x)) || PHONE.test(names(x)) || CLIENT.test(names(x))))));
    return kept ? kept.value.trim() : named;
  };
  const take = (g) => {
    if (g.step) { const user = g.user.value.trim().slice(0, 200); return user ? { user } : null; }
    const val = (el) => (el && el.value ? typed.get(el) || '' : '');
    const pass = val(g.fresh || g.cur);
    if (!pass || pass.length > 1000 || (g.again && val(g.again) !== pass)) return null;
    return { user: userOf(g).slice(0, 200), pass, old: g.fresh ? val(g.cur) : '', fresh: !!g.fresh };
  };
  const finish = () => {
    const now = performance.now();
    if (!act || act.done || now - act.at > 60000) return;
    act.done = true;
    const key = JSON.stringify(act.got);
    if (key === said.key && now - said.at < 1500) return ipcRenderer.send('pw:again', {}); // a double click, or Enter, which also presses the form's button
    said = { key, at: now };
    if (act.got.pass) { waits = true; return ipcRenderer.send('pw:submit', act.got); }
    named = act.got.user;
    ipcRenderer.send('pw:name', act.got);
  };
  // sure: tell now. near: it was something to press in this form, so its disappearance is proof enough.
  const deed = (g, sure, near) => {
    const got = g && take(g);
    if (!got) return;
    act = { got, box: g.box, el: g.fresh || g.cur || g.user, at: performance.now(), done: false, near };
    if (sure) finish();
  };
  // The browser itself stops a form with an empty or wrong required field: then no sign-in happens.
  const stopped = (box, b) => isForm(box) && !has.call(box, 'novalidate') && !(b && has.call(b, 'formnovalidate')) && Element.prototype.matches.call(box, ':invalid');

  const verdict = (b, g) => {
    const s = label(b);
    if (NOT.test(s) || /^(checkbox|switch|tab|radio|option|menuitem)$/.test(attr(b, 'role'))) return 'no';
    const home = holds(g.box, b) || formOf(b) === g.box;
    const fits = (g.fresh || g.quiet ? JOIN.test(s) || SAVE.test(s) : LOGIN.test(s)) || GO.test(s);
    if (!fits && (g.fresh || g.quiet ? LOGIN : JOIN).test(s)) return 'no';
    if (home && isSubmit(b) && formOf(b)) return 'yes';
    if (b.localName === 'a' && /^(?!#|javascript:|$)/i.test(attr(b, 'href')) && !(home && fits)) return 'no';
    if (!fits && SAVE.test(s)) return 'no';
    let near = g.box;
    for (let i = 0; i < 4 && near && up(near); i++) near = up(near);
    return fits && (home || holds(near, b)) ? 'yes' : 'maybe';
  };
  // The thing that was pressed: a real button or link, something named like one, or anything with a hand cursor.
  const pressed = (path) => {
    const near = path.slice(0, 10).filter((n) => n.nodeType === 1);
    return near.find((n) => n.matches(BUTTON + ', a')) || near.slice(0, 4).find((n) => /button|btn|submit/i.test(n.localName + ' ' + attr(n, 'class') + ' ' + attr(n, 'id')))
      || (near[0] && getComputedStyle(near[0]).cursor === 'pointer' ? near[0] : null);
  };
  // The form that a button belongs to: its own one, or the nearest around; of two in one, the one right before the button.
  const owner = (list, b) => {
    const form = b.form && formOf(b);
    for (let n = form || b; n; n = form ? null : up(n)) {
      const here = list.filter((g) => g.box === n || holds(n, g.run[0] || g.user));
      if (here.length) return here.findLast((g) => order(g.run[0] || g.user, b) < 0) || here[0];
    }
    return null;
  };
  const onClick = (e) => {
    if (!e.isTrusted) return;
    hurry();
    const path = e.composedPath();
    if (!(some || typed.size) || !path[0].closest || path[0].closest('input:not([type=submit]):not([type=image]):not([type=button]), select, textarea, label')) return;
    const b = pressed(path);
    const list = groups().filter(take);
    const g = b ? owner(list, b) : list.find((x) => x.run.length);
    if (!g) return;
    const v = b ? verdict(b, g) : 'maybe';
    if (v === 'no') { if (act && !act.done) act = null; return; }
    deed(g, v === 'yes' && !stopped(g.box, b), !!b);
  };
  const onSubmit = (e) => {
    if (!e.isTrusted) return;
    const form = e.composedPath()[0];
    // The click or the Enter behind it is known already, even if the page took its time (a captcha) and sent the form itself.
    if (act && act.box === form && performance.now() - act.at < 60000) return finish();
    const list = groups().filter((g) => (g.box === form || holds(form, g.box)) && take(g));
    const g = e.submitter ? owner(list, e.submitter) : list[0];
    if (g && !(e.submitter && verdict(e.submitter, g) === 'no')) deed(g, true, true);
  };
  // Leaving: a form sent by the page's own script gives no submit event, only this.
  const onLeave = () => { if (act && act.near) finish(); };

  const onTap = (e) => {
    if (!e.isTrusted) return;
    if (inner) aim(e);
    if (e.button) return; // the right one opens a menu
    const on = e.composedPath()[0];
    tap = { at: performance.now(), x: e.clientX, y: e.clientY, on };
    if (on === field) { by = 'click'; hand = anew = true; tell(); }
  };
  const onKey = (e) => {
    if (!e.isTrusted) return;
    if (e.key === 'Tab') tab = performance.now();
    const el = e.composedPath()[0];
    if (!el || el !== field) return;
    if (e.key === 'ArrowDown') { by = 'key'; anew = true; tell(); }
    if (e.key === 'Enter' && !e.repeat && !e.isComposing) { const g = groupOf(el); if (g) deed(g, !stopped(g.box), true); }
  };
  // Tab pressed in the page around this frame: only its release is heard here.
  const onKeyUp = (e) => { if (e.isTrusted && e.key === 'Tab' && field && by === 'page' && performance.now() - came < 1000) { by = 'key'; hand = anew = true; tell(); } };
  const onInput = (e) => {
    const el = e.composedPath()[0];
    if (!e.isTrusted || !el || !isField(el)) return;
    if (isPass(el)) {
      secret.add(el);
      if (el.value) typed.set(el, el.value);
      else { if (given && typed.get(el) === given && !act) ipcRenderer.send('pw:unmade', {}); typed.delete(el); }
    }
    act = null;
    if (el === field) { by = 'type'; if (sent) tell(); } // a field that is not for signing in does not become one by typing
  };

  // ---------- filling ----------
  let given = ''; // the strong password that Solby put here last
  // The value is set from the isolated world, so it goes past whatever the page put over el.value (React watches it that way)
  // and the page's framework sees a change when the event comes. The keys are for old sites that listen only to them.
  const put = (el, value) => {
    const fire = (E, type, more) => el.dispatchEvent(new E(type, Object.assign({ bubbles: true, composed: true }, more)));
    fire(KeyboardEvent, 'keydown', { key: 'Unidentified', cancelable: true });
    el.value = value;
    if (isPass(el)) { secret.add(el); typed.set(el, value); }
    fire(InputEvent, 'input', { inputType: 'insertReplacementText' });
    fire(KeyboardEvent, 'keyup', { key: 'Unidentified', cancelable: true });
    fire(Event, 'change');
    // Chrome does the same: many forms check a field only when the caret has left it.
    if (active() !== el) fire(FocusEvent, 'blur', { bubbles: false });
    else el.setSelectionRange && /text|password|tel/.test(el.type) && el.setSelectionRange(value.length, value.length);
    return el;
  };
  // Only on the address it was meant for. A page without encryption (a router at home, an old forum) gets only what was saved
  // without it: that is the main process's rule, and its card says so. An https frame inside an http page gets nothing.
  const allowed = (m) => !!m && m.origin === location.origin && (isSecureContext || location.protocol === 'http:');
  // A field that the person can't see from the one they were in gets nothing.
  const nearby = (el) => !last || !last.isConnected || Math.abs(el.getBoundingClientRect().top - last.getBoundingClientRect().top) < 800;
  const target = (want) => { const list = groups(); return (last && list.find((g) => g.user === last || g.run.includes(last))) || list.find(want) || null; };
  // The person may also ask from the menu of a field that was taken for something else, or for nothing: then that field gets it.
  const odd = (g) => { const el = active(); return el && isField(el) && !(g && (g.user === el || g.run.includes(el))) ? el : null; };
  const ready = (el) => !!el && el.isConnected && !el.disabled && shown(el) && nearby(el);
  const answer = (user, pass) => {
    tell();
    // A moment later, when the page has had its say: an honest answer.
    setTimeout(() => ipcRenderer.send('pw:filled', { user: !!(user && user.value), pass: !!(pass && pass.value) }), 60);
  };

  ipcRenderer.on('pw:fill', (_e, m) => {
    if (!allowed(m)) return answer(null, null);
    const g = target((x) => x.cur && !x.fresh) || target((x) => x.step && !x.quiet);
    const here = odd(g);
    let user = null, pass = null;
    const name = g ? g.user : here && !isPass(here) ? here : null;
    if (typeof m.user === 'string' && ready(name) && !name.readOnly) user = put(name, m.user);
    // Not into "new password", unless that is the very field the person is in.
    const to = here && isPass(here) ? here : g && (g.cur || (g.run.includes(last) ? last : null));
    if (typeof m.pass === 'string' && m.pass && ready(to)) pass = put(to, m.pass);
    answer(user, pass);
  });
  ipcRenderer.on('pw:new', (_e, m) => {
    if (!allowed(m) || typeof m.pass !== 'string' || !m.pass) return answer(null, null);
    const g = target((x) => x.fresh);
    const el = active();
    const asked = el && isField(el) && isPass(el) && !(g && (g.fresh === el || g.again === el)) ? [el] : null;
    const to = (asked || (g ? [g.fresh, g.again] : [])).filter(ready);
    to.forEach((x) => put(x, m.pass));
    given = m.pass;
    // Some pages cut what is too long for them: then the shorter one is the password.
    const cut = () => { const v = to[0] ? to[0].value : ''; if (v && v !== m.pass && m.pass.startsWith(v)) { to.forEach((x) => typed.set(x, v)); ipcRenderer.send('pw:cut', { length: v.length }); } };
    cut();
    setTimeout(cut, 60);
    answer(null, to[0]);
  });

  // ---------- watching the page ----------
  const QUICK = 300;
  let gap = QUICK;
  let timer = 0;
  let some = false;     // the last look found something to sign in with
  let told = '';
  const sized = new WeakSet();
  let sizes = null;     // tells when a hidden field gets a size, or loses it

  const listen = (root) => {
    root.addEventListener('focusin', onFocus, true);
    root.addEventListener('focusout', onBlur, true);
    root.addEventListener('submit', onSubmit, true);
  };
  const listenAll = () => {
    listen(window);
    window.addEventListener('pointerdown', onTap, true);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('keyup', onKeyUp, true);
    window.addEventListener('input', onInput, true);
    window.addEventListener('click', onClick, true);
    window.addEventListener('pagehide', onLeave, true);
  };

  // After the first change the observer rests until the next look, so a page that changes sixty times a second pays for one.
  const watcher = new MutationObserver(() => { watcher.disconnect(); later(); });
  const later = () => { if (!timer) timer = setTimeout(look, gap); };
  // Whatever a click opens is noticed soon.
  const hurry = () => { clearTimeout(timer); timer = 0; gap = QUICK; later(); };

  // Custom elements and their open shadow roots. XPath walks the page without making an object for every element of it.
  const seek = () => {
    for (const r of roots) if (!r.host.isConnected) roots.delete(r);
    const dash = document.evaluate("//*[contains(local-name(), '-')]", document, null, XPathResult.ORDERED_NODE_SNAPSHOT_TYPE, null);
    const add = (el) => { const r = el.shadowRoot; if (r) { roots.add(r); r.querySelectorAll('*').forEach(add); } };
    for (let i = 0; i < dash.snapshotLength; i++) add(dash.snapshotItem(i));
    for (const r of roots) if (r.querySelector('input')) listen(r);
  };

  const look = () => {
    timer = 0;
    const start = performance.now();
    listenAll(); // document.open() takes the listeners away; adding one twice does nothing
    seek();
    [document, ...roots].forEach((r) => watcher.observe(r, { childList: true, subtree: true }));
    const all = fields();
    const list = all.length ? groups() : [];
    for (const el of typed.keys()) if (!el.isConnected) typed.delete(el);
    all.filter((x) => isPass(x) || (all.length <= 60 && rank(x) > 0)).slice(0, 20).forEach((x) => {
      if (sized.has(x)) return;
      sized.add(x);
      sizes = sizes || new ResizeObserver(later);
      sizes.observe(x);
    });
    some = list.length > 0;
    if (act && !act.done && act.near && !(act.el.isConnected && shown(act.el))) finish();
    const pass = list.filter((g) => g.run.length);
    const s = { pass: pass.length > 0, user: list.some((g) => g.user && !g.fresh && !g.quiet), fresh: pass.length > 0 && pass.every((g) => g.fresh) };
    // Every password came filled in by the page: that is a page of settings (Wi-Fi in a router), not a sign-in that failed.
    if (pass.length && pass.every((g) => g.run.every((x) => x.value && !typed.has(x)))) s.set = true;
    // A sign-in and a sign-up side by side: whichever was sent, it is still there.
    if (!s.fresh && pass.some((g) => g.fresh)) s.both = true;
    if (s.fresh && waits) s.empty = pass.every((g) => g.run.every((x) => !x.value)); // the form took the new password and emptied itself
    const sig = JSON.stringify(s);
    if (sig !== (told || '{"pass":false,"user":false,"fresh":false}')) { told = sig; ipcRenderer.send('pw:state', s); }
    if (field) { if (field.isConnected) tell(); else { field = null; follow(null); hush(); } }
    // A page that never rests and has nothing for us is looked at less and less; a click brings the pace back.
    gap = Math.max(some ? QUICK : Math.min(2000, gap * 1.5), Math.min(3000, (performance.now() - start) * 100));
  };

  listenAll();
  if (window.navigation) {
    navigation.addEventListener('navigate', (e) => {
      if (act && !act.done && (act.near || !e.destination.sameDocument)) finish();
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => { timer = setTimeout(look, 60); }, { once: true });
  else later();
}
