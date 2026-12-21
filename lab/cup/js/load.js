// Downloading the large files (the physics engine and the model weights) with a progress bar.
import { t } from './i18n.js';

/** Fetch every URL as an ArrayBuffer; `onProgress(loadedBytes, totalBytes)` as the bytes arrive. */
export async function download(urls, onProgress) {
  let loaded = 0, total = 0;
  const one = async (url) => {
    const r = await fetch(url);
    if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
    total += Number(r.headers.get('content-length')) || 0;
    if (!r.body) {
      const b = await r.arrayBuffer();
      loaded += b.byteLength;
      onProgress(loaded, Math.max(total, loaded));
      return b;
    }
    const reader = r.body.getReader(), chunks = [];
    let n = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      n += value.length;
      loaded += value.length;
      onProgress(loaded, Math.max(total, loaded));  // a compressed transfer reports a smaller total than what arrives
    }
    const out = new Uint8Array(n);
    let o = 0;
    for (const c of chunks) { out.set(c, o); o += c.length; }
    return out.buffer;
  };
  return Promise.all(urls.map(one));
}

/** A thin bar along the top of the page, with the megabytes so far. -> {set(loaded, total), done()} */
export function progressBar() {
  const box = document.createElement('div');
  box.setAttribute('role', 'progressbar');
  box.setAttribute('aria-label', t('下载进度', 'Download progress'));
  box.style.cssText = 'position:fixed;left:0;right:0;top:0;z-index:40;pointer-events:none';
  box.innerHTML = '<div style="height:4px;background:var(--track,#ddd)"><div style="height:100%;width:0;background:var(--accent,#257de0);transition:width .15s"></div></div>' +
    '<div style="position:absolute;right:10px;top:8px;font:12px/1.4 -apple-system,BlinkMacSystemFont,sans-serif;color:var(--ink,#222);background:var(--panel,#fff);border:1px solid var(--line,#ddd);border-radius:6px;padding:2px 8px;font-variant-numeric:tabular-nums"></div>';
  document.body.append(box);
  const [track, label] = box.children;
  return {
    set(loaded, total) {
      const share = total ? Math.min(1, loaded / total) : 0;
      track.firstChild.style.width = `${(share * 100).toFixed(1)}%`;
      box.setAttribute('aria-valuenow', Math.round(share * 100));
      label.textContent = `${(loaded / 1e6).toFixed(1)} / ${(total / 1e6).toFixed(1)} MB`;
    },
    done() { box.remove(); },
  };
}
