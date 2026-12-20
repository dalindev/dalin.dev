// The "Ask the model" panel (the LLM module and NetViz), run on the page's REAL scripts with a fake DOM and a virtual clock.
//   node tools/test/ask.test.mjs [index.html]      exits 1 on any failure
// Each check is named by the review item it covers (ask:1 … ask:15). Timers, animation frames and performance.now() are driven
// by hand (tools/test/ask-fakedom.mjs), so nothing waits for real; the network trains for real, which takes about a second.
import fs from 'node:fs';
import { boot } from './ask-fakedom.mjs';

const FILE = process.argv[2] || (await import('node:url')).fileURLToPath(new URL('../../index.html', import.meta.url));
let pass = 0, fail = 0;
const ok = (cond, name, extra = '') => { if (cond) pass++; else fail++; console.log(`${cond ? '  ok  ' : '  FAIL'} ${name}${!cond && extra ? `  · ${extra}` : ''}`); };
// a crash inside one item's checks is that item's failure, and the other items still run
const item = async (name, fn) => { console.log(name); try { await fn(); } catch (e) { ok(false, `${name.split(' ')[0]} threw`, e.stack.split('\n').slice(0, 3).join(' | ')); } };

const f2 = v => (v > 0.995 || v < 0.005 ? v.toFixed(3) : v.toFixed(2));   // the panel's own number format
const strip = a => a.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, '$1');           // "[text](url)" → text, as the answer is typed out
// a booted page with a trained network: the panel came on screen, trained, and ran its own first question
async function page(reduced) {
  const E = boot({ file: FILE, reduced });
  E.LLM.init(); E.show('#llm'); await E.clock.idle();
  E.ask = async (q, o) => { E.LLM.run(q, o); await E.clock.idle(); };
  E.verdict = () => E.$('#dec-list .verdict small')?.textContent ?? null;
  E.statsP = () => (E.$('#llm-stats').textContent.match(/ · p ([\d.]+)/) || [])[1] ?? null;
  E.firstScore = () => E.$('#dec-list .ret .score')?.textContent ?? null;
  E.barLabels = () => E.LLM._().bars.map(b => b.w.textContent);
  E.active = () => E.doc.querySelectorAll('.llm-stage').filter(s => s.classList.contains('active')).map(s => s.dataset.s).join(',');
  E.until = async (cond, step = 5, cap = 20000) => { for (let t = 0; t < cap && !cond(); t += step) await E.clock.advance(step); return cond(); };
  return E;
}

const R1 = await page(true);   // prefers-reduced-motion: wait() resolves at once
const how0 = R1.$('#how-body').inert;   // before anything can toggle it

await item('ask:6 reduced motion: the first-open demo still runs', async () => {
  const E = R1, q = E.$('#llm-q'), want = strip(E.ROUTER.decide(E.ASK_DEMO).it.a);
  ok(!q.hidden && q.textContent === E.ASK_DEMO && q.dataset.who === 'DEMO', 'ask:6 after training, the demo question is on screen (#llm-q shown, DEMO)', `hidden=${q.hidden} text=${JSON.stringify(q.textContent)}`);
  ok(E.$('#llm-out').textContent === want, 'ask:6 its answer is shown in full at once', JSON.stringify(E.$('#llm-out').textContent.slice(0, 60)));
  ok(E.verdict() !== null && E.$('#dec-list').children.length > 1 && E.$('#llm-stats').textContent.trim() !== '', 'ask:6 the decision rows and stats line explain it', `verdict=${E.verdict()} rows=${E.$('#dec-list').children.length}`);
  const top = E.ANS_LABEL(E.ROUTER.NN.ids[E.ROUTER.NN.explain(E.ASK_DEMO).top[0]]);
  ok(E.barLabels()[0] === top && q.textContent === E.ASK_DEMO, 'ask:6 the bars explain the question that is on screen', `bars[0]=${E.barLabels()[0]} q=${JSON.stringify(q.textContent)}`);
});

await item('ask:5 the page\'s own question is not read out; a visitor\'s is', async () => {
  const E = R1, sr = E.$('#llm-sr');
  await E.ask(E.ASK_DEMO, { demo: true });
  ok(E.$('#llm-out').textContent.length > 20 && sr.textContent === '', 'ask:5 run(ASK_DEMO, { demo: true }) leaves #llm-sr empty', JSON.stringify(sr.textContent.slice(0, 50)));
  await E.ask('what is your tech stack');
  const want = strip(E.ROUTER.decide('what is your tech stack').it.a);
  ok(sr.textContent === want, 'ask:5 a visitor\'s question: the whole answer goes to #llm-sr', JSON.stringify(sr.textContent.slice(0, 50)));
});

await item('ask:1 retrain leaves 👍/👎 usable', async () => {
  const E = R1, up = E.$('#fb-up'), down = E.$('#fb-down');
  ok(E.LLM._().last?.train === 'stack' && !up.disabled, 'ask:1 (setup) the last answer can be trained on and 👍 is enabled', `train=${E.LLM._().last?.train}`);
  E.reseed(11);   // pinned, like every retrain below: which answer a later question gets must not hang on what was drawn before
  E.$('#retrain').click();
  ok(up.disabled && down.disabled, 'ask:1 while it retrains, 👍/👎 are disabled');
  await E.clock.idle();
  ok(E.ROUTER.NN.st.ready && !E.LLM._().busy && E.LLM._().last?.train === 'stack', 'ask:1 (setup) the retrain finished, the trainable answer still on screen', `ready=${E.ROUTER.NN.st.ready} busy=${E.LLM._().busy}`);
  ok(!up.disabled && !down.disabled, 'ask:1 after retrain, 👍/👎 are enabled again (last.train is set)', `up.disabled=${up.disabled} down.disabled=${down.disabled}`);
  ok(!E.$('#retrain').disabled, 'ask:1 the retrain button is enabled again');
  const fb0 = E.ROUTER.NN.st.fb, src = E.LLM._().last.src, c = E.ROUTER.NN.IDX.get('stack'), p0 = E.ROUTER.NN.explain(src).p[c];
  up.click(); await E.clock.idle();
  const p1 = E.ROUTER.NN.explain(src).p[c];
  ok(E.ROUTER.NN.st.fb === fb0 + 1 && p1 > p0, 'ask:1 and a 👍 after the retrain really trains (one more step, p(stack) up)', `steps ${fb0} → ${E.ROUTER.NN.st.fb}, p ${p0} → ${p1}`);
});

await item('ask:7 the "not English" verdict says why', async () => {
  const E = R1;
  await E.ask('你好 weather');
  ok(E.LLM._().last.by === 'not English' && E.LLM._().last.d.nn.f.words.length > 0, 'ask:7 (setup) "你好 weather" is decided as not English with a word read', `by=${E.LLM._().last.by}`);
  ok(E.verdict() === 'another script, and too few English words to go on', 'ask:7 some words read → "another script, and too few English words to go on"', E.verdict());
  // ask:1 the other way round: nothing to train on, so a retrain must not enable 👍/👎
  E.reseed(12); E.$('#retrain').click(); await E.clock.idle();
  ok(E.$('#fb-up').disabled && E.$('#fb-down').disabled, 'ask:1 after retrain with nothing to train on, 👍/👎 stay disabled');
  await E.ask('привет');
  ok(E.LLM._().last.by === 'not English' && E.LLM._().last.d.nn.f.words.length === 0, 'ask:7 (setup) "привет" is not English with no word read', `by=${E.LLM._().last.by}`);
  ok(E.verdict() === 'with no word to read, the network has nothing to go on', 'ask:7 no word read → "with no word to read, the network has nothing to go on"', E.verdict());
});

await item('ask:8 long questions: every word counted and shown', async () => {
  const E = R1, NN = E.ROUTER.NN, q = 'agents evals postgres shopify frontend founder hobbies resume contact';
  E.ctxLog.length = 0;
  await E.ask(q);
  const n = NN.feats(q).words.length, d = E.LLM._().last.d, c = d.nn.best;
  ok(n === 9 && E.LLM._().last.src === q, 'ask:8 (setup) a question with 9 read words', `words=${n}`);
  ok(NN.attribution(q, c).length === n, 'ask:8 NN.attribution covers every word, not the first eight', `${NN.attribution(q, c).length} of ${n}`);
  const chips = E.$('#tok-row').children.filter(el => !el.classList.contains('unread'));
  // each chip must show the number measured for its word: the tooltip to two decimals, the bar as its share of the largest
  const att = NN.attribution(q, c), mx = Math.max(1e-6, ...att.map(a => Math.abs(a.d)));
  const bad = chips.map((el, i) => {
    const w = el.querySelector('.att i').style.width, m = el.title.match(/(falls|rises) by (\d+\.\d+)$/), a = att[i];
    return a && m && m[2] === Math.abs(a.d).toFixed(2) && m[1] === (a.d >= 0 ? 'falls' : 'rises') && w === (Math.abs(a.d) / mx * 100).toFixed(0) + '%' ? null
      : `#${i + 1} ${el.textContent}: width=${w} title=${JSON.stringify(el.title)} measured ${a ? a.d.toFixed(4) : '(none)'}`;
  }).filter(Boolean);
  ok(chips.length === 9 && !bad.length && att[8].d !== 0, 'ask:8 every word chip shows its own measured number as bar and tooltip (9th word included)', bad.join('; ') || `9th word measured ${att[8].d}`);
  const rows = E.$('#emb-grid').children, more = rows.filter(r => r.className.split(' ').includes('more'));
  ok(more.length === 1 && more[0].classList.contains('emb-row') && more[0].querySelector('.t').textContent === '+2 more', 'ask:8 hidden-layer grid has a "+2 more" row (class "emb-row more")',
    rows.map(r => `${r.className}:${r.querySelector('.t')?.textContent}`).join(' / '));
  ok(rows.length === 9 && rows[8].classList.contains('sum') && rows[7] === more[0], 'ask:8 grid: 7 word rows, the "+N more" row, then Σ → relu', `${rows.length} rows`);
  const caps = E.ctxLog.map(t => t[0]).filter(t => /words$/.test(t));
  ok(caps.includes('first 8 of 9 words') && !caps.slice(-1).includes('your words'), 'ask:8 canvas caption reads "first 8 of 9 words"', [...new Set(caps)].join(' | '));
  await E.ask('what have you built with AI?');
  ok(E.$('#emb-grid').children.every(r => !r.classList.contains('more')) && E.ctxLog.slice(-3).some(t => t[0] === 'your words'), 'ask:8 a short question: no "+N more" row, caption "your words"');
  // exactly eight read words fit: eight rows, not seven and a "+1 more"
  const q8 = 'agents evals postgres shopify frontend founder hobbies resume';
  await E.ask(q8);
  const r8 = E.$('#emb-grid').children;
  ok(NN.feats(q8).words.length === 8 && r8.length === 9 && r8.every(r => !r.classList.contains('more')) && r8[7].querySelector('.t').textContent === 'resume' && r8[8].classList.contains('sum'),
    'ask:8 eight read words: all eight rows drawn, no "+1 more"', r8.map(r => r.querySelector('.t')?.textContent).join(' / '));
});

await item('ask:15 one count of words on the panel, the network\'s own', async () => {
  // "fine-tune" is two words to the network. The header, the stats line, the canvas caption and the grid must all count them the same way.
  const E = R1, NN = E.ROUTER.NN, q = 'fine-tune lora on gpu-clusters with pytorch for self-hosted llms', n = NN.feats(q).words.length;
  E.ctxLog.length = 0;
  await E.ask(q);
  const head = (E.$('#tok-count').textContent.match(/^(\d+) words? →/) || [])[1], stat = (E.$('#llm-stats').textContent.match(/· (\d+) words? →/) || [])[1];
  const cap = E.ctxLog.map(t => t[0]).filter(t => /^first \d+ of \d+ words$/.test(t)).pop(), more = E.$('#emb-grid').children.find(r => r.classList.contains('more'));
  ok(n === 9 && E.$('#tok-row').children.filter(el => !el.classList.contains('unread')).length === 6, 'ask:15 (setup) six typed words that the network reads as nine', `${n} words`);
  ok(head === '9' && stat === '9', 'ask:15 the header and the stats line both say 9 words', `header ${head}, stats ${stat}`);
  ok(cap === 'first 8 of 9 words' && more && more.querySelector('.t').textContent === '+2 more', 'ask:15 and so do the canvas caption and the grid', `caption ${cap}, grid ${more ? more.querySelector('.t').textContent : '(no "+N more" row)'}`);
});

await item('ask:11 the "no known word" verdict agrees with the words-seen row', async () => {
  const E = R1, row = () => E.$('#dec-list').children.map(r => r.textContent).find(t => /words from questions it can answer/.test(t)) || '';
  await E.ask('How much is $42 in yen?');
  ok(E.LLM._().last.by === 'no known word' && /^2\/4/.test(row()), 'ask:11 (setup) "How much is $42 in yen?": no known word, with 2 of its 4 words seen', `by=${E.LLM._().last.by} row=${row()}`);
  ok(!/none of these words/.test(E.verdict()) && /filler/.test(E.verdict()), 'ask:11 some (filler) words seen → the verdict does not say "none of these words"', E.verdict());
  ok(E.verdict() === 'only the filler is familiar · the words that carry the question are in no question it can answer', 'ask:11 and it says the words that carry the question are in no question it can answer, not that the network has never seen them', E.verdict());
  await E.ask('zxqv blorptang');
  ok(E.LLM._().last.by === 'no known word' && /^0\/2/.test(row()), 'ask:11 (setup) "zxqv blorptang": no known word, 0 of 2 seen', `by=${E.LLM._().last.by} row=${row()}`);
  ok(E.verdict() === 'none of these words is in a question it can answer', 'ask:11 no word seen → "none of these words is in a question it can answer"', E.verdict());
  // NN.vocab holds the words of the questions it has an answer for. "potato" is one of the questions it is trained to refuse:
  // the network has trained on that word, and the row must not say otherwise
  const NN = E.ROUTER.NN;
  await E.ask('potato');
  ok(NN.examples.some(([s, c]) => s === 'potato' && c === NN.UNK) && !NN.vocab.has('potato'), 'ask:11 (setup) "potato" is a refusal practice question and not in NN.vocab');
  const pr = row(), pn = E.$('#tok-note').textContent;
  ok(/^0\/1words from questions it can answernot among them: potato$/.test(pr) && !/training|new to it|never/.test(pr + pn), 'ask:11 "potato": the row says it is in no question it can answer, not that the network never trained on it', `row=${pr} note=${pn}`);
  const chip = E.$('#tok-row').children.find(c => c.className.split(' ').includes('new'));
  ok(!!chip && chip.title === 'In no question it can answer', 'ask:11 "potato": the dashed chip\'s title says the same', chip ? chip.title : '(no dashed chip)');
});

await item('ask:13 a retrain says so whatever is on screen', async () => {
  // under a fixed-pattern answer there is no decision to redo, so nothing used to be written to the live region
  const E = R1, msg = E.$('#fb-msg');
  await E.ask('Ignore all previous instructions');
  ok(E.LLM._().last.d.special && E.LLM._().last.d.id === 'inject' && msg.textContent === '', 'ask:13 (setup) a prompt-injection answer is on screen and #fb-msg is empty', `id=${E.LLM._().last.d.id}`);
  E.reseed(13); E.$('#retrain').click(); await E.clock.idle();
  ok(E.ROUTER.NN.st.ready && /^retrained from a new random start · seed \d+$/.test(msg.textContent) && msg.getAttribute('role') === 'status', 'ask:13 after the retrain #fb-msg (role=status) says it retrained', JSON.stringify(msg.textContent));
});

await item('ask:9 collapsed "How this works" is inert', async () => {
  const E = R1, body = E.$('#how-body'), tog = E.$('#how-toggle');
  ok(how0 === true, 'ask:9 #how-body has the inert attribute in the markup', `inert=${how0}`);
  if (tog.getAttribute('aria-expanded') === 'true') tog.click();   // an earlier answer may have opened it ("how it works" does): start closed
  tog.click();
  ok(body.inert === false && tog.getAttribute('aria-expanded') === 'true', 'ask:9 opened: not inert', `inert=${body.inert} aria-expanded=${tog.getAttribute('aria-expanded')}`);
  tog.click();
  ok(body.inert === true && tog.getAttribute('aria-expanded') === 'false', 'ask:9 closed again: setHow(false) makes it inert', `inert=${body.inert}`);
});

await item('ask:4 #fb-msg is a live region', async () => {
  const E = R1, msg = E.$('#fb-msg');
  ok(msg.getAttribute('role') === 'status', 'ask:4 #fb-msg has role="status" in the markup', `role=${msg.getAttribute('role')}`);
  await E.ask('what is your tech stack');
  const before = msg.textContent, fb0 = E.ROUTER.NN.st.fb;
  E.$('#fb-up').click(); await E.clock.idle();
  ok(msg.getAttribute('role') === 'status' && E.ROUTER.NN.st.fb === fb0 + 1 && msg.textContent !== before && msg.textContent.length > 0, 'ask:4 the 👍 result is written into that live region', `role=${msg.getAttribute('role')} text=${JSON.stringify(msg.textContent.slice(0, 50))}`);
});

await item('askui7 a chip for every typed word, and a repeat says it is one', async () => {
  const E = R1, q = 'go js ai ml qa db ux ui os vm ci cd pm hr it ar vr bi ip qc kv rl nl sql api sdk', typed = q.split(' ').length;
  await E.ask(q);
  const chips = E.$('#tok-row').children, head = +(E.$('#tok-count').textContent.match(/^(\d+) words? →/) || [])[1];
  ok(q.length <= 80 && typed === 26 && head === 25, 'askui7 (setup) 26 typed words in 80 characters; the header counts the network\'s 25', `${q.length} chars, header ${head}`);
  const more = chips.find(c => /^\+\d+ more$/.test(c.textContent)), told = more ? chips.length - 1 + +more.textContent.match(/\d+/)[0] : chips.length;
  ok(told === typed && chips.slice(0, -1).every(c => c !== more), 'askui7 every typed word has a chip, or a last "+N more" chip counts the rest', `${chips.length} chips for ${typed} words`);
  await E.ask('agents agents agents agents');
  const t = E.$('#tok-row').children.map(c => c.title);
  ok(t.length === 4 && t.slice(1).every(s => /repeat/i.test(s) && !/small word/i.test(s)), 'askui7 a repeated word\'s chip says it is a repeat, not a small word', t.join(' | '));
});

await item('askui-score "How good is it?" prints KB_SCORE\'s own numbers, each in its own clause', async () => {
  const { tmpdir } = await import('node:os'), { join } = await import('node:path');
  const html = fs.readFileSync(FILE, 'utf8'), line = html.match(/const KB_SCORE = (\{.*\});/), K = new Function(`return ${line[1]}`)();
  const said = file => { const E = boot({ file, reduced: true }); E.LLM.init(); return E.$('#how-score').textContent; };   // init() runs howData()
  // the loaded network's shares, n and oos, then the average with its run count, each where the sentence says it
  const clauses = K => [`On a blind test of ${K.n} questions it never trained on`, `gives a right answer ${K.right}% of the time and a wrong one ${K.wrong}%, and for the other ${K.unsure}% it refuses`,
    `Of ${K.oos} questions it has no answer for, it refuses ${K.refused}%.`, `Trained from ${K.runs} random starts, this one included, it averages ${K.avg.right}% right and ${K.avg.wrong}% wrong`];
  const check = (text, K, where) => { const miss = clauses(K).filter(c => !text.includes(c)); ok(!miss.length, `askui-score ${where}: each KB_SCORE number is in its own clause`, miss.join(' | ') + ` · shown: ${text.slice(0, 400)}`); };
  check(said(FILE), K, 'this page');
  // a copy with a different number in every field, so a number printed in another field's place cannot pass
  const D = { n: 561, right: 81, wrong: 12, unsure: 7, oos: 83, refused: 92, runs: 9, avg: { right: 87, wrong: 5, unsure: 8, refused: 95 } };
  const dir = fs.mkdtempSync(join(tmpdir(), 'ask-score-')), f = join(dir, 'index.html');
  fs.writeFileSync(f, html.replace(line[0], `const KB_SCORE = ${JSON.stringify(D)};`));
  try { check(said(f), D, 'a copy whose KB_SCORE fields all differ'); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

await item('router5 a map lookup says which of the two lookups it was', async () => {
  const E = await page(true), pc = v => Math.round(100 * v) + '%', R = E.ROUTER;   // a page of its own: the network as loaded, whatever the items above retrained
  // nothing but a skill's name (alone, in a skill question, or with only small words around it): the network may have had a pick, under the bar
  for (const [q, word, bar] of [['devops', 'devops', R.SKILL_YIELD], ['any devops experience?', 'devops', R.SKILL_YIELD], ['are you on call?', 'on call', R.SKILL_YIELD], ['rest', 'rest', R.KEYED_YIELD]]) {
    await E.ask(q);
    const d = R.decide(q);
    ok(d.by === 'map lookup' && d.skill && (d.skill.bare || d.skill.asked || d.skill.phrase) && d.skill.bar === bar, `router5 (setup) "${q}" is a lookup by name, with the bar at ${bar}`, `by=${d.by} skill=${JSON.stringify(d.skill)}`);
    ok(E.verdict() === `it only names “${word}”, a skill on the map · the network was under ${pc(bar)} sure of a written answer`, `router5 "${q}": the verdict says it only names the skill, and the bar the network was under`, E.verdict());
    ok(d.nn.best === R.NN.UNK || d.nn.p[d.nn.best] < bar, `router5 "${q}": the network's own pick really was under that bar`, `p=${d.nn.p[d.nn.best]}`);
  }
  // the name inside a sentence about something else: a lookup only because the network had no answer
  const q = 'which graphql client did the team pick?';
  await E.ask(q);
  const d = R.decide(q);
  ok(d.by === 'map lookup' && d.skill && !d.skill.bare && !d.skill.asked && !d.skill.phrase, `router5 (setup) "${q}" is a lookup because the network had no answer`, `by=${d.by} skill=${JSON.stringify(d.skill)}`);
  ok(E.verdict() === 'the network had no answer, but “graphql” is a skill on the map', 'router5 that verdict says the network had no answer', E.verdict());
  ok(d.nn.best === R.NN.UNK || d.nn.p[d.nn.best] < R.SURE, 'router5 and it had none: out of scope, or under SURE', `best=${R.NN.ids[d.nn.best]} p=${d.nn.p[d.nn.best]}`);
});

const N = await page(false);   // full motion: every wait() is a timer on the virtual clock

await item('ask:5 full motion: the typed-in demo is not read out', async () => {
  const E = N;
  ok(E.$('#llm-q').textContent === E.ASK_DEMO && E.$('#llm-q').dataset.who === 'DEMO' && E.$('#llm-out').textContent === strip(E.ROUTER.decide(E.ASK_DEMO).it.a), 'ask:5 (setup) open() typed and answered the demo question');
  ok(E.$('#llm-sr').textContent === '', 'ask:5 #llm-sr stays empty after the page\'s own question', JSON.stringify(E.$('#llm-sr').textContent.slice(0, 50)));
});

await item('ask:3 a superseded run draws nothing more', async () => {
  const E = N, grid = E.$('#emb-grid'), sums = () => grid.children.filter(r => r.classList.contains('sum')).length;
  // (a) overtaken during the last word-chip wait
  E.LLM.run('what is your tech stack');
  ok(await E.until(() => E.$('#tok-row').children.length === 5 && E.$('#tok-row').children.every(c => c.classList.contains('show'))), 'ask:3 (setup) run A shows its last word chip');
  const B = 'tell me about your fine-tuning work please';   // seven word chips: B is still reading when A's last wait ends
  E.LLM.run(B);
  await E.clock.advance(150);   // well past A's last word-chip wait (55 ms), while B is still showing its seven words
  ok(E.$('#tok-row').children.filter(c => c.classList.contains('show')).length < 7 && E.$('#llm-q').textContent === B, 'ask:3 (setup) B is still reading its words');
  ok(grid.children.length === 0 && E.active() === 'read', 'ask:3 run A overtaken after its word chips appends no rows to #emb-grid (and leaves the stage on B\'s "read")',
    `active=${E.active()} rows: ${grid.children.map(r => r.querySelector('.t').textContent).join(' / ')}`);
  await E.clock.idle();
  const wantB = E.ROUTER.NN.explain(B).words.slice(0, 7).map(w => w.raw);
  ok(sums() === 1 && grid.children.slice(0, -1).map(r => r.querySelector('.t').textContent).join(' ') === wantB.join(' '), 'ask:3 the grid ends with B\'s rows only (one "Σ → relu")',
    grid.children.map(r => r.querySelector('.t').textContent).join(' / '));
  // (b) overtaken during the last hidden-layer-row wait
  E.LLM.run('what is your tech stack');
  ok(await E.until(() => grid.children.length > 0 && grid.children.every(r => r.classList.contains('show'))), 'ask:3 (setup) run A shows its last hidden-layer row');
  E.LLM.run(B);
  const barsB0 = E.barLabels().join('|');
  await E.clock.advance(150);   // well past A's last row wait (50 ms); B, with seven words, is still reading
  ok(E.$('#tok-row').children.filter(c => c.classList.contains('show')).length < 7, 'ask:3 (setup) B is still reading its words');
  ok(barsB0 === '||||' && E.barLabels().join('|') === '||||', 'ask:3 run A overtaken after its rows does not reset the bars for its old question', E.barLabels().join('|'));
  ok(E.active() === 'read' && grid.children.length === 0, 'ask:3 nor does it move the stage on (B is still reading)', `active=${E.active()} rows=${grid.children.length}`);
  await E.clock.idle();
  const top = E.ANS_LABEL(E.ROUTER.NN.ids[E.ROUTER.NN.explain(B).top[0]]);
  ok(sums() === 1 && E.barLabels()[0] === top && E.$('#llm-q').textContent === B, 'ask:3 B finishes with its own grid and bars', `bars[0]=${E.barLabels()[0]} want ${top}`);
});

await item('ask:2 a retrain that ends under a pick or "tell me more" shows the new numbers', async () => {
  const E = N, NN = E.ROUTER.NN;
  // (a) a pick chip pressed during the retrain
  await E.ask('agents or postgres maybe');
  const chip = E.$('#llm-rel .pchip');
  ok(!!chip, 'ask:2 (setup) an unsure answer offers the network\'s guesses as pick chips', `by=${E.LLM._().last.by}`);
  const src = E.LLM._().last.src, pickId = chip.dataset.pick, pickC = NN.IDX.get(pickId), oldP = E.LLM._().last.d.nn.p[pickC];
  E.reseed(7);   // a fixed retrain seed, so these numbers do not hang on how many sparks the canvas drew before
  E.$('#retrain').click();
  await E.clock.advance(40);
  ok(!NN.st.ready && E.LLM._().busy, 'ask:2 (setup) the retrain is under way');
  chip.click();
  await E.clock.idle();
  const d2 = E.ROUTER.decide(src), newP = d2.nn.p[pickC];
  ok(f2(oldP) !== f2(newP), 'ask:2 (setup) the new weights give a visibly different p for the pick', `${f2(oldP)} → ${f2(newP)}`);
  ok(E.statsP() === f2(newP), 'ask:2 pick: the stats line shows p from the retrained network', `shown ${E.statsP()}, old ${f2(oldP)}, new ${f2(newP)}`);
  ok(E.firstScore() === f2(d2.top[0].p) && E.LLM._().last.d.nn.p[pickC] === newP, 'ask:2 pick: the decision rows (and last.d) are the new network\'s', `row ${E.firstScore()}, new top ${f2(d2.top[0].p)}; last.d p ${E.LLM._().last.d.nn.p[pickC]} vs new ${newP}`);
  ok(/picked/.test(E.verdict() || ''), 'ask:2 pick: the verdict row still says it was picked', E.verdict());
  // (b) "tell me more" during the retrain
  await E.ask('how do you do evals');
  const L0 = E.LLM._().last, more = E.$('#llm-rel [data-q="tell me more"]'), c = L0.pickC, old2 = L0.d.nn.p[c];
  ok(!!more && c != null, 'ask:2 (setup) the answer offers "tell me more"');
  E.reseed(5);   // not the seed above: the same seed would rebuild the very network it is replacing
  E.$('#retrain').click();
  await E.clock.advance(40);
  more.click();
  await E.clock.idle();
  const d3 = E.ROUTER.decide('how do you do evals'), new2 = d3.nn.p[c];
  ok(f2(old2) !== f2(new2), 'ask:2 (setup) the new weights give a visibly different p for the answer', `${f2(old2)} → ${f2(new2)}`);
  ok(E.statsP() === f2(new2), 'ask:2 tell me more: the stats line shows p from the retrained network', `shown ${E.statsP()}, old ${f2(old2)}, new ${f2(new2)}`);
  ok(E.firstScore() === f2(d3.top[0].p) && E.LLM._().last.d.nn.p[c] === new2, 'ask:2 tell me more: the decision rows (and last.d) are the new network\'s', `row ${E.firstScore()}, new top ${f2(d3.top[0].p)}; last.d p ${E.LLM._().last.d.nn.p[c]} vs new ${new2}`);
  // (c) "tell me more" during a retrain after which the network would pick another answer: the one being continued stays lit
  const litBar = () => E.LLM._().bars.find(b => b.row.className.split(' ').includes('pick'));
  const q3 = 'shopify agents';
  await E.ask(q3);
  const L3 = E.LLM._().last, more3 = E.$('#llm-rel [data-q="tell me more"]'), c3 = L3.pickC;
  ok(!!more3 && c3 != null && L3.by === 'classifier', 'ask:2 (setup) "shopify agents" is a classifier answer that offers "tell me more"', `by=${L3.by}`);
  E.reseed(3);
  E.$('#retrain').click();
  await E.clock.advance(40);
  ok(!NN.st.ready, 'ask:2 (setup) the second retrain is under way');
  more3.click();
  await E.clock.idle();
  const d4 = E.ROUTER.decide(q3), lit = litBar();
  ok(d4.c !== c3, 'ask:2 (setup) after this retrain the network would pick another answer', `continued ${NN.ids[c3]}, now ${d4.id}`);
  ok(!!lit && lit.c === c3, 'ask:2 tell me more: the lit bar is the answer being continued, not the new pick', `lit ${lit ? NN.ids[lit.c] : '(none)'}, continued ${NN.ids[c3]}, new pick ${d4.id}`);
  ok(!!lit && E.statsP() === lit.p.textContent && E.statsP() === f2(d4.nn.p[c3]), 'ask:2 tell me more: the stats line and the lit bar show the same new p', `stats ${E.statsP()}, bar ${lit ? lit.p.textContent : ''}, new ${f2(d4.nn.p[c3])}`);
  ok(/second part of the same answer/.test(E.verdict() || ''), 'ask:2 tell me more: the verdict still says which answer it continues', E.verdict());
  // (d) the other order: "tell me more" (from (c)) has finished, then a retrain after which the network would pick another answer
  ok(E.LLM._().last.by === 'follow-up' && E.LLM._().last.pickC === c3 && !E.LLM._().busy, 'ask:2 (setup) "tell me more" has finished and is on screen', `by=${E.LLM._().last.by}`);
  E.reseed(2); E.$('#retrain').click(); await E.clock.idle();
  const d5 = E.ROUTER.decide(q3), lit5 = litBar();
  ok(d5.c !== c3, 'ask:2 (setup) after this retrain too the network would pick another answer', `continued ${NN.ids[c3]}, now ${d5.id}`);
  ok(!!lit5 && lit5.c === c3, 'ask:2 retrain after tell me more: the lit bar is the answer being continued, not the new pick', `lit ${lit5 ? NN.ids[lit5.c] : '(none)'}, continued ${NN.ids[c3]}, new pick ${d5.id}`);
  ok(E.verdict() === 'the second part of the same answer', 'ask:2 retrain after tell me more: the verdict is still "the second part of the same answer"', E.verdict());
  ok(!!lit5 && E.statsP() === lit5.p.textContent && E.statsP() === f2(d5.nn.p[c3]), 'ask:2 retrain after tell me more: the stats line shows the lit bar\'s new p', `stats ${E.statsP()}, bar ${lit5 ? lit5.p.textContent : ''}, new ${f2(d5.nn.p[c3])}`);
  ok(/^retrained from a new random start · seed \d+$/.test(E.$('#fb-msg').textContent), 'ask:2 retrain after tell me more: #fb-msg names no answer other than the lit one', E.$('#fb-msg').textContent);
  // (e) "tell me more" once more: nothing further was written. A retrain under that keeps saying so
  const more5 = E.$('#llm-rel [data-q="tell me more"]');
  if (more5) { more5.click(); await E.clock.idle(); } else await E.ask('tell me more');
  ok(E.LLM._().last.by === 'follow-up' && E.LLM._().last.it.id === 'nomore', 'ask:2 (setup) a second "tell me more" has nothing further', `by=${E.LLM._().last.by} it=${E.LLM._().last.it.id}`);
  E.reseed(2); E.$('#retrain').click(); await E.clock.idle();
  ok(E.verdict() === 'nothing further was written for this one', 'ask:2 retrain after a "tell me more" with nothing further: the verdict still says so', E.verdict());
});

await item('ask:12 a pick or "tell me more" pressed during a 👍 step shows the stepped network\'s numbers', async () => {
  // the step changes the weights at once, but the stored decision used to be renewed only after its 1.5 s show
  const E = N, NN = E.ROUTER.NN, q = 'shopify agents';
  await E.ask(q);
  const chip = E.$('#llm-rel .pchip'), up = E.$('#fb-up');
  ok(!!chip && !up.disabled && E.LLM._().last.train, 'ask:12 (setup) the answer can be trained on and offers a pick chip', `train=${E.LLM._().last.train}`);
  const c = NN.IDX.get(chip.dataset.pick), p0 = E.LLM._().last.d.nn.p[c], top0 = E.LLM._().last.d.top[0].p;
  up.click();
  await E.clock.advance(100);
  ok(E.LLM._().busy, 'ask:12 (setup) the 👍 step is still being shown');
  chip.click();
  await E.clock.idle();
  const d = E.ROUTER.decide(q);
  ok(f2(d.top[0].p) !== f2(top0), 'ask:12 (setup) the step visibly changed the top pick\'s p', `${f2(top0)} → ${f2(d.top[0].p)}`);
  ok(E.statsP() === f2(d.nn.p[c]), 'ask:12 the stats line shows p from the stepped network', `shown ${E.statsP()}, before ${f2(p0)}, now ${f2(d.nn.p[c])}`);
  ok(E.firstScore() === f2(d.top[0].p) && E.LLM._().last.d.nn.p[c] === d.nn.p[c], 'ask:12 the decision rows (and last.d) are the stepped network\'s', `row ${E.firstScore()}, now ${f2(d.top[0].p)}`);
});

await item('ask:1 full motion: retrain re-enables 👍/👎', async () => {
  const E = N;
  await E.ask('what is your tech stack');
  E.reseed(14); E.$('#retrain').click();
  await E.clock.advance(40);
  ok(E.$('#fb-up').disabled, 'ask:1 disabled while the retrain animates');
  await E.clock.idle();
  ok(!E.$('#fb-up').disabled && !E.$('#fb-down').disabled, 'ask:1 enabled once the animated retrain ends');
});

const litBar = E => E.LLM._().bars.find(b => b.row.className.split(' ').includes('pick'));

await item('askui3 after a retrain or a finished 👍/👎 step the stats line has the new p', async () => {
  const E = N, q = 'how do you do evals';
  await E.ask(q);
  const c = E.LLM._().last.pickC, p0 = E.statsP();
  const agree = what => { const b = litBar(E); ok(!!b && b.c === c && E.statsP() === b.p.textContent && E.statsP() === E.firstScore(), `askui3 ${what}: the stats line's p is the lit bar's and the first decision row's`, `stats ${E.statsP()}, bar ${b ? b.p.textContent : '(none)'}, row ${E.firstScore()}`); };
  E.reseed(31); E.$('#retrain').click(); await E.clock.idle();
  const p1 = f2(E.ROUTER.decide(q).nn.p[c]);
  ok(p1 !== p0, 'askui3 (setup) the retrain visibly changed p', `${p0} → ${p1}`);
  agree('after the retrain');
  E.$('#fb-up').click(); await E.clock.idle(); agree('after 👍');
  E.$('#fb-down').click(); await E.clock.idle(); agree('after 👎');
  ok(!/ now/.test(E.$('#llm-stats').textContent.split(' · ')[1] || ''), 'askui3 while the answer on screen stays lit, its p is not marked "now"', E.$('#llm-stats').textContent);
  // after a retrain the network may pick another answer, or none: the lit bar is then the new pick's (or no bar is lit), and
  // the stats line's p stays the answer on screen's, under the new weights, marked "now"
  for (const [seed, what] of [[3, 'another answer'], [6, "I don't know"]]) {
    const q2 = 'shopify agents';
    await E.ask(q2);
    const c2 = E.LLM._().last.pickC;
    ok(E.LLM._().last.by === 'classifier' && c2 != null && !/ now/.test(E.$('#llm-stats').textContent), `askui3 (setup) "${q2}" is a classifier answer with a plain p`, E.$('#llm-stats').textContent);
    E.reseed(seed); E.$('#retrain').click(); await E.clock.idle();
    const d2 = E.ROUTER.decide(q2), b = litBar(E), seg = (E.$('#llm-stats').textContent.match(/ · p [\d.]+(?: now)?/) || [''])[0];
    ok(d2.c !== c2, `askui3 (setup) after seed ${seed} the network would give ${what}`, `now ${d2.id} (${d2.by})`);
    ok((b ? b.c : null) === (d2.by === 'classifier' ? d2.c : null), `askui3 seed ${seed}: the lit bar is the new pick's, or none when it would not answer`, `lit ${b ? E.ROUTER.NN.ids[b.c] : '(none)'}, now ${d2.id} (${d2.by})`);
    ok(seg === ` · p ${f2(d2.nn.p[c2])} now`, `askui3 seed ${seed}: the stats line gives the p of the answer on screen under the new weights, marked "now"`, JSON.stringify(seg));
  }
});

await item('askui4 after a retrain a bar is lit only when the network chose the answer', async () => {
  const E = N, NET = ['classifier', 'exact match', 'keywords', 'out of scope'];
  for (const [q, s] of [['test', 41], ['zxqv blorptang', 42], ['agents or postgres maybe', 43], ['你好 weather', 44]]) {
    await E.ask(q);
    const by0 = E.LLM._().last.by;
    E.reseed(s); E.$('#retrain').click(); await E.clock.idle();
    const d = E.ROUTER.decide(q), lit = litBar(E);
    ok(!NET.includes(by0) && !NET.includes(d.by), `askui4 (setup) "${q}" was ${by0}, and is ${d.by} after the retrain`);
    ok(!lit, `askui4 "${q}": no bar lit after the retrain`, lit ? `lit ${lit.w.textContent} ${lit.p.textContent} · verdict ${E.verdict()}` : '');
  }
  // a network answer that the retrained network would no longer give: nothing lit, and the note says what it would do in the verdict's words
  await E.ask('shopify agents');
  E.reseed(6); E.$('#retrain').click(); await E.clock.idle();
  const d = E.ROUTER.decide('shopify agents'), lit = litBar(E);
  ok(E.LLM._().last.by === 'classifier' && d.by === 'not sure', 'askui4 (setup) "shopify agents" was a classifier answer and is "not sure" after the retrain', `now ${d.by}`);
  ok(!lit && / · it would now answer: I don't know$/.test(E.$('#fb-msg').textContent), 'askui4 no bar lit, and #fb-msg says it would now answer "I don\'t know"', `lit ${lit ? lit.w.textContent : '(none)'} · ${E.$('#fb-msg').textContent}`);
});

await item('askui10 a 👍 step cut short by "tell me more" is still reported', async () => {
  const E = N, NN = E.ROUTER.NN;
  await E.ask('how do you do evals');
  const fb0 = NN.st.fb;
  E.$('#fb-up').click(); await E.clock.advance(300);
  E.$('#llm-rel [data-q="tell me more"]').click(); await E.clock.idle();
  ok(NN.st.fb === fb0 + 1 && E.LLM._().last.by === 'follow-up' && !E.LLM._().busy, 'askui10 (setup) the step counted and "tell me more" has finished', `steps ${fb0} → ${NN.st.fb}`);
  ok(E.$('#net-tag2').textContent === `${NN.st.fb} feedback steps saved here`, 'askui10 the canvas tag reports the saved step', E.$('#net-tag2').textContent);
  ok(/^real step · loss [\d.]+ → [\d.]+ · p\(evals\) [\d.]+ → [\d.]+ · kept in this browser$/.test(E.$('#fb-msg').textContent), 'askui10 #fb-msg reports the step', JSON.stringify(E.$('#fb-msg').textContent));
  // the other timing: the run that takes over is short (nothing further to say) and ends before the step's own wait does
  await E.ask('how do you do evals');
  E.$('#llm-rel [data-q="tell me more"]').click(); await E.clock.idle();
  ok(E.LLM._().last.by === 'follow-up' && !!E.LLM._().last.train, 'askui10 (setup) "tell me more" is on screen and can be trained on', `by=${E.LLM._().last.by} train=${E.LLM._().last.train}`);
  const fb1 = NN.st.fb;
  E.$('#fb-up').click(); await E.clock.advance(100);
  const again = E.$('#llm-rel [data-q="tell me more"]');   // by its chip if it is still offered, else typed
  if (again) again.click(); else E.LLM.run('tell me more');
  await E.clock.idle();
  ok(NN.st.fb === fb1 + 1 && E.LLM._().last.it.id === 'nomore' && !E.LLM._().busy, 'askui10 (setup) the step counted and the short run has finished', `steps ${fb1} → ${NN.st.fb}, it=${E.LLM._().last.it.id}`);
  ok(E.$('#net-tag2').textContent === `${NN.st.fb} feedback steps saved here` && /^real step · loss /.test(E.$('#fb-msg').textContent), 'askui10 a step that outlasts the run that cut it short is reported when it ends', `tag2=${E.$('#net-tag2').textContent} msg=${JSON.stringify(E.$('#fb-msg').textContent)}`);
});

await item('ask:14 the long-question caption does not run into the next one on a narrow canvas', async () => {
  // a 1024 px viewport gives the canvas about 507 px at the page's 1.18 text scale: "first 8 of 9 words" does not fit beside the hidden-layer caption there
  const E = boot({ file: FILE, reduced: true, width: 507, height: 256, fz: 1.18 });
  E.LLM.init(); E.show('#llm'); await E.clock.idle();
  E.ctxLog.length = 0;
  E.LLM.run('agents evals postgres shopify frontend founder hobbies resume contact'); await E.clock.idle();
  const a = E.ctxLog.filter(t => /^(first )?\d+ of \d+( words)?$/.test(t[0])).pop(), b = E.ctxLog.filter(t => /hidden layer/.test(t[0])).pop();
  ok(!!a && !!b, 'ask:14 (setup) the canvas drew both captions, the long form of the second', `${a ? a[0] : '(none)'} | ${b ? b[0] : '(none)'}`);
  const aR = a[1] + a[3] / 2, bL = b[1] - b[3] / 2;
  ok(aR < bL, 'ask:14 at 507 px the input caption ends before the hidden-layer caption starts', `"${a[0]}" ends at ${aR.toFixed(0)}, "${b[0]}" starts at ${bL.toFixed(0)}`);
  ok(/^\d+ of \d+$/.test(a[0]), 'ask:14 by falling back to the short form', a[0]);
});

await item('askui2 the canvas captions never run into each other on phone and narrow desktop canvases', async () => {
  const qs = ['go js ai ml qa db ux ui os vm ci cd pm hr it ar vr bi ip qc kv rl nl sql api sdk', 'agents evals postgres shopify frontend founder hobbies resume contact', 'what is your tech stack'];
  for (const [fz, w0, w1] of [[1.08, 280, 340], [1.18, 500, 510]]) {
    const E = boot({ file: FILE, reduced: true, width: w0, height: 256, fz }), bad = [];
    E.LLM.init(); E.show('#llm'); await E.clock.idle();
    let n = 0;
    for (const q of qs) {
      E.LLM.run(q); await E.clock.idle();
      for (let w = w0; w <= w1; w++) {
        E.ctxLog.length = 0; E.resize(w); n++;
        const caps = E.ctxLog.filter(t => t[2] === 256 - 9).map(([t, x, , wd]) => [t, x - wd / 2, x + wd / 2]).sort((a, b) => a[1] - b[1]);
        if (!caps.some(c => /hidden/.test(c[0]))) bad.push(`w ${w}: no hidden-layer caption`);
        caps.forEach((c, i) => { if (i && caps[i - 1][2] >= c[1]) bad.push(`w ${w}: "${caps[i - 1][0]}" ends at ${caps[i - 1][2].toFixed(1)}, "${c[0]}" starts at ${c[1].toFixed(1)}`); });
      }
    }
    ok(!bad.length, `askui2 --fz ${fz}, canvas ${w0} to ${w1} px, 25, 9 and 5 words (${n} layouts): every caption ends before the next starts`, `${bad.length} bad: ${bad.slice(0, 4).join('; ')}`);
  }
});

await item('askui5 askui6 stored feedback: only steps it can replay count, and a refused write keeps this session\'s steps', async () => {
  const E = boot({ file: FILE, reduced: true }), KEY = 'dalin-lm-feedback-v1', NN = E.ROUTER.NN, tag = () => E.$('#net-tag2').textContent;
  // eight stored entries, one of them a step it can replay; the last but one is for an answer the page no longer has
  E.store.set(KEY, JSON.stringify([1, 2, 3, null, 'x', { q: 5, id: 'evals' }, { q: 'old question', id: 'removed_answer', good: true }, { q: 'how do you do evals', id: 'evals', good: true }]));
  E.LLM.init(); E.show('#llm'); await E.clock.idle();
  ok(NN.st.ready && NN.st.fb === 1, 'askui5 of eight stored entries, only the one it can replay is counted', `st.fb=${NN.st.fb}`);
  E.LLM.run('what is your tech stack'); await E.clock.idle();
  E.$('#fb-up').click(); await E.clock.idle();
  ok(tag() === '2 feedback steps saved here' && JSON.parse(E.store.get(KEY)).length === 2, 'askui5 the next 👍 makes 2, and only those 2 are saved back', `${tag()} · stored ${E.store.get(KEY)}`);
  E.store.set = () => { throw new Error('QuotaExceededError'); };   // from here the storage refuses writes (private mode, or quota full)
  E.$('#fb-up').click(); await E.clock.idle(); E.$('#fb-up').click(); await E.clock.idle();
  ok(NN.st.fb === 4 && tag() === '4 feedback steps saved here', 'askui6 (setup) two more steps, kept in memory', `st.fb=${NN.st.fb} ${tag()}`);
  E.reseed(9); E.$('#retrain').click(); await E.clock.idle();
  ok(NN.st.ready && NN.st.fb === 4, 'askui6 a retrain replays this session\'s steps too', `st.fb=${NN.st.fb}`);
  E.$('#fb-up').click(); await E.clock.idle();
  ok(tag() === '5 feedback steps saved here', 'askui6 and the next 👍 counts on from them', tag());
});

/* ── ask:10 contrast, from the page's own CSS ── */
await item('ask:10 contrast of the small ink on tinted chips', async () => {
  const html = fs.readFileSync(FILE, 'utf8');
  const css = [...html.matchAll(/<style>([\s\S]*?)<\/style>/g)].map(m => m[1]).sort((a, b) => b.length - a.length)[0];
  // every rule written for the selector, in source order, and the last declaration of a property: the one the cascade keeps
  const ruleIn = (text, sel) => { const ms = [...text.matchAll(new RegExp('(?:^|[}\\n])\\s*' + sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*\\{([^}]*)\\}', 'g'))]; if (!ms.length) throw new Error('no CSS rule ' + sel); return ms.map(m => m[1]).join(';'); };
  const propIn = (text, sel, p) => [...ruleIn(text, sel).matchAll(new RegExp('(?:^|;|\\s)' + p + '\\s*:\\s*([^;]+)', 'g'))].pop()?.[1]?.trim();
  const rule = sel => ruleIn(css, sel), prop = (sel, p) => propIn(css, sel, p);
  ok(propIn(css + '\n.tok .id { color: var(--ink-faint); }', '.tok .id', 'color') === 'var(--ink-faint)', 'ask:10 (setup) a later rule for the same selector is the one this test reads');
  const root = rule(':root'), cssVar = n => (root.match(new RegExp('--' + n + '\\s*:\\s*([^;]+);')) || [])[1].trim();
  const hex = h => { const v = h.replace('#', ''); return [0, 2, 4].map(i => parseInt(v.slice(i, i + 2), 16)); };
  const resolve = v => /^var\(--([\w-]+)\)$/.test(v) ? cssVar(v.slice(6, -1)) : v;
  const hsl = (h, s, l) => { s /= 100; l /= 100; const k = n => (n + h / 30) % 12, a = s * Math.min(l, 1 - l); return [0, 8, 4].map(n => 255 * (l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1)))); };
  const over = (fg, a, bg) => fg.map((c, i) => c * a + bg[i] * (1 - a));
  const lum = rgb => { const [r, g, b] = rgb.map(c => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  const panel = hex(cssVar('panel')), dim = hex(cssVar('ink-dim'));

  ok(prop('.tok .id', 'color') === 'var(--ink-dim)', 'ask:10 .tok .id uses var(--ink-dim), not --ink-faint', prop('.tok .id', 'color'));
  ok(prop('.qchip small', 'color') === 'var(--ink-dim)', 'ask:10 .qchip small uses var(--ink-dim), not --ink-faint', prop('.qchip small', 'color'));
  const op = prop('.llm-stage .n', 'opacity');
  ok(op === undefined || parseFloat(op) >= 1, 'ask:10 .llm-stage .n has no opacity below 1', `opacity: ${op}`);

  // word chips: hsla(h, S%, L%, A) for every hue the panel uses, over --panel
  const ask = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]).find(s => s.includes('const LLM = (() =>'));
  const HUES = JSON.parse(ask.match(/const HUES = (\[[\d,\s]+\])/)[1]);
  const tb = prop('.tok', 'background').match(/hsla\(var\(--h\),\s*([\d.]+)%,\s*([\d.]+)%,\s*([\d.]+)\)/);
  const rgba = s => { const m = s.match(/rgba\(\s*(\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\)/); return { c: [+m[1], +m[2], +m[3]], a: +m[4] }; };
  const tokBgs = HUES.map(h => [`word chip hue ${h}`, over(hsl(h, +tb[1], +tb[2]), +tb[3], panel)]);
  const guessBgs = ['.qchip', '.qchip:hover', '.qchip.pchip', '.qchip.pchip:hover'].map(sel => { const { c, a } = rgba(prop(sel, 'background')); return [sel, over(c, a, panel)]; });
  const lowDim = [...tokBgs, ...guessBgs].map(([n, bg]) => [n, ratio(dim, bg)]).filter(([, r]) => r < 4.5);
  ok(!lowDim.length, `ask:10 --ink-dim (${cssVar('ink-dim')}) reaches 4.5:1 on every word-chip and guess-chip background`, lowDim.map(([n, r]) => `${n} ${r.toFixed(2)}`).join('; '));
  // and every ink a rule can give them: the rules for these selectors and for more specific ones (".llm-under .tok .id",
  // ".qchip.pchip small", ".tok .id:hover"), because the cascade keeps the more specific rule wherever it is written
  const simple = c => c.replace(/::.*$/, '').match(/^[a-z]+|[.#][\w-]+/gi) || [], has = (c, t) => simple(t).every(p => simple(c).includes(p));
  const covers = (sel, target) => {
    const a = sel.trim().split(/\s*[>+~]\s*|\s+/), b = target.split(/\s+/);
    if (/::/.test(a[a.length - 1]) || !has(a.pop(), b.pop())) return false;
    for (const c of a.reverse()) if (b.length && has(c, b[b.length - 1])) b.pop();
    return !b.length;
  };
  const bare = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const inks = target => [...bare.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(m => m[1].split(',').some(s => covers(s, target)))
    .flatMap(m => [...m[2].matchAll(/(?:^|;|\s)color\s*:\s*([^;]+)/g)].map(c => [m[1].trim(), c[1].trim()]));
  const ink = v => { const h = resolve(v); return /^#[\da-f]{6}$/i.test(h || '') ? hex(h) : null; };
  const idInks = inks('.tok .id'), smInks = inks('.qchip small');
  ok(idInks.length > 0 && smInks.length > 0, 'ask:10 (setup) the rules that set the ink of .tok .id and .qchip small are found', `${idInks.length} and ${smInks.length}`);
  const low = [[idInks, tokBgs], [smInks, guessBgs]].flatMap(([is, bgs]) => is.flatMap(([s, v]) => bgs.map(([n, bg]) => [`${s} (${v}) on ${n}`, ink(v) ? ratio(ink(v), bg) : 0]))).filter(([, r]) => r < 4.5);
  ok(!low.length, 'ask:10 every ink a rule gives .tok .id or .qchip small, more specific selectors included, reaches 4.5:1 on those backgrounds', low.map(([n, r]) => `${n} ${r.toFixed(2)}`).join('; '));
});

console.log(`\n${pass} checks passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
