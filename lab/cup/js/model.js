// The strike predictor (src/cupwm/strike/model.py, StrikeNet) in plain JavaScript: two linear
// layers, a two-layer GRU, two more linear layers and three linear read-outs. About a million
// weights, read from the file scripts/web_export.py writes. web/test/parity.mjs checks its
// answers against PyTorch's.
//
// `predict` gives the answer after the last frame. `trace` runs the same pass and keeps what
// every layer holds after every frame, for the page that shows the network at work (net.html).

const silu = (v) => v / (1 + Math.exp(-v));
const sigmoid = (v) => 1 / (1 + Math.exp(-v));

function linear(w, b, nOut, nIn, x, out) {
  for (let i = 0; i < nOut; i++) {
    let acc = b[i];
    const row = i * nIn;
    for (let j = 0; j < nIn; j++) acc += w[row + j] * x[j];
    out[i] = acc;
  }
  return out;
}

/** (w, x, y, z) unit quaternion -> the first two columns of its rotation matrix, as in data.quat_to_rot6_up. */
export function rot6(q) {
  const [w, x, y, z] = q;
  return [1 - 2 * (y * y + z * z), 2 * (x * y + w * z), 2 * (x * z - w * y), 2 * (x * y - w * z), 1 - 2 * (x * x + z * z), 2 * (y * z + w * x)];
}

/** One model input row (12 numbers) from a simulation frame: cup centre, orientation, pusher centre. */
export function frameRow(frame, posScale) {
  return [...frame.cup_center.map((v) => v / posScale), ...rot6(frame.cup_quat), ...frame.pusher_pos.map((v) => v / posScale)];
}

/** Tracking noise as in training (train.noisy): sigma in metres on positions, about radians on the orientation entries. */
export function addNoise(row, posScale, posSigma, rotSigma, gauss) {
  return row.map((v, i) => v + gauss() * (i >= 3 && i < 9 ? rotSigma : posSigma / posScale));
}

/** A seeded standard normal source (mulberry32 + Box-Muller). */
export function gaussian(seed) {
  let a = seed >>> 0;
  const uniform = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return () => Math.sqrt(-2 * Math.log(1 - uniform())) * Math.cos(2 * Math.PI * uniform());
}

export class StrikeNet {
  /** `info`: this model's entry in demo.json; `buffer`: its weight file; `consts`: demo.model. */
  constructor(info, buffer, consts) {
    this.info = info;
    this.c = consts;
    const all = new Float32Array(buffer);
    if (all.length !== info.floats) throw new Error(`weight file has ${all.length} numbers, expected ${info.floats}`);
    this.w = {};
    for (const [name, t] of Object.entries(info.tensors)) {
      this.w[name] = all.subarray(t.offset, t.offset + t.shape.reduce((a, b) => a * b, 1));
    }
    this.h = info.hidden;
    this.cond = 1 + (info.told ? 1 : 0);
  }

  /** One GRU layer, one frame. `stat.write` gets the mean share of each memory cell that is overwritten. */
  _gru(layer, x, h, stat = null) {
    const H = this.h, w = this.w;
    const gi = linear(w[`gru.weight_ih_l${layer}`], w[`gru.bias_ih_l${layer}`], 3 * H, H, x, new Float64Array(3 * H));
    const gh = linear(w[`gru.weight_hh_l${layer}`], w[`gru.bias_hh_l${layer}`], 3 * H, H, h, new Float64Array(3 * H));
    const out = new Float64Array(H);
    let write = 0;
    for (let i = 0; i < H; i++) {
      const r = sigmoid(gi[i] + gh[i]);
      const z = sigmoid(gi[H + i] + gh[H + i]);
      const n = Math.tanh(gi[2 * H + i] + r * gh[2 * H + i]);
      out[i] = (1 - z) * n + z * h[i];
      write += 1 - z;
    }
    if (stat) stat.write = write / H;
    return out;
  }

  /** The conditioning inputs: table half side and, for the told model, the shifted log friction. */
  _cond(halfSize, mu) {
    if (this.info.told && mu === null) throw new Error('the told model needs the friction');
    const cond = [halfSize / this.c.pos_scale];
    if (this.info.told) cond.push(Math.log(mu) + this.c.log_mu_shift);
    return cond;
  }

  /** Everything after the recurrent state: the two trunk layers and the three read-outs. */
  _heads(h1, cond, centre) {
    const { h: H, w, c } = this;
    const tin = new Float64Array(H + cond.length);
    tin.set(h1);
    for (let j = 0; j < cond.length; j++) tin[H + j] = cond[j];
    const t1 = linear(w['trunk.0.weight'], w['trunk.0.bias'], H, H + cond.length, tin, new Float64Array(H)).map(silu);
    const z = linear(w['trunk.2.weight'], w['trunk.2.bias'], H, H, t1, new Float64Array(H)).map(silu);
    const logits = linear(w['outcome.weight'], w['outcome.bias'], 3, H, z, new Float64Array(3));
    const top = Math.max(...logits);
    const ex = Array.from(logits, (v) => Math.exp(v - top));
    const sum = ex.reduce((p, q) => p + q, 0);
    const fxy = linear(w['final_xy.weight'], w['final_xy.bias'], 2, H, z, new Float64Array(2));
    const tr = linear(w['traj.weight'], w['traj.bias'], c.n_traj * 4, H, z, new Float64Array(c.n_traj * 4));
    const traj = [];  // positions are predicted as an offset from the cup centre last seen
    for (let j = 0; j < c.n_traj; j++) {
      traj.push([(tr[4 * j] + centre[0]) * c.pos_scale, (tr[4 * j + 1] + centre[1]) * c.pos_scale, (tr[4 * j + 2] + centre[2]) * c.pos_scale, tr[4 * j + 3]]);
    }
    return { trunk1: t1, trunk2: z, logits: Array.from(logits), probs: ex.map((v) => v / sum), final_xy: [(fxy[0] + centre[0]) * c.pos_scale, (fxy[1] + centre[1]) * c.pos_scale], traj };
  }

  /** The pass over `rows`. `keep`: collect every frame's layers and answers; otherwise only the last answer. */
  _run(rows, halfSize, mu, keep) {
    const { h: H, w, c } = this;
    const cond = this._cond(halfSize, mu);
    const nIn = 24 + cond.length;
    let h0 = new Float64Array(H), h1 = new Float64Array(H);
    const x = new Float64Array(nIn), a = new Float64Array(H), e = new Float64Array(H);
    const frames = [];
    for (let t = 0; t < rows.length; t++) {
      for (let j = 0; j < 12; j++) {
        x[j] = rows[t][j];
        x[12 + j] = t === 0 ? 0 : (rows[t][j] - rows[t - 1][j]) * c.delta_gain;
      }
      for (let j = 0; j < cond.length; j++) x[24 + j] = cond[j];
      linear(w['embed.0.weight'], w['embed.0.bias'], H, nIn, x, a);
      for (let i = 0; i < H; i++) a[i] = silu(a[i]);
      linear(w['embed.2.weight'], w['embed.2.bias'], H, H, a, e);
      for (let i = 0; i < H; i++) e[i] = silu(e[i]);
      const s0 = keep ? {} : null, s1 = keep ? {} : null;
      h0 = this._gru(0, e, h0, s0);
      h1 = this._gru(1, h0, h1, s1);
      if (keep) {
        // Copies: x, a and e are reused from frame to frame; h0 and h1 are new arrays each frame.
        frames.push({ input: Float64Array.from(x), embed1: Float64Array.from(a), embed2: Float64Array.from(e), gru1: h0, gru2: h1, write1: s0.write, write2: s1.write, ...this._heads(h1, cond, rows[t].slice(0, 3)) });
      }
    }
    return keep ? { cond, frames } : this._heads(h1, cond, rows[rows.length - 1].slice(0, 3));
  }

  /**
   * The model's answer after the last of `rows` (each 12 numbers, see frameRow), given the table
   * half side in metres and, for the told model, the friction.
   * -> {probs: [upright, tip, fall], final_xy: [x, y] m, traj: N_TRAJ x [x, y, z m, cup axis z]}
   */
  predict(rows, halfSize, mu = null) {
    const { probs, final_xy, traj } = this._run(rows, halfSize, mu, false);
    return { probs, final_xy, traj };
  }

  /**
   * The same pass, keeping every frame: -> {cond, frames: [{input (24 + cond numbers), embed1,
   * embed2, gru1, gru2, trunk1, trunk2 (hidden numbers each), write1, write2 (share of the
   * memory overwritten at this frame, 0 to 1), logits, probs, final_xy, traj}]}.
   * The answers of frame i are what `predict(rows.slice(0, i + 1))` returns.
   */
  trace(rows, halfSize, mu = null) {
    return this._run(rows, halfSize, mu, true);
  }

  /** How many weights each part holds: [{name, shape, count}], in the order of the weight file. */
  weightCounts() {
    return Object.entries(this.info.tensors).map(([name, t]) => ({ name, shape: t.shape, count: t.shape.reduce((p, q) => p * q, 1) }));
  }
}

/**
 * A linear read-out of the table friction from the second GRU layer's state, fitted afterwards on
 * labelled strikes by scripts/web_export.py (one per watch length K). It is not part of the model.
 * `probe`: {weight: K x hidden, bias: K}; -> the friction it reads after watching k frames.
 */
export function readFriction(probe, k, state) {
  const wk = probe.weight[k];
  let acc = probe.bias[k];
  for (let i = 0; i < wk.length; i++) acc += wk[i] * state[i];
  return Math.exp(acc);
}
