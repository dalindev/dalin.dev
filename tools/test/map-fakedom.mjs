// Minimal fake DOM that runs the page's REAL data, helper and knowledge-map scripts from an index.html in node.
import fs from 'node:fs';
export function boot({ file, date = new Date(), width = 1440, io = false } = {}) {
  const html = fs.readFileSync(file, 'utf8');
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
  const data = scripts.find(s => s.includes('const SKILLS = ['));
  const helpers = scripts.find(s => s.includes('function renderRoles'));
  const kmap = scripts.find(s => s.includes('const KMAP = (() =>'));
  let clock = 1e6; const perf = { now: () => clock };
  const byId = {}, ios = [], intervals = [], mqls = [];
  class El {
    constructor(tag, id) { this.tagName = tag; this.id = id; this.attrs = {}; this.children = []; this.listeners = {}; this.cls = new Set(); this.dataset = {}; this.style = { setProperty() {} }; this._html = ''; this.textContent = ''; this.hidden = false; }
    get classList() { const c = this.cls; return { add: (...a) => a.forEach(x => c.add(x)), remove: (...a) => a.forEach(x => c.delete(x)), contains: x => c.has(x), toggle: (x, f) => { const on = f === undefined ? !c.has(x) : !!f; on ? c.add(x) : c.delete(x); return on; } }; }
    set className(v) { this.cls = new Set(String(v).split(/\s+/).filter(Boolean)); }
    setAttribute(k, v) { this.attrs[k] = String(v); if (k === 'class') this.className = v; }
    getAttribute(k) { return this.attrs[k] ?? null; }
    appendChild(c) { this.children.push(c); c.parent = this; return c; }
    insertBefore(c) { return this.appendChild(c); }
    addEventListener(t, f) { (this.listeners[t] ||= []).push(f); }
    dispatch(t, ev = {}) { ev.target ??= this; ev.preventDefault ??= () => {}; ev.stopPropagation ??= () => {}; for (let n = this; n; n = n.parent) (n.listeners[t] || []).forEach(f => f(ev)); }
    set innerHTML(v) { this._html = v; if (v === '') this.children = []; }
    get innerHTML() { return this._html; }
    insertAdjacentHTML(pos, h) { this._html = h + this._html; }
    querySelectorAll(sel) { return this.qsa ? this.qsa(sel) : []; }
    querySelector() { return null; }
    focus() { doc.activeElement = this; (this.listeners.focus || []).forEach(f => f({ target: this })); }
    getBoundingClientRect() { return { width: 800, height: 800 }; }
    scrollIntoView() {} closest() { return null; }
    pauseAnimations() { this.paused = true; } unpauseAnimations() { this.paused = false; }
    all() { return [this, ...this.children.flatMap(c => c.all())]; }
  }
  const doc = {
    getElementById: id => byId[id] ||= new El('div', id),
    createElementNS: (ns, t) => new El(t), createElement: t => new El(t),
    querySelectorAll: () => [], querySelector: () => null, addEventListener() {}, documentElement: new El('html'),
  };
  const win = {
    innerWidth: width,
    matchMedia: q => {
      const m = { q, listeners: [], addEventListener(t, f) { this.listeners.push(f); },
        get matches() { const w = win.innerWidth, n = +q.match(/(\d+)px/)?.[1]; return /min-width/.test(q) ? w >= n : /max-width/.test(q) ? w <= n : false; } };
      mqls.push(m); return m;
    },
  };
  if (io) win.IntersectionObserver = class { constructor(cb, o) { this.cb = cb; this.o = o; ios.push(this); } observe(t) { this.t = t; } };
  class FakeDate extends Date { constructor(...a) { if (a.length) super(...a); else super(date.getTime()); } }
  const body = [data, helpers, kmap, 'return { KMAP, ROLES, SKILLS, PROJECTS, NOW_YEAR, renderRoles, renderProjects, setRoleOpen: typeof setRoleOpen === "undefined" ? null : setRoleOpen };'].join('\n;\n');
  const fn = new Function('window', 'document', 'performance', 'Date', 'requestAnimationFrame', 'setInterval', 'setTimeout', 'getComputedStyle', 'IntersectionObserver', body);
  const api = fn(win, doc, perf, FakeDate, () => 0, f => intervals.push(f), f => 0, () => ({ fontSize: '16px', getPropertyValue: () => '1' }), win.IntersectionObserver);
  const resize = w => { win.innerWidth = w; mqls.forEach(m => m.listeners.forEach(f => f())); };
  return { ...api, El, doc, byId, ios, intervals, resize, tick: ms => { clock += ms; }, perf };
}
