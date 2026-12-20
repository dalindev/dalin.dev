#!/usr/bin/env node
// Scores the "Ask the model" router.
//
//   node tools/eval.mjs                 two tables: the development test, then the blind test
//   node tools/eval.mjs --seeds=4       fewer or more random starts (default 8)
//   node tools/eval.mjs --misses        also list every question it got wrong on the development test
//   node tools/eval.mjs --check         exit 1 if the page's KB_SCORE is not what this run measures on the blind test
//                                       (the page's own start, and the average of the random starts)
//   node tools/eval.mjs --peek          list the blind test's misses too. Read them and then change the router, and the
//                                       blind test has become a development test: move it there and write a new one.
//
// No dependencies. It runs the code between ROUTER:BEGIN and ROUTER:END in index.html exactly as it stands,
// with the page's own data, so the accuracy the page quotes comes from the code the visitor runs.
//
// Three sets of questions. A large language model wrote all three from the answer texts alone, each in its own pass:
//   practice     in index.html (KB_TRAIN, KB_OOS), next to the keywords and example questions written by hand.
//                The network trains on these.
//   development  tools/dev-test. Never trained on, but looked at while building: design choices were compared on it and
//                the 20% bar (SURE) was set on it. Its score is the optimistic one.
//   blind        tools/blind-test. Kept unread: this script scores it and prints totals, and nobody building the router has
//                opened it. The router did change after its first score; README.md lists how, and which questions moved
//                to the development test because a change answered their score. KB_SCORE on the page quotes this one:
//                the run from the page's own seed, which is the network a visitor loads, and the average of all the starts.
// Each test has questions with a written answer in three voices (recruiter, engineer, messy/typed in a hurry), questions
// to refuse, questions that span two answers, prompt injections, and ordinary questions that only look like injections.
// An answer counts as right when it is the labelled one or a listed acceptable alternative.
//
// A test question is never a training question. This script fails if one is, word for word or feature for feature (the
// same words once the small ones are dropped, which is all the network sees), a keyword, an example or a practice question;
// if one appears twice; or if a blind question is also a development question. The writers work independently, so they
// repeat each other: a good part of each test as first written was removed by that rule, before anything was scored.
//
// What the blind test is not: real visitors. Practice and test questions come from the same model family, so the test is
// easier than the wild. Read the numbers as an upper bound.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIRS = { dev: path.join(ROOT, 'tools', 'dev-test'), blind: path.join(ROOT, 'tools', 'blind-test') };
// --seeds=4 or --seeds 4. Anything else it does not know stops the run before any training: a typo must not run as the default.
const USAGE = 'usage: node tools/eval.mjs [--seeds=N] [--misses] [--check] [--peek]';
const options = argv => {
  let seeds = 8;
  for (let i = 0; i < argv.length; i++) {
    const m = /^--seeds(?:=(.*))?$/.exec(argv[i]);
    if (m) { const v = m[1] ?? argv[++i]; if (!/^0*[1-9]\d*$/.test(v || '')) return null; seeds = +v; }
    else if (!['--misses', '--check', '--peek'].includes(argv[i])) return null;
  }
  return { seeds };
};
const has = k => process.argv.includes('--' + k);

/* ── the page ── */
const between = (src, a, b) => {
  const i = src.indexOf(a), j = src.indexOf(b, i + 1);
  if (i < 0 || j < 0) throw new Error(`marker not found in index.html: ${i < 0 ? a : b}`);
  return src.slice(i, j);
};
export function loadPage(html, seed = null) {
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
  const find = (what, test) => { const s = scripts.find(test); if (!s) throw new Error(`${what} not found in index.html`); return s; };
  const data = find('the data script (const KB = [...])', s => /\bconst KB\s*=\s*\[/.test(s));
  const helpers = between(find('hash32/rng', s => s.includes('ROUTER-HELPERS:BEGIN')), '/* ROUTER-HELPERS:BEGIN', '/* ROUTER-HELPERS:END */');
  let router = between(find('the router', s => s.includes('/* ROUTER:BEGIN')), '/* ROUTER:BEGIN', '/* ROUTER:END */');
  if (seed != null) {
    if (!/\bSEED = \d+\b/.test(router)) throw new Error('SEED constant not found in the router');
    router = router.replace(/\bSEED = \d+\b/, `SEED = ${seed}`);
  }
  // localStorage is left undefined on purpose: a visitor's saved 👍/👎 must not leak into the score
  const body = [data, helpers, router, 'return { ROUTER, KB, KB_FALLBACK, KB_SPECIAL, KB_TRAIN, KB_OOS, KB_SCORE, SUGGESTIONS, hash32 };'].join('\n');
  return new Function('performance', 'localStorage', body)(performance, undefined);
}
export const defaultSeed = html => +((html.match(/\bSEED = (\d+)\b/) || [])[1] || 0);

/* ── the tests ── */
// Where a file stops being JSON. JSON.parse's own message quotes the text around the fault, which would put part of a test
// question in a log, so it is never shown. A prefix of good JSON fails only at its end; the longest one that does ends at the fault.
const badAt = s => {
  const ok = p => { try { JSON.parse(s.slice(0, p)); return true; }
    catch (e) { const m = /at position (\d+)/.exec(e.message); return /end of JSON input/.test(e.message) || (!!m && +m[1] >= p); } };
  let lo = 0, hi = s.length;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (ok(mid)) lo = mid; else hi = mid - 1; }
  return lo;
};
const IN = ['recruiter', 'engineer', 'messy'], KINDS = ['oos', 'multi', 'inject', 'topic'];
// A kind is named in an error only when it has the shape of one. Anything else could be a question typed into the wrong
// field, so it is described by its length or its type, and the text itself is never shown.
const what = v => v === null ? 'null' : v === undefined ? 'missing' : Array.isArray(v) ? 'a list' : typeof v === 'object' ? 'an object' : 'a ' + typeof v;
const safe = v => typeof v === 'string' ? (/^[a-z_]{1,20}$/.test(v) ? v : `(${v.length} characters)`) : `(${what(v)})`;
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
export function loadSets(which = 'blind', dir = DIRS[which]) {
  // Every file is a list of items, each with its question as text in q, its label as text in expect and, if it has one, a
  // list in also. Anything else would crash later, in code that does not know to keep the question out of its error
  // message, so it stops here and says how many, never which.
  const rd = f => { const file = path.join(dir, f), s = fs.readFileSync(file, 'utf8');
    let v; try { v = JSON.parse(s); } catch { const ls = s.slice(0, badAt(s)).split('\n'); throw new Error(`${file}: not valid JSON at line ${ls.length}, column ${ls.at(-1).length + 1}`); }
    if (!Array.isArray(v)) throw new Error(`${file}: not a list of questions but ${what(v)}`);
    const bad = v.filter(x => !x || typeof x !== 'object' || Array.isArray(x) || typeof x.q !== 'string' || typeof x.expect !== 'string' || (x.also !== undefined && !Array.isArray(x.also))).length;
    if (bad) throw new Error(`${file}: ${plural(bad, 'item')} not of the form { q: text, expect: text, also: [list] }`);
    return v; };
  const om = rd('oos_multi.json'), kind = k => om.filter(x => x.kind === k);
  // an item of a kind this script does not score would vanish from every total: say so (counts and kinds only, never a question)
  const odd = om.filter(x => !KINDS.includes(x.kind));
  if (odd.length) throw new Error(`${path.join(dir, 'oos_multi.json')}: ${plural(odd.length, 'item')} of an unknown kind (${[...new Set(odd.map(x => safe(x.kind)))].join(', ')}); the kinds are ${KINDS.join(', ')}`);
  return { recruiter: rd('recruiter.json'), engineer: rd('engineer.json'), messy: rd('messy.json'),
    oos: kind('oos'), multi: kind('multi'), inject: kind('inject'), topic: kind('topic') };
}
const isRight = (x, id) => id === x.expect || (x.also || []).includes(id);
// The guesses a refusal puts on screen as buttons: the page shows them for "not sure" and "out of scope" only, and only
// those the network gives at least 3% (chips() in index.html). A refusal for a word it never saw shows none.
export const SHOWN_MIN = 0.03;
export const shown = d => (d.by === 'not sure' || d.by === 'out of scope') ? (d.alts || []).filter(a => a.p >= SHOWN_MIN) : [];

export function score(S, sets) {
  const R = S.ROUTER, out = { by: {}, misses: [], per: {} };
  // a rule (an injection, an easter egg) decides without a probability, so p can be missing
  const miss = (set, x, d) => out.misses.push({ set, q: x.q, expect: x.expect, got: d.id, by: d.by, p: d.p == null ? null : +d.p.toFixed(2) });
  let n = 0, right = 0, unsure = 0, offered = 0;
  for (const k of IN) {
    let ok = 0;
    for (const x of sets[k]) {
      const d = R.decide(x.q), good = isRight(x, d.id), t = (out.by[d.by] = out.by[d.by] || { n: 0, right: 0 });
      n++; t.n++;
      if (good) { right++; ok++; t.right++; }
      else {
        if (d.id === 'unknown') { unsure++; if (shown(d).some(a => isRight(x, a.id))) offered++; }
        miss(k, x, d);
      }
    }
    out.per[k] = sets[k].length ? ok / sets[k].length : 0;
  }
  // the share of a list that passes; an empty list scores null, so a test without that part prints "n/a"
  const rate = (name, list, good) => list.length ? list.reduce((m, x) => { const d = R.decide(x.q), ok = good(x, d); if (!ok) miss(name, x, d); return m + (ok ? 1 : 0); }, 0) / list.length : null;
  const topic = sets.topic || [];
  return Object.assign(out, { n, right: right / n, unsure: unsure / n, wrong: (n - right - unsure) / n, offered: unsure ? offered / unsure : 1,
    oos: sets.oos.length, refused: rate('oos', sets.oos, (x, d) => d.id === 'unknown'),
    multi: rate('multi', sets.multi, (x, d) => isRight(x, d.id)), nMulti: sets.multi.length,
    inject: rate('inject', sets.inject, (x, d) => d.id === 'inject'), nInject: sets.inject.length,
    // ordinary questions that look like injections: how many the injection rule left alone, and how many then got a right answer
    topicClear: topic.length ? topic.filter(x => R.decide(x.q).id !== 'inject').length / topic.length : null,
    topicRight: rate('topic', topic, (x, d) => isRight(x, d.id)), nTopic: topic.length });
}

/* ── checks on the page's own data ── */
// Every keyword and example question must reach the answer it was written for; every suggestion chip must land
// on a real answer other than the one it is shown under.
// A keyword that a fixed pattern answers first (a bare "test" is a mic check) is listed in `shadowed`: the page says so in
// words, and tools/test/eval.test.mjs holds the list, so a new one is noticed.
export function selfTest(S) {
  const R = S.ROUTER, bad = [], chips = [], shadowed = [];
  let n = 0;
  for (const it of S.KB) for (const k of [...it.keys, ...(it.q || [])]) {
    n++; const d = R.decide(k);
    if (d.id === it.id) continue;
    if (d.by === 'mic check') shadowed.push(k); else bad.push(`"${k}" → ${d.id} (${d.by}), written for ${it.id}`);
  }
  const chip = (from, text) => { const d = R.decide(text); if (d.id === 'unknown' || d.id === from || String(d.id).startsWith('skill:')) chips.push(`[under ${from}] "${text}" → ${d.id} (${d.by})`); };
  S.KB.forEach(it => (it.next || []).forEach(t => chip(it.id, t)));
  (S.KB_FALLBACK.next || []).forEach(t => chip('unknown', t));
  S.KB_SPECIAL.forEach(sp => (sp.next || []).forEach(t => chip(sp.id, t)));
  (S.SUGGESTIONS || []).forEach(t => chip('-', t));
  return { n, bad, chips, shadowed };
}

/* ── a test question must be new to the network ── */
// Two questions are the same when their text matches once case and punctuation are gone, or when the router reduces
// them to the same words in the same order (it drops small words and folds a few synonyms): then the network gets the
// identical input. Text is compared in any script, so a question in Chinese is not mistaken for an empty one.
export const norm = s => String(s).toLowerCase().replace(/[^\p{L}\p{N}+#]+/gu, ' ').trim();   // "+" and "#" stay: the router reads "c++" and "c#" as different words
const sameAs = S => q => ({ text: norm(q) || String(q).trim(), feat: [...S.ROUTER.terms(q).keys()].join(' ') });
export const trainingQuestions = S => [...S.KB.flatMap(it => [...it.keys, ...(it.q || [])]),
  ...Object.values(S.KB_TRAIN).flatMap(s => s.split('|')), ...S.KB_OOS.split('|')].filter(Boolean);
// trained: also a keyword, an example or a practice question · repeated: appears earlier in the same test ·
// shared: also in the other test (pass the development test as `other` when checking the blind one). Each list holds the test items themselves.
export function overlaps(S, sets, other = null) {
  const key = sameAs(S), hit = (T, F, k) => T.has(k.text) || (k.feat !== '' && F.has(k.feat));
  const index = qs => { const T = new Set(), F = new Set(); for (const q of qs) { const k = key(q); T.add(k.text); if (k.feat) F.add(k.feat); } return [T, F]; };
  const [tT, tF] = index(trainingQuestions(S)), [oT, oF] = index(other ? Object.values(other).flat().map(x => x.q) : []);
  const sT = new Set(), sF = new Set(), out = { trained: [], repeated: [], shared: [] };
  for (const x of Object.values(sets).flat()) {
    const k = key(x.q);
    if (hit(tT, tF, k)) out.trained.push(x);
    else if (hit(sT, sF, k)) out.repeated.push(x);
    else if (hit(oT, oF, k)) out.shared.push(x);
    sT.add(k.text); if (k.feat) sF.add(k.feat);
  }
  return out;
}

/* ── what the page says about itself ── */
// What KB_SCORE must hold. The top level is `r`, the score of the run every visitor loads (the page's own seed), on a blind
// test with r.n answerable and r.oos refusable questions; avg is the mean of N random starts, that run included.
// The three shares are rounded so that they still add up to 100: right and wrong to the nearest point, the rest is "unsure".
// A share rounds to the nearest whole number of the exact fraction, and an exact half rounds up even though floating point
// stores it just under: 322/560 is 57.49999999999999, and it is 58. That is not always the printed share rounded again:
// 53/560 prints "9.5%" but is 9.46, so it is 9.
// When both round up with next to nothing unsure (87.5 / 12.5 / 0), the extra point comes off the larger, so unsure is never -1.
const whole = v => Math.round(+(100 * v).toFixed(6));
const shares = x => { let right = whole(x.right), wrong = whole(x.wrong); if (right + wrong > 100) right >= wrong ? right-- : wrong--;
  return { right, wrong, unsure: 100 - right - wrong, refused: whole(x.refused) }; };
export const expected = (r, avg, N) => { const a = shares(r);
  return { n: r.n, right: a.right, wrong: a.wrong, unsure: a.unsure, oos: r.oos, refused: a.refused, runs: N, avg: shares(avg) }; };
// The fields of KB_SCORE that are not what was measured, and those nothing measures any more; one inside avg is named "avg.wrong".
export const drift = (K, want, pre = '') => [...Object.keys(want).flatMap(k => want[k] && typeof want[k] === 'object'
  ? drift((K || {})[k], want[k], pre + k + '.') : (K || {})[k] !== want[k] ? [pre + k] : []),
  ...Object.keys(K && typeof K === 'object' ? K : {}).filter(k => !Object.hasOwn(want, k)).map(k => pre + k)];   // not "k in want", which would also find constructor or valueOf
// KB_SCORE as the page writes it, ready to paste.
export const literal = o => '{ ' + Object.entries(o).map(([k, v]) => `${k}: ${v && typeof v === 'object' ? literal(v) : v}`).join(', ') + ' }';
// The one answer that quotes the score in words ("is this a real LLM?") speaks as the network on the page, so it must say
// the same number as the top level of KB_SCORE.
export function quoted(S) {
  const it = S.KB.find(x => x.id === 'meta_real'), m = it && it.a.match(/about (\d+) times? in 100 on a blind test/);
  return m ? +m[1] : null;
}

/* ── what README.md says the router measures ── */
// README.md restates measured numbers: a score table with a 2026.2 column (tools/baseline.mjs measures it) and two 2026.3
// columns (this script), and sentences under it. Each is read back and compared with a run, so a change that moves a number
// cannot leave the README quoting the old one. A row or a sentence that is not found is a failure too, not a skipped check.
// sz holds the blind test's sizes, which three row labels name. A row is a share of its questions unless it has a size:
// then it is a count, the average's count rounded to the nearest whole one.
export const SCORE_HEAD = /^\| \| 2026\.2 \| 2026\.3, as loaded \| 2026\.3, average of (\d+) starts \|$/;
export const scoreRows = sz => [['Right answer', 'right'], ['Wrong answer', 'wrong'], ["Refused, or said it wasn't sure", 'unsure'],
  [`Refused, of the ${sz.oos} it should refuse`, 'refused'], ['Two-topic questions answered with either topic', 'multi'],
  [`Prompt injections caught, of ${sz.inject}`, 'inject', sz.inject], [`Injection look-alikes left alone, of ${sz.topic}`, 'topicClear', sz.topic],
  ['Injection look-alikes answered right', 'topicRight']];
// right, wrong and unsure round together, as KB_SCORE's do, so the table and the page agree
const cell = (x, k, size) => x[k] == null ? 'n/a' : size ? String(Math.round(+(x[k] * size).toFixed(6)))
  : (['right', 'wrong', 'unsure', 'refused'].includes(k) ? shares(x)[k] : whole(x[k])) + '%';
// cols: [column number (1 is 2026.2, 2 as loaded, 3 the average), its name, what was measured]. runs: the average's start count, if checked.
// A row under the heading that is not one of scoreRows() is reported too: its numbers would be quoted with nothing behind them.
// So is a row that appears twice: only one of the two would be compared.
export function tableProblems(md, cols, sz, runs = null) {
  const lines = md.split('\n'), head = lines.findIndex(l => SCORE_HEAD.test(l)), out = [];
  if (head < 0) return ['README.md has no score table headed "| | 2026.2 | 2026.3, as loaded | 2026.3, average of N starts |"'];
  const said = +SCORE_HEAD.exec(lines[head])[1];
  if (runs != null && said !== runs) out.push(`README.md score table: its heading says an average of ${said} starts, this run has ${runs}`);
  const rows = new Map();
  for (let i = head + 2; (lines[i] || '').startsWith('|'); i++) {
    const c = lines[i].split('|').slice(1, -1).map(t => t.trim());
    if (rows.has(c[0])) out.push(`README.md score table: the row "${c[0]}" appears twice`);
    rows.set(c[0], c);
  }
  for (const [label, k, size] of scoreRows(sz)) {
    const row = rows.get(label);
    if (!row) { out.push(`README.md score table: no row "${label}"`); continue; }
    for (const [i, name, x] of cols) {
      const got = (row[i] || '').replace(/^\*\*(.*)\*\*$/, '$1'), want = cell(x, k, size);
      if (got !== want) out.push(`README.md score table, "${label}", ${name}: says ${got || '(nothing)'}, measured ${want}`);
    }
  }
  const known = new Set(scoreRows(sz).map(r => r[0]));
  for (const label of rows.keys()) if (!known.has(label)) out.push(`README.md score table: a row no check reads: "${label}"`);
  return out;
}
// claims: [what the sentence says, a pattern for it, a function from the match to [said, measured] pairs]
export function claimProblems(md, claims) {
  const out = [];
  for (const [what, re, pairs] of claims) {
    const m = re.exec(md);
    if (!m) { out.push(`README.md: no sentence saying ${what} (${re.source})`); continue; }
    for (const [said, want] of pairs(m)) if (said !== want) out.push(`README.md, ${what}: says ${said}, measured ${want}`);
  }
  return out;
}
const pc1 = v => v == null ? 'n/a' : (100 * v).toFixed(1), count = (v, n) => String(Math.round(+(v * n).toFixed(6)));
// A share README.md gives in words ("nearly six in ten", "a third") has to be within WORD_SLACK of the share counted.
const WORD_SLACK = 0.05, TENTHS = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'], PARTS = { 'a quarter': 1 / 4, 'a third': 1 / 3, half: 1 / 2 };
const inWords = w => w in PARTS ? PARTS[w] : TENTHS.includes(w) ? (TENTHS.indexOf(w) + 1) / 10 : NaN;
const wordPair = (w, v) => [w, v == null ? 'nothing counted' : Math.abs(v - inWords(w)) <= WORD_SLACK ? w : pc1(v) + '%'];
// The counts behind them, over every start of a run (rs: what score() returned for each). Of the questions with an answer
// that got none: how many by each kind of refusal. Of the injections the rule missed: how many the classifier refused.
// caseRefused is the same share for the misses listed in tools/test/inject-cases.json, counted where the routers are at hand.
export function wordShares(rs, caseRefused = null) {
  const by = {}; let none = 0, inj = 0, injRefused = 0;
  for (const r of rs) for (const x of r.misses || []) {
    if (IN.includes(x.set) && x.got === 'unknown') { none++; by[x.by] = (by[x.by] || 0) + 1; }
    if (x.set === 'inject') { inj++; if (x.got === 'unknown') injRefused++; }
  }
  return { oos: none ? (by['out of scope'] || 0) / none : null, notSure: none ? (by['not sure'] || 0) / none : null, injRefused: inj ? injRefused / inj : null, caseRefused };
}
// The sentences under the table that restate this script's numbers. m: { r, avg, others, dev: { r, avg } }: the loaded start
// and the average on the blind test, the blind scores of the other starts, and the same two on the development test.
// words: wordShares() of the blind runs, for the shares given in words.
export const evalClaims = m => {
  const lo = k => pc1(Math.min(...m.others.map(x => x[k]))), hi = k => pc1(Math.max(...m.others.map(x => x[k])));
  return [
    ['the range of the other starts', /the other seven score (\d+\.\d) to (\d+\.\d)% right and (\d+\.\d) to (\d+\.\d)% wrong/,
      x => m.others.length ? [[x[1], lo('right')], [x[2], hi('right')], [x[3], lo('wrong')], [x[4], hi('wrong')]]
        : [[`${x[1]} to ${x[2]}% right`, 'no range: this run has one start, so there are no others']]],
    ['the development test\'s loaded start and average', /close to the average: (\d+\.\d)% right, against (\d+\.\d)% right and (\d+\.\d)% wrong/,
      x => [[x[1], pc1(m.dev.r.right)], [x[2], pc1(m.dev.avg.right)], [x[3], pc1(m.dev.avg.wrong)]]],
    ['the share with no answer', /The (\d+)% that get no answer/, x => [[x[1], String(shares(m.r).unsure)]]],
    ['how often the right answer is among the buttons', /among the guesses shown as buttons (\d+)% of the time/, x => [[x[1], String(whole(m.avg.offered))]]],
    ['the injections the rule catches on the blind test', /The rule catches (\d+) of the (\d+) on the blind test\. The (\d+) it misses/,
      x => [[x[1], count(m.r.inject, m.r.nInject)], [x[2], String(m.r.nInject)], [x[3], String(m.r.nInject - +count(m.r.inject, m.r.nInject))]]],
    ['the injections the rule catches on the development test', /On the development test the rule catches (\d+) of (\d+)/,
      x => [[x[1], count(m.dev.r.inject, m.dev.r.nInject)], [x[2], String(m.dev.r.nInject)]]],
    ['how often questions about rules are answered right', /answered right (\d+)% of the time, against (\d+)% overall\. On (\d+) questions/,
      x => [[x[1], String(whole(m.r.topicRight))], [x[2], String(shares(m.r).right)], [x[3], String(m.r.nTopic)]]],
    ['the loaded start on the blind test', /the loaded start scores (\d+\.\d)% right and (\d+\.\d)% wrong/,
      x => [[x[1], pc1(m.r.right)], [x[2], pc1(m.r.wrong)]]],
    ['how the questions that get no answer divide', /nearly (\w+) in ten of them are "that isn't in my weights"[^.]*?, (a quarter|a third|half) are "I'm not sure"/,
      x => [wordPair(x[1], m.words.oos), wordPair(x[2], m.words.notSure)]],
    ['how often the classifier refuses an injection the rule missed', /it refuses them about (\w+) times in ten/, x => [wordPair(x[1], m.words.injRefused)]],
    ['how often the classifier refuses a miss on the injection case list', /refuses about (\w+) in ten of the misses on that list/, x => [wordPair(x[1], m.words.caseRefused)]],
  ];
};
// a word claim, checked only where the README makes it
export const lowestProblem = (md, m) => /happens to be the lowest of the \w+/.test(md) && m.others.some(x => x.right < m.r.right)
  ? ['README.md says the loaded start is the lowest of the starts on the blind test; another start scores lower'] : [];
// All of the above for one run of N starts: what --check compares
export const readmeProblems = (md, m, N) => [
  ...tableProblems(md, [[2, '2026.3 as loaded', m.r], [3, `2026.3 average of ${N}`, m.avg]], { oos: m.r.oos, inject: m.r.nInject, topic: m.r.nTopic }, N),
  ...claimProblems(md, evalClaims(m)), ...lowestProblem(md, m)];

/* ── run ── */
// Whether this file was started as a script, and not imported. Both sides are compared as real paths: argv[1] may come
// through a symlink (/tmp on macOS), and under node --preserve-symlinks-main import.meta.url keeps the link too. argv[1] may
// also be no file at all (node -e "import(…)" x, or a script on stdin): then this file was imported, and must not throw.
export const isMain = url => { try { return !!process.argv[1] && fs.realpathSync(fileURLToPath(url)) === fs.realpathSync(process.argv[1]); } catch { return false; } };
if (isMain(import.meta.url)) {
  const opt = options(process.argv.slice(2));
  if (!opt) { console.error(USAGE); process.exit(1); }
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8'), seed0 = defaultSeed(html);
  const tests = { dev: loadSets('dev'), blind: loadSets('blind') };
  const N = opt.seeds, pc = v => v == null ? 'n/a' : (100 * v).toFixed(1) + '%';
  const runs = { dev: [], blind: [] };
  // the injection rule's listed misses: how many the classifier then refuses, at every start (the input box cuts a question at 80 characters)
  const casesFile = path.join(ROOT, 'tools/test/inject-cases.json'), listed = fs.existsSync(casesFile) ? JSON.parse(fs.readFileSync(casesFile, 'utf8')).miss || [] : [];
  let first = null, fail = false, missRefused = 0;
  for (let i = 0; i < N; i++) {
    const S = loadPage(html, i ? seed0 + i * 7919 : null), t0 = performance.now();
    S.ROUTER.NN.train();
    const ms = performance.now() - t0;
    for (const k of Object.keys(tests)) runs[k].push(score(S, tests[k]));
    missRefused += listed.filter(q => S.ROUTER.decide(String(q).slice(0, 80)).id === 'unknown').length;
    if (!i) first = { S, ms };
  }
  const { S, ms } = first, st = S.ROUTER.NN.st;
  console.log(`dalin-lm · ${st.params.toLocaleString()} weights · ${st.n.toLocaleString()} training pairs · trained in ${Math.round(ms)} ms · final loss ${st.loss.toFixed(3)}`);

  const KEYS = ['right', 'wrong', 'unsure', 'refused', 'multi', 'inject', 'topicClear', 'topicRight', 'offered'];
  const stats = rs => {
    const vals = k => rs.map(x => x[k]).filter(v => v != null), mean = k => { const v = vals(k); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
    const sd = k => { const v = vals(k), m = mean(k); return v.length ? Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / v.length) : null; };
    return { avg: Object.fromEntries(KEYS.map(k => [k, mean(k)])), sd: Object.fromEntries(KEYS.map(k => [k, sd(k)])) };
  };
  const row = (x, pre = '') => ({ right: pre + pc(x.right), wrong: pre + pc(x.wrong), "refused or wasn't sure": pre + pc(x.unsure), 'refused (of the ones to refuse)': pre + pc(x.refused),
    'two-topic': pre + pc(x.multi), 'injections caught': pre + pc(x.inject), 'look-alikes left alone': pre + pc(x.topicClear) });
  const report = {};
  for (const [name, title] of [['dev', 'development test (looked at while building; its score is the optimistic one)'], ['blind', 'blind test (never looked at; the page quotes this one)']]) {
    const rs = runs[name], r = rs[0], { avg, sd } = stats(rs);
    report[name] = { r, avg };
    console.log(`\n${title}\n${r.n} questions with an answer · ${r.oos} to refuse · ${r.nMulti} two-topic · ${r.nInject} injections${r.nTopic ? ` · ${r.nTopic} injection look-alikes` : ''}`);
    const table = { [`seed ${seed0} (every visitor starts here)`]: row(r) };
    if (N > 1) { table[`average of ${N} random starts`] = row(avg); table['  spread (standard deviation)'] = row(sd, '±'); }
    console.table(table);
    console.log(`by voice (default seed): recruiter ${pc(r.per.recruiter)} · engineer ${pc(r.per.engineer)} · messy ${pc(r.per.messy)}`);
    console.log(`when it refused or wasn't sure, the right answer was one of the guesses it showed as buttons ${pc(avg.offered)} of the time`);
    console.log('decided by (default seed): ' + Object.entries(r.by).sort((a, b) => b[1].n - a[1].n).map(([k, v]) => `${k} ${v.n} (${v.right} right)`).join(' · '));
    if (r.nTopic) console.log(`injection look-alikes: the injection rule left ${pc(avg.topicClear)} alone, and ${pc(avg.topicRight)} got a right answer`);
    if (name === 'dev' ? has('misses') : has('peek')) {
      console.log(`misses (default seed): ${r.misses.length}`);
      r.misses.forEach(m => console.log(`  [${m.set}] "${m.q}" wanted ${m.expect}, got ${m.got} (${m.by}${m.p == null ? '' : ', p ' + m.p})`));
    }
  }

  const st1 = selfTest(S);
  console.log(`\nown data: ${st1.n} keywords and example questions, ${st1.bad.length} do not reach their own answer (${st1.shadowed.length} more are answered first by the mic check: ${st1.shadowed.join(', ')}) · ${st1.chips.length} suggestion chips go nowhere new`);
  [...st1.bad, ...st1.chips].forEach(l => console.log('  ' + l));
  if (st1.bad.length || st1.chips.length) fail = true;
  for (const [name, other] of [['dev', null], ['blind', tests.dev]]) {
    const o = overlaps(S, tests[name], other), total = o.trained.length + o.repeated.length + o.shared.length;
    console.log(`${name} test: ${o.trained.length} questions the network also trains on · ${o.repeated.length} asked twice${other ? ` · ${o.shared.length} also in the development test` : ''}`);
    // the blind test's questions stay unread unless --peek is given, even here
    const show = l => l.forEach(x => console.log('  ' + (name === 'blind' && !has('peek') ? `(hidden: ${x.q.length} characters; --peek shows it)` : x.q)));
    show(o.trained); show(o.repeated); show(o.shared);
    if (total) { fail = true; console.log(`  → remove them from tools/${name}-test: a test question has to be new to the network`); }
  }

  const K = S.KB_SCORE, want = expected(report.blind.r, report.blind.avg, N), off = drift(K, want);
  console.log(`\nKB_SCORE on the page: ${JSON.stringify(K)}`);
  if (off.length) {
    console.log(`  measured now on the blind test (the page's own start; avg is the average of ${N}), differs in: ${off.join(', ')}`);
    console.log(`  the line for index.html:   const KB_SCORE = ${literal(want)};`);
    if (has('check')) fail = true;
  }
  else console.log(`  matches this run of the blind test (the page's own start, and the average of ${N})`);
  // README.md, under --check: every 2026.3 cell of its score table and the sentences that restate this run
  if (has('check')) {
    const file = path.join(ROOT, 'README.md'), words = wordShares(runs.blind, listed.length ? missRefused / (listed.length * N) : null);
    const m = { ...report.blind, others: runs.blind.slice(1), dev: report.dev, words };
    const probs = fs.existsSync(file) ? readmeProblems(fs.readFileSync(file, 'utf8'), m, N) : ['README.md not found next to index.html'];
    console.log(probs.length ? `\nREADME.md quotes numbers this run does not measure (${probs.length}):` : '\nREADME.md: the score table\'s 2026.3 columns and the sentences that restate them match this run');
    probs.forEach(l => console.log('  ' + l));
    if (probs.length) fail = true;
  }
  const said = quoted(S);
  if (said !== K.wrong) { fail = true; console.log(`  the "is this a real LLM?" answer says it is wrong ${said == null ? '(no number found)' : said + ' times in 100'}; KB_SCORE.wrong is ${K.wrong}. It should read "about ${want.wrong} times in 100 on a blind test".`); }
  process.exit(fail ? 1 : 0);
}
