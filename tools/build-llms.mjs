#!/usr/bin/env node
// Writes llms.txt (the plain-text version of the site for agents and no-JS readers) from index.html.
// Re-run after any content change:  node tools/build-llms.mjs
// No dependencies. It evaluates the page's own data script, so llms.txt never drifts from what the page shows.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SITE = 'https://dalin.dev';
// An answer's "[How it works ↓](#how)" points into the page; read from llms.txt it has to name the page.
const onPage = t => t.replace(/\]\(#/g, `](${SITE}/#`);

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

  p('## Questions and answers', '', 'The answers the on-page model gives, written by me.', '');
  for (const k of KB) {
    const q = (KB_QUESTIONS?.[k.id] || k.q || [])[0] || `what about ${k.id.replace(/[_-]+/g, ' ')}?`;   // no sample question: fall back to the id
    p(`### ${heading(q, names)}`, '', onPage(k.a), '');
    if (KB_MORE?.[k.id]) p(onPage(KB_MORE[k.id]), '');
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd() + '\n';
}

const startedAs = () => { try { return fs.realpathSync(process.argv[1]); } catch { return null; } };   // argv[1] may come through a symlink, or be no file at all (node -e, stdin)
if (process.argv[1] && startedAs() === fileURLToPath(import.meta.url)) {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const txt = build(html);
  fs.writeFileSync(path.join(ROOT, 'llms.txt'), txt);
  console.log(`llms.txt: ${txt.split('\n').length} lines, ${txt.length} chars`);
}
