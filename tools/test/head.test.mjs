// Exercises the changed head-region logic straight out of index.html with a tiny fake DOM (no deps).
import fs from 'node:fs';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, loadData, onPage, QA_NOTE } from '../build-llms.mjs';
const FILE = process.argv[2] || fileURLToPath(new URL('../../index.html', import.meta.url));   // node tools/test/head.test.mjs [index.html]
const html = fs.readFileSync(FILE, 'utf8');
const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
const helpers = scripts.find(s => s.includes('function wireVersionCycler'));
const fnSrc = name => { const i = helpers.indexOf(`function ${name}(`); let d = 0, j = helpers.indexOf('{', i);
  for (; j < helpers.length; j++) { if (helpers[j] === '{') d++; else if (helpers[j] === '}' && --d === 0) break; } return helpers.slice(i, j + 1); };
const between = (a, b) => helpers.slice(helpers.indexOf(a), helpers.indexOf(b));

// ── fake DOM ──
function makeEl(tag, id) {
  const el = { tag, id, attrs: {}, listeners: {}, children: [], classList: { add: c => (el.cls = (el.cls || '') + ' ' + c) }, dataset: {}, style: {},
    setAttribute(k, v) { this.attrs[k] = String(v); }, getAttribute(k) { return this.attrs[k] ?? null; },
    addEventListener(t, f) { (this.listeners[t] ||= []).push(f); }, focus() { doc.activeElement = this; },
    appendChild(c) { this.children.push(c); c.parent = this; return c; }, removeChild(c) { this.children.splice(this.children.indexOf(c), 1); },
    get firstChild() { return this.children[0]; },
    remove() { if (this.parent) this.parent.removeChild(this); this.removed = true; },
    click() { (this.listeners.click || []).forEach(f => f({ currentTarget: this })); },
    _sub: {}, querySelector(sel) { return (this._sub[sel] ||= makeEl(sel)); },
    querySelectorAll() { return []; } };
  return el;
}
const docListeners = {};
const doc = { activeElement: null, body: makeEl('body'), els: {},
  getElementById(id) { return this.els[id] || null; }, createElement: t => makeEl(t),
  querySelector: () => null,
  addEventListener(t, f) { (docListeners[t] ||= new Set()).add(f); }, removeEventListener(t, f) { docListeners[t]?.delete(f); } };
const key = k => [...(docListeners.keydown || [])].forEach(f => f({ key: k }));

// ── version cycler ──
doc.els['version-top'] = makeEl('button', 'version-top'); doc.els['version-bottom'] = makeEl('button', 'version-bottom');
new Function('document', fnSrc('wireVersionCycler') + '\nwireVersionCycler();')(doc);
const top = doc.els['version-top'];
top.focus(); top.click();
const pop = doc.body.children[0];
assert.ok(pop && pop.className === 'vpop', 'popup opens on click');
const links = [...pop.innerHTML.matchAll(/<a href="([^"]+)"[^>]*>→ ([^<]+)<\/a>/g)].map(m => [m[2], m[1]]);
assert.deepEqual(links, [['2026.2', 'index_2026_2.html'], ['2026.1', 'index_2026.html'], ['2024', 'index_2024.html'], ['2023', 'index_2023.html'], ['2017', 'index_2017.html']], 'all versions listed at once, 2026.2 first');
assert.match(pop.innerHTML, /<button type="button" class="close"/, 'real close button');
assert.equal(pop.attrs.role, 'dialog'); assert.equal(top.attrs['aria-expanded'], 'true');
assert.equal(doc.activeElement, pop._sub.a, 'focus moves to the first link');
assert.ok(!/setInterval/.test(fnSrc('wireVersionCycler')), 'no rotating timer');
key('Escape');
assert.ok(pop.removed, 'Escape closes'); assert.equal(doc.activeElement, top, 'focus returns to trigger');
assert.equal(top.attrs['aria-expanded'], 'false'); assert.equal(docListeners.keydown.size, 0, 'keydown listener removed');
const bottom = doc.els['version-bottom']; bottom.click();
const pop2 = doc.body.children.at(-1); pop2._sub['.close'].click();
assert.ok(pop2.removed, 'close button closes'); assert.equal(doc.activeElement, bottom, 'focus back to footer trigger');
bottom.click(); bottom.click(); assert.equal(doc.body.children.filter(c => !c.removed).length, 0, 'second click toggles closed');
console.log('ok  version cycler: 5 links, Escape/close button close, focus returns');

// ── consoles under reduced motion ──
for (const REDUCED of [true, false]) {
  let intervals = 0, watched = 0;
  doc.els['term-stream'] = makeEl('div'); doc.els['finetune-panel'] = makeEl('div');
  const run = new Function('document', 'REDUCED', 'watchVisible', 'requestAnimationFrame', 'setInterval', 'clearInterval',
    between('const TERM_LINES', '/* ═════════════════════ 04 · experience') + '\nstartTerminalLoop(); startFinetuneLoop();');
  run(doc, REDUCED, (el, cb) => { watched++; cb(true); }, f => f(), () => ++intervals, () => {});
  assert.equal(doc.els['term-stream'].children.length, 5, 'terminal renders its first frame');
  assert.match(doc.els['finetune-panel'].innerHTML, /exp-042/, 'fine-tune renders its first frame (exp-042)');
  assert.equal(intervals, REDUCED ? 0 : 2, `intervals with REDUCED=${REDUCED}`);
  console.log(`ok  consoles REDUCED=${REDUCED}: one frame each, ${intervals} intervals, ${watched} watchers`);
}

// ── boot: new key, plays once per version ──
{
  const store = { dalindev_booted_2026_2: '1' }; let removed = 0, timers = [];
  const boot = makeEl('div', 'boot'); boot.remove = () => removed++; doc.els.boot = boot;
  const ls = { getItem: k => store[k] ?? null, setItem: (k, v) => (store[k] = v) };
  const runBoot = new Function('document', 'localStorage', 'window', 'REDUCED', 'setTimeout', fnSrc('runBoot') + '\nrunBoot();');
  runBoot(doc, ls, { location: 'https://dalin.dev/' }, false, (f, ms) => timers.push(f));
  assert.equal(removed, 0, 'a 2026.2 visitor sees the 2026.3 boot once');
  timers.forEach(f => f()); timers.forEach(f => f());
  assert.equal(store.dalindev_booted_2026_3, '1', 'new key stored');
  removed = 0; runBoot(doc, ls, { location: 'https://dalin.dev/' }, false, () => {});
  assert.equal(removed, 1, 'second visit skips it');
  console.log('ok  boot key dalindev_booted_2026_3');
}

// ── static markup ──
assert.match(html, /<noscript>[\s\S]*?\.boot \{ display: none; \}[\s\S]*?<\/noscript>/, 'no-JS hides the boot overlay');
assert.ok(html.indexOf('<a class="skip" href="#ask">') < html.indexOf('id="boot"'), 'skip link first in body');
assert.match(html, /<link rel="alternate" type="text\/markdown" href="\/llms.txt"/);
const desc = html.match(/<meta name="description"\s+content="([^"]*)"/)[1];
assert.ok(desc.length <= 155, 'description ' + desc.length);
for (const t of ['og:site_name', 'og:image:alt', 'twitter:card', 'twitter:title', 'twitter:description']) assert.ok(html.includes(`"${t}"`), t);
assert.ok(!/wght@300/.test(html) && /media="print" onload="this.media='all'"/.test(html), 'fonts non-blocking, no 300');
const ld = JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
assert.equal(ld['@context'], 'https://schema.org'); assert.ok(ld.image && ld.description && ld.email && ld.knowsAbout.length >= 10);
assert.equal(ld.description, desc, 'JSON-LD description = meta description');
console.log(`ok  markup: description ${desc.length} chars, JSON-LD knowsAbout ${ld.knowsAbout.length}`);

// ── llms.txt from the page's real data ──
const S = loadData(html);
const txt = build(html);
assert.equal(txt, fs.readFileSync(new URL('../../llms.txt', import.meta.url), 'utf8'), 'llms.txt is stale: run node tools/build-llms.mjs');
for (const r of S.ROLES) { assert.ok(txt.includes(`### ${r.name} · ${r.title}`), r.name); assert.ok(txt.includes(r.period));
  for (const b of r.bullets) assert.ok(txt.includes(b[1]), r.id + ' bullet'); }
for (const p of S.PROJECTS) { assert.ok(txt.includes(`### ${p.name}`) && txt.includes(p.desc), p.id); if (p.url) assert.ok(txt.includes(p.url)); }
for (const s of S.SKILLS) assert.ok(txt.includes(`**${s.name}**: ${s.ev}`), s.id);
assert.ok(!/\]\(#/.test(txt), 'llms.txt keeps an in-page link such as (#how), which goes nowhere in the text file');
for (const k of S.KB) assert.ok(txt.includes(onPage(k.a)), k.id);
// the answers are written for the page; in the text file nothing is "below" them, and every link has to work from elsewhere
const qa = txt.slice(txt.indexOf('\n## Questions and answers\n'));
assert.ok(qa.length > 1 && txt.includes('\n## Questions and answers\n'), 'llms.txt has no "## Questions and answers" section');
const BELOW = /(?:^|[^\p{L}])(?:below|further down)\b/iu, below = qa.split('\n').filter(l => BELOW.test(l)).length;
assert.equal(below, 0, `${below} answers in llms.txt point at something "below", which the text file does not have: add the phrase to onPage() in tools/build-llms.mjs`);
assert.ok(['See Below.', 'see further down.', 'The map (below) has more.', 'Below is my map.', 'See the map—below—for more.'].every(t => BELOW.test(t)) && !BELOW.test('the office on the page') && !BELOW.test('a seebelow note'),
  'the "below" check no longer reads a capital, "further down", or the word at the start of a line, in brackets or between dashes');
assert.ok(!/↓\s*\]\(/.test(txt), 'a link in llms.txt ends in "↓", which points down a page the reader is not on: onPage() in tools/build-llms.mjs takes it off');
// they speak to a visitor of the page, and in some of them "I" is the model: the section says so before its first answer
assert.ok(qa.startsWith(`\n## Questions and answers\n\n${QA_NOTE}\n\n### `), 'llms.txt no longer says how to read the answers, right under "## Questions and answers"');
// what it says, clause by clause: a note that named the same words and said the opposite would pass a check for the words alone
for (const [what, re] of [['who the answers speak to', /They speak to a visitor of https:\/\/dalin\.dev:/], ['that "this page" and "here" mean that page', /"this page" and "here" mean that page\b/],
  ['that "your browser" is the visitor\'s', /"your browser" is the visitor's\./], ['that "I" is the model where an answer speaks of Dalin in the third person', /Where an answer speaks of Dalin in the third person, "I" is the model\./]])
  assert.ok(re.test(QA_NOTE), `the note above the answers in llms.txt no longer says ${what}`);
const speaks = S.KB.filter(k => /\bDalin(?:'s)?\b/.test(k.a) && /\bI(?:'m|'d|'ve)?\b/.test(k.a) && !/\bI'm Dalin\b/.test(k.a)).length;
assert.ok(speaks >= 3 && /\bthis page\b/.test(qa.slice(QA_NOTE.length + 30)), `the note above the answers explains "I" and "this page", but ${speaks} answers speak as the model and name Dalin: is it still needed?`);
const ids = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map(m => m[1])), anchors = [...txt.matchAll(/https:\/\/dalin\.dev\/#([\w-]*)/g)].map(m => m[1]);
assert.ok(anchors.length >= 5, `llms.txt links to ${anchors.length} places on the page`);
assert.deepEqual(anchors.filter(a => !ids.has(a)), [], 'llms.txt links to a part of the page that has no such id');
assert.deepEqual([...txt.matchAll(/\]\(([^)]*)\)/g)].map(m => m[1]).filter(u => !/^(https?:|mailto:)/.test(u)), [], 'llms.txt keeps a link that only works from the page');
for (const [, sec] of qa.matchAll(/\bthe (\w+) section above\b/gi)) assert.ok(txt.indexOf(`\n## ${sec}\n`) >= 0 && txt.indexOf(`\n## ${sec}\n`) < txt.indexOf('\n## Questions and answers\n'), `an answer points at the ${sec} section above, and llms.txt has none there`);
// onPage() on its own: each kind of link and each place it knows
assert.equal(onPage('[a](#how) [b](cv.pdf) [c](/x) [d](https://e.org) [f](mailto:g@h.i)'), '[a](https://dalin.dev/#how) [b](https://dalin.dev/cv.pdf) [c](https://dalin.dev/x) [d](https://e.org) [f](mailto:g@h.i)');
assert.equal(onPage('[How it works ↓](#how) and cost ↓ 200× and [down↓](https://e.org)'), '[How it works](https://dalin.dev/#how) and cost ↓ 200× and [down](https://e.org)');   // an arrow at the end of a link's text goes; one in a sentence stays
assert.equal(onPage('See the office below. The knowledge map below has it. The 👍 button below. The Experience section below.'),
  'See the office on the page (https://dalin.dev/#office). The knowledge map on the page (https://dalin.dev/#map) has it. The 👍 button on the page (https://dalin.dev/#ask). The Experience section above.');
assert.ok(txt.includes('[Composable UI](https://composable.com/composable-ui)'), 'markdown links kept');
for (const c of ['linkedin.com/in/dalinhuang', 'github.com/dalindev', 'dhuan023@gmail.com', 'Dalin_Huang_Resume_2026.pdf']) assert.ok(txt.includes(c), c);
// re-reads fresh data: a changed answer shows up without touching the script
const changed = html.replace(S.KB[0].a, 'FRESH ANSWER TEXT');
assert.ok(build(changed).includes('FRESH ANSWER TEXT'));
// ── file paths: URL.pathname keeps a space as %20, so a checkout path with one would break every default ──
const TOOLS = fileURLToPath(new URL('..', import.meta.url));
const code = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? (/-test$/.test(e.name) ? [] : code(path.join(dir, e.name)))   // the question sets are data, and one stays unread
  : /\.[cm]?js$/.test(e.name) ? [path.join(dir, e.name)] : []);
const srcs = code(TOOLS);
// any read of a pathname counts: in one expression or two (const u = new URL(…); u.pathname), by its name in brackets, or taken
// apart (const { pathname } = new URL(…), also nested, in a parameter list or in a for…of). Comments and this check's own patterns do not
const P = 'path' + 'name', reads = [new RegExp('[\\w)\\]]\\s*\\??\\.\\s*' + P + '\\b'), new RegExp('\\[\\s*[\'"`]' + P + '[\'"`]\\s*\\]'),
  new RegExp('\\{[^{}]*\\b' + P + '\\b[^{}]*\\}(?:\\s*\\})*\\s*(?:=[^=>]|\\)\\s*(?:=>|\\{)|of\\b)')];
const noComments = s => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/[^\n]*/g, '$1'), readsPath = s => reads.some(re => re.test(noComments(s)));
for (const [src, want] of [[`const p = new URL(x).${P};`, true], [`const u = new URL(x);\nfs.readFileSync(u.${P});`, true], [`const { ${P} } = new URL(x);`, true],
  [`const { href, ${P}: p } = u;`, true], [`let {${P}}=new URL(x)`, true], [`const p = u["${P}"];`, true], [`const p = new URL(x)[ '${P}' ];`, true], [`urls.map(({ ${P} }) => 1);`, true], [`for (const { ${P} } of urls) f();`, true],
  [`const { a: { ${P} } } = o;`, true], [`function f({ ${P} }) { }`, true], [`const p = new URL(x)?.${P};`, true], [`const p = new URL(x)\n  .${P};`, true], [`const p = u .${P};`, true], [`const p = u. ${P};`, true], [`const p = fileURLToPath(new URL(x));`, false], [`// u.${P}\nconst a = 1;`, false], [`const o = { ${P} };`, false]])
  assert.equal(readsPath(src), want, `the file-path check ${want ? 'misses' : 'flags'}: ${src}`);
assert.deepEqual(srcs.filter(f => readsPath(fs.readFileSync(f, 'utf8'))).map(f => path.relative(TOOLS, f)), [], 'a file path built from the pathname of a URL: use fileURLToPath');
console.log(`ok  file paths: none of ${srcs.length} scripts under tools/ builds a file path from the pathname of a URL`);
console.log(`ok  llms.txt: ${S.ROLES.length} roles, ${S.PROJECTS.length} projects, ${S.SKILLS.length} skills, ${S.KB.length} answers; regenerates from fresh data`);
