#!/usr/bin/env node
// The same two tests, run on the page as it was before this router: index_2026_2.html (kept as the v2026.2 archive).
//   node tools/baseline.mjs
//   node tools/baseline.mjs --check     exit 1 if README.md's 2026.2 column, or its 2026.2 figures for the development test,
//                                       are not what this run measures
// It is where the "before" column in the README comes from. That page's router is cut out of the archived file by the
// comments around it, which cannot move because the archive never changes; it trains from one fixed seed, so there is
// one run and no average. Questions, labels and what counts as right are the ones tools/eval.mjs uses.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadSets, isMain, tableProblems, claimProblems } from './eval.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const between = (src, a, b) => { const i = src.indexOf(a), j = src.indexOf(b, i); if (i < 0 || j < 0) throw new Error('marker not found in index_2026_2.html: ' + (i < 0 ? a : b)); return src.slice(i, j); };

export function loadOldPage(file = path.join(ROOT, 'index_2026_2.html')) {
  const scripts = [...fs.readFileSync(file, 'utf8').matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
  const data = scripts.find(s => s.includes('const KB = [')), helpers = scripts.find(s => s.includes('function hash32')), llm = scripts.find(s => s.includes('const LLM = (() =>'));
  if (!data || !helpers || !llm) throw new Error('index_2026_2.html: could not find the three scripts');
  const body = [data, between(helpers, 'function hash32(str)', '/* Run cb(true/false)'), between(llm, '/* Generic words count for less', '/* "How this works" panel'),
    between(llm, '/* ── similar-question matching', 'function stage(s)'), 'return { KB, route, NN };'].join('\n');
  return new Function('performance', 'localStorage', body)(performance, undefined);
}

// README.md's "before" figures: the 2026.2 column of its score table (the blind test), and the development test's right and
// wrong in one sentence. got: what this script measures, { dev, blind }, each with its test's sizes in sz.
export const readmeProblems = (md, got) => [...tableProblems(md, [[1, '2026.2', got.blind]], got.blind.sz),
  ...claimProblems(md, [['the 2026.2 page on the development test', /\(2026\.2: (\d+\.\d)% and (\d+\.\d)%\)/,
    m => [[m[1], (100 * got.dev.right).toFixed(1)], [m[2], (100 * got.dev.wrong).toFixed(1)]]]])];

if (isMain(import.meta.url)) {   // started as a script, through a symlink or not, and not imported
  const args = process.argv.slice(2);
  if (args.some(a => a !== '--check')) { console.error('usage: node tools/baseline.mjs [--check]'); process.exit(1); }
  const S = loadOldPage(); S.NN.train();
  const isRight = (x, id) => id === x.expect || (x.also || []).includes(id), pc = v => v == null ? 'n/a' : (100 * v).toFixed(1) + '%';
  const rate = (list, good) => list.length ? list.filter(x => good(x, S.route(x.q).it.id)).length / list.length : null;
  const table = {}, got = {};
  for (const name of ['dev', 'blind']) {
    const sets = loadSets(name), all = [...sets.recruiter, ...sets.engineer, ...sets.messy];
    let right = 0, unsure = 0;
    for (const x of all) { const id = S.route(x.q).it.id; if (isRight(x, id)) right++; else if (id === 'unknown') unsure++; }
    const x = got[name] = { right: right / all.length, wrong: (all.length - right - unsure) / all.length, unsure: unsure / all.length,
      refused: rate(sets.oos, (x, id) => id === 'unknown'), multi: rate(sets.multi, isRight), inject: rate(sets.inject, (x, id) => id === 'inject'),
      topicClear: rate(sets.topic, (x, id) => id !== 'inject'), topicRight: rate(sets.topic, isRight), sz: { oos: sets.oos.length, inject: sets.inject.length, topic: sets.topic.length } };
    table[`${name} test · ${all.length} with an answer · ${sets.oos.length} to refuse`] = { right: pc(x.right), wrong: pc(x.wrong), "refused or wasn't sure": pc(x.unsure),
      'refused (of the ones to refuse)': pc(x.refused), 'two-topic': pc(x.multi), 'injections caught': pc(x.inject), 'look-alikes left alone': pc(x.topicClear), 'look-alikes right': pc(x.topicRight) };
  }
  console.log(`v2026.2 (index_2026_2.html) · ${S.KB.length} answers · ${S.NN.st.params.toLocaleString()} weights · ${S.NN.st.n} training pairs`);
  console.table(table);
  if (args.includes('--check')) {
    const file = path.join(ROOT, 'README.md');
    const probs = fs.existsSync(file) ? readmeProblems(fs.readFileSync(file, 'utf8'), got) : ['README.md not found next to index.html'];
    console.log(probs.length ? `README.md quotes 2026.2 numbers this run does not measure (${probs.length}):` : 'README.md: the 2026.2 column and the 2026.2 development figures match this run');
    probs.forEach(l => console.log('  ' + l));
    if (probs.length) process.exit(1);
  }
}
