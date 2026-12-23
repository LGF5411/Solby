// Words of the interface. English phrases are the keys, so the code reads like the screen; other languages live in lang/*.js.
// Works in the main process (require) and in Solby's pages, where all files arrive as one i18n.js (see session.js).
(function (root) {
  var ONE = {};
  var MANY = {
    en: {
      tab: ['tab', 'tabs'], 'tab asleep': ['tab asleep', 'tabs asleep'], 'tab slept': ['tab slept', 'tabs slept'], 'tab rested': ['tab is resting in Yesterday', 'tabs are resting in Yesterday'],
      'ad or tracker blocked': ['ad or tracker blocked', 'ads and trackers blocked'], 'download waited, running again': ['download waited, running again', 'downloads waited, running again'],
      'download is still running': ['download is still running', 'downloads are still running'], site: ['site', 'sites'], bookmark: ['bookmark', 'bookmarks'], link: ['link', 'links'], item: ['item', 'items'],
      'link was added': ['link was added', 'links were added'], 'page in history': ['page in history', 'pages in history'],
      password: ['password', 'passwords'], 'more account has': ['more account has', 'more accounts have'], leaked: ['leaked', 'leaked'], repeated: ['repeated', 'repeated'], weak: ['weak', 'weak']
    }
  };
  // Phrases that are the same in every language, or need another English text than their key.
  var EN = { 'Yesterday (day)': 'Yesterday' };
  var missing = {};
  var api = {
    LANGS: ['en'], missing: missing,
    add: function (lang, one, many) { ONE[lang] = one; MANY[lang] = many; if (api.LANGS.indexOf(lang) < 0) api.LANGS.push(lang); },
    dict: function (lang) { return { one: ONE[lang] || {}, many: MANY[lang] || {} }; },
    make: function (lang) {
      var one = ONE[lang] || {}, many = MANY[lang] || MANY.en;
      var rule = null;
      try { rule = new Intl.PluralRules(lang); } catch (e) { /* English rule below */ }
      return {
        t: function (s, v) {
          var x = Object.prototype.hasOwnProperty.call(one, s) ? one[s] : EN[s] || s;
          if (lang !== 'en' && x === s && !Object.prototype.hasOwnProperty.call(one, s)) missing[s] = 1;
          return v ? x.replace(/\{(\w+)\}/g, function (m, k) { return v[k] == null ? '' : String(v[k]); }) : x;
        },
        n: function (c, s) {
          var f = many[s] || MANY.en[s];
          if (!f) { missing['# ' + s] = 1; return c + ' ' + s; }
          var k = rule ? rule.select(c) : c === 1 ? 'one' : 'other';
          var i = f.length > 2 ? { one: 0, few: 1, many: 2, other: 1 }[k] : k === 'one' ? 0 : 1;
          return c + ' ' + f[i];
        }
      };
    }
  };
  root.SolbyI18n = api;
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
    ['ru', 'uk', 'et'].forEach(function (l) { try { require('./lang/' + l)(api); } catch (e) { if (e.code !== 'MODULE_NOT_FOUND') throw e; } });
  }
})(typeof window === 'object' ? window : globalThis);
