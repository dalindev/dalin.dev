// The page: a 3D table, cup and pusher (three.js), the strike simulated by MuJoCo in the browser
// (sim.js), and the predictor run after the first moments of the cup's motion (model.js).
//
// States: idle -> running -> paused (the model has answered) -> finishing -> done.
import * as THREE from 'three';
import { OrbitControls } from '../vendor/three/OrbitControls.js';
import loadMujoco from '../vendor/mujoco/mujoco.js';
import { StrikeSim, pusherStart, specIsValid } from './sim.js';
import { StrikeNet, addNoise, frameRow, gaussian } from './model.js';
import { pathAhead, specToHash } from './netcore.js';
import { download, progressBar } from './load.js';
import { applyLang, onLangChange, t } from './i18n.js';

const $ = (id) => document.getElementById(id);
const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const className = (i) => [t('留在桌上', 'stays'), t('倒下', 'tips over'), t('掉下桌', 'falls off')][i];
const OUTCOME_CLASS = { stay: 0, slide: 0, tip: 1, fall: 2 };

const app = { state: 'loading', sim: null, spec: null, prediction: null, history: [], seed: 1, clock: 0, mu: 0.5, status: null, last: null };
let demo, mujoco, nets;

// ------------------------------------------------------------------ scene

const stage = $('stage');
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
stage.prepend(renderer.domElement);
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(36, 1, 0.02, 30);
camera.up.set(0, 0, 1);  // the simulator's z is up
camera.position.set(-0.62, -1.18, 1.02);
const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(0, 0, 0.2);
controls.enableDamping = true;
controls.maxPolarAngle = Math.PI * 0.49;
controls.minDistance = 0.4;
controls.maxDistance = 4;

scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8f98, 1.15));
const sun = new THREE.DirectionalLight(0xffffff, 1.9);
sun.position.set(-0.8, -0.9, 2.6);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -1.2, right: 1.2, top: 1.2, bottom: -1.2, near: 0.5, far: 6 });
scene.add(sun);

const floor = new THREE.Mesh(new THREE.PlaneGeometry(8, 8), new THREE.MeshStandardMaterial({ color: 0x9a9da3, roughness: 1 }));
floor.receiveShadow = true;
scene.add(floor);
const table = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ color: 0xbd9466, roughness: 0.75 }));
table.castShadow = true;
table.receiveShadow = true;
scene.add(table);

function buildCup(s, material) {
  const R = s.cup_radius, H = s.cup_height, wall = s.cup_wall, base = 0.008;
  const pts = [[0, 0], [R, 0], [R, H], [R - wall, H], [R - wall, base], [0, base]].map(([r, z]) => new THREE.Vector2(r, z - H / 2));
  const body = new THREE.Mesh(new THREE.LatheGeometry(pts, 40).rotateX(Math.PI / 2), material);
  const group = new THREE.Group();
  group.add(body);
  // The handle, as in the scene file: two arms and a grip on the cup's +x side.
  const zTop = 0.76 * H - H / 2, zBot = 0.30 * H - H / 2;
  for (const z of [zTop, zBot]) {
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.010, 0.008), material);
    arm.position.set(R + 0.010, 0, z);
    group.add(arm);
  }
  const grip = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.010, zTop - zBot + 0.008), material);
  grip.position.set(R + 0.021, 0, (zTop + zBot) / 2);
  group.add(grip);
  group.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  return group;
}

let cup, ghost, pusher, aim, predicted, trail, landing, landingReal;
const TRAIL_MAX = 200;

function buildScene() {
  const s = demo.sim;
  cup = buildCup(s, new THREE.MeshStandardMaterial({ color: 0x2a66c8, roughness: 0.35, side: THREE.DoubleSide }));
  scene.add(cup);
  ghost = buildCup(s, new THREE.MeshStandardMaterial({ color: css('--model'), transparent: true, opacity: 0.45, side: THREE.DoubleSide, depthWrite: false }));
  ghost.traverse((o) => { o.castShadow = false; o.receiveShadow = false; });
  ghost.visible = false;
  scene.add(ghost);

  pusher = new THREE.Group();
  const tip = new THREE.Mesh(new THREE.SphereGeometry(s.pusher_radius, 32, 20), new THREE.MeshStandardMaterial({ color: 0xd83a2e, roughness: 0.4 }));
  tip.castShadow = true;
  const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.004, 0.285, 12).rotateX(Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x3a3a40 }));
  stem.position.z = s.pusher_radius + 0.1425;
  pusher.add(tip, stem);
  scene.add(pusher);

  aim = new THREE.ArrowHelper(new THREE.Vector3(1, 0, 0), new THREE.Vector3(), 0.1, 0xd83a2e, 0.03, 0.018);
  scene.add(aim);

  // What the model predicts: its path as dots and a line, and a ring where it says the cup ends.
  predicted = new THREE.Group();
  predicted.visible = false;
  const pdots = new THREE.InstancedMesh(new THREE.SphereGeometry(0.006, 12, 8), new THREE.MeshBasicMaterial({ color: css('--model') }), demo.model.n_traj);
  pdots.name = 'dots';
  const pline = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: css('--model') }));
  pline.name = 'line';
  predicted.add(pdots, pline);
  scene.add(predicted);
  const ring = (color) => {
    const m = new THREE.Mesh(new THREE.RingGeometry(s.cup_radius * 1.02, s.cup_radius * 1.28, 48), new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide, transparent: true, opacity: 0.95 }));
    m.visible = false;
    scene.add(m);
    return m;
  };
  landing = ring(css('--model'));
  landingReal = ring(css('--real'));

  // What happens: the cup centre's trail.
  trail = new THREE.InstancedMesh(new THREE.SphereGeometry(0.0045, 10, 6), new THREE.MeshBasicMaterial({ color: css('--real') }), TRAIL_MAX);
  trail.count = 0;
  trail.frustumCulled = false;
  scene.add(trail);
  scene.background = new THREE.Color(css('--scene-bg'));
}

const world = (p) => new THREE.Vector3(p[0], p[1], p[2] + demo.sim.table_height);  // positions are stored relative to the table top

function showFrame(f) {
  cup.position.copy(world(f.cup_center));
  cup.quaternion.set(f.cup_quat[1], f.cup_quat[2], f.cup_quat[3], f.cup_quat[0]);
  pusher.position.copy(world(f.pusher_pos));
}

function setTable(half) {
  const h = demo.sim.table_height;
  table.scale.set(2 * half, 2 * half, h);
  table.position.set(0, 0, h / 2);
}

/** The scene before the strike: cup standing where chosen, pusher at its start, an arrow along the strike. */
function showSetup(spec) {
  const s = demo.sim;
  setTable(spec.half_size);
  showFrame({ cup_center: [spec.cup_x, spec.cup_y, s.cup_height / 2], cup_quat: [Math.cos(spec.cup_yaw / 2), 0, 0, Math.sin(spec.cup_yaw / 2)], pusher_pos: pusherStart(demo, spec).map((v, i) => (i === 2 ? v - s.table_height : v)) });
  aim.visible = true;
  aim.position.copy(pusher.position);
  aim.setDirection(new THREE.Vector3(Math.cos(spec.direction), Math.sin(spec.direction), 0));
  aim.setLength(0.04 + 0.07 * spec.speed, 0.028, 0.018);
  predicted.visible = ghost.visible = landing.visible = landingReal.visible = false;
  app.ghost = null;
  trail.count = 0;
}

function addTrailPoint(f) {
  if (trail.count >= TRAIL_MAX) return;
  trail.setMatrixAt(trail.count++, new THREE.Matrix4().setPosition(world(f.cup_center)));
  trail.instanceMatrix.needsUpdate = true;
}

/**
 * The predicted cup at `t` frames after first contact: on the predicted path, tilted as the
 * path's fourth number says (the z part of the cup's axis). The model does not say which way
 * the cup tilts; it is drawn tipping along its predicted motion.
 */
function placeGhost(t) {
  const g = app.ghost;
  if (!g) return;
  let n = 0;
  while (n < g.length - 2 && g[n + 1].t <= t) n++;
  const a = g[n], b = g[n + 1], u = Math.min(1, Math.max(0, (t - a.t) / (b.t - a.t)));
  ghost.position.copy(world(a.p.map((v, i) => v + (b.p[i] - v) * u)));
  const up = Math.min(1, Math.max(-1, a.up + (b.up - a.up) * u));
  const extra = Math.max(0, Math.acos(up) - Math.acos(Math.min(1, Math.max(-1, g[0].up))));
  ghost.quaternion.copy(new THREE.Quaternion().setFromAxisAngle(app.ghostAxis, extra).multiply(app.ghostBase));
}

function showPrediction(pred, lastSeen, k) {
  const ahead = pathAhead(demo, pred.traj, k);  // only the points still ahead: the model was never trained on the others
  const pts = ahead.map((p) => world(p));
  const dots = predicted.getObjectByName('dots');
  pts.forEach((p, i) => dots.setMatrixAt(i, new THREE.Matrix4().setPosition(p)));
  dots.count = pts.length;
  dots.instanceMatrix.needsUpdate = true;
  predicted.getObjectByName('line').geometry.setFromPoints([world(lastSeen.cup_center), ...pts]);
  predicted.visible = true;
  const guess = pred.probs.indexOf(Math.max(...pred.probs));
  const z = demo.sim.table_height;
  landing.visible = guess !== 2;  // a cup predicted to fall has no place on the table
  landing.position.set(pred.final_xy[0], pred.final_xy[1], z + 0.0015);
  // The predicted cup: from where the real one is now, along the predicted path.
  const first = pred.traj.length - ahead.length;
  const upNow = Math.cos((lastSeen.tilt * Math.PI) / 180);
  app.ghost = [{ t: k - 1, p: lastSeen.cup_center, up: upNow }, ...ahead.map((p, j) => ({ t: demo.model.traj_step * (first + j + 1), p: p.slice(0, 3), up: p[3] }))];
  const end = ahead[ahead.length - 1], dx = end[0] - lastSeen.cup_center[0], dy = end[1] - lastSeen.cup_center[1], len = Math.hypot(dx, dy) || 1;
  app.ghostAxis = new THREE.Vector3(-dy / len, dx / len, 0);
  app.ghostBase = cup.quaternion.clone();
  ghost.visible = true;
  placeGhost(Infinity);  // while paused: where the model says the cup is 2.4 s after the hit
}

// ------------------------------------------------------------------ controls

const inputs = ['direction', 'speed', 'height', 'offset', 'size', 'cupx', 'cupy'];
const fields = ['surface', 'watch', ...inputs];

function readSpec() {
  const s = demo.sim;
  const half = Number($('size').value) / 200;
  const lim = half - s.cup_radius - demo.ranges.edge_margin;
  return {
    mu: app.mu,
    half_size: half,
    cup_x: (Number($('cupx').value) / 100) * lim,
    cup_y: (Number($('cupy').value) / 100) * lim,
    cup_yaw: app.yaw ?? 1.0,
    direction: (Number($('direction').value) * Math.PI) / 180,
    offset: Number($('offset').value) / 1000,
    height: Number($('height').value) / 1000,
    speed: Number($('speed').value),
  };
}

function refreshLabels() {
  $('direction-v').textContent = `${$('direction').value}°`;
  $('speed-v').textContent = `${Number($('speed').value).toFixed(2)} m/s`;
  $('height-v').textContent = `${$('height').value} mm`;
  $('offset-v').textContent = `${$('offset').value} mm`;
  $('size-v').textContent = `${$('size').value} cm`;
  const spec = app.spec;
  $('cupx-v').textContent = `${(spec.cup_x * 100).toFixed(0)} cm`;
  $('cupy-v').textContent = `${(spec.cup_y * 100).toFixed(0)} cm`;
}

function pickSurface() {
  const v = $('surface').value;
  app.secret = v === 'secret';
  app.mu = app.secret ? Math.exp(Math.log(0.05) + Math.random() * (Math.log(1.4) - Math.log(0.05))) : Number(v);
}

function onSetupChange() {
  if (app.state !== 'idle') return;
  app.spec = readSpec();
  refreshLabels();
  showSetup(app.spec);
  app.reachable = specIsValid(demo, app.spec);
  renderWarn();
  $('go').disabled = !app.reachable;
}

function renderWarn() {
  $('warn').textContent = app.reachable === false ? t('推杆的起点超出了它能到的范围：换个方向，或把杯子往桌子中间挪。', "The pusher's starting point is beyond its reach: change the direction, or move the cup towards the middle of the table.") : '';
}

/** `status` is a function giving the status line, so it can be written again in another language. */
function setState(state, status) {
  app.state = state;
  app.status = status;
  $('status').textContent = status();
  const idle = state === 'idle';
  fields.forEach((id) => { $(id).disabled = !idle; });
  $('random').disabled = !idle;
  $('reset').disabled = state === 'loading' || idle;
  const go = $('go');
  go.textContent = goLabel(state);
  go.disabled = state === 'running' || state === 'finishing' || state === 'loading';
}

function goLabel(state) {
  return {
    idle: t('开始撞击', 'Strike'), running: t('撞击中…', 'Striking…'), paused: t('继续，看实际结果', 'Continue to the actual result'),
    finishing: t('播放中…', 'Playing…'), done: t('再来一次', 'Again'),
  }[state] ?? t('开始撞击', 'Strike');
}

const EMPTY_PREDICTION = '<p class="empty"><span lang="zh">撞击后会在这里显示。</span><span lang="en">Shown here after the hit.</span></p>';
const EMPTY_RESULT = '<p class="empty"><span lang="zh">放完后会在这里对比。</span><span lang="en">Compared here once the playback ends.</span></p>';

function reset() {
  if (app.sim) app.sim.dispose();
  app.sim = null;
  app.prediction = null;
  app.last = null;
  if (app.secret) pickSurface();  // a new hidden table each time
  $('prediction').innerHTML = EMPTY_PREDICTION;
  $('result').innerHTML = EMPTY_RESULT;
  setState('idle', () => t('设置好这一击，然后开始。', 'Set up the strike, then start.'));
  onSetupChange();
}

function randomStrike() {
  const r = demo.ranges, rnd = (lo, hi) => lo + Math.random() * (hi - lo);
  for (let i = 0; i < 200; i++) {
    $('direction').value = Math.round(rnd(-180, 180));
    $('speed').value = Math.exp(rnd(Math.log(r.speed[0]), Math.log(r.speed[1]))).toFixed(2);
    $('height').value = Math.round(rnd(r.height[0], r.height[1]) * 1000);
    $('offset').value = Math.round(rnd(-r.offset, r.offset) * 1000);
    $('size').value = Math.round(rnd(r.half_size[0], r.half_size[1]) * 200);
    $('cupx').value = Math.round(rnd(-100, 100));
    $('cupy').value = Math.round(rnd(-100, 100));
    app.yaw = rnd(-Math.PI, Math.PI);
    if (specIsValid(demo, readSpec())) break;
  }
  onSetupChange();
}

// ------------------------------------------------------------------ the run

function start() {
  app.spec = readSpec();
  app.sim = new StrikeSim(mujoco, demo, app.spec);
  app.k = Number($('watch').value);
  app.clock = 0;
  aim.visible = false;
  trail.count = 0;
  showFrame(app.sim.frames[0]);
  setState('running', () => t('撞击中…', 'Striking…'));
}

function predictNow() {
  const sim = app.sim, c = demo.model;
  const seen = sim.watched(app.k);
  const answer = (name) => {
    const net = nets[name];
    const gauss = gaussian(app.seed);  // both models see the same noisy poses
    const rows = seen.map((f) => addNoise(frameRow(f, c.pos_scale), c.pos_scale, net.info.pos_sigma, net.info.rot_sigma, gauss));
    return net.predict(rows, app.spec.half_size, app.spec.mu);
  };
  app.prediction = { self: answer('infer_s0'), told: answer('told_s0') };
  app.netLink = `net.html#${specToHash(app.spec, app.seed, app.k)}`;  // the same strike and noise on the network page
  try { localStorage.setItem('cupLabLastStrike', specToHash(app.spec, app.seed, app.k)); } catch { /* not kept */ }  // the overview page opens the network view on it
  app.seed++;
  showPrediction(app.prediction.self, seen[seen.length - 1], app.k);
  // How far from the cup's place now the model says it stops, kept for writing the text again later.
  app.prediction.dist = Math.hypot(app.prediction.self.final_xy[0] - cup.position.x, app.prediction.self.final_xy[1] - cup.position.y) * 100;
  renderPrediction();
  const s = (app.k / demo.sim.fps).toFixed(1);
  setState('paused', () => t(`暂停：模型看了撞击后 ${s} 秒，这是它的预测。`, `Paused: the model watched ${s} s after the hit. This is its prediction.`));
}

function bars(probs, cls) {
  return probs.map((p, i) => `<div class="bar ${cls}"><span>${className(i)}</span><div class="track"><div class="fill" style="width:${(p * 100).toFixed(1)}%"></div></div><span class="v">${p.toFixed(2)}</span></div>`).join('');
}

function renderPrediction() {
  const { self, told } = app.prediction;
  const guess = self.probs.indexOf(Math.max(...self.probs));
  const d = app.prediction.dist.toFixed(1);
  const where = guess === 2 ? t('它认为杯子会掉下桌。', 'It thinks the cup will fall off the table.') : t(`它认为杯子最后停在离现在 ${d} cm 的地方（橙色圆环）。`, `It thinks the cup ends up ${d} cm from where it is now (orange ring).`);
  $('prediction').innerHTML =
    `<div class="sub"><span class="dot" style="background: var(--model)"></span>${t('自己判断桌面（没被告知摩擦）', 'Judging the table by itself (not told the friction)')}</div>${bars(self.probs, '')}` +
    `<p class="hint">${where} ${t('半透明的橙色杯子是它预测的杯子，继续播放时会沿预测的路线走。', 'The see-through orange cup is its predicted cup; when playback continues it moves along the predicted path. ')}<a href="${app.netLink}" target="_blank" rel="noopener">${t('看网络是怎么算出来的 →', 'See how the network worked it out →')}</a></p>` +
    `<div class="sub"><span class="dot" style="background: var(--told)"></span>${t('对照：被直接告知摩擦的同款模型', 'Comparison: the same model, told the friction directly')}</div>${bars(told.probs, 'told')}`;
}

function finish() {
  const sim = app.sim, res = sim.result, pred = app.prediction.self;
  const actual = OUTCOME_CLASS[res.outcome];
  const guess = pred.probs.indexOf(Math.max(...pred.probs));
  const toldGuess = app.prediction.told.probs.indexOf(Math.max(...app.prediction.told.probs));
  const right = guess === actual;
  let miss = null;
  if (actual !== 2) {
    landingReal.visible = true;
    landingReal.position.set(res.final_center[0], res.final_center[1], demo.sim.table_height + 0.001);
    if (guess !== 2) miss = Math.hypot(pred.final_xy[0] - res.final_center[0], pred.final_xy[1] - res.final_center[1]) * 100;
  }
  const mu = app.spec.mu;
  const [lo, hi] = demo.ranges.train_mu, [b0, b1] = demo.ranges.train_mu_excluded;
  const range = mu < lo || mu > hi ? 'outside' : mu >= b0 && mu <= b1 ? 'gap' : 'inside';
  app.last = { actual, guess, toldGuess, right, miss, mu, range, confidence: pred.probs[guess] };
  renderResult();
  app.history.unshift({ mu, watch: app.k / demo.sim.fps, guess, actual, right, miss });
  renderHistory();
  setState('done', () => (right
    ? t(`放完了：实际是"${className(actual)}"，模型说对了。`, `Done: it actually ${className(actual)}, and the model said so.`)
    : t(`放完了：实际是"${className(actual)}"，模型说的是"${className(guess)}"。`, `Done: it actually ${className(actual)}; the model said it ${className(guess)}.`)));
}

function renderResult() {
  const { actual, guess, toldGuess, right, miss, mu, range, confidence } = app.last;
  const verdict = (ok) => `<span class="${ok ? 'ok' : 'no'}">${ok ? t('对了', 'right') : t('错了', 'wrong')}</span>`;
  const rangeText = { outside: t('训练范围之外', 'outside the training range'), gap: t('训练时留空的一段', 'in the stretch left out of training'), inside: t('训练范围之内', 'inside the training range') }[range];
  $('result').innerHTML = `<dl>
    <dt>${t('实际', 'Actual')}</dt><dd>${className(actual)}</dd>
    <dt>${t('模型说', 'Model says')}</dt><dd>${className(guess)}${t(`（把握 ${confidence.toFixed(2)}）`, ` (confidence ${confidence.toFixed(2)})`)} ${verdict(right)}</dd>
    <dt>${t('落点差', 'Landing error')}</dt><dd>${miss === null ? t('不比较（有一方是掉下桌）', 'not compared (one of the two falls off)') : `${miss.toFixed(1)} cm`}</dd>
    <dt>${t('桌面摩擦', 'Table friction')}</dt><dd>${mu.toFixed(2)}${t('，', ', ')}${rangeText}</dd>
    <dt>${t('对照模型', 'Comparison model')}</dt><dd>${className(toldGuess)} ${verdict(toldGuess === actual)}</dd>
  </dl>`;
}

function renderHistory() {
  const h = app.history;
  const hits = h.filter((r) => r.right).length;
  if (!h.length) return;
  const rows = h.slice(0, 8).map((r) => `<tr><td>${r.mu.toFixed(2)}</td><td>${r.watch.toFixed(1)} ${t('秒', 's')}</td><td>${className(r.guess)}</td><td>${className(r.actual)}</td><td class="${r.right ? 'ok' : 'no'}">${r.right ? t('对', 'right') : t('错', 'wrong')}</td></tr>`).join('');
  $('history').innerHTML = `<p class="hint" style="margin-top:0">${t(`${h.length} 次里结局说对了 ${hits} 次。`, `Outcome called right ${hits} times out of ${h.length}.`)}</p><table><thead><tr><th>${t('摩擦', 'Friction')}</th><th>${t('看了', 'Watched')}</th><th>${t('模型说', 'Model says')}</th><th>${t('实际', 'Actual')}</th><th></th></tr></thead><tbody>${rows}</tbody></table>`;
}

function advance(dt) {
  const sim = app.sim;
  app.clock += dt * Number($('slow').value);
  const frameTime = 1 / demo.sim.fps;
  while (app.clock >= frameTime && (app.state === 'running' || app.state === 'finishing')) {
    app.clock -= frameTime;
    const f = sim.step();
    if (sim.missed) {
      setState('done', () => t('推杆没有碰到杯子。换个方向或偏移再试。', 'The pusher missed the cup. Try another direction or offset.'));
      return;
    }
    if (f === null || sim.done) {
      if (f) showFrame(f);
      finish();
      return;
    }
    showFrame(f);
    if (app.state === 'finishing') placeGhost(sim.frames.length - 1 - sim.contact);
    if (sim.contact !== null && sim.frames.length % 2 === 0) addTrailPoint(f);
    if (app.state === 'running' && sim.sinceContact === app.k) {
      predictNow();
      return;
    }
  }
}

function onGo() {
  if (app.state === 'idle') start();
  else if (app.state === 'paused') setState('finishing', () => t('继续播放，看实际发生了什么…', 'Playing on to see what actually happens…'));
  else if (app.state === 'done') reset();
}

// ------------------------------------------------------------------ boot

function resize() {
  const w = stage.clientWidth, h = stage.clientHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}

let last = performance.now();
function loop(now) {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  if (app.state === 'running' || app.state === 'finishing') advance(dt);
  controls.update();
  renderer.render(scene, camera);
  requestAnimationFrame(loop);
}

/** Another language chosen on the overview page: write again everything this file wrote. */
function relang() {
  if (app.status) $('status').textContent = app.status();
  if (app.state !== 'loading') $('go').textContent = goLabel(app.state);
  renderWarn();
  if (app.prediction) renderPrediction();
  if (app.last) renderResult();
  renderHistory();
}

async function boot() {
  applyLang();
  onLangChange(relang);
  demo = await (await fetch('./assets/demo.json')).json();
  buildScene();
  resize();
  requestAnimationFrame(loop);
  const bar = progressBar();
  const [wasm, ...buffers] = await download(['./vendor/mujoco/mujoco.wasm', ...Object.values(demo.models).map((m) => `./${m.file}`)], bar.set);
  mujoco = await loadMujoco({ wasmBinary: wasm });
  bar.done();
  nets = Object.fromEntries(Object.entries(demo.models).map(([name, info], i) => [name, new StrikeNet(info, buffers[i], demo.model)]));
  pickSurface();
  $('surface').addEventListener('change', () => { pickSurface(); onSetupChange(); });
  inputs.forEach((id) => $(id).addEventListener('input', onSetupChange));
  $('go').addEventListener('click', onGo);
  $('random').addEventListener('click', randomStrike);
  $('reset').addEventListener('click', reset);
  window.addEventListener('resize', resize);
  new ResizeObserver(resize).observe(stage);
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { scene.background = new THREE.Color(css('--scene-bg')); });
  reset();
  window.cupDemo = { app, demo };  // for checks from the console
}

boot().catch((err) => {
  console.error(err);
  app.status = () => t(`加载失败：${err.message}`, `Failed to load: ${err.message}`);
  $('status').textContent = app.status();
});
