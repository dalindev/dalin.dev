// Chinese or English, shared with the overview page (index.html), which stores the choice in
// localStorage.cupLabLang. Static text comes in pairs, <span lang="zh"> and <span lang="en">, and
// the page's CSS hides the pair that is not body[data-lang]. Text written from JS uses t().
//
// Attributes and <option> text cannot hold a pair: there the Chinese is written as usual and the
// English goes in data-en (an element's text) or data-en-<attribute>; localize() swaps them.
const KEY = 'cupLabLang';
const ATTRS = ['title', 'aria-label', 'placeholder'];

/** 'zh' or 'en': the stored choice, else the browser's language. */
export function lang() {
  let saved = null;
  try { saved = localStorage.getItem(KEY); } catch { /* storage blocked */ }
  if (saved === 'zh' || saved === 'en') return saved;
  const nav = typeof navigator === 'undefined' ? '' : navigator.language || '';
  return nav.toLowerCase().startsWith('zh') ? 'zh' : 'en';
}

let current = lang();

/** The string for the current language. */
export const t = (zh, en) => (current === 'zh' ? zh : en);

/** Show the current language: body[data-lang], <html lang>, and the data-en texts and attributes. */
export function applyLang() {
  current = lang();
  document.body.dataset.lang = current;
  document.documentElement.lang = current === 'zh' ? 'zh-CN' : 'en';
  localize();
}

/** Swap the text of [data-en] elements (<title>, <option>) and the data-en-<attribute> attributes. */
export function localize(root = document) {
  for (const el of root.querySelectorAll('[data-en]')) {
    if (el.dataset.zh === undefined) el.dataset.zh = el.textContent;
    el.textContent = t(el.dataset.zh, el.dataset.en);
  }
  for (const a of ATTRS) {
    for (const el of root.querySelectorAll(`[data-en-${a}]`)) {
      if (!el.hasAttribute(`data-zh-${a}`)) el.setAttribute(`data-zh-${a}`, el.getAttribute(a) ?? '');
      el.setAttribute(a, t(el.getAttribute(`data-zh-${a}`), el.getAttribute(`data-en-${a}`)));
    }
  }
}

/** Call `fn` after another page of this site (the overview around this frame) changes the language. */
export function onLangChange(fn) {
  window.addEventListener('storage', (ev) => {
    if (ev.key !== KEY && ev.key !== null) return;  // null: the whole storage was cleared
    const was = current;
    applyLang();
    if (current !== was) fn(current);
  });
}
