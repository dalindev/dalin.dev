#!/usr/bin/env node
// Writes llms.txt (the plain-text version of the site for agents and no-JS readers) from index.html.
// Re-run after any content change:  node tools/build-llms.mjs
// No dependencies. It evaluates the page's own data script, so llms.txt never drifts from what the page shows.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SITE = 'https://dalin.dev';
// An answer is written for the page, and llms.txt is read somewhere else. A link inside the site ("[How it works ↓](#how)",
// "(Dalin_Huang_Resume_2026.pdf)") has to name the site, and loses the arrow that points down a page the reader is not on. "The office below" points at a part of the page the text file does not
// have: it becomes a link to that part of the page. "The Experience section below" is in llms.txt too, but above the answers.
// tools/test/head.test.mjs fails on any "below" left in the answers, so a new one gets a line here.
const PLACES = { 'office': 'office', 'knowledge map': 'map', '👍 button': 'ask' };
export const onPage = t => t.replace(/\s*↓\s*\]\(/g, '](').replace(/\]\((?![a-z][\w+.-]*:)\/?/gi, `](${SITE}/`)
  .replace(/\b([Tt]he) (office|knowledge map|👍 button) below\b/g, (m, the, place) => `${the} ${place} on the page (${SITE}/#${PLACES[place]})`)
  .replace(/\b([Tt]he) Experience section below\b/g, '$1 Experience section above');

// The answers were written to be read on the page, by someone talking to its model. The text file says so once, above them,
// so a reader there does not take "this page" for the text file, or the model's "I" for mine.
export const QA_NOTE = `The answers the on-page model gives, written by me. They speak to a visitor of ${SITE}: "this page" and "here" mean that page, and "your browser" is the visitor's. Where an answer speaks of Dalin in the third person, "I" is the model.`;

export function loadData(html) {
  // The data script is the inline <script> that declares the KB; found by content, not by line number.
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
  const data = scripts.find(s => /\bconst KB\s*=\s*\[/.test(s));
  if (!data) throw new Error('data script (const KB = [...]) not found in index.html');
  const opt = n => `${n}: typeof ${n} === 'undefined' ? {} : ${n}`;   // optional tables
  return new Function(`${data}\nreturn { ROLES, PROJECTS, SKILLS, DOMAINS, KB, ${opt('KB_QUESTIONS')}, ${opt('KB_MORE')} };`)();
}

const attr = (html, re) => (html.match(re) || [])[1] || '';
const decode = s => s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
const QWORD = /^(what|who|whom|whose|how|why|where|when|which|is|are|was|were|do|does|did|can|could|have|has|will|would|should)\b/i;
// Sample questions are typed lower-case; restore the proper nouns the page already knows (employers, projects).
function properCase(t, names) {
  for (const n of names) t = t.replace(new RegExp(`\\b${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'gi'), n);
  return t;
}
function heading(q, names) {
  const t = properCase(q.trim().replace(/\s+/g, ' '), names);
  const h = t[0].toUpperCase() + t.slice(1);
  return QWORD.test(t) && !/[?.!]$/.test(t) ? h + '?' : h;
}

export function build(html) {
  const { ROLES, PROJECTS, SKILLS, DOMAINS, KB, KB_QUESTIONS, KB_MORE } = loadData(html);
  const name = decode(attr(html, /<h1>([^<]+)<\/h1>/)) || 'Dalin Huang';
  const desc = decode(attr(html, /<meta name="description"\s+content="([^"]*)"/));
  const href = re => attr(html, re);
  const contact = [
    ['Website', SITE],
    ['LinkedIn', href(/href="(https:\/\/www\.linkedin\.com\/[^"]+)"/)],
    ['GitHub', href(/href="(https:\/\/github\.com\/[^"]+)"/)],
    ['Email', href(/href="mailto:([^"]+)"/)],
    ['Resume (PDF)', (p => p && `${SITE}/${p}`)(href(/href="([^"/:]+\.pdf)"/))],
  ].filter(([, v]) => v);
  const roleName = Object.fromEntries(ROLES.map(r => [r.id, r.name]));
  const names = [...new Set([...ROLES.map(r => r.name), ...PROJECTS.map(pr => pr.name), 'Parker', 'Dalin', 'AI', 'LLMs', 'LLM', 'MVP', 'MCP', 'QA', 'I'])]
    .sort((a, b) => b.length - a.length);
  const out = [];
  const p = (...lines) => out.push(...lines);

  p(`# ${name}`, '', `> ${desc}`, '',
    `This is the plain-text version of ${SITE}, generated from the same data as the page (tools/build-llms.mjs). ` +
    'The page itself is interactive: an in-browser model answers questions, a 3D agent office and a skills map show the work.', '');

  p('## Contact', '', ...contact.map(([k, v]) => `- ${k}: ${v}`), '');

  p('## Experience', '');
  for (const r of [...ROLES].sort((a, b) => (b.end ?? 9999) - (a.end ?? 9999) || b.start - a.start)) {
    p(`### ${r.name} · ${r.title}`, '', `${r.period}${r.end == null ? ' (current)' : ''}`, '');
    if (r.blurb) p(r.blurb, '');
    p(...r.bullets.map(b => Array.isArray(b) ? `- **${b[0]}**: ${b[1]}` : `- ${b}`));
    if (r.metrics?.length) p(`- Numbers: ${r.metrics.map(m => `${m.k.toLowerCase()} ${m.v}`).join(' · ')}`);
    p('');
  }

  p('## Projects', '');
  for (const pr of PROJECTS) {
    const meta = [pr.year, pr.status, roleName[pr.at] || (pr.at === 'personal' ? 'personal' : pr.at)].filter(Boolean).join(' · ');
    p(`### ${pr.name}`, '', `${meta}${pr.url ? ` · ${pr.url}` : ''}`, '', pr.desc, '');
  }

  p('## Skills', '');
  for (const d of DOMAINS) {
    const list = SKILLS.filter(s => s.d === d.id);
    if (!list.length) continue;
    p(`### ${d.name}`, '', ...list.map(s => `- **${s.name}**: ${s.ev}`), '');
  }

  p('## Questions and answers', '', QA_NOTE, '');
  for (const k of KB) {
    const q = (KB_QUESTIONS?.[k.id] || k.q || [])[0] || `what about ${k.id.replace(/[_-]+/g, ' ')}?`;   // no sample question: fall back to the id
    p(`### ${heading(q, names)}`, '', onPage(k.a), '');
    if (KB_MORE?.[k.id]) p(onPage(KB_MORE[k.id]), '');
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd() + '\n';
}

// Started as a script, and not imported. Both sides are compared as real paths: argv[1] may come through a symlink, and under
// node --preserve-symlinks-main so does import.meta.url. argv[1] may also be no file at all (node -e, stdin). This file does not
// import tools/eval.mjs, which has the same check, so that it runs on its own.
const isMain = url => { try { return !!process.argv[1] && fs.realpathSync(fileURLToPath(url)) === fs.realpathSync(process.argv[1]); } catch { return false; } };
if (isMain(import.meta.url)) {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const txt = build(html);
  fs.writeFileSync(path.join(ROOT, 'llms.txt'), txt);
  console.log(`llms.txt: ${txt.split('\n').length} lines, ${txt.length} chars`);
}
