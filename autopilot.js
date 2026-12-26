// Autodrive. A planner that picks its own line round the loop, and a robot driver. The robot has no privileges: it moves the same steering wheel, throttle and brake as you do, at limited speeds,
// and the car's grip, gearbox and electronics decide what happens.
import { clamp, RPM, DEG } from './physics.js';
import * as W from './world.js';
const G = 9.80665, DS = 4;

// The winter road's loop. The robot uses the whole width of the tarmac, and is told to keep its speed down over crests and rough ground
export class Loop {
  constructor(top = 40) { this.half = 4.7; const n = this.n = W.N, st = W.STEP, V = i => 40 - i * st, P = (i, t) => { const [x, z] = W.pos(V(i), t); return [-z, -x]; }; this.length = W.LEN; this.obstacles = []; this.mid = Array.from({ length: n }, (_, i) => P(i, 0)); this.nrm = Array.from({ length: n }, (_, i) => { const a = this.mid[i], b = P(i, -1); return [b[0] - a[0], b[1] - a[1]]; });
    this.vmax = Array.from({ length: n }, (_, i) => { const h = k => W.ry(V((i + k + n) % n)), c = -(h(4) - 2 * h(0) + h(-4)) / (16 * st * st); return Math.min(top, c > 0 ? Math.sqrt(0.35 * G / c) : top); }); }
}

// The line with the least bending that stays on the circuit and clear of every obstacle, then the fastest speed along it
export function plan(circuit, car, skill = 1) {
  const n = circuit.n, P = car.P, hw = P.geom.width / 2 + (P.pilot?.margin ?? 0.35), room = circuit.half - hw, solve = (lo, hi, e) => {
    for (const st of [16, 8, 4, 2, 1]) for (let it = 0; it < (st > 1 ? 160 : 260); it++) for (let i = it % st; i < n; i += st) { // coarse to fine
      const q = k => { const j = (i + k * st + 8 * n) % n, m = circuit.mid[j], u = circuit.nrm[j]; return [m[0] + u[0] * e[j], m[1] + u[1] * e[j]]; }, u = circuit.nrm[i], m = circuit.mid[i], a = q(-2), b = q(-1), c = q(1), d = q(2);
      // sideways position that minimises the three second differences containing this point
      const want = k => (4 * (b[k] + c[k]) - a[k] - d[k]) / 6, x = (want(0) - m[0]) * u[0] + (want(1) - m[1]) * u[1]; let v = clamp(e[i] + 1.5 * (x - e[i]), lo[i], hi[i]);
      e[i] = v; if (st > 1) for (let k = 1; k < st; k++) { const j = (i + k) % n, z = e[(i + st) % n]; e[j] = clamp(v + (z - v) * k / st, lo[j], hi[j]); }
    } return e; };
  let lo = new Float64Array(n).fill(-room), hi = new Float64Array(n).fill(room), e = solve(lo, hi, new Float64Array(n)); const reach = Math.ceil((P.geom.length / 2 + 1.5) / DS) + 1;
  for (const o of circuit.obstacles) { const a = o.e - o.r - hw, b = o.e + o.r + hw, left = b < room - 0.2, right = a > -room + 0.2, goLeft = left && (!right || Math.abs(b - e[o.i]) < Math.abs(a - e[o.i])); o.side = goLeft ? 1 : -1; for (let k = -reach; k <= reach; k++) { const j = (o.i + k + n) % n; if (goLeft) lo[j] = Math.max(lo[j], b); else hi[j] = Math.min(hi[j], a); } }
  e = solve(lo, hi, e.map((v, i) => clamp(v, lo[i], hi[i])));
  const xy = circuit.mid.map((m, i) => [m[0] + circuit.nrm[i][0] * e[i], m[1] + circuit.nrm[i][1] * e[i]]), w = i => xy[(i + n) % n], ds = xy.map((p, i) => Math.hypot(w(i + 1)[0] - p[0], w(i + 1)[1] - p[1]));
  const head = xy.map((p, i) => Math.atan2(w(i + 1)[1] - w(i - 1)[1], w(i + 1)[0] - w(i - 1)[0])); let k = head.map((h, i) => { const d = head[(i + 1) % n] - head[(i + n - 1) % n]; return Math.atan2(Math.sin(d), Math.cos(d)) / (ds[i] + ds[(i + n - 1) % n]); }); for (let r = 0; r < 2; r++) k = k.map((v, i) => (k[(i + n - 1) % n] + 2 * v + k[(i + 1) % n]) / 4);
  // what the car can do, from its own data
  const D = P.driver || {}, A = P.aero, m = car.mass, q = P.pilot || { grip: 0.8, brake: 0.75, use: 0.85 }, rho = P.env.rho, E = P.engine, lift = -(A.clFront + A.clRear + 0.5 * ((A.flapLiftFront || 0) + (A.flapLiftRear || 0))) * A.area * rho / 2 / m;
  const grip = v => q.grip * skill * (P.tyre.muY * G + P.tyre.muY * lift * v * v), drag = v => 0.013 * G + (A.cd + (A.flapDrag || 0) * 0.3) * A.area * rho / 2 / m * v * v; let pw = 0; E.rpmPoints.forEach((r, i) => { pw = Math.max(pw, r * RPM * car.tq[i]); }); pw *= q.use;
  const v = k.map((c, ci) => { const top = circuit.vmax ? circuit.vmax[ci] : 100; let x = top; for (let i = 0; i < 12; i++) x = Math.min(top, Math.sqrt(grip(x) / Math.max(Math.abs(c), 1e-5))); return x; }), left = (x, c) => Math.sqrt(Math.max(0, 1 - Math.min(1, x * x * Math.abs(c) / grip(x)) ** 2));
  for (let r = 0; r < 2; r++) for (let i = 0; i < n; i++) { const j = (i + 1) % n, x = v[i], a = Math.min(pw / m / Math.max(x, 5), grip(x) * 0.55 * left(x, k[i])) - drag(x); v[j] = Math.min(v[j], Math.sqrt(Math.max(1, x * x + 2 * a * ds[i]))); }
  for (let r = 0; r < 2; r++) for (let i = n - 1; i >= 0; i--) { const j = (i + 1) % n, x = v[j], a = q.brake * skill * grip(x) / q.grip * left(x, k[j]) + drag(x); v[i] = Math.min(v[i], Math.sqrt(x * x + 2 * a * ds[i])); }
  let T = 0; for (let i = 0; i < n; i++) T += ds[i] / v[i]; return { xy, k, head, v, ds, n, e, time: T };
}

export class Pilot {
  constructor(circuit, car, skill = 1) { this.circuit = circuit; this.car = car; this.path = plan(circuit, car, skill); this.i = 0; this.lap = 0; this.t = 0; this.last = null; this.best = null; this.thr = 0; this.brk = 0; this.hand = 0; this.off = 0; this.stuck = 0; this.moved = 0; this.worst = 0; this.recovered = 0; }
  start(i = 2) { const p = this.path; this.i = i; this.t = 0; return { x: p.xy[i][0], y: p.xy[i][1], yaw: p.head[i] }; }
  // returns { steer, throttle, brake } for this instant
  update(dt) {
    const car = this.car, p = this.path, n = p.n, P = car.P, q = car.q, yaw = Math.atan2(2 * (q[0] * q[3] + q[1] * q[2]), 1 - 2 * (q[2] * q[2] + q[3] * q[3])), V = Math.max(Math.hypot(car.vel[0], car.vel[1]), 0.1), wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
    const cx = car.pos[0], cy = car.pos[1]; for (let k = 0; k < 40; k++) { const a = p.xy[this.i], b = p.xy[(this.i + 1) % n], s = (cx - a[0]) * (b[0] - a[0]) + (cy - a[1]) * (b[1] - a[1]); if (s > p.ds[this.i] ** 2) { this.i = (this.i + 1) % n; if (this.i === 0) { this.lap++; if (this.lap > 1 || this.t > 20) { this.last = this.t; this.best = Math.min(this.best ?? 1e9, this.t); } this.t = 0; } } else break; }
    this.t += dt; const a = p.xy[this.i], b = p.xy[(this.i + 1) % n], L = p.ds[this.i], f = clamp(((cx - a[0]) * (b[0] - a[0]) + (cy - a[1]) * (b[1] - a[1])) / L / L, 0, 1), side = ((b[0] - a[0]) * (cy - a[1]) - (b[1] - a[1]) * (cx - a[0])) / L; // + = car is left of its line
    const at = (T, s) => { const x = this.i + f + s / DS, j = Math.floor(x), t = x - j; return T[((j % n) + n) % n] * (1 - t) + T[(((j + 1) % n) + n) % n] * t; };
    const course = Math.atan2(car.vel[1], car.vel[0]), beta = V > 3 ? wrap(course - yaw) : 0, Z = P.pilot || { understeer: 0.003 }, Lw = P.geom.wheelbase;
    this.off = side; this.worst = Math.max(this.worst, Math.abs(side)); const r = car.yawRate;
    // steering: aim at a point on the line about half a second ahead, starting from where the car will be a moment from now, and
    // work out how hard it must turn to meet it. Then the steering angle that turn needs, from its model of the car.
    const td = 0.12, look = Math.max(7, V * (Z.preview || 0.6)), co = V > 3 ? course + r * td : yaw, px = cx + Math.cos(co) * V * td, py = cy + Math.sin(co) * V * td, s1 = this.i + f + (V * td + look) / DS, j1 = Math.floor(s1), ft = s1 - j1, A1 = p.xy[j1 % n], B1 = p.xy[(j1 + 1) % n];
    const dx = A1[0] + (B1[0] - A1[0]) * ft - px, dy = A1[1] + (B1[1] - A1[1]) * ft - py, lat = -Math.sin(co) * dx + Math.cos(co) * dy, need = 2 * lat / (dx * dx + dy * dy);
    const cap = 0.87 * P.tyre.muY * G / Math.max(V * V, 16), nd = V > 8 ? clamp(need, -cap, cap) : need, ay = nd * V * V; // near the limit the front tyres need ever more angle
    let del = nd * (Lw + Z.understeer * V * V * (1 + (Z.bend ?? 1) * (ay / (0.61 * P.tyre.muY * G)) ** 4)) + (Z.yaw ?? 0.05) * clamp(V * nd - r, -1, 1) * Math.min(1, V / 12);
    if (Math.abs(beta) > 0.09) del += 0.75 * (beta - Math.sign(beta) * 0.09); // steer into a slide
    const hand = clamp(car.handOf(clamp(del, -car.sMax, car.sMax)) / car.handMax, -1, 1), rate = 2.4 * dt * 2 * Math.PI / car.handMax * 1.6; this.hand += clamp(hand - this.hand, -rate, rate);
    // pedals: follow the planned speed, looking a little ahead
    const v1 = at(p.v, V * 0.10), v2 = at(p.v, V * 0.10 + 6), plan = (v2 * v2 - v1 * v1) / 12, e = v1 - V, want = plan + 1.6 * e, drag = 0.013 * G + P.aero.cd * P.aero.area * P.env.rho / 2 / car.mass * V * V; let pw = (car.maxPower ||= Math.max(...P.engine.rpmPoints.map((x, i) => x * RPM * car.tq[i]))) * 0.85 / car.mass / Math.max(V, 6);
    const wide = Math.abs(side) > 1.2 ? 0.5 : 1, slide = clamp(1 - (Math.abs(beta) - 0.10) * 6, 0, 1); let thr = clamp((want + drag) / pw, 0, 1) * wide * slide, brk = want < -drag - 0.5 ? clamp((-want - drag) / (Z.fullBrake || 10), 0, 1) : 0; if (e > 1.5 && plan > -1) thr = Math.max(thr, wide * slide); if (brk > 0.01) thr = 0;
    this.thr += clamp(thr - this.thr, -8 * dt, 5 * dt); this.brk += clamp(brk - this.brk, -8 * dt, 7 * dt);
    if (V < 1.0) this.stuck += dt; else this.stuck = 0; return { steer: this.hand, throttle: this.thr, brake: this.brk };
  }
}
