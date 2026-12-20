#!/usr/bin/env node
// Everything worth running before a change to index.html goes out:   node tools/check.mjs
//   1. the Ask router on both tests, that the score the page quotes is still what the blind test measures, and that
//      no test question is one the network trains on
//   2. the router's fixed rules, the Ask panel and the scoring tool itself
//   3. the knowledge map, the office and the page-head tests (each runs the page's real code against a stub DOM)
//   4. that llms.txt is what tools/build-llms.mjs would write today (part of the head test)
//   5. that README.md quotes what is measured: eval.mjs --check compares its 2026.3 columns and the sentences that restate
//      them, baseline.mjs --check its 2026.2 column, and the scoring tool's test its sizes and training figures
// No dependencies; exits 1 if anything fails.
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const steps = [['eval.mjs', '--check'], ['baseline.mjs', '--check'], ['test/router.test.mjs'], ['test/ask.test.mjs'], ['test/eval.test.mjs'], ['test/map.test.mjs'], ['test/office.test.mjs'], ['test/head.test.mjs']];
let failed = 0;
for (const [file, ...args] of steps) {
  console.log(`\n━━ node tools/${file} ${args.join(' ')}`);
  const r = spawnSync(process.execPath, [path.join(HERE, file), ...args], { stdio: 'inherit' });
  if (r.status !== 0) { failed++; console.log(`✗ tools/${file} failed`); }
}
console.log(failed ? `\n${failed} of ${steps.length} failed` : `\nall ${steps.length} passed`);
process.exit(failed ? 1 : 0);
