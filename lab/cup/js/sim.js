// The strike, simulated in JavaScript with MuJoCo's WebAssembly build: the same scene, pusher
// controller and bookkeeping as src/cupwm/strike/sim.py and src/cupwm/envs/cup_push.py.
// web/test/parity.mjs checks it against strikes simulated in Python.

/** "%.6g" as Python writes the scene's numbers (plain decimals only, which is all the scene has). */
export function fmt(v) {
  return String(Number(Number(v).toPrecision(6)));
}

/** The scene's MJCF for a table of this friction and half side. */
export function sceneXml(demo, mu, half) {
  return demo.mjcf_template
    .replaceAll('@HALF@', fmt(half))
    .replaceAll('@MU@', fmt(mu))
    .replaceAll('@XY@', fmt(half + demo.sim.xy_margin));
}

/** World position of the pusher centre before the strike (sim.pusher_start). */
export function pusherStart(demo, spec) {
  const s = demo.sim;
  const dx = Math.cos(spec.direction), dy = Math.sin(spec.direction);
  const gap = s.cup_radius + s.pusher_radius + s.runup;
  return [spec.cup_x - gap * dx - spec.offset * dy, spec.cup_y - gap * dy + spec.offset * dx, s.table_height + spec.height];
}

/** The cup stands inside the table and the pusher start is inside its workspace (sim.spec_is_valid). */
export function specIsValid(demo, spec) {
  const s = demo.sim;
  const xy = spec.half_size + s.xy_margin;
  const z0 = s.table_height + s.pusher_radius + s.z_clearance, z1 = s.table_height + s.z_max;
  const p = pusherStart(demo, spec);
  const inside = Math.abs(p[0]) <= xy && Math.abs(p[1]) <= xy && p[2] >= z0 && p[2] <= z1;
  const lim = spec.half_size - s.cup_radius;
  return inside && Math.abs(spec.cup_x) <= lim && Math.abs(spec.cup_y) <= lim;
}

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/**
 * One strike. `step()` advances one frame (1/50 s) and returns it, or null once the strike is
 * over. A frame: {cup_center, cup_quat, pusher_pos, tilt, contact} with positions relative to
 * the centre of the table top. `contact` (frame index of first contact) is null until the hit.
 */
export class StrikeSim {
  constructor(mujoco, demo, spec) {
    this.mj = mujoco;
    this.demo = demo;
    this.spec = spec;
    const s = demo.sim;
    this.model = mujoco.MjModel.from_xml_string(sceneXml(demo, spec.mu, spec.half_size));
    this.data = new mujoco.MjData(this.model);
    const body = (name) => mujoco.mj_name2id(this.model, mujoco.mjtObj.mjOBJ_BODY.value, name);
    const joint = (name) => mujoco.mj_name2id(this.model, mujoco.mjtObj.mjOBJ_JOINT.value, name);
    this.cupBody = body('cup');
    this.pusherBody = body('pusher');
    this.cupQ = this.model.jnt_qposadr[joint('cup_free')];
    this.pusherQ = ['x', 'y', 'z'].map((a) => this.model.jnt_qposadr[joint(`pusher_${a}`)]);
    const home = Array.from(this.model.body_pos.subarray(3 * this.pusherBody, 3 * this.pusherBody + 3));
    const xy = spec.half_size + s.xy_margin;
    const lo = [-xy, -xy, s.table_height + s.pusher_radius + s.z_clearance];
    const hi = [xy, xy, s.table_height + s.z_max];

    // reset (cup_push.reset with cup_xy, cup_yaw, cup_lying=False, pusher_pos)
    mujoco.mj_resetData(this.model, this.data);
    const qpos = this.data.qpos;
    qpos[this.cupQ] = spec.cup_x;
    qpos[this.cupQ + 1] = spec.cup_y;
    qpos[this.cupQ + 2] = s.table_height + 0.0005;
    qpos[this.cupQ + 3] = Math.cos(spec.cup_yaw / 2);
    qpos[this.cupQ + 4] = 0;
    qpos[this.cupQ + 5] = 0;
    qpos[this.cupQ + 6] = Math.sin(spec.cup_yaw / 2);
    const start = pusherStart(demo, spec);
    for (let i = 0; i < 3; i++) qpos[this.pusherQ[i]] = clamp(start[i], lo[i], hi[i]) - home[i];
    this._ctrl([0, 0, 0]);
    for (let i = 0; i < 3 * s.settle_chunk; i++) mujoco.mj_step(this.model, this.data);  // the cup settles for 0.15 s
    this.data.time = 0;
    mujoco.mj_forward(this.model, this.data);

    this.dir = [Math.cos(spec.direction), Math.sin(spec.direction)];
    const g = spec.speed / s.max_speed;
    this.go = [this.dir[0] * g, this.dir[1] * g, 0];
    this.back = [-0.5 * this.dir[0], -0.5 * this.dir[1], 1.0];
    this.frames = [this._frame(false)];
    this.contact = null;
    this.phase = 'wait';
    this.left = s.pre - 1;
    this.missed = false;
    this.done = false;
    this.result = null;
  }

  _ctrl(a) {
    const max = this.demo.sim.max_speed;
    for (let i = 0; i < 3; i++) this.data.ctrl[i] = clamp(a[i], -1, 1) * max;
  }

  _frame(contact) {
    const s = this.demo.sim, d = this.data;
    const c = 3 * this.cupBody, p = 3 * this.pusherBody, m = 9 * this.cupBody;
    const up = [d.xmat[m + 2], d.xmat[m + 5], d.xmat[m + 8]];
    const h = s.cup_height / 2;
    return {
      cup_center: [d.xpos[c] + up[0] * h, d.xpos[c + 1] + up[1] * h, d.xpos[c + 2] + up[2] * h - s.table_height],
      cup_quat: Array.from(d.xquat.subarray(4 * this.cupBody, 4 * this.cupBody + 4)),
      pusher_pos: [d.xpos[p], d.xpos[p + 1], d.xpos[p + 2] - s.table_height],
      tilt: (Math.acos(clamp(up[2], -1, 1)) * 180) / Math.PI,
      contact,
    };
  }

  _advance(action) {
    const s = this.demo.sim;
    this._ctrl(action);
    let peak = 0;
    for (let i = 0; i < s.substeps; i++) {
      this.mj.mj_step(this.model, this.data);
      peak = Math.max(peak, this.data.sensordata[0]);
    }
    this.mj.mj_forward(this.model, this.data);
    const f = this._frame(peak > 0);
    this.frames.push(f);
    return f;
  }

  /** Frames from first contact on that exist so far (0 before the hit). */
  get sinceContact() {
    return this.contact === null ? 0 : this.frames.length - this.contact;
  }

  step() {
    if (this.done) return null;
    const s = this.demo.sim, spec = this.spec;
    const zero = [0, 0, 0];
    if (this.phase === 'wait') {
      const f = this._advance(zero);
      if (--this.left === 0) {
        this.phase = 'go';
        this.left = Math.ceil((s.runup + 0.15) / spec.speed * s.fps) + 10;
      }
      return f;
    }
    if (this.phase === 'go') {
      const f = this._advance(this.go);
      if (f.contact) {
        this.contact = this.frames.length - 1;
        this.hitAt = f.pusher_pos.slice(0, 2);
        this.phase = 'follow';
        this.left = Math.ceil(s.follow / spec.speed * s.fps) + 5;
      } else if (--this.left === 0) {
        this.missed = true;
        this.done = true;
      }
      return f;
    }
    if (this.phase === 'follow') {
      const last = this.frames[this.frames.length - 1].pusher_pos;
      const along = (last[0] - this.hitAt[0]) * this.dir[0] + (last[1] - this.hitAt[1]) * this.dir[1];
      if (along >= s.follow || this.left === 0) {
        this.phase = 'retreat';
        this.left = s.retreat_frames;
      } else {
        this.left--;
        return this._advance(this.go);
      }
    }
    if (this.phase === 'retreat') {
      const f = this._advance(this.back);
      if (--this.left === 0) this.phase = 'rest';
      return f;
    }
    // rest: until the frame the outcome is read at
    if (this.frames.length <= this.contact + s.settle) {
      const f = this._advance(zero);
      if (this.frames.length > this.contact + s.settle) this._finish();
      return f;
    }
    this._finish();
    return null;
  }

  _finish() {
    const s = this.demo.sim;
    const last = this.frames[this.contact + s.settle];
    const start = this.frames[this.contact - s.pre].cup_center;
    let outcome = 'stay';
    if (last.cup_center[2] < -0.01) outcome = 'fall';
    else if (last.tilt > s.tip_deg) outcome = 'tip';
    else if (Math.hypot(last.cup_center[0] - start[0], last.cup_center[1] - start[1]) >= s.move_eps) outcome = 'slide';
    this.result = { outcome, final_center: last.cup_center, final_tilt: last.tilt };
    this.done = true;
  }

  /** The frames a model that watched k frames after contact has seen: PRE before contact and k from it. */
  watched(k) {
    return this.frames.slice(this.contact - this.demo.sim.pre, this.contact + k);
  }

  dispose() {
    this.data.delete();
    this.model.delete();
  }
}
