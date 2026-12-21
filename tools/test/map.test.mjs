// Tests for the knowledge-map / experience / projects fixes, run on the REAL page code via a fake DOM.
// node tools/test/map.test.mjs [index.html]   (exits 1 on any failure)
import fs from 'node:fs';
import { boot } from './map-fakedom.mjs';
const file = process.argv[2] || (await import('node:url')).fileURLToPath(new URL('../../index.html', import.meta.url));
let fails = 0, passes = 0;
const ok = (cond, name, extra = '') => { if (cond) passes++; else { fails++; console.log('FAIL', name, extra); } };
const src = fs.readFileSync(file, 'utf8');

// ── map:A1 career clock end year, NOW label vs year labels, across 14 years of dates ──
{
  let worst = Infinity, bad = [];
  for (let y = 2026; y <= 2040; y++) for (let m = 0; m < 12; m++) {
    if (y === 2026 && m < 11) continue;
    const S = boot({ file, date: new Date(y, m, 15) }); S.KMAP.build();
    const svg = S.byId['km-svg'], all = svg.all();
    const now = all.find(e => e.tagName === 'text' && e.textContent === 'NOW');
    const years = all.filter(e => e.attrs.class === 'km-year');
    const ticks = all.filter(e => e.tagName === 'line' && e.attrs.stroke === 'rgba(148,163,184,0.35)').length;   // = Y1 - Y0
    const box = e => { const x = +e.attrs.x, yy = +e.attrs.y, w = e.textContent.length * 6.6; return [x - w / 2, yy - 5.5, x + w / 2, yy + 5.5]; };
    const nb = box(now);
    for (const t of years) {
      const b = box(t), overlap = nb[0] < b[2] && b[0] < nb[2] && nb[1] < b[3] && b[1] < nb[3];
      if (overlap) bad.push(`${y}-${m + 1}: NOW on ${t.textContent}`);
    }
    if (!years.some(t => t.textContent === "'15")) bad.push(`${y}-${m + 1}: no '15`);
    const th = (Math.atan2(+now.attrs.y - 500, +now.attrs.x - 500) + Math.PI / 2 + 2 * Math.PI) % (2 * Math.PI);
    const nowYear = 2015 + th / (2 * Math.PI) * ticks, empty = 2015 + ticks - nowYear;
    worst = Math.min(worst, empty);
    const lastLbl = Math.max(...years.map(t => 2000 + +t.textContent.slice(1)));
    if (lastLbl > 2015 + ticks - 1) bad.push(`${y}-${m + 1}: label '${lastLbl} past clock end`);
  }
  ok(!bad.length, 'A1 NOW label clear of year labels, clock end follows the date', bad.slice(0, 4).join('; ') + (bad.length > 4 ? ` (+${bad.length - 4})` : ''));
  ok(worst >= 1 - 1e-6, 'A1 at least a year of empty arc after NOW at every date', 'min empty arc ' + worst.toFixed(2) + ' yrs');
}

// helpers to read the side panel
const fresh = (o = {}) => { const S = boot({ file, date: new Date(2026, 11, 19), ...o }); S.KMAP.build(); return S; };
const sideKey = S => {
  const h = S.byId['km-side'].innerHTML;
  if (/No match for/.test(h)) return 'none';
  const name = (h.match(/<h3>(?:<i[^>]*><\/i>)?([^<]*)<\/h3>/) || [])[1];
  const kind = /kicker">ROLE/.test(h) ? 'r' : /kicker">SKILL/.test(h) ? 's' : '?';
  const list = kind === 'r' ? S.ROLES : S.SKILLS;
  return kind + ':' + (list.find(x => x.name === name.replace(/&amp;/g, '&'))?.id || name);
};

// ── map:A2 scored search ──
{
  const S = fresh(), box = S.byId['km-search'];
  const cases = { ts: 's:typescript', rust: 'none', go: 'none', java: 'none', shopify: 'r:shopify', hinature: 'r:hinature',
    'fine-tune': 's:lora', finetune: 's:lora', 'fine tuning': 's:lora', fine: 's:lora', openai: 's:llm_apis', php: 's:early_web',
    post: 's:postgres', pyt: 's:python', react: 's:react', orium: 'r:orium', 'parker': 'r:parker-ai', agent: 's:agent_loops',
    temporal: 's:temporal', node: 's:nodejs', 'llms.txt': 's:llms_txt', rag: 's:rag', 'xyzzy': 'none', 'combyne': 'r:combyne',
    // "computer vision" is a name for Multimodal; "compute" means the GPU clusters, not the first word of that name
    'computer vision': 's:vlm', 'vision models': 's:vlm', compute: 's:gpu', 'rest api': 's:apis' };
  for (const [q, want] of Object.entries(cases)) {
    box.value = q; box.dispatch('input');
    const got = sideKey(S);
    ok(got === want, `A2 search "${q}"`, `got ${got}, want ${want}`);
  }
  box.value = 'zzz'; box.dispatch('input');
  ok(/No match for “zzz”/.test(S.byId['km-side'].innerHTML), 'A2 visible no-match state');
}

// ── map:A3 HiNature tech years capped ──
{
  const S = fresh();
  const yrs = id => { S.KMAP.focus(id); return (S.byId['km-side'].innerHTML.match(/(\d{4}) → (\w+) · ~([\d.]+) yrs/) || []).slice(1).join(' '); };
  ok(yrs('figma') === '2019 2023 2.5', 'A3 Design systems years', yrs('figma'));
  ok(yrs('gcp') === '2019 now 4', 'A3 GCP years', yrs('gcp'));
  ok(yrs('react') === '2019 now 5.5', 'A3 React years', yrs('react'));
  ok(yrs('founder') === '2019 now 8', 'A3 Founder runs to now', yrs('founder'));
  ok(S.ROLES.find(r => r.id === 'hinature').techUntil === 2020, 'A3 techUntil on hinature');
}

// ── roles (A4, A8, seo-a11y:A11) ──
{
  const S = fresh(); S.renderRoles();
  const h = S.byId['roles-list'].innerHTML;
  const parker = h.split('<article').find(a => a.includes('data-id="parker-ai"'));
  const stack = (parker.match(/<div class="stack">([\s\S]*?)<\/div>/) || [])[1] || '';
  for (const n of ['TypeScript', 'Postgres', 'Temporal', 'Python', 'React']) ok(stack.includes(`<span>${n}</span>`), `A4 Parker card shows ${n}`);
  ok(/<button type="button" class="more" data-jump="parker-ai"[^>]*>\+21 more<\/button>/.test(stack), 'A4 +N more control jumps to the map');
  ok(!/role="button"/.test(h), 'A8 no role=button head wrapping the MAP control');
  ok((h.match(/<button type="button" class="jump" data-jump=/g) || []).length === S.ROLES.length, 'A8 every MAP is a real button');
  ok((h.match(/<h3 class="name"><button type="button" aria-expanded="(true|false)" aria-controls="role-/g) || []).length === S.ROLES.length, 'seo-a11y:A11 role names are h3 with a toggle button');
  // full details from the map opens the card AND sets aria-expanded
  const btn = new S.El('button'), card = new S.El('article'); card.cls.add('role-card'); btn.attrs['aria-expanded'] = 'false';
  card.querySelector = sel => sel === '.name button' ? btn : null;
  S.doc.querySelector = () => card;
  const side = S.byId['km-side'];
  side.qsa = sel => sel === '[data-open]' ? [...side.innerHTML.matchAll(/data-open="([^"]+)"/g)].map(m => { const b = new S.El('button'); b.dataset.open = m[1]; side.openBtns = [b]; return b; }) : [];
  S.KMAP.focus('parker-ai');
  side.openBtns?.[0].dispatch('click', { detail: 1 });
  ok(card.cls.has('open') && btn.attrs['aria-expanded'] === 'true', 'A8 full details sets open + aria-expanded', JSON.stringify([...card.cls, btn.attrs]));
  ok(/<button type="button" class="tag" data-open=/.test(side.innerHTML), 'A6 full details is a button');
}

// ── projects (A5, A9, A10, seo-a11y:A11, content:A12) ──
{
  const S = fresh({ width: 1440 });
  const list = S.doc.getElementById('services-list');
  const cards = S.PROJECTS.map(() => new S.El('article')); list.qsa = sel => sel === '.svc' ? cards : [];
  S.renderProjects();
  const btn = S.byId['svc-toggle'], h = list.innerHTML;
  const visible = () => cards.filter(c => !c.cls.has('svc-hidden')).length;
  ok(S.byId['services-count'].textContent === '· 27 projects', 'A10 count reads projects', S.byId['services-count'].textContent);
  ok((h.match(/<a class="visit" href="[^"]+"/g) || []).length === S.PROJECTS.filter(p => p.url).length && S.PROJECTS.filter(p => p.url).length === 5, 'A5 VISIT is a real link on each linked card');
  ok((h.match(/<h3 class="name">/g) || []).length === 27, 'seo-a11y:A11 project names are h3');
  const want = { 1440: [8, 19], 1000: [9, 18], 700: [6, 21], 375: [5, 22], 1300: [8, 19], 900: [6, 21], 560: [5, 22], 561: [6, 21] };
  for (const [w, [v, n]] of Object.entries(want)) {
    S.resize(+w);
    ok(visible() === v && btn.textContent === `↓ Show ${n} more projects` && !btn.hidden, `A9 width ${w}: ${v} visible, "Show ${n} more projects"`, `${visible()} / ${btn.textContent}`);
  }
  btn.dispatch('click');
  ok(visible() === 27 && btn.textContent === '↑ Show fewer' && btn.attrs['aria-expanded'] === 'true', 'A9 expand shows all');
  S.resize(1000);
  ok(visible() === 27, 'A9 resize while expanded keeps all');
  btn.dispatch('click');
  ok(visible() === 9 && btn.attrs['aria-expanded'] === 'false', 'A9 collapse follows the current column count');
  ok(/US\$30K prize/.test(S.PROJECTS.find(p => p.id === 'paypaw').desc) && !/USD \$/.test(src), 'content:A12 US$30K');
}

// ── map:A6 keyboard + live region, A11 +N, perf:A8, A7 tour gating ──
{
  const S = fresh({ io: true }), svg = S.byId['km-svg'];
  const nodes = svg.all().filter(e => e.attrs.class && /km-(role|node)/.test(e.attrs.class));
  const stops = () => nodes.filter(n => n.attrs.tabindex === '0');
  ok(nodes.length === 65 && stops().length === 1, 'A6 one tab stop across 65 nodes', `${nodes.length} nodes, ${stops().length} stops`);
  const first = stops()[0];
  first.dispatch('keydown', { key: 'ArrowRight' });
  ok(stops().length === 1 && stops()[0] !== first && S.doc.activeElement === stops()[0], 'A6 ArrowRight moves the tab stop and focus');
  stops()[0].dispatch('keydown', { key: 'End' });
  ok(stops()[0] === S.doc.activeElement && /km-node/.test(stops()[0].attrs.class), 'A6 End goes to the last skill');
  stops()[0].dispatch('keydown', { key: 'ArrowRight' });
  ok(stops()[0] === first, 'A6 ArrowRight wraps to the first node');
  ok(/role="group" aria-label="Radial map/.test(src) && /id="km-side" aria-live="polite"/.test(src), 'A6 svg role=group, side panel polite live region');
  S.KMAP.focus('typescript');
  ok(S.byId['km-side'].attrs['aria-live'] === 'polite' && /<button type="button" class="tag" data-k="r:parker-ai"/.test(S.byId['km-side'].innerHTML), 'A6 tags are buttons, user picks announce');
  ok(/<span class="tag plain" title="[^"]+">\+1<\/span>/.test(S.byId['km-side'].innerHTML), 'map:A11 +N when projects are cut');
  S.KMAP.focus('postgres');
  ok(/>\+1<\/span>/.test(S.byId['km-side'].innerHTML), 'map:A11 +1 for Postgres');

  // perf:A8: off-screen pauses CSS + SMIL
  const vis = S.ios.find(o => !Array.isArray(o.o.threshold)), half = S.ios.find(o => Array.isArray(o.o.threshold));
  vis.cb([{ isIntersecting: false, target: svg }]);
  ok(svg.cls.has('off') && svg.paused === true, 'perf:A8 off-screen: .off + pauseAnimations');
  vis.cb([{ isIntersecting: true, target: svg }]);
  ok(!svg.cls.has('off') && svg.paused === false, 'perf:A8 on-screen: resumed');

  // A7: tour only with >= half visible, held off by any activity in the map
  const side = S.byId['km-side'], tour = S.intervals[S.intervals.length - 1];
  S.byId['km-search'].value = ''; S.byId['km-search'].dispatch('input');   // unlock
  S.tick(20000);
  half.cb([{ intersectionRatio: 0.3, isIntersecting: true }]);
  let before = side.innerHTML; tour();
  ok(side.innerHTML === before, 'A7 tour holds while under half the map shows');
  half.cb([{ intersectionRatio: 0.6, isIntersecting: true }]);
  tour();
  ok(side.innerHTML !== before && side.attrs['aria-live'] === 'off', 'A7 tour runs at >= half visible, silently');
  S.tick(20000);
  S.byId['kmap'].dispatch('pointermove'); before = side.innerHTML; tour();
  ok(side.innerHTML === before, 'A7 pointer activity in the map holds the tour');
  S.tick(13000); tour();
  ok(side.innerHTML !== before, 'A7 tour resumes 12 s after the last activity');
  ok(/@media \(max-width: 900px\)[\s\S]{0,400}\.km-side \{[^}]*height: 28rem; overflow-y: auto;/.test(src), 'A7 side panel height reserved under 900px');
}

// ── seo-a11y:A4 (my selectors): no text under 0.5625rem x --fz; .km-year uses --ink-faint ──
{
  const css = src.slice(src.indexOf('03 · KNOWLEDGE MAP (career clock)'), src.indexOf('/* ─── Footer ─── */'));
  const small = [...css.matchAll(/var\(--fz\) \* ([\d.]+)rem/g)].filter(m => +m[1] < 0.5625).map(m => m[0]);
  ok(!small.length, 'seo-a11y:A4 no font under 0.5625rem', small.join(', '));
  ok(/\.km-year \{[^}]*fill: var\(--ink-faint\)/.test(css), 'seo-a11y:A4 .km-year uses --ink-faint');
}
console.log(`${passes} passed, ${fails} failed`);
process.exit(fails ? 1 : 0);
