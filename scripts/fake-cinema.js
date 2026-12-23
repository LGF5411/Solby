'use strict';
// Stands in for solby-cinema.exe in the checks: speaks the same lines, shows nothing. What it was told goes to SOLBY_FILM_LOG;
// {"c":"say","m":{…}} makes it say m, as if the film's page had done something.
const fs = require('fs');
const readline = require('readline');
const say = (e, id, more) => process.stdout.write(JSON.stringify(Object.assign({ e, id }, more)) + '\n');
const log = process.env.SOLBY_FILM_LOG;

const missing = !!log && fs.existsSync(log + '.missing');
say('hello', undefined, { engine: missing ? null : '158.0' });
readline.createInterface({ input: process.stdin }).on('line', (l) => {
  const m = JSON.parse(l);
  if (log) fs.appendFileSync(log, l + '\n');
  const arrive = (url) => {
    say('loading', m.id, { on: true });
    say('url', m.id, { url });
    say('title', m.id, { text: 'Film of ' + new URL(url).hostname });
    say('loading', m.id, { on: false, ok: true });
  };
  if (missing && (m.c === 'start' || m.c === 'open')) say('failed', m.id, { text: 'WebView2RuntimeNotFoundException' });
  else if (m.c === 'start') { fs.mkdirSync(m.data, { recursive: true }); fs.writeFileSync(m.data + '/profile', 'x'); say('ready'); }
  else if (m.c === 'open') { say('opened', m.id); arrive(m.url); }
  else if (m.c === 'go') arrive(m.url);
  else if (m.c === 'focus') say('focus', m.id, { on: true });
  else if (m.c === 'close') say('gone', m.id);
  else if (m.c === 'say') say(m.m.e, m.id, m.m);
  else if (m.c === 'die') process.exit(3);
}).on('close', () => process.exit(0));
