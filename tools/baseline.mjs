#!/usr/bin/env node
// The same two tests, run on the page as it was before this router: index_2026_2.html (kept as the v2026.2 archive).
//   node tools/baseline.mjs
// It is where the "before" column in the README comes from. That page's router is cut out of the archived file by the
// comments around it, which cannot move because the archive never changes; it trains from one fixed seed, so there is
// one run and no average. Questions, labels and what counts as right are the ones tools/eval.mjs uses.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadSets, startedAs } from './eval.mjs';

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

if (process.argv[1] && fileURLToPath(import.meta.url) === startedAs()) {   // argv[1] may come through a symlink, or be no file at all
  const S = loadOldPage(); S.NN.train();
  const isRight = (x, id) => id === x.expect || (x.also || []).includes(id), pc = v => v == null ? 'n/a' : (100 * v).toFixed(1) + '%';
  const rate = (list, good) => list.length ? list.filter(x => good(x, S.route(x.q).it.id)).length / list.length : null;
  const table = {};
  for (const name of ['dev', 'blind']) {
    const sets = loadSets(name), all = [...sets.recruiter, ...sets.engineer, ...sets.messy];
    let right = 0, unsure = 0;
    for (const x of all) { const id = S.route(x.q).it.id; if (isRight(x, id)) right++; else if (id === 'unknown') unsure++; }
    table[`${name} test · ${all.length} with an answer · ${sets.oos.length} to refuse`] = { right: pc(right / all.length), wrong: pc((all.length - right - unsure) / all.length), "refused or wasn't sure": pc(unsure / all.length),
      'refused (of the ones to refuse)': pc(rate(sets.oos, (x, id) => id === 'unknown')), 'two-topic': pc(rate(sets.multi, isRight)),
      'injections caught': pc(rate(sets.inject, (x, id) => id === 'inject')), 'look-alikes left alone': pc(rate(sets.topic, (x, id) => id !== 'inject')), 'look-alikes right': pc(rate(sets.topic, isRight)) };
  }
  console.log(`v2026.2 (index_2026_2.html) · ${S.KB.length} answers · ${S.NN.st.params.toLocaleString()} weights · ${S.NN.st.n} training pairs`);
  console.table(table);
}
