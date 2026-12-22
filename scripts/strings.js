'use strict';
// Every phrase the interface can show, found in the sources. Used by check.js: a phrase without a translation is an error.
const fs = require('fs');
const path = require('path');
const SRC = path.join(__dirname, '..', 'src');
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
const un = (s) => s.replace(/\\u([0-9a-f]{4})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))).replace(/\\n/g, '\n').replace(/\\(.)/g, '$1');

function phrases() {
  const one = new Map(), many = new Map();
  const put = (m, k, f) => { if (!m.has(k)) m.set(k, path.basename(f)); };
  for (const f of walk(SRC).filter((x) => /\.(js|html)$/.test(x) && !/(icons|i18n)\.js$|lang[\\/]/.test(x))) {
    const s = fs.readFileSync(f, 'utf8');
    for (const m of s.matchAll(/(?<![\w.$])(?:C\.|L\.|Kit\.)?[tT]\('((?:[^'\\]|\\.)+)'/g)) put(one, un(m[1]), f);
    for (const m of s.matchAll(/data-t(?:-title|-ph|-label)?="([^"]+)"/g)) put(one, m[1], f);
    for (const m of s.matchAll(/\bn\([^()]*(?:\([^()]*\)[^()]*)*, '((?:[^'\\]|\\.)+)'\)/g)) put(many, un(m[1]), f);
    // Phrases kept in tables and builders: settings rows, permissions, commands, themes.
    if (/pages[\\/]settings\.js$/.test(f)) {
      for (const m of s.matchAll(/\b(?:sw|seg|sel|go|title|h3|text|listOf)\(((?:[^'()]*'(?:[^'\\]|\\.)*')+)/g)) for (const q of m[1].matchAll(/'((?:[^'\\]|\\.)*)'/g)) if (/^[A-ZА-Я]/.test(q[1])) put(one, un(q[1]), f);
      for (const m of s.matchAll(/\['[\w ]+', '((?:[^'\\]|\\.)+)'\]/g)) if (!/^\d/.test(m[1])) put(one, un(m[1]), f);
      for (const m of s.matchAll(/, '([A-Z][^']*[.!])'\)/g)) put(one, un(m[1]), f);
      for (const m of s.matchAll(/(?:calm|balanced|strict): '([A-Z][^']+)'/g)) put(one, m[1], f);
      for (const m of s.matchAll(/\['([A-Z][^']+)', (?:\[\[)?'/g)) put(one, un(m[1]), f);
      for (const m of s.matchAll(/'[fi]-[\w-]+', '([^']+)', '([^']+)'\]/g)) { put(one, m[1], f); put(one, m[2], f); }
      for (const m of s.matchAll(/(?:mic|cam|camMic|geo|notify|midi|clipboard|idle|files|lan): '([^']+)'/g)) put(one, m[1], f);
    }
    if (/nav\.js$/.test(f)) for (const m of s.matchAll(/'i-[\w-]+', '([^']+)'\]/g)) put(one, m[1], f);
    if (/overlay\.js$/.test(f)) { for (const m of s.matchAll(/\['i-[\w-]+', '([a-z][^']+)', '([^']+)'\]/g)) { put(one, m[1], f); put(one, m[2], f); } for (const m of s.matchAll(/\['[\w-]+', '([A-Z][^']+)', 'i-/g)) put(one, m[1], f); }
    if (/shell\.js$/.test(f) && /renderer/.test(f)) for (const m of s.matchAll(/\['[fi]-[\w-]+', '([A-Z][^']+)'\]/g)) put(one, m[1], f);
    if (/theme\.js$/.test(f)) { for (const m of s.matchAll(/name: '([^']+)'/g)) put(one, m[1], f); for (const m of s.matchAll(/^ {4}(?:[a-z]+: \['#.*)$/gm)) for (const q of m[0].matchAll(/([a-z]+): \['#/g)) put(one, q[1], f); }
    if (/omni\.js$/.test(f)) for (const m of s.matchAll(/title: '([^']+)', keys/g)) put(one, m[1], f);
    if (/today\.js$/.test(f)) { for (const m of s.matchAll(/\['[a-z]+', '([A-Z][^']+)'\]/g)) put(one, m[1], f); for (const m of s.matchAll(/(?:row|sw)\('(?:\w+', ')?([A-Z][^']+)'/g)) put(one, m[1], f); }
    if (/error\.js$/.test(f)) for (const m of s.matchAll(/'-\d+': '([^']+)'/g)) put(one, m[1], f);
    if (/tabs\.js$/.test(f)) { for (const m of s.matchAll(/(?:today|settings|history|favourites|home|work|cinema|play): '([A-Z][^']+)'/g)) put(one, m[1], f); }
    if (/sun\.js$/.test(f)) for (const m of s.matchAll(/name: '([^']+)', lat/g)) put(one, m[1], f);
    for (const m of s.matchAll(/data-title="([^"]+)"/g)) put(one, m[1], f);
  }
  return { one, many };
}
module.exports = { phrases };
if (require.main === module) { const p = phrases(); console.log([...p.one.keys()].map((k) => JSON.stringify(k)).join('\n')); console.log('--- many'); console.log([...p.many.keys()].map((k) => JSON.stringify(k)).join('\n')); }
