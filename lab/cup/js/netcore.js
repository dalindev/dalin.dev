// What the network page (net.html) shows, worked out apart from the page: one strike simulated,
// the predictor run over the frames it may watch with every layer kept (model.js, trace), and
// the friction read-out. No DOM here, so Node can run it (web/test/parity.mjs).
import { StrikeSim } from './sim.js';
import { addNoise, frameRow, gaussian, readFriction } from './model.js';

export const OUTCOME_CLASS = { stay: 0, slide: 0, tip: 1, fall: 2 };

/** The 25 inputs of one frame, in order: [group, label] per number. */
export const INPUT_LABELS = [
  ...['x', 'y', 'z'].map((a) => ['cup', a]),
  ...['r1', 'r2', 'r3', 'r4', 'r5', 'r6'].map((a) => ['rot', a]),
  ...['x', 'y', 'z'].map((a) => ['pusher', a]),
  ...['x', 'y', 'z'].map((a) => ['dcup', a]),
  ...['r1', 'r2', 'r3', 'r4', 'r5', 'r6'].map((a) => ['drot', a]),
  ...['x', 'y', 'z'].map((a) => ['dpusher', a]),
  ['table', ''],
];

/** Weight counts by part of the network, from the weight file's own table of contents. */
export function partCounts(net) {
  const parts = { embed1: 0, embed2: 0, gru1: 0, gru2: 0, trunk1: 0, trunk2: 0, outcome: 0, final_xy: 0, traj: 0, step: 0 };
  const key = (name) => {
    if (name.startsWith('embed.0')) return 'embed1';
    if (name.startsWith('embed.2')) return 'embed2';
    if (name.startsWith('gru.') && name.endsWith('_l0')) return 'gru1';
    if (name.startsWith('gru.') && name.endsWith('_l1')) return 'gru2';
    if (name.startsWith('trunk.0')) return 'trunk1';
    if (name.startsWith('trunk.2')) return 'trunk2';
    return name.split('.')[0];
  };
  let total = 0;
  for (const { name, count } of net.weightCounts()) {
    const k = key(name);
    if (!(k in parts)) throw new Error(`a part of the network this page does not know: ${name}`);
    parts[k] += count;
    total += count;
  }
  return { parts, total };
}

/**
 * One strike, start to finish. -> {missed: true} when the pusher does not reach the cup, else
 *   seen     the PRE + KMAX frames a model may watch (index PRE - 1 + K: last frame after watching K)
 *   rows     the same as model inputs, with the tracking noise the model was trained with
 *   trace    model.js trace over `rows`
 *   k0       PRE - 1: the index of watch length 0; answers before it were never trained
 *   friction per frame, the friction the read-out gives (null before k0 or without a probe)
 *   path     cup centre per frame from the first seen frame to the frame the outcome is read at
 *   result   {outcome, final_center, final_tilt} as the simulator reports it; actual: class 0..2
 */
export function runStrike(mujoco, demo, net, probe, spec, seed) {
  const sim = new StrikeSim(mujoco, demo, spec);
  while (sim.step() !== null);
  if (sim.missed) {
    sim.dispose();
    return { missed: true };
  }
  const { pre, settle } = demo.sim, c = demo.model;
  const seen = sim.watched(c.kmax);
  const gauss = gaussian(seed);
  const rows = seen.map((f) => addNoise(frameRow(f, c.pos_scale), c.pos_scale, net.info.pos_sigma, net.info.rot_sigma, gauss));
  const trace = net.trace(rows, spec.half_size, spec.mu);
  const k0 = pre - 1;
  const friction = trace.frames.map((f, i) => (probe && i >= k0 ? readFriction(probe, i - k0, f.gru2) : null));
  const out = {
    missed: false,
    spec,
    seed,
    seen,
    rows,
    trace,
    k0,
    friction,
    path: sim.frames.slice(sim.contact - pre, sim.contact + settle + 1).map((f) => f.cup_center),
    result: sim.result,
    actual: OUTCOME_CLASS[sim.result.outcome],
  };
  sim.dispose();
  return out;
}

/** Path points the model was trained to give after watching k frames: those still ahead (train.future_mask). */
export function pathAhead(demo, traj, k) {
  return traj.filter((_, j) => demo.model.traj_step * (j + 1) >= k);
}

/** A strike as the part of a link after '#', and back. Numbers only. */
const KEYS = { mu: 'mu', half_size: 'half', cup_x: 'x', cup_y: 'y', cup_yaw: 'yaw', direction: 'dir', offset: 'off', height: 'h', speed: 'v' };

export function specToHash(spec, seed, k) {
  const parts = Object.entries(KEYS).map(([key, short]) => `${short}=${Number(spec[key].toPrecision(7))}`);
  return `${parts.join('&')}&seed=${seed}&k=${k}`;
}

export function hashToSpec(hash) {
  const q = new URLSearchParams(hash.replace(/^#/, ''));
  const spec = {};
  for (const [key, short] of Object.entries(KEYS)) {
    const v = Number(q.get(short));
    if (!q.has(short) || !Number.isFinite(v)) return null;
    spec[key] = v;
  }
  const seed = Number(q.get('seed')), k = Number(q.get('k'));
  return { spec, seed: Number.isInteger(seed) && seed >= 0 ? seed : 1, k: Number.isInteger(k) ? k : null };
}
