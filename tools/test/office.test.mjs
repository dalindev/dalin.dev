// Runs the REAL office script + REAL OFFICE_AGENTS out of index.html, with a stub DOM and a stub THREE.
import fs from 'node:fs'; import assert from 'node:assert/strict';
const FILE = process.argv[2] || (await import('node:url')).fileURLToPath(new URL('../../index.html', import.meta.url));   // node tools/test/office.test.mjs [index.html]
const html = fs.readFileSync(FILE, 'utf8');
const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
const data = scripts.find(s => s.includes('const OFFICE_AGENTS = ['));
const helpers = scripts.find(s => s.includes('function hash32'));
const office = scripts.find(s => s.includes('const OFFICE = (() =>'));
const cut = (src, a, b) => { const i = src.indexOf(a), j = src.indexOf(b, i); assert(i >= 0 && j > i, a); return src.slice(i, j); };
const helperSrc = [cut(helpers, 'const esc =', '\n'), cut(helpers, 'function hash32', '/* Run cb'), cut(helpers, 'function watchVisible', 'const SKILL_BY_ID')].join('\n');
const officeSrc = office.replace('return { init };', 'return { init, _: () => ({ paused, tickets, stats, selected, returnFocus, drawn, renderer, goal, view, labels, clock, LOW_KINDS, HIGH_KINDS, GATE_RATE, PROPS, FRAME_MS }) };');
assert(officeSrc !== office, 'patch point');

function any() {
  const store = new Map();
  return new Proxy(function () {}, {
    get(_, k) { if (k === Symbol.toPrimitive) return () => 0; if (k === 'then') return undefined; if (!store.has(k)) store.set(k, any()); return store.get(k); },
    set(_, k, v) { store.set(k, v); return true; }, apply() { return any(); }, construct() { return any(); }, has() { return true; },
  });
}
function env({ reduced = false, three = true } = {}) {
  const reg = {}, docL = {}, raf = [], textures = [];
  const doc = { activeElement: null, hidden: false, head: { appendChild() {} },
    addEventListener(t, f) { (docL[t] ||= []).push(f); }, fire(t, ev) { (docL[t] || []).forEach(f => f({ type: t, ...ev })); },
    getElementById: id => reg[id] && !reg[id].removed ? reg[id] : null, createElement: tag => el(tag) };
  function el(tag, id) {
    const e = { tagName: tag.toUpperCase(), id, style: { setProperty() {} }, attrs: {}, L: {}, kids: [], className: '', textContent: '', parentNode: null,
      classList: { s: new Set(), add(c) { this.s.add(c); }, remove(c) { this.s.delete(c); }, contains(c) { return this.s.has(c); } },
      setAttribute(k, v) { this.attrs[k] = String(v); }, getAttribute(k) { return this.attrs[k]; },
      addEventListener(t, f) { (this.L[t] ||= []).push(f); }, fire(t, ev = {}) { (this.L[t] || []).forEach(f => f({ type: t, stopPropagation() {}, ...ev })); },
      appendChild(c) { this.kids.push(c); c.parentNode = this; return c; }, insertBefore(c) { this.kids.unshift(c); c.parentNode = this; return c; },
      remove() { this.removed = true; }, focus() { doc.activeElement = this; },
      getBoundingClientRect: () => ({ width: 1200, height: 675, left: 0, top: 0 }),
      getContext: () => any(), cap: new Set(),
      setPointerCapture(id) { this.cap.add(id); }, hasPointerCapture(id) { return this.cap.has(id); },
      querySelector(sel) { if (sel === '.x') return this._x; if (sel === '.of-ctrl') return reg.ctrl; return null; },
      contains(x) { for (; x; x = x.parentNode) if (x === this) return true; return false; } };
    Object.defineProperty(e, 'innerHTML', { get() { return this._h || ''; }, set(v) { this._h = v; this._x = v.includes('class="x"') ? el('button') : null; if (this._x) this._x.parentNode = this; } });
    if (id) reg[id] = e;
    return e;
  }
  const host = el('div', 'office3d');
  for (const id of ['of-loading', 'of-labels', 'of-hud', 'of-card', 'of-hint', 'of-fallback', 'of-left', 'of-right', 'of-reset', 'of-pause', 'office-count']) host.appendChild(el('div', id));
  reg.ctrl = el('div'); ['of-left', 'of-right', 'of-reset', 'of-pause'].forEach(id => reg[id].parentNode = reg.ctrl);
  const win = { devicePixelRatio: 1, matchMedia: () => ({ matches: false }), addEventListener(t, f) { if (t === 'resize') win.onresize = f; } };
  class CanvasTexture { constructor(c) { this.image = c; this.repeat = any(); this.offset = { x: 0 }; textures.push(this); } clone() { return new CanvasTexture(this.image); } }
  class Renderer { constructor(o) { this.opts = o; this.pr = 1; this.renders = 0; this.shadowPasses = 0; this.domElement = el('canvas'); this.shadowMap = {}; }
    setPixelRatio(v) { this.pr = v; this.prCalls = (this.prCalls || 0) + 1; } getPixelRatio() { return this.pr; } setSize() {} setClearColor() {}
    render() { this.renders++; const s = this.shadowMap; if (s.autoUpdate !== false || s.needsUpdate) this.shadowPasses++; if (s.autoUpdate === false) s.needsUpdate = false; } }
  const T = new Proxy({}, { get(_, k) { return k === 'WebGLRenderer' ? Renderer : k === 'CanvasTexture' ? CanvasTexture : k === 'LinearFilter' ? 'LINEAR' : any(); } });
  if (three) win.THREE = T;
  const timeouts = [];
  const fn = new Function('document', 'window', 'performance', 'requestAnimationFrame', 'setTimeout', 'clearTimeout', 'REDUCED',
    data + '\n' + helperSrc + '\n' + officeSrc + '\nreturn { OFFICE, OFFICE_AGENTS };');
  const out = fn(doc, win, performance, f => (raf.push(f), raf.length), (f, ms) => (timeouts.push(f), timeouts.length), () => {}, reduced);
  let t = 0;
  const step = (hz, secs, jitter = 0.8) => { const n = Math.round(hz * secs); for (let i = 0; i < n; i++) { t += 1000 / hz + (Math.random() - 0.5) * jitter; const q = raf.splice(0); q.forEach(f => f(t)); } };
  return { ...out, reg, doc, win, raf, step, textures, timeouts, host };
}
const tick = () => new Promise(r => setImmediate(r));
let pass = 0; const ok = (c, m) => { assert(c, m); pass++; console.log('  ok', m); };

// 1. ticket policy (office:A1) against the page's own copy
{
  const E = env(); E.OFFICE.init(); await tick();
  const S = E.OFFICE._();
  const { LOW_KINDS: LOW, HIGH_KINDS: HIGH, GATE_RATE, PROPS } = S;
  console.log('ticket policy');
  ok(['prod deploy', 'migration', 'data write'].every(k => LOW.includes(k)), 'trusted prod deploys, migrations and data writes auto-ship');
  ok(HIGH.includes('refund') && HIGH.includes('plan change') && HIGH.includes('customer reply') && HIGH.some(k => k.startsWith('new kind')), 'new kinds, money and customer messages are gated');
  ok(!LOW.some(k => HIGH.includes(k)) && !LOW.some(k => /refund|customer|billing|plan|new kind/.test(k)), 'no kind is on both sides; no money/customer kind auto-ships');
  ok([...LOW, ...HIGH].every(k => `TKT-999 · ${k}`.length <= 31), 'ticket lines fit the 256px desk screen (<= 31 mono chars)');
  ok(Math.round(1 / GATE_RATE) === 7 && /one ticket in seven/.test(PROPS.gate[3]) && /about 1%/.test(PROPS.gate[3]), 'gate card states both the demo rate (1 in 7) and the real ~1%');
  ok(/prod deploys, data writes, and migrations included/.test(PROPS.pad[3]), 'auto-ship card still matches LOW_KINDS');
  ok(!/the 1% long tail<\/span>/.test(html), 'no gate label claims the demo rate is 1%');
  const rel = E.OFFICE_AGENTS.find(a => a.id === 'release').desc, bill = E.OFFICE_AGENTS.find(a => a.id === 'billing').desc;
  ok(/Trusted kinds of change ship end to end, prod included/.test(rel) && /Refunds, cancellations, and contacting a customer each need an explicit yes/.test(bill), 'OFFICE_AGENTS (data block) agrees with the policy');
  // long run: share of gated tickets and their kinds
  E.step(60, 900); const S2 = E.OFFICE._();
  const share = S2.stats.gated / (S2.stats.gated + S2.stats.shipped);
  console.log(`  900 s sim: shipped ${S2.stats.shipped}, gated ${S2.stats.gated}, gated share ${share.toFixed(3)}`);
  ok(share > 0.08 && share < 0.24, 'about one ticket in seven reaches the gate');
  ok(S2.tickets.every(t => (t.high ? HIGH : LOW).includes(t.kind)), 'live tickets take kinds from the right list');
}

// 2. frame cap + shadow cadence (office:A4, perf:A5) + GPU preference (perf:A4)
{
  console.log('frame cap / shadows / textures');
  for (const hz of [60, 90, 120, 144, 240]) {
    const E = env(); E.OFFICE.init(); await tick();
    const R = E.OFFICE._().renderer, r0 = R.renders, s0 = R.shadowPasses, c0 = E.OFFICE._().clock;
    E.step(hz, 10);
    const fps = (R.renders - r0) / 10, sps = (R.shadowPasses - s0) / 10, simRate = (E.OFFICE._().clock - c0) / 10;
    console.log(`  ${hz} Hz -> ${fps.toFixed(1)} fps, ${sps.toFixed(1)} shadow passes/s, sim clock x${simRate.toFixed(3)}`);
    ok(fps >= 27 && fps <= 31, `${hz} Hz display renders at ~30 fps`);
    ok(sps >= 13 && sps <= 16, `${hz} Hz: shadow pass every 2nd drawn frame on desktop`);
    ok(simRate > 0.97 && simRate < 1.01, `${hz} Hz: sim runs at real time`);
    if (hz === 60) {
      ok(!('powerPreference' in R.opts), 'no high-performance GPU request');
      ok(R.domElement.attrs.role === 'img' && /14 desks/.test(R.domElement.attrs['aria-label']), 'canvas has role=img and a label');
      const live = E.textures.filter(x => x.generateMipmaps === false);
      ok(live.length === 14 + 1 + 3 && live.every(x => x.minFilter === 'LINEAR'), 'only the 18 live canvases skip mipmaps');
      ok(E.textures.length > live.length, 'static canvases keep mipmaps');
      // A8: pixel ratio follows zoom
      E.win.devicePixelRatio = 1.5; E.win.onresize(); ok(R.pr === 1.5, 'resize() picks up a new devicePixelRatio');
      const n = R.prCalls; E.win.onresize(); ok(R.prCalls === n, 'resize() leaves the ratio alone when unchanged');
      E.win.devicePixelRatio = 3; E.win.onresize(); ok(R.pr === 2, 'ratio still capped at 2');
    }
  }
}

// 3. reduced motion: still frame, renders only while the camera eases, pause toggle (office:A2)
{
  console.log('reduced motion + pause');
  const E = env({ reduced: true }); E.OFFICE.init(); await tick();
  const pb = E.reg['of-pause'], R = E.OFFICE._().renderer;
  ok(E.OFFICE._().paused && pb.attrs['aria-pressed'] === 'true', 'starts paused with aria-pressed=true');
  ok(/PAUSED/.test(E.reg['of-hud'].innerHTML), 'HUD says PAUSED');
  const pos = E.OFFICE._().tickets.map(t => t.s).join(), c0 = E.OFFICE._().clock;
  E.step(60, 5);
  ok(E.raf.length === 0, 'loop stops once the frame is still (no rAF pending)');
  const r1 = R.renders; E.step(60, 5);
  ok(R.renders === r1 && E.OFFICE._().clock === c0 && E.OFFICE._().tickets.map(t => t.s).join() === pos, 'nothing moves or re-renders while paused');
  // drag: pointer capture keeps it alive over labels (office:A5), and it re-renders while easing
  const cv = R.domElement;
  cv.fire('pointerdown', { clientX: 100, clientY: 100, pointerId: 7, pointerType: 'mouse' });
  ok(cv.hasPointerCapture(7), 'pointerdown captures the pointer');
  cv.fire('pointerleave', { pointerId: 7 });
  cv.fire('pointermove', { clientX: 160, clientY: 100, pointerId: 7, pointerType: 'mouse' });
  ok(Math.abs(E.OFFICE._().goal.az - (0.70 - 60 * 0.006)) < 1e-9, 'drag keeps rotating after pointerleave (cursor over a label)');
  cv.fire('pointerup', { clientX: 160, clientY: 100, pointerId: 7 });
  const r2 = R.renders; E.step(60, 4);
  ok(R.renders - r2 > 20 && E.raf.length === 0, `paused view eases after a drag (${R.renders - r2} frames) then stops`);
  ok(E.OFFICE._().clock === c0, 'sim clock still frozen');
  // label buttons + focus management (office:A3, A6)
  const qa = E.OFFICE._().labels.find(L => /QA/.test(L.el.innerHTML)).el;
  ok(qa.tagName === 'BUTTON' && qa.type === 'button', 'desk labels are <button type=button>');
  qa.fire('click');
  const card = E.reg['of-card'];
  ok(card.classList.contains('show') && E.doc.activeElement === card._x, 'opening from a label focuses the close button');
  ok(/<h3 id="of-card-t">/.test(card.innerHTML) && /aria-live="off"/.test(card.innerHTML), 'card heading is h3#of-card-t; counter is not live');
  E.step(60, 4); ok(R.renders > r2 + 20, 'selecting re-renders while the camera flies in');
  E.doc.fire('keydown', { key: 'Escape' });
  ok(!card.classList.contains('show') && E.doc.activeElement === qa, 'Escape closes and returns focus to the label');
  // ✕ via keyboard
  qa.fire('click'); card._x.fire('click');
  ok(E.doc.activeElement === qa, '✕ returns focus to the label');
  // reset button while a card is open from the canvas: focus is not stolen
  E.reg['of-left'].focus(); E.reg['of-reset'].fire('click'); ok(E.doc.activeElement === E.reg['of-left'], 'closing from outside the card leaves focus alone');
  // play
  pb.fire('click');
  ok(!E.OFFICE._().paused && pb.attrs['aria-pressed'] === 'false' && /LIVE/.test(E.reg['of-hud'].innerHTML), 'play: aria-pressed=false, HUD LIVE');
  E.step(60, 3); ok(E.OFFICE._().clock > c0 + 2.5 && E.raf.length === 1, 'sim resumes from where it stopped and keeps looping');
  pb.fire('click'); E.step(60, 3); ok(E.raf.length === 0, 'pause again stops the loop');
  ok(/REDUCED \|\| Math\.floor\(now \* 4\)/.test(office) && /REDUCED \|\| Math\.floor\(now \* 6\)/.test(office) && /if \(!REDUCED\) \{ timers\.leds/.test(office), 'reduced motion: steady red tiles/LED, no LED flicker');
}

// 4. CDN timeout + fallback (office:A7)
{
  console.log('loader fallback');
  const E = env({ three: false }); E.OFFICE.init(); await tick();
  ok(E.timeouts.length === 1, 'loader arms a timeout');
  E.timeouts[0](); await tick(); await tick();
  ok(E.reg.ctrl.removed && E.reg['of-hint'].removed && E.reg['of-loading'].removed, 'fallback removes the dead controls, hint and loading text');
  ok((E.reg['of-fallback'].innerHTML.match(/<li>/g) || []).length === 14 && E.reg['of-fallback'].classList.contains('show'), 'fallback lists all 14 agents');
  ok(/s\.integrity = 'sha384-[A-Za-z0-9+\/]{64}'; s\.crossOrigin = 'anonymous';/.test(office), 'the pinned Three.js build carries its SRI hash');
  ok(/margin: '200px'/.test(office), 'office starts within 200px');
}
console.log(`\n${pass} checks passed`);
