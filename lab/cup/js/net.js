// The network page: one strike, and for every frame the model watches, the 25 numbers it gets,
// what each layer holds, and what it answers. All of it comes from netcore.js (the simulated
// strike and model.js's trace); this file only draws.
import loadMujoco from '../vendor/mujoco/mujoco.js';
import { specIsValid } from './sim.js';
import { StrikeNet } from './model.js';
import { hashToSpec, partCounts, pathAhead, runStrike, specToHash } from './netcore.js';
import { download, progressBar } from './load.js';
import { applyLang, onLangChange, t } from './i18n.js';

const $ = (id) => document.getElementById(id);
const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const className = (i) => [t('留在桌上', 'stays'), t('倒下', 'tips over'), t('掉下桌', 'falls off')][i];
const DEG = Math.PI / 180;
const BASE = { half_size: 0.27, cup_x: 0, cup_y: 0, cup_yaw: 1.0, direction: 20 * DEG, offset: 0, height: 0.035, speed: 0.8 };
// Labels are functions so that they follow a change of language.
const PRESETS = {
  wood: { label: () => t('木桌上滑一小段', 'Wooden table: slides a short way'), mu: 0.5, strike: BASE },
  flip: { label: () => t('很滑的桌面：它中途改口', 'Very slippery table: it changes its answer midway'), mu: 0.12, strike: BASE },
  tip: { label: () => t('打在杯子高处：杯子倒下', 'Hit high on the cup: the cup tips over'), mu: 0.5, strike: { ...BASE, height: 0.09, speed: 1.2 } },
  ice: { label: () => t('冰面（比训练见过的更滑）', 'Ice (more slippery than anything seen in training)'), mu: 0.05, strike: BASE },
};
const EXAMPLE_EXTRA = {
  random: () => t('随机一击', 'Random strike'),
  link: () => t('演示页带过来的那一击', 'The strike brought over from the demo page'),
};
const SURFACES = [
  [0.05, () => t('摩擦 0.05，像冰面（训练范围之外）', 'Friction 0.05, like ice (outside the training range)')],
  [0.12, () => t('摩擦 0.12，很滑', 'Friction 0.12, very slippery')],
  [0.32, () => t('摩擦 0.32（训练时留空的一段）', 'Friction 0.32 (the stretch left out of training)')],
  [0.5, () => t('摩擦 0.5，像木桌', 'Friction 0.5, like a wooden table')],
  [0.9, () => t('摩擦 0.9，像橡胶垫', 'Friction 0.9, like a rubber mat')],
  [1.4, () => t('摩擦 1.4（训练范围之外）', 'Friction 1.4 (outside the training range)')],
];
const ownSurface = (mu) => t(`摩擦 ${fmt(mu)}（这一击原来的桌面）`, `Friction ${fmt(mu)} (this strike's own table)`);
const PART = { centre: () => t('杯子中心', 'Cup centre'), axis: () => t('杯子朝向', 'Cup orientation'), pusher: () => t('推杆', 'Pusher'), half: () => t('桌子半边长', 'Table half-side') };
const GROUPS = [
  [PART.centre, 0, 3], [PART.axis, 3, 9], [PART.pusher, 9, 12],
  [PART.centre, 12, 15], [PART.axis, 15, 21], [PART.pusher, 21, 24], [PART.half, 24, 25],
];
const units = () => t('256 个单元', '256 units');
const LAYERS = [
  { key: 'embed1', title: () => t('全连接 1', 'Dense 1'), shape: () => '25 → 256', text: () => t('把这一帧的 25 个数混合成 256 个特征。', "Mixes this frame's 25 numbers into 256 features.") },
  { key: 'embed2', title: () => t('全连接 2', 'Dense 2'), shape: () => '256 → 256', text: () => t('再混合一次。到这里只用了这一帧。', 'Mixes them once more. Up to here, only this frame is used.') },
  { key: 'gru1', title: () => t('记忆层 1 GRU', 'Memory layer 1 GRU'), shape: units, write: 'write1', text: () => t('把这一帧的特征写进记忆。', "Writes this frame's features into memory.") },
  { key: 'gru2', title: () => t('记忆层 2 GRU', 'Memory layer 2 GRU'), shape: units, write: 'write2', mem: true, text: () => t('它对"到现在为止发生了什么"的全部记忆。后面的回答只用这 256 个数和桌子大小。', 'Its whole memory of "what has happened so far". The answers after it use only these 256 numbers and the table size.') },
  { key: 'trunk1', title: () => t('全连接 3', 'Dense 3'), shape: () => '257 → 256', text: () => t('记忆，加上桌子的半边长。', "The memory, plus half the table's side length.") },
  { key: 'trunk2', title: () => t('全连接 4', 'Dense 4'), shape: () => '256 → 256', text: () => t('三个输出都从这 256 个数里读。', 'All three outputs are read from these 256 numbers.') },
];
const INPUT_SCALE = 1.5;  // colour scale of the input cells: values at or beyond +-1.5 are full colour
const GRID_COLS = 16;  // each layer's 256 numbers as a 16 x 16 square

const S = { demo: null, mujoco: null, net: null, probe: null, run: null, i: 0, timer: null, strike: BASE, mu: 0.5, seed: 1, scales: {}, status: null };

// ------------------------------------------------------------------ colour and canvas helpers

const hex = (c) => [1, 3, 5].map((o) => parseInt(c.slice(o, o + 2), 16));
let PAL;
function readPalette() {
  PAL = { pos: hex(css('--pos')), neg: hex(css('--neg')), zero: hex(css('--track')), ink: css('--ink'), muted: css('--muted'), line: css('--line'), panel: css('--panel') };
}
/** Diverging: the neutral track colour at 0, blue towards +scale, orange towards -scale. */
function heat(v, scale) {
  const t = Math.max(-1, Math.min(1, v / scale));
  const to = t >= 0 ? PAL.pos : PAL.neg, u = Math.abs(t);
  return `rgb(${PAL.zero.map((z, n) => Math.round(z + (to[n] - z) * u)).join(',')})`;
}
function fit(canvas, w, h) {
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  canvas.style.width = `${w}px`;
  canvas.style.height = `${h}px`;
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return ctx;
}
const fmt = (v, d = 2) => (Object.is(Number(v.toFixed(d)), -0) ? 0 : v).toFixed(d);
const signed = (v) => `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(1)}`;

function timeLabel(i) {
  const k = i - S.run.k0, fps = S.demo.sim.fps;
  if (k < 0) return t(`撞击前 ${(-k / fps).toFixed(2)} 秒`, `${(-k / fps).toFixed(2)} s before the hit`);
  return k === 0 ? t('撞击的瞬间', 'the moment of the hit') : t(`撞击后 ${(k / fps).toFixed(2)} 秒`, `${(k / fps).toFixed(2)} s after the hit`);
}

// ------------------------------------------------------------------ tooltip

const tip = $('tip');
function showTip(ev, text) {
  tip.textContent = text;
  tip.style.display = 'block';
  const x = Math.min(window.innerWidth - tip.offsetWidth - 8, ev.clientX + 12);
  tip.style.left = `${Math.max(4, x)}px`;
  tip.style.top = `${ev.clientY - 30}px`;
}
const hideTip = () => { tip.style.display = 'none'; };

// ------------------------------------------------------------------ ① inputs

function renderInputsNow() {
  const x = S.run.trace.frames[S.i].input;
  const cells = (from, to) => Array.from({ length: to - from }, (_, n) => `<span class="cell"><i style="background:${heat(x[from + n], INPUT_SCALE)}"></i>${fmt(x[from + n])}</span>`).join('');
  const row = (name, a, b) => `<span>${name}</span><div class="cells">${cells(a[0], a[1])}</div><div class="cells">${cells(b[0], b[1])}</div>`;
  $('in-now').innerHTML = `<div class="in-table"><span></span><span class="hd">${t('这一帧', 'This frame')}</span><span class="hd">${t('和上一帧的差 ×10（杯子一动先亮）', 'Difference from the previous frame ×10 (lights up first when the cup moves)')}</span>` +
    row(PART.centre(), [0, 3], [12, 15]) + row(PART.axis(), [3, 9], [15, 21]) + row(PART.pusher(), [9, 12], [21, 24]) +
    `<span>${t('桌子半边', 'Table half-side')}</span><div class="cells">${cells(24, 25)}</div><span class="hd">${t('每一帧都一样的一个数', 'One number, the same in every frame')}</span></div>`;
}

/** A values-by-time picture: one column per frame, `rows` rows, an axis underneath. */
function renderTimeHeat(id, rows, rowH, valueAt, scale, breaks, tipText) {
  const box = $(id), canvas = box.querySelector('canvas'), n = S.run.trace.frames.length;
  const w = box.clientWidth, cw = w / n, h = rows * rowH;
  const ctx = fit(canvas, w, h + 18);
  for (let i = 0; i < n; i++) {
    for (let r = 0; r < rows; r++) {
      ctx.fillStyle = heat(valueAt(i, r), scale);
      ctx.fillRect(i * cw, r * rowH, cw + 0.5, rowH + 0.5);
    }
  }
  ctx.fillStyle = PAL.panel;
  for (const b of breaks) ctx.fillRect(0, b * rowH - 0.5, w, 1);
  // The hit: between the last frame before contact and the first frame after it.
  const xHit = (S.run.k0 + 1) * cw;
  ctx.fillStyle = PAL.ink;
  ctx.fillRect(xHit - 0.75, 0, 1.5, h + 4);
  ctx.fillStyle = PAL.muted;
  ctx.font = '11px -apple-system, "PingFang SC", sans-serif';
  ctx.textBaseline = 'top';
  ctx.textAlign = 'center';
  ctx.fillText(t('撞击', 'hit'), xHit, h + 5);
  for (let k = 10; k <= S.demo.model.kmax; k += 10) ctx.fillText(`${(k / S.demo.sim.fps).toFixed(1)} ${t('秒', 's')}`, (S.run.k0 + k + 0.5) * cw, h + 5);
  box.dataset.cw = cw;
  box.querySelector('.now').style.height = `${h}px`;
  canvas.onpointermove = (ev) => {
    const r = canvas.getBoundingClientRect();
    const i = Math.min(n - 1, Math.max(0, Math.floor((ev.clientX - r.left) / cw))), row = Math.floor((ev.clientY - r.top) / rowH);
    if (row >= 0 && row < rows) showTip(ev, `${timeLabel(i)} · ${tipText(row)}${t('：', ': ')}${fmt(valueAt(i, row))}`);
    else hideTip();
  };
  canvas.onpointerleave = hideTip;
  canvas.onclick = (ev) => {
    const r = canvas.getBoundingClientRect();
    stop();
    show(Math.min(n - 1, Math.max(0, Math.floor((ev.clientX - r.left) / cw))));
  };
}

function inputName(row) {
  const g = GROUPS.find(([, from, to]) => row >= from && row < to);
  const n = row - g[1] + 1;
  return `${row >= 12 && row < 24 ? t('差：', 'Difference: ') : ''}${g[0]()}${g[2] - g[1] > 1 ? t(` 第 ${n} 个数`, `, number ${n}`) : ''}`;
}

// ------------------------------------------------------------------ ② layers

function buildLayers() {
  const { parts, total } = partCounts(S.net);
  $('total').textContent = total.toLocaleString('en-US');
  const short = (k) => `${parts[k].toLocaleString('en-US')} ${t('权重', 'weights')}`;
  const card = (l) => `<div class="layer${l.mem ? ' mem2' : ''}" title="${l.text()}"><b>${l.title()}</b><small>${l.shape()}</small><canvas id="cv-${l.key}"></canvas>` +
    `<small>${short(l.key)}</small><small id="sc-${l.key}"></small>${l.write ? `<small id="w-${l.key}"></small>` : ''}</div><div class="arrow">→</div>`;
  $('layers').innerHTML =
    LAYERS.map(card).join('') +
    `<div class="layer" title="${t('最后一层的 256 个数各乘一组权重加起来', "The last layer's 256 numbers, each multiplied by a set of weights and summed")}"><b>${t('三个输出', 'Three outputs')}</b>` +
    `<small>${t('结局：3 个分数', 'Outcome: 3 scores')} · ${short('outcome')}</small><small>${t('落点：2 个坐标', 'Landing point: 2 coordinates')} · ${short('final_xy')}</small><small>${t('路径：24 个点', 'Path: 24 points')} · ${short('traj')}</small>` +
    `<small style="margin-top:4px">${t(`另有 ${parts.step.toLocaleString('en-US')} 权重是训练时的`, `Another ${parts.step.toLocaleString('en-US')} weights are a training-time`)}</small><small>${t('辅助输出，推理不用', 'auxiliary output, unused at inference')}</small></div>`;
  for (const l of LAYERS) {
    const canvas = $(`cv-${l.key}`);
    canvas.onpointermove = (ev) => {
      const g = canvas._grid;
      if (!g) return;
      const r = canvas.getBoundingClientRect();
      const col = Math.floor((ev.clientX - r.left) / g.cell), row = Math.floor((ev.clientY - r.top) / g.cell);
      const idx = row * GRID_COLS + col;
      if (col >= 0 && col < GRID_COLS && idx >= 0 && idx < g.values.length) showTip(ev, `${l.title()} · ${t(`第 ${idx + 1} 个数：`, `number ${idx + 1}: `)}${fmt(g.values[idx], 3)}`);
      else hideTip();
    };
    canvas.onpointerleave = hideTip;
  }
}

/** Colour scales, fixed for the whole strike so frames can be compared: +-1 for the memory
 *  layers (their numbers cannot leave that range), the 98th percentile of |value| for the others. */
function layerScales() {
  for (const l of LAYERS) {
    if (l.key.startsWith('gru')) {
      S.scales[l.key] = 1;
      continue;
    }
    const all = [];
    for (const f of S.run.trace.frames) for (const v of f[l.key]) all.push(Math.abs(v));
    all.sort((a, b) => a - b);
    S.scales[l.key] = Math.max(1e-6, all[Math.floor(all.length * 0.98)]);
  }
}

function renderLayersNow() {
  const f = S.run.trace.frames[S.i];
  for (const l of LAYERS) {
    const canvas = $(`cv-${l.key}`), values = f[l.key], scale = S.scales[l.key];
    // Six squares, the outputs card and the memory picture share one row where the window is wide enough.
    const room = ($('layers').parentElement.clientWidth - 260 - 190) / LAYERS.length - 30;
    const cell = Math.max(2, Math.min(8, Math.floor(room / GRID_COLS))), rows = Math.ceil(values.length / GRID_COLS);
    const ctx = fit(canvas, cell * GRID_COLS, cell * rows);
    for (let n = 0; n < values.length; n++) {
      ctx.fillStyle = heat(values[n], scale);
      ctx.fillRect((n % GRID_COLS) * cell, Math.floor(n / GRID_COLS) * cell, cell - 1, cell - 1);
    }
    canvas._grid = { cell, values };
    $(`sc-${l.key}`).textContent = `${t('最深', 'darkest')} ±${scale.toFixed(scale < 10 ? 2 : 0)}`;
    if (l.write) $(`w-${l.key}`).textContent = t(`本帧改写 ${(f[l.write] * 100).toFixed(0)}%`, `${(f[l.write] * 100).toFixed(0)}% rewritten this frame`);
  }
}

// ------------------------------------------------------------------ ③ outputs

function guessOf(f) {
  return f.probs.indexOf(Math.max(...f.probs));
}

function renderOutputsNow() {
  const run = S.run, f = run.trace.frames[S.i], k = S.i - run.k0, early = k < 0;
  const guess = guessOf(f), here = run.seen[S.i].cup_center;
  const bars = f.probs.map((p, n) => `<div class="bar${early ? ' early' : ''}"><span>${className(n)}</span><div class="track"><div class="fill" style="width:${(p * 100).toFixed(1)}%"></div></div><span class="v">${p.toFixed(2)}</span><span class="s">${t('分数', 'score')} ${signed(f.logits[n])}</span></div>`).join('');
  let text;
  if (early) {
    text = `<p class="note" style="margin:8px 0 0">${t('还没撞到。训练时没有要求模型在这时回答，所以上面的数不算数。', 'Not hit yet. In training the model was not asked to answer at this point, so the numbers above do not count.')}</p>`;
  } else {
    const d = (Math.hypot(f.final_xy[0] - here[0], f.final_xy[1] - here[1]) * 100).toFixed(1);
    const where = guess === 2 ? '' : t(`，最后停在离现在 ${d} cm 的地方`, `, ending up ${d} cm from where it is now`);
    const right = guess === run.actual;
    let miss = '';
    if (guess !== 2 && run.actual !== 2) {
      const m = (Math.hypot(f.final_xy[0] - run.result.final_center[0], f.final_xy[1] - run.result.final_center[1]) * 100).toFixed(1);
      miss = t(`，落点差 ${m} cm`, `; landing error ${m} cm`);
    }
    const p = f.probs[guess].toFixed(2), verdict = right ? t('这一帧它说对了', 'At this frame it is right') : t('这一帧它说错了', 'At this frame it is wrong');
    text = `<p class="verdict">${t('它说：', 'It says: ')}<b>${className(guess)}</b>${t(`（把握 ${p}）`, ` (confidence ${p})`)}${where}${t('。', '.')}</p>` +
      `<p class="verdict">${t('实际：', 'Actual: ')}<b>${className(run.actual)}</b>${t('。', '. ')}<span class="${right ? 'ok' : 'no'}">${verdict}</span>${miss}${t('。', '.')}</p>`;
  }
  $('out-now').innerHTML = `<h3 style="margin-top:0">${t('3 个分数换算成概率（分数越高，概率越大）', '3 scores converted to probabilities (the higher the score, the higher the probability)')}</h3>${bars}${text}`;
}

function renderMap() {
  const run = S.run, s = S.demo.sim, i = S.i, k = i - run.k0, f = run.trace.frames[i];
  const half = run.spec.half_size, ext = half + 0.14, sc = 150 / ext;
  const X = (x) => (150 + x * sc).toFixed(1), Y = (y) => (150 - y * sc).toFixed(1);
  const pts = (list) => list.map((p) => `${X(p[0])},${Y(p[1])}`).join(' ');
  const here = run.seen[i].cup_center;
  let out = `<defs><clipPath id="clip"><rect width="300" height="300"/></clipPath></defs><g clip-path="url(#clip)">` +
    `<rect x="${X(-half)}" y="${Y(half)}" width="${(2 * half * sc).toFixed(1)}" height="${(2 * half * sc).toFixed(1)}" fill="var(--track)" stroke="var(--line)"/>`;
  // What happens after this frame.
  const future = run.path.slice(i).filter((_, n) => n % 2 === 0);
  out += `<polyline points="${pts(future)}" fill="none" stroke="var(--real)" stroke-width="2" stroke-linejoin="round"/>`;
  if (run.actual !== 2) out += `<circle cx="${X(run.result.final_center[0])}" cy="${Y(run.result.final_center[1])}" r="${(s.cup_radius * sc * 1.12).toFixed(1)}" fill="none" stroke="var(--real)" stroke-width="2"/>`;
  // What the model predicts at this frame.
  if (k >= 0) {
    const ahead = pathAhead(S.demo, f.traj, k);
    out += `<polyline points="${pts([here, ...ahead])}" fill="none" stroke="var(--model)" stroke-width="2" stroke-linejoin="round"/>`;
    out += ahead.map((p) => `<circle cx="${X(p[0])}" cy="${Y(p[1])}" r="2.2" fill="var(--model)" stroke="var(--panel)" stroke-width="0.8"/>`).join('');
    if (guessOf(f) !== 2) out += `<circle cx="${X(f.final_xy[0])}" cy="${Y(f.final_xy[1])}" r="${(s.cup_radius * sc * 1.28).toFixed(1)}" fill="none" stroke="var(--model)" stroke-width="2"/>`;
  }
  // What the model has been shown: the cup centre and the pusher, frame by frame.
  out += run.seen.slice(0, i + 1).map((fr) => `<circle cx="${X(fr.pusher_pos[0])}" cy="${Y(fr.pusher_pos[1])}" r="1.3" fill="var(--muted)"/>`).join('');
  out += run.seen.slice(0, i + 1).map((fr) => `<circle cx="${X(fr.cup_center[0])}" cy="${Y(fr.cup_center[1])}" r="1.8" fill="var(--ink)"/>`).join('');
  const p = run.seen[i].pusher_pos;
  out += `<circle cx="${X(here[0])}" cy="${Y(here[1])}" r="${(s.cup_radius * sc).toFixed(1)}" fill="none" stroke="var(--ink)" stroke-width="1.5"/>` +
    `<circle cx="${X(p[0])}" cy="${Y(p[1])}" r="${(s.pusher_radius * sc).toFixed(1)}" fill="var(--ink)"/></g>` +
    `<text x="6" y="14">${t(`桌面 ${(half * 200).toFixed(0)} cm 见方 · 圆圈是杯子，实心点是推杆`, `Table ${(half * 200).toFixed(0)} cm square · circles are the cup, filled dots the pusher`)}</text>`;
  $('map').innerHTML = out;
}

const CH = { x0: 70, x1: 282 };  // the plot's left and right in both time charts
const chartX = (i) => CH.x0 + (i / (S.run.trace.frames.length - 1)) * (CH.x1 - CH.x0);

function timeAxis(y) {
  const { k0 } = S.run, fps = S.demo.sim.fps;
  let out = `<text x="${chartX(k0)}" y="${y}" text-anchor="middle">${t('撞击', 'hit')}</text>`;
  for (let k = 5; k <= S.demo.model.kmax; k += 5) out += `<text x="${chartX(k0 + k)}" y="${y}" text-anchor="middle">${(k / fps).toFixed(1)}${k === S.demo.model.kmax ? t(' 秒', ' s') : ''}</text>`;
  return out;
}

function renderProbChart() {
  const run = S.run, n = run.trace.frames.length, k0 = run.k0;
  const top = (r) => 8 + r * 56, plotH = 40;
  let out = '';
  for (let r = 0; r < 3; r++) {
    const y = (p) => top(r) + plotH * (1 - p);
    out += `<rect x="${CH.x0}" y="${top(r)}" width="${chartX(k0) - CH.x0}" height="${plotH}" fill="var(--track)" opacity="0.6"/>` +
      `<line x1="${CH.x0}" x2="${CH.x1}" y1="${y(0)}" y2="${y(0)}" stroke="var(--line)"/><line x1="${CH.x0}" x2="${CH.x1}" y1="${y(1)}" y2="${y(1)}" stroke="var(--line)" stroke-dasharray="2 3"/>` +
      `<text x="0" y="${top(r) + 16}" class="ink">${className(r)}</text>` +
      (r === run.actual ? `<circle cx="4" cy="${top(r) + 28}" r="3.5" fill="var(--real)"/><text x="11" y="${top(r) + 32}">${t('实际结局', 'actual outcome')}</text>` : '') +
      `<text x="${CH.x0 - 4}" y="${y(1) + 4}" text-anchor="end" font-size="10">1</text><text x="${CH.x0 - 4}" y="${y(0) + 3}" text-anchor="end" font-size="10">0</text>`;
    const line = (from, to) => run.trace.frames.slice(from, to).map((f, j) => `${chartX(from + j).toFixed(1)},${y(f.probs[r]).toFixed(1)}`).join(' ');
    out += `<polyline points="${line(0, k0 + 1)}" fill="none" stroke="var(--muted)" stroke-width="1.5" stroke-dasharray="3 3"/>` +
      `<polyline points="${line(k0, n)}" fill="none" stroke="var(--model)" stroke-width="2" stroke-linejoin="round"/>` +
      `<circle id="pd${r}" r="4" fill="var(--model)" stroke="var(--panel)" stroke-width="2"/><text id="pv${r}" x="320" y="${top(r) + 24}" text-anchor="end" class="ink" font-size="12"></text>`;
  }
  out += `<text x="${(CH.x0 + chartX(k0)) / 2}" y="${top(0) + 12}" text-anchor="middle" font-size="10">${t('撞击前', 'before')}</text>` +
    `<line id="pm" y1="${top(0)}" y2="${top(2) + plotH}" stroke="var(--ink)" stroke-width="1"/>` + timeAxis(top(2) + plotH + 15);
  $('probs').innerHTML = out;
}

const MU_LO = 0.03, MU_HI = 2;
const muY = (v) => 8 + (110 * (Math.log(MU_HI) - Math.log(Math.min(MU_HI, Math.max(MU_LO, v))))) / (Math.log(MU_HI) - Math.log(MU_LO));

function renderFrictionChart() {
  const run = S.run, n = run.trace.frames.length, k0 = run.k0, probe = S.probe;
  $('friction-block').style.display = probe ? '' : 'none';
  if (!probe) return;
  const [lo, hi] = S.demo.ranges.train_mu, [g0, g1] = S.demo.ranges.train_mu_excluded;
  const band = (a, b) => `<rect x="${CH.x0}" y="${muY(b)}" width="${CH.x1 - CH.x0}" height="${muY(a) - muY(b)}" fill="var(--track)"/>`;
  let out = band(lo, g0) + band(g1, hi) + `<text x="${CH.x0 + 4}" y="${muY(hi) + 12}" font-size="10">${t('训练时见过的摩擦（中间留空一段）', 'Friction seen in training (with a gap in the middle)')}</text>`;
  for (const t of [0.05, 0.1, 0.25, 0.4, 1]) out += `<line x1="${CH.x0 - 3}" x2="${CH.x0}" y1="${muY(t)}" y2="${muY(t)}" stroke="var(--muted)"/><text x="${CH.x0 - 6}" y="${muY(t) + 3.5}" text-anchor="end" font-size="10">${t}</text>`;
  out += `<text x="0" y="${muY(0.2)}" class="ink">${t('摩擦', 'friction')}</text><text x="0" y="${muY(0.2) + 13}" font-size="10">${t('（对数刻度）', '(log scale)')}</text>`;
  const mu = run.spec.mu;
  out += `<line x1="${chartX(k0)}" x2="${CH.x1}" y1="${muY(mu)}" y2="${muY(mu)}" stroke="var(--real)" stroke-width="2" stroke-dasharray="5 4"/>` +
    `<text x="${CH.x1 + 5}" y="${muY(mu) + 4}" class="ink">${fmt(mu)}</text>`;
  const pts = run.friction.map((v, i) => (v === null ? null : [chartX(i), muY(v)])).filter(Boolean);
  out += `<polyline points="${pts.map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ')}" fill="none" stroke="var(--model)" stroke-width="2" stroke-linejoin="round"/>` +
    `<circle id="fd" r="4" fill="var(--model)" stroke="var(--panel)" stroke-width="2"/><line id="fm" y1="8" y2="118" stroke="var(--ink)" stroke-width="1"/>` + timeAxis(134);
  $('friction').innerHTML = out;
}

function frictionNote() {
  const probe = S.probe, run = S.run, k = S.i - run.k0;
  if (!probe) return;
  const best = probe.quality.reduce((a, b) => (b.factor < a.factor ? b : a));
  const read = k < 0 ? '' : fmt(run.friction[S.i]), mu = fmt(run.spec.mu), n = probe.fitted_on.toLocaleString('en-US');
  const at = (best.k / S.demo.sim.fps).toFixed(2), pct = Math.round((best.factor - 1) * 100);
  const now = k < 0 ? t('撞击前没有读数。', 'No reading before the hit.') : t(`这一帧读出 <b class="ink">${read}</b>，真实是 ${mu}。`, `At this frame it reads <b class="ink">${read}</b>; the actual value is ${mu}.`);
  $('friction-note').innerHTML = `${now} ` + t(
    `这条线不是模型的输出：它是事后用 ${n} 次带标签的击打拟合的一条直线，用来看记忆里有没有摩擦。在训练范围内最准时（看 ${at} 秒），一半的击打读数和真实值相差不到 ${pct}%；范围之外读不准。`,
    `This line is not an output of the model: it is a straight line fitted afterwards on ${n} labelled strikes, to see whether the memory holds the friction. Inside the training range, where it is most accurate (after ${at} s), half the strikes read within ${pct}% of the actual value; outside the range the reading is not accurate.`);
}

function renderTable() {
  const run = S.run, rows = run.trace.frames.map((f, i) => {
    const early = i < run.k0;
    return `<tr data-i="${i}"><td style="text-align:left">${timeLabel(i)}${early ? t('（不算数）', ' (does not count)') : ''}</td>${f.probs.map((p) => `<td>${p.toFixed(3)}</td>`).join('')}` +
      `<td>${run.friction[i] === null ? '–' : fmt(run.friction[i])}</td><td>${(f.final_xy[0] * 100).toFixed(1)}</td><td>${(f.final_xy[1] * 100).toFixed(1)}</td><td>${(f.write1 * 100).toFixed(0)}%</td><td>${(f.write2 * 100).toFixed(0)}%</td></tr>`;
  }).join('');
  const head = [t('读出的摩擦', 'Friction read out'), t('落点 x (cm)', 'Landing x (cm)'), t('落点 y (cm)', 'Landing y (cm)'), t('记忆层 1 改写', 'Memory layer 1 rewritten'), t('记忆层 2 改写', 'Memory layer 2 rewritten')];
  const xy = `(${(run.result.final_center[0] * 100).toFixed(1)}, ${(run.result.final_center[1] * 100).toFixed(1)}) cm`;
  $('table').innerHTML = `<table><thead><tr><th style="text-align:left">${t('模型看到', 'Model has seen')}</th>${[0, 1, 2].map((c) => `<th>${className(c)}</th>`).join('')}${head.map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table>` +
    `<p>${t(`实际结局：${className(run.actual)}；实际落点 ${xy}；桌面摩擦 ${fmt(run.spec.mu)}。`, `Actual outcome: ${className(run.actual)}; actual landing point ${xy}; table friction ${fmt(run.spec.mu)}.`)}</p>`;
}

function moveMarkers() {
  const run = S.run, f = run.trace.frames[S.i], x = chartX(S.i).toFixed(1), early = S.i < run.k0;
  $('pm').setAttribute('x1', x);
  $('pm').setAttribute('x2', x);
  for (let r = 0; r < 3; r++) {
    const d = $(`pd${r}`);
    d.setAttribute('cx', x);
    d.setAttribute('cy', (8 + r * 56 + 40 * (1 - f.probs[r])).toFixed(1));
    d.setAttribute('fill', early ? 'var(--muted)' : 'var(--model)');
    $(`pv${r}`).textContent = f.probs[r].toFixed(2);
  }
  if (S.probe) {
    $('fm').setAttribute('x1', x);
    $('fm').setAttribute('x2', x);
    const d = $('fd');
    d.style.display = early ? 'none' : '';
    if (!early) {
      d.setAttribute('cx', x);
      d.setAttribute('cy', muY(run.friction[S.i]).toFixed(1));
    }
  }
  for (const id of ['in-time', 'mem-time']) {
    const box = $(id), cw = Number(box.dataset.cw), now = box.querySelector('.now');
    now.style.left = `${S.i * cw - 1}px`;
    now.style.width = `${cw + 2}px`;
  }
  document.querySelectorAll('#table tr.cur').forEach((tr) => tr.classList.remove('cur'));
  document.querySelector(`#table tr[data-i="${S.i}"]`)?.classList.add('cur');
}

// ------------------------------------------------------------------ the frame, the strike

/** Draw frame `i` of the strike in view. */
function show(i) {
  S.i = Math.max(0, Math.min(S.run.trace.frames.length - 1, i));
  $('frame').value = S.i;
  $('frame-v').textContent = timeLabel(S.i);
  renderInputsNow();
  renderLayersNow();
  renderOutputsNow();
  renderMap();
  moveMarkers();
  frictionNote();
}

/** Everything that depends on the strike but not on the frame. */
function renderStrike() {
  const frames = S.run.trace.frames;
  layerScales();
  renderLayersNow();  // first: the layers' width decides how much room the memory picture beside them gets
  renderTimeHeat('in-time', 25, 4, (i, r) => frames[i].input[r], INPUT_SCALE, [3, 9, 12, 15, 21, 24], inputName);
  renderTimeHeat('mem-time', 256, 0.5, (i, r) => frames[i].gru2[r], 1, [], (r) => t(`记忆层 2 第 ${r + 1} 个数`, `memory layer 2, number ${r + 1}`));
  renderProbChart();
  renderFrictionChart();
  renderTable();
}

function simulate(keepFrame = true) {
  stop();
  const spec = { ...S.strike, mu: S.mu };
  const run = specIsValid(S.demo, spec) ? runStrike(S.mujoco, S.demo, S.net, S.probe, spec, S.seed) : { missed: true };
  if (run.missed) {
    setStatus(() => t('这一击推杆碰不到杯子，换一个例子。', 'In this strike the pusher cannot reach the cup. Pick another example.'));
    return false;
  }
  setStatus(null);
  S.run = run;
  history.replaceState(null, '', `#${specToHash(spec, S.seed, Math.max(0, S.i - run.k0))}`);
  renderStrike();
  show(keepFrame ? S.i : run.k0 + 15);
  return true;
}

function randomStrike() {
  const r = S.demo.ranges, s = S.demo.sim, rnd = (lo, hi) => lo + Math.random() * (hi - lo);
  for (let tries = 0; tries < 200; tries++) {
    const half = rnd(r.half_size[0], r.half_size[1]), lim = half - s.cup_radius - r.edge_margin;
    S.strike = {
      half_size: half, cup_x: rnd(-lim, lim), cup_y: rnd(-lim, lim), cup_yaw: rnd(-Math.PI, Math.PI), direction: rnd(-Math.PI, Math.PI),
      offset: rnd(-r.offset, r.offset), height: rnd(r.height[0], r.height[1]), speed: Math.exp(rnd(Math.log(r.speed[0]), Math.log(r.speed[1]))),
    };
    S.seed = 1 + Math.floor(Math.random() * 1e6);
    if (simulate()) return;
  }
}

function setSurface(mu) {
  S.mu = mu;
  const sel = $('surface');
  let opt = Array.from(sel.options).find((o) => Math.abs(Number(o.value) - mu) < 1e-9);
  sel.querySelector('[data-own]')?.remove();
  if (!opt) {
    opt = new Option(ownSurface(mu), String(mu));
    opt.dataset.own = '1';
    sel.add(opt);
  }
  sel.value = opt.value;
}

/** `status` is null or a function giving the line, so it can be written again in another language. */
function setStatus(status) {
  S.status = status;
  $('status').textContent = status ? status() : '';
}

const playLabel = () => (S.timer ? t('暂停', 'Pause') : t('播放', 'Play'));

function stop() {
  if (S.timer) clearInterval(S.timer);
  S.timer = null;
  $('play').textContent = playLabel();
}

function play() {
  if (S.timer) return stop();
  if (S.i >= S.run.trace.frames.length - 1) show(0);
  S.timer = setInterval(() => {
    if (S.i >= S.run.trace.frames.length - 1) return stop();
    show(S.i + 1);
  }, 170);
  $('play').textContent = playLabel();
}

/** The labels of the two menus' options, in the current language. */
function optionLabels() {
  for (const o of $('surface').options) o.text = o.dataset.own ? ownSurface(Number(o.value)) : SURFACES.find(([mu]) => String(mu) === o.value)[1]();
  for (const o of $('example').options) o.text = (PRESETS[o.value]?.label ?? EXAMPLE_EXTRA[o.value])();
}

/** Another language chosen on the overview page: write again everything this file wrote. */
function relang() {
  if (S.status) $('status').textContent = S.status();
  if (!S.run) return;  // still loading: what boot() writes next is already in the new language
  $('play').textContent = playLabel();
  optionLabels();
  buildLayers();
  renderStrike();
  show(S.i);
}

function pickFrame(svg) {
  const set = (ev) => {
    const r = svg.getBoundingClientRect(), x = ((ev.clientX - r.left) / r.width) * 320, n = S.run.trace.frames.length;
    stop();
    show(Math.round(((x - CH.x0) / (CH.x1 - CH.x0)) * (n - 1)));
  };
  svg.addEventListener('pointerdown', (ev) => { svg.setPointerCapture(ev.pointerId); set(ev); });
  svg.addEventListener('pointermove', (ev) => { if (ev.buttons) set(ev); });
}

async function boot() {
  applyLang();
  onLangChange(relang);
  readPalette();
  const demo = await (await fetch('./assets/demo.json')).json();
  const info = demo.models.infer_s0;
  const bar = progressBar();
  const [[wasm, buffer], probes] = await Promise.all([
    download(['./vendor/mujoco/mujoco.wasm', `./${info.file}`], bar.set),
    demo.probe ? fetch(`./${demo.probe.file}`).then((r) => r.json()) : Promise.resolve({}),
  ]);
  const mujoco = await loadMujoco({ wasmBinary: wasm });
  bar.done();
  Object.assign(S, { demo, mujoco, net: new StrikeNet(info, buffer, demo.model), probe: probes.infer_s0 ?? null });
  $('frame').max = demo.sim.pre + demo.model.kmax - 1;
  buildLayers();

  const example = $('example'), surface = $('surface');
  for (const [mu, label] of SURFACES) surface.add(new Option(label(), String(mu)));
  for (const [key, p] of Object.entries(PRESETS)) example.add(new Option(p.label(), key));
  example.add(new Option(EXAMPLE_EXTRA.random(), 'random'));
  const linked = hashToSpec(location.hash);
  if (linked) {
    example.add(new Option(EXAMPLE_EXTRA.link(), 'link'), 0);
    example.value = 'link';
    const { mu, ...strike } = linked.spec;
    S.strike = strike;
    S.seed = linked.seed;
    setSurface(mu);
    S.i = demo.sim.pre - 1 + Math.max(0, Math.min(demo.model.kmax, linked.k ?? 15));
  } else {
    example.value = 'flip';
    S.strike = PRESETS.flip.strike;
    setSurface(PRESETS.flip.mu);
    S.i = demo.sim.pre - 1 + 15;
  }
  if (!simulate()) {  // a link that cannot be simulated: fall back to an example
    example.value = 'wood';
    S.strike = PRESETS.wood.strike;
    setSurface(PRESETS.wood.mu);
    simulate();
  }

  example.addEventListener('change', () => {
    if (example.value === 'random') return randomStrike();
    if (example.value === 'link') {
      const { mu, ...strike } = linked.spec;
      S.strike = strike;
      S.seed = linked.seed;
      setSurface(mu);
    } else {
      S.strike = PRESETS[example.value].strike;
      S.seed = 1;
      setSurface(PRESETS[example.value].mu);
    }
    simulate();
  });
  surface.addEventListener('change', () => { S.mu = Number(surface.value); simulate(); });
  $('frame').addEventListener('input', () => { stop(); show(Number($('frame').value)); });
  $('prev').addEventListener('click', () => { stop(); show(S.i - 1); });
  $('next').addEventListener('click', () => { stop(); show(S.i + 1); });
  $('play').addEventListener('click', play);
  pickFrame($('probs'));
  pickFrame($('friction'));
  for (const id of ['example', 'surface', 'frame', 'prev', 'next', 'play']) $(id).disabled = false;
  $('play').textContent = playLabel();
  const redraw = () => { readPalette(); renderStrike(); show(S.i); };
  let pending = null;
  window.addEventListener('resize', () => { clearTimeout(pending); pending = setTimeout(redraw, 120); });
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', redraw);
  window.cupNet = S;  // for checks from the console
}

boot().catch((err) => {
  console.error(err);
  setStatus(() => t(`加载失败：${err.message}`, `Failed to load: ${err.message}`));
  $('frame-v').textContent = '';
});
