// Minimal fake DOM + virtual clock that runs the page's REAL "Ask the model" scripts (data, shared helpers, ROUTER, NetViz, LLM)
// out of an index.html in node. The panel's own markup (<section id="ask">) is parsed from the same file, so ids, roles and
// attributes are the page's. Timers, animation frames and performance.now() all run on a clock the test moves by hand.
import fs from 'node:fs';

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' };
const decode = s => s.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (m, e) => e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : +e.slice(1)) : ENT[e] ?? m);
const escT = s => s.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
const BOOL = ['hidden', 'disabled', 'inert'], STR = ['id', 'title', 'href', 'type', 'target', 'rel', 'placeholder', 'role'];

/* ── selectors: tag, #id, .class, [attr] / [attr="v"], descendant (space), groups (comma) ── */
function compound(s) {
  const m = s.match(/^([a-z][\w-]*|\*)?((?:[.#][\w-]+|\[[^\]]+\])*)$/i);
  if (!m) throw new Error('fake DOM: unsupported selector ' + s);
  const parts = [...m[2].matchAll(/([.#])([\w-]+)|\[([\w-]+)(?:="([^"]*)")?\]/g)];
  return el => el.nodeType === 1 && (!m[1] || m[1] === '*' || el.tagName === m[1].toUpperCase()) && parts.every(p =>
    p[1] === '.' ? el.classList.contains(p[2]) : p[1] === '#' ? el.getAttribute('id') === p[2] : p[4] === undefined ? el.hasAttribute(p[3]) : el.getAttribute(p[3]) === p[4]);
}
function matcher(sel) {
  const split = (s, sep) => s.match(new RegExp(`(?:\\[[^\\]]*\\]|[^${sep}\\[])+`, 'g')) || [];   // a space or comma inside [attr="…"] does not split
  const groups = split(sel, ',').map(g => split(g.trim(), '\\s').map(compound));
  return el => groups.some(chain => {
    if (!chain[chain.length - 1](el)) return false;
    let n = el.parentNode;
    for (let i = chain.length - 2; i >= 0; i--) { while (n && !(n.nodeType === 1 && chain[i](n))) n = n.parentNode; if (!n) return false; n = n.parentNode; }
    return true;
  });
}

export function makeDom({ width = 600, height = 360 } = {}) {
  const size = { width, height };   // resize() in boot() changes it
  const ctxLog = [];   // every fillText on every canvas: [text, x, y, width], the width as measureText below gives it
  const textWidth = (font, t) => (parseFloat(String(font || '').split(' ')[1]) || 10) * 0.6 * String(t).length;   // a monospace font: 0.6 em a character
  class Node {
    remove() { const p = this.parentNode; if (p) { p.childNodes.splice(p.childNodes.indexOf(this), 1); this.parentNode = null; } }
    replaceWith(n) { const p = this.parentNode; if (!p) return; n.remove(); p.childNodes[p.childNodes.indexOf(this)] = n; n.parentNode = p; this.parentNode = null; }
    get isConnected() { let n = this; while (n.parentNode) n = n.parentNode; return n === doc.documentElement; }
  }
  class Text extends Node {
    constructor(t) { super(); this.nodeType = 3; this.data = String(t); this.parentNode = null; }
    get textContent() { return this.data; } set textContent(v) { this.data = String(v); }
  }
  class El extends Node {
    constructor(tag) {
      super(); this.nodeType = 1; this.tagName = tag.toUpperCase(); this.attrs = {}; this.childNodes = []; this.parentNode = null; this.listeners = {};
      this.value = ''; this.width = 300; this.height = 150;
      const st = {}; st.setProperty = (k, v) => { st[k] = String(v); }; this.style = st;
      this.dataset = new Proxy({}, {
        get: (_, k) => typeof k === 'string' ? this.attrs['data-' + k.replace(/[A-Z]/g, c => '-' + c.toLowerCase())] : undefined,
        set: (_, k, v) => { this.attrs['data-' + k.replace(/[A-Z]/g, c => '-' + c.toLowerCase())] = String(v); return true; },
      });
    }
    setAttribute(k, v) { this.attrs[k] = String(v); } getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
    hasAttribute(k) { return k in this.attrs; } removeAttribute(k) { delete this.attrs[k]; }
    get className() { return this.attrs.class || ''; } set className(v) { this.attrs.class = String(v); }
    get classList() {
      const get = () => new Set(this.className.split(/\s+/).filter(Boolean)), put = s => { this.className = [...s].join(' '); };
      return { contains: c => get().has(c), add: (...cs) => { const s = get(); cs.forEach(c => s.add(c)); put(s); },
        remove: (...cs) => { const s = get(); cs.forEach(c => s.delete(c)); put(s); },
        toggle: (c, f) => { const s = get(), on = f === undefined ? !s.has(c) : !!f; on ? s.add(c) : s.delete(c); put(s); return on; } };
    }
    get children() { return this.childNodes.filter(n => n.nodeType === 1); }
    get firstChild() { return this.childNodes[0] || null; }
    appendChild(n) { n.remove(); this.childNodes.push(n); n.parentNode = this; return n; }
    insertBefore(n, ref) { if (!ref) return this.appendChild(n); n.remove(); this.childNodes.splice(this.childNodes.indexOf(ref), 0, n); n.parentNode = this; return n; }
    get textContent() { return this.childNodes.map(n => n.textContent).join(''); }
    set textContent(v) { this.childNodes.forEach(n => { n.parentNode = null; }); this.childNodes = []; if (v !== '' && v != null) this.appendChild(new Text(v)); }
    get innerHTML() { return this.childNodes.map(ser).join(''); }
    set innerHTML(h) { this.textContent = ''; parse(String(h)).forEach(n => this.appendChild(n)); }
    *walk() { for (const c of this.children) { yield c; yield* c.walk(); } }
    querySelectorAll(sel) { const m = matcher(sel); return [...this.walk()].filter(m); }
    querySelector(sel) { const m = matcher(sel); for (const e of this.walk()) if (m(e)) return e; return null; }
    matches(sel) { return matcher(sel)(this); }
    closest(sel) { const m = matcher(sel); for (let n = this; n && n.nodeType === 1; n = n.parentNode) if (m(n)) return n; return null; }
    contains(x) { for (; x; x = x.parentNode) if (x === this) return true; return false; }
    addEventListener(t, f) { (this.listeners[t] ||= []).push(f); }
    fire(t, ev = {}) {
      const e = { type: t, target: this, detail: 1, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, stopPropagation() {}, ...ev };
      for (let n = this; n; n = n.parentNode) (n.listeners?.[t] || []).forEach(f => f(e));
      (doc.listeners[t] || []).forEach(f => f(e));
      return e;
    }
    click() { return this.fire('click'); }
    focus() { doc.activeElement = this; (this.listeners.focus || []).forEach(f => f({ type: 'focus', target: this })); }
    blur() { if (doc.activeElement === this) doc.activeElement = null; }
    scrollIntoView() {}
    getBoundingClientRect() { const { width, height } = size; return { width, height, left: 0, top: 0, right: width, bottom: height }; }
    getContext() {
      const canvas = this, store = {};
      return new Proxy(store, { get(_, k) {
        if (k in store) return store[k];
        if (k === 'canvas') return canvas;
        if (k === 'fillText') return (t, x, y) => ctxLog.push([String(t), x, y, textWidth(store.font, t)]);
        if (k === 'measureText') return t => ({ width: textWidth(store.font, t) });
        return () => ({ addColorStop() {} });
      }, set(_, k, v) { store[k] = v; return true; } });
    }
  }
  for (const k of BOOL) Object.defineProperty(El.prototype, k, { get() { return k in this.attrs; }, set(v) { if (v) this.attrs[k] = ''; else delete this.attrs[k]; } });
  for (const k of STR) Object.defineProperty(El.prototype, k, { get() { return this.attrs[k] ?? ''; }, set(v) { this.attrs[k] = String(v); } });
  const ser = n => n.nodeType === 3 ? escT(n.data) : `<${n.tagName.toLowerCase()}${Object.entries(n.attrs).map(([k, v]) => v === '' ? ' ' + k : ` ${k}="${v.replace(/"/g, '&quot;')}"`).join('')}>` +
    (VOID.has(n.tagName.toLowerCase()) ? '' : n.childNodes.map(ser).join('') + `</${n.tagName.toLowerCase()}>`);
  function parse(html) {
    const top = new El('#frag'), stack = [top];
    const re = /<!--[\s\S]*?-->|<\/([a-zA-Z][\w-]*)\s*>|<([a-zA-Z][\w-]*)((?:\s+[^\s"'>\/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'>]+))?)*)\s*(\/?)>|([^<]+)|</g;
    for (const m of html.matchAll(re)) {
      const cur = stack[stack.length - 1];
      if (m[0].startsWith('<!--')) continue;
      if (m[1]) { const t = m[1].toUpperCase(); const i = stack.map(e => e.tagName).lastIndexOf(t); if (i > 0) stack.length = i; continue; }
      if (m[2]) {
        const e = new El(m[2]);
        for (const a of (m[3] || '').matchAll(/([^\s"'>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g)) e.attrs[a[1]] = decode(a[2] ?? a[3] ?? a[4] ?? '');
        if ('value' in e.attrs) e.value = e.attrs.value;
        cur.appendChild(e);
        if (!m[4] && !VOID.has(m[2].toLowerCase())) stack.push(e);
        continue;
      }
      cur.appendChild(new Text(decode(m[0])));
    }
    const out = [...top.childNodes]; out.forEach(n => { n.parentNode = null; }); top.childNodes = [];
    return out;
  }
  const root = new El('html'), body = root.appendChild(new El('body'));
  const doc = {
    documentElement: root, body, activeElement: null, hidden: false, listeners: {},
    addEventListener(t, f) { (this.listeners[t] ||= []).push(f); },
    createElement: t => new El(t), createTextNode: t => new Text(t),
    querySelector: s => root.querySelector(s), querySelectorAll: s => root.querySelectorAll(s),
    getElementById: id => root.querySelector('#' + id),
  };
  return { doc, El, Text, parse, ctxLog, body, size };
}

/* ── the virtual clock: setTimeout / setInterval / requestAnimationFrame / performance.now ── */
export function makeClock() {
  let now = 1000, seq = 0;
  const timers = new Map();
  const add = (f, ms, every = 0, arg) => { const id = ++seq; timers.set(id, { at: now + Math.max(0, +ms || 0), f, every, id, arg }); return id; };
  const api = {
    get now() { return now; },
    setTimeout: (f, ms) => add(f, ms), clearTimeout: id => { timers.delete(id); },
    setInterval: (f, ms) => add(f, ms, Math.max(1, ms)), clearInterval: id => { timers.delete(id); },
    requestAnimationFrame: f => add(f, 16, 0, 'raf'), cancelAnimationFrame: id => { timers.delete(id); },
    performance: { now: () => now },
    pending: () => timers.size,
  };
  const flush = () => new Promise(r => setImmediate(r));
  const next = () => { let b = null; for (const t of timers.values()) if (!b || t.at < b.at || (t.at === b.at && t.id < b.id)) b = t; return b; };
  // move the clock ms forward, firing every timer that comes due (in order), with the promise jobs drained after each
  api.advance = async ms => {
    const end = now + ms; await flush();
    for (let t = next(); t && t.at <= end; t = next()) {
      now = Math.max(now, t.at);
      if (t.every) t.at = now + t.every; else timers.delete(t.id);
      t.f(t.arg === 'raf' ? now : undefined); await flush();
    }
    now = end; await flush();
  };
  // run until nothing is scheduled (or the cap), e.g. a whole training run plus a typed-out answer
  api.idle = async (cap = 120000) => { const end = now + cap; await flush(); for (let t = next(); t && t.at <= end; t = next()) await api.advance(t.at - now); await flush(); };
  api.flush = flush;
  return api;
}

/* ── boot the page's scripts ── */
// width, height: the size every element reports (the canvas takes its own from it) · fz: the page's --fz text scale
// store: the Map behind localStorage; pass one Map to two pages to have two tabs of the same browser
export function boot({ file, reduced = false, seed = 7, width = 600, height = 360, fz = 1, store = new Map() } = {}) {
  const html = fs.readFileSync(file, 'utf8');
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
  const find = (what, f) => { const s = scripts.find(f); if (!s) throw new Error(what + ' not found'); return s; };
  const data = find('data script', s => /\bconst KB\s*=\s*\[/.test(s));
  const helperScript = find('helper script', s => s.includes('ROUTER-HELPERS:BEGIN'));
  const h0 = helperScript.indexOf('const $ ='), h1 = helperScript.indexOf('/* ═', helperScript.indexOf('function focusMap'));
  if (h0 < 0 || h1 < 0) throw new Error('helper cut points not found');
  const helpers = helperScript.slice(h0, h1);
  const ask = find('the Ask script', s => s.includes('const LLM = (() =>'));
  const askSrc = ask.replace('return { init, run };', 'return { init, run, retrain, feedback, open, _: () => ({ last, busy, runId, training, bars, started, touched }) };');
  if (askSrc === ask) throw new Error('LLM patch point not found');
  // the panel's own markup
  const s0 = html.indexOf('<section class="sec first" id="ask">'), s1 = html.indexOf('</section>', s0);
  if (s0 < 0 || s1 < 0) throw new Error('<section id="ask"> not found');
  const D = makeDom({ width, height }), C = makeClock();
  D.parse(html.slice(s0, s1 + 10)).forEach(n => D.body.appendChild(n));
  const ios = [];
  class IntersectionObserver { constructor(cb, o) { this.cb = cb; this.o = o; ios.push(this); } observe(t) { this.t = t; } disconnect() {} }
  const winL = {};
  const matchMedia = q => ({ matches: /prefers-reduced-motion/.test(q) ? reduced : false, addEventListener() {} });
  const win = { devicePixelRatio: 1, innerWidth: 1440, innerHeight: 900, matchMedia, IntersectionObserver, addEventListener(t, f) { (winL[t] ||= []).push(f); } };
  const localStorage = { getItem: k => store.has(k) ? store.get(k) : null, setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) };
  let r = seed >>> 0;
  const M = Object.create(Math); M.random = () => { r = (r * 1664525 + 1013904223) >>> 0; return r / 4294967296; };   // retrain seeds come from here
  const location = { hash: '', pathname: '/', search: '' }, history = { replaceState() {} };
  const getComputedStyle = () => ({ fontSize: '16px', getPropertyValue: () => String(fz) });
  const names = ['window', 'document', 'performance', 'requestAnimationFrame', 'cancelAnimationFrame', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval',
    'localStorage', 'matchMedia', 'getComputedStyle', 'location', 'history', 'IntersectionObserver', 'Math'];
  const vals = [win, D.doc, C.performance, C.requestAnimationFrame, C.cancelAnimationFrame, C.setTimeout, C.clearTimeout, C.setInterval, C.clearInterval,
    localStorage, matchMedia, getComputedStyle, location, history, IntersectionObserver, M];
  const body = [data, helpers, 'function triggerMatrix() {}', askSrc, 'return { LLM, ROUTER, KB, KB_FALLBACK, ASK_DEMO, ANS_LABEL, NetViz, REDUCED };'].join('\n;\n');
  const api = new Function(...names, body)(...vals);
  const $ = s => D.doc.querySelector(s);
  // make an observed element (e.g. '#llm') come on screen
  const show = (sel, v = true) => { const el = $(sel); ios.filter(o => o.t === el).forEach(o => o.cb([{ isIntersecting: v, target: el }])); };
  // the drawing code also calls Math.random (NetViz sparks), so a retrain's seed depends on everything drawn before it;
  // reseed() just before a retrain pins that seed, whatever the panels drew earlier
  const reseed = n => { r = n >>> 0; };
  // every element now reports this size; the canvas redraws as on a window resize (there is no ResizeObserver here)
  const resize = (w, h = D.size.height) => { Object.assign(D.size, { width: w, height: h }); (winL.resize || []).forEach(f => f()); };
  return { ...api, ...D, ...C, clock: C, $, show, ios, html, store, reseed, resize };
}
