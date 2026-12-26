// Physics core. No graphics, no page: runs in a browser or headless in Node.
// Axes: x forward, y left, z up. SI units. Every number about the car comes from its data file (m2cs-data.json).
//
// Bodies: sprung body (6 degrees of freedom) + 4 suspension links (1 each) + 4 wheel spins + 2 side gears of the differential
//         joined to the wheels by springy half shafts + gearbox input shaft + engine + turbochargers + steering.
// Suspension links are solved together with the body, so jacking, camber change, anti-dive and anti-squat come from the geometry.

import { Electronics } from './electronics.js';

const DEG = Math.PI / 180, RPM = Math.PI / 30;
const FLAT = { w: 0, n: [0, 0, 1], mu: 1 };
const clamp = (x, a, b) => x < a ? a : x > b ? b : x;
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = a => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const rotate = (v, k, ang) => { // Rodrigues
  const c = Math.cos(ang), s = Math.sin(ang), kv = cross(k, v), kd = dot(k, v) * (1 - c);
  return [v[0] * c + kv[0] * s + k[0] * kd, v[1] * c + kv[1] * s + k[1] * kd, v[2] * c + kv[2] * s + k[2] * kd];
};
const mv = (R, v) => [R[0] * v[0] + R[1] * v[1] + R[2] * v[2], R[3] * v[0] + R[4] * v[1] + R[5] * v[2], R[6] * v[0] + R[7] * v[1] + R[8] * v[2]];
const mtv = (R, v) => [R[0] * v[0] + R[3] * v[1] + R[6] * v[2], R[1] * v[0] + R[4] * v[1] + R[7] * v[2], R[2] * v[0] + R[5] * v[1] + R[8] * v[2]];
function quatToMat(q) {
  const [w, x, y, z] = q;
  return [1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y),
    2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x),
    2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y)];
}

const lerpTab = (x, y, u) => { let i = 0; while (i < x.length - 2 && u > x[i + 1]) i++; return y[i] + (y[i + 1] - y[i]) * clamp((u - x[i]) / (x[i + 1] - x[i]), 0, 1); };
const rotX = (v, t) => { const c = Math.cos(t), s = Math.sin(t); return [v[0], c * v[1] - s * v[2], s * v[1] + c * v[2]]; };

// Suspension seen from the front. Double wishbones, or a spring strut that slides through its top mount. Solves the linkage through its travel and returns, against wheel travel z,
// polynomials for the sideways movement of the wheel centre and its change of camber (+ = top outward).
function linkage(A, hub) {
  const strut = A.layout === 'strut', top = A.strutTop, [ui, uo, li, lo] = [A.upperInner || top, A.upperOuter || top, A.lowerInner, A.lowerOuter], d = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const Ll = d(li, lo), Lu = d(ui, uo), Lk = d(lo, uo), p0 = Math.atan2(lo[1] - li[1], lo[0] - li[0]), k0 = Math.atan2(uo[0] - lo[0], uo[1] - lo[1]), S = 0.1, rows = [];
  for (let i = -40; i <= 40; i++) {
    const p = p0 + i * 0.012, l = [li[0] + Ll * Math.cos(p), li[1] + Ll * Math.sin(p)], D = d(ui, l), a = (D * D + Lu * Lu - Lk * Lk) / (2 * D), h2 = strut ? 0 : Lu * Lu - a * a; if (h2 < 0) continue;
    const e = [(l[0] - ui[0]) / D, (l[1] - ui[1]) / D], h = Math.sqrt(h2), c = strut ? top : [1, -1].map(q => [ui[0] + a * e[0] - q * h * e[1], ui[1] + a * e[1] + q * h * e[0]]).sort((x, y) => y[1] - x[1])[0];
    const lean = Math.atan2(c[0] - l[0], c[1] - l[1]) - k0, r = [hub[0] - lo[0], hub[1] - lo[1]], cs = Math.cos(lean), sn = Math.sin(lean);
    const w = [l[0] + r[0] * cs + r[1] * sn, l[1] - r[0] * sn + r[1] * cs], z = w[1] - hub[1]; if (Math.abs(z) < 0.13) rows.push([z / S, w[0] - hub[0], lean]);
  }
  const fit = k => { const N = 5, M = Array.from({ length: N }, () => new Array(N + 1).fill(0)); // powers 1-5: both are zero at design height
    for (const q of rows) for (let a = 0; a < N; a++) { for (let b = 0; b < N; b++) M[a][b] += q[0] ** (a + b + 2); M[a][N] += q[k] * q[0] ** (a + 1); }
    for (let a = 0; a < N; a++) { let p = a; for (let b = a; b < N; b++) if (Math.abs(M[b][a]) > Math.abs(M[p][a])) p = b; [M[a], M[p]] = [M[p], M[a]]; for (let b = 0; b < N; b++) if (b !== a) { const f = M[b][a] / M[a][a]; for (let c = a; c <= N; c++) M[b][c] -= f * M[a][c]; } }
    return M.map((m, a) => m[N] / m[a] / S ** (a + 1)); };
  const y = fit(1), g = fit(2), ev = (c, z, n) => c.reduce((s, v, a) => { const p = a + 1; return s + v * (n === 0 ? z ** p : n === 1 ? p * z ** (p - 1) : p > 1 ? p * (p - 1) * z ** (p - 2) : 0); }, 0);
  return z => { z = clamp(z, -0.13, 0.13); return { y: ev(y, z, 0), dy: ev(y, z, 1), ddy: ev(y, z, 2), g: ev(g, z, 0), dg: ev(g, z, 1) }; };
}

export function readParams(data) {
  const P = {};
  for (const g in data.parameters) { P[g] = {}; for (const k in data.parameters[g]) P[g][k] = data.parameters[g][k].value; }
  return P;
}

export const DT = 1 / 1000; // fixed physics step, s

export class Car {
  // opts.payload: extra loads [{mass, pos}] used by tests to match a magazine's test weight
  constructor(data, opts = {}) {
    const P = this.P = readParams(data);
    this.T = [0, 1, 2, 3].map(i => i > 1 && P.tyreRear ? { ...P.tyre, ...P.tyreRear } : P.tyre); // tyre data of each wheel
    this.opts = opts;
    this.wallHalf = opts.wallHalf ?? 1500;
    this.road = opts.road || null; // shape of the ground: { lane(x, y, margin), height(x, y) }; without it the world is flat
    this._setupMass();
    this._setupEngine();
    this.controls = { throttle: 0, brake: 0, clutch: 0, handbrake: 0, steer: 0, hands: true, starter: false, gear: 0 };
    this.obstacles = opts.obstacles || null; // solid round obstacles [{x, y, r}]
    this.ecu = new Electronics(this);
    this.reset();
  }

  // ---------- one-off set-up ----------
  _setupMass() {
    const P = this.P, M = P.mass, G = P.geom, L = G.wheelbase;
    this.fuel = M.fuelTank * (this.opts.fuel ?? M.fuelFill); const fuelOut = (M.fuelTank - this.fuel) * M.fuelDensity;
    // inertia here is about each mass point's own set; coordinates: origin on the ground under the front axle
    const parts = [];
    const s = M.kerb / M.inertiaRefMass;
    parts.push({ m: M.kerb, p: [-M.rearFractionKerb * L, 0, M.cgHeight], I: [M.inertiaRoll * s, M.inertiaPitch * s, M.inertiaYaw * s] });
    parts.push({ m: -fuelOut, p: M.fuelPos, I: [0, 0, 0] });
    parts.push({ m: M.driver, p: M.driverPos, I: [4, 4, 1.5] });
    this.designParts = parts.slice();
    const total = ps => {
      let m = 0, c = [0, 0, 0];
      for (const q of ps) { m += q.m; c = add(c, mul(q.p, q.m)); }
      c = mul(c, 1 / m);
      const I = [0, 0, 0, 0, 0, 0]; // xx yy zz xy xz yz
      for (const q of ps) {
        const d = sub(q.p, c);
        I[0] += q.I[0] + q.m * (d[1] * d[1] + d[2] * d[2]); I[1] += q.I[1] + q.m * (d[0] * d[0] + d[2] * d[2]);
        I[2] += q.I[2] + q.m * (d[0] * d[0] + d[1] * d[1]);
        I[3] -= q.m * d[0] * d[1]; I[4] -= q.m * d[0] * d[2]; I[5] -= q.m * d[1] * d[2];
      }
      return { m, c, I };
    };
    const design = total(parts);
    const g = P.env.g;
    // Static wheel loads at the design load (driver, half tank): sets torsion bar preload
    const loads = t => {
      const r = -t.c[0] / L, W = t.m * g, y = t.c[1];
      const F = [];
      for (const [frac, tr] of [[1 - r, G.trackFront], [r, G.trackRear]]) { F.push(W * frac * (0.5 + y / tr)); F.push(W * frac * (0.5 - y / tr)); }
      return F;
    };
    this.designLoads = loads(design);
    for (const e of this.opts.payload || []) parts.push({ m: e.mass, p: e.pos, I: [3, 3, 2] });
    const tot = total(parts);
    this.mass = tot.m; this.cgTotal = tot.c; this.staticLoads = loads(tot); this.inertiaTotal = tot.I;
    // Tyre vertical stiffness and static radii
    const T = this.T;
    this.cold = [0, 1, 2, 3].map(i => i < 2 ? P.tyre.pressureFront : P.tyre.pressureRear); this.press = this.cold.map((p, i) => this._pressure(p, T[i].tempBest - 15)); // set cold, runs higher when warm
    this.kz = this.press.map((p, i) => T[i].kzBase + T[i].kzSlope * p);
    const avg = i => (this.designLoads[i & 2] + this.designLoads[(i & 2) + 1]) / 2; this.kz0 = this.kz.slice();
    this.Fdes = [0, 1, 2, 3].map(avg);
    this.radStat = [0, 1, 2, 3].map(i => T[i].r0 - this.Fdes[i] / this.kz[i]);
    // Rolling radius = r0 - c * deflection, tied to the measured revs per mile at the rear
    this.reC = T.map((t, i) => (t.r0 - t.rollingRadius) / (t.r0 - this.radStat[P.tyreRear ? i : 2]));
    // Hub design positions, ground-referenced frame
    const cR = P.rear.camber * DEG, cF = P.front.camber * DEG;
    this.hub0 = [
      [0, G.trackFront / 2 + this.radStat[0] * Math.sin(cF), this.radStat[0]],
      [0, -G.trackFront / 2 - this.radStat[1] * Math.sin(cF), this.radStat[1]],
      [-L, G.trackRear / 2 + this.radStat[2] * Math.sin(cR), this.radStat[2]],
      [-L, -G.trackRear / 2 - this.radStat[3] * Math.sin(cR), this.radStat[3]]];
    // Sprung body: remove the unsprung masses from the total
    this.mu = [M.unsprungFront, M.unsprungFront, M.unsprungRear, M.unsprungRear];
    this.Id = M.wheelDiametral;
    const spr = [{ m: tot.m, p: tot.c, I: tot.I }];
    let ms = tot.m, c = mul(tot.c, tot.m);
    for (let i = 0; i < 4; i++) { ms -= this.mu[i]; c = sub(c, mul(this.hub0[i], this.mu[i])); }
    c = mul(c, 1 / ms);
    const I = tot.I.slice(); // about total CG -> remove wheels -> shift to sprung CG
    const shift = (I, m, d, sg) => {
      I[0] += sg * m * (d[1] * d[1] + d[2] * d[2]); I[1] += sg * m * (d[0] * d[0] + d[2] * d[2]); I[2] += sg * m * (d[0] * d[0] + d[1] * d[1]);
      I[3] -= sg * m * d[0] * d[1]; I[4] -= sg * m * d[0] * d[2]; I[5] -= sg * m * d[1] * d[2];
    };
    for (let i = 0; i < 4; i++) { shift(I, this.mu[i], sub(this.hub0[i], tot.c), -1); I[0] -= this.Id; I[1] -= this.Id; I[2] -= this.Id; }
    shift(I, ms, sub(c, tot.c), -1);
    this.ms = ms; this.cg = c; this.Ib = [I[0], I[3], I[4], I[3], I[1], I[5], I[4], I[5], I[2]];
    this.wbF = linkage(P.front, this.hub0[0].slice(1));
    this.wbR = linkage(P.rear, this.hub0[2].slice(1));
    // side view: each wheel swings about a point, which gives anti-dive, anti-lift and anti-squat. wy: knuckle turn, jx: fore-aft movement, per metre of travel
    this.anti = [P.front, P.rear].map((A, k) => { const X = (k ? -1 : 1) * A.sideArm, dz = this.hub0[k * 2][2] - A.sideHeight; return { wy: -1 / X, jx: -dz / X }; });
    // Front steering axis (left side; right is mirrored)
    const F = P.front, kx = -Math.tan(F.caster * DEG), ky = -Math.tan(F.kpi * DEG);
    this.kp = [norm([kx, ky, 1]), norm([kx, -ky, 1])];
    this.kpPoint = [0, 1].map(i => {
      const sd = i ? -1 : 1, gy = this.hub0[i][1] - sd * this.radStat[i] * Math.sin(cF) - sd * F.scrub;
      const gx = this.radStat[i] * Math.tan(F.caster * DEG); // axis passes through the hub in side view
      const t = this.radStat[i] / this.kp[i][2];
      return add([gx, gy, 0], mul(this.kp[i], t));
    });
    // steering linkage: wheel angle = s + k s^2 (inner turns more)
    const S = P.steer, sm = (S.lockInner + S.lockOuter) / 2 * DEG;
    this.sMax = sm; this.sK = ((S.lockInner - S.lockOuter) / 2 * DEG) / (sm * sm);
    // the rack gets quicker away from the middle: hand = ratio x (s - b s^3)
    this.steerRatio = S.ratio; this.sB = (1 - S.turns * Math.PI / (S.ratio * sm)) / (sm * sm); this.handMax = S.turns * Math.PI;
    this.preF = this.Fdes.map((F, i) => F - this.mu[i] * g); // springs carry the design load
    // body contact points (ground after a rollover, and walls), ground-referenced
    this.hull = []; for (const [x, y, z] of P.body.hull) for (const sd of y ? [1, -1] : [1]) this.hull.push([x, sd * y, z]);
  }
  _pressure(cold, T) { const a = 101325; return (cold + a) * (T + 273.15) / 293.15 - a; } // the air in a tyre is a gas in a fixed volume
  handOf(s) { return this.steerRatio * (s - this.sB * s * s * s); } // steering wheel angle for a road wheel angle

  _setupEngine() {
    const E = this.P.engine, env = this.P.env;
    this.Vd = E.displacement;
    this.Amax = Math.PI / 4 * E.venturiDia * E.venturiDia * E.throttleCd * (E.venturiCount || 1);
    this.tq = E.torqueNet.map(t => t * (E.installed || 1)); this.engAxis = E.axis || [1, 0, 0];
    this.sqrtRT = Math.sqrt(287.05 * env.T0);
    // steady full-throttle manifold pressure for each speed point
    { const s = E.rpmPoints.map(n => this._turboSteady(Math.max(n, 50) * RPM)); this.pmWot = s.map(q => q.pm); this.p3Wot = s.map(q => q.p3); }
    this.fmepT = w => { const n = Math.abs(w) / RPM / 1000; return (E.fmep[0] + E.fmep[1] * n + E.fmep[2] * n * n) * this.Vd / (4 * Math.PI) + E.fanTorque4000 * (n / 4) * (n / 4); };
    // idle stop: throttle opening that balances friction at idle speed
    const wi = E.idleRpm * RPM, drag = this.P.drive.pumpDrag; let a = 0, b = this.Amax;
    for (let i = 0; i < 60; i++) { const m = (a + b) / 2; this._torqueAt(this._pmSteady(m, wi), wi) > drag ? b = m : a = m; }
    this.Aidle = b;
  }
  _flowThrottle(A, pm, p0 = this.P.env.p0) { // p0: pressure in front of the throttle
    const r = clamp(pm / p0, 0, 1), k = 1.4;
    const psi = r < 0.5283 ? 0.6847 : Math.sqrt(2 * k / (k - 1) * Math.max(0, Math.pow(r, 2 / k) - Math.pow(r, (k + 1) / k)));
    return A * p0 / this.sqrtRT * psi;
  }
  _flowEngine(pm, w) { return this.P.engine.volEff * this.Vd / (4 * Math.PI) * Math.max(w, 0) * pm / (this.sqrtRT * this.sqrtRT); }
  // Turbochargers as a power balance on their shaft. Pressure ratio of the compressor from shaft speed, power of the turbine from
  // the exhaust flow and the pressure in front of it (which the pistons must push against), wastegate holding the boost limit.
  _turbine(m) { const E = this.P.engine, pr = 1 + 0.6 * (m / E.turbineFlow) ** 2; return { pr, power: m * 1150 * E.exhaustTemp * E.turboEff[1] * (1 - Math.pow(pr, -0.25)) }; }
  _compressor(m, pr) { return m * 1005 * this.P.env.T0 * (Math.pow(Math.max(pr, 1), 0.2857) - 1) / this.P.engine.turboEff[0]; }
  _turboSteady(w) {
    const p0 = this.P.env.p0, top = 1 + this._interp(this.P.engine.boost, w / RPM), at = pr => { const pm = this._pmSteady(this.Amax, w, p0 * pr), m = this._flowEngine(pm, w); return { pm, pr, m, gain: this._turbine(m * 1.08).power - this._compressor(m, pr) }; };
    let q = at(1); for (let pr = 1; pr <= top + 1e-9; pr += (top - 1) / 60) { const n = at(pr); if (n.gain < 0) break; q = n; }
    let x = 0; if (q.pr > top - 0.02) { let a = 0, b = 0.95; for (let i = 0; i < 30; i++) { x = (a + b) / 2; this._turbine(q.m * 1.08 * (1 - x)).power > this._compressor(q.m, q.pr) ? a = x : b = x; } }
    return { pm: q.pm, pr: q.pr, p3: p0 * this._turbine(q.m * 1.08 * (1 - x)).pr };
  }
  _pmSteady(A, w, up = this.P.env.p0) {
    let a = 0, b = up;
    for (let i = 0; i < 50; i++) { const m = (a + b) / 2; this._flowThrottle(A, m, up) > this._flowEngine(m, w) ? a = m : b = m; }
    return (a + b) / 2;
  }
  _interp(tab, n) {
    const x = this.P.engine.rpmPoints, N = x.length;
    if (n >= x[N - 1]) return tab[N - 1] + (tab[N - 1] - tab[N - 2]) * (n - x[N - 1]) / (x[N - 1] - x[N - 2]);
    let i = 0; while (n > x[i + 1]) i++;
    // monotone-ish cubic (Catmull-Rom) through the points
    const p0 = tab[Math.max(i - 1, 0)], p1 = tab[i], p2 = tab[i + 1], p3 = tab[Math.min(i + 2, N - 1)], t = (n - x[i]) / (x[i + 1] - x[i]);
    return 0.5 * (2 * p1 + (p2 - p0) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t + (3 * p1 - p0 - 3 * p2 + p3) * t * t * t);
  }
  _pump(pm, p3 = this.P.env.p0) { return (p3 - pm) * this.Vd / (4 * Math.PI); }
  // gross (gas) torque at a given manifold pressure, before friction and pumping
  _gross(pm, w) {
    const n = Math.max(w / RPM, 0), p0 = this.P.env.p0, pr = this.P.engine.residual * p0, pw = this._interp(this.pmWot, n);
    const full = Math.max(0, this._interp(this.tq, n) + this.fmepT(w) + (this.p3Wot ? this._pump(pw, this._interp(this.p3Wot, n)) : this._pump(pw)));
    return full * Math.max(0, (pm - pr) / (pw - pr));
  }
  _torqueAt(pm, w) { return this._gross(pm, w) - this.fmepT(w) - this._pump(pm); }

  // ---------- state ----------
  reset(pose = {}) {
    const yaw = pose.yaw || 0, x = pose.x || 0, y = pose.y || 0;
    this.q = [Math.cos(yaw / 2), 0, 0, Math.sin(yaw / 2)];
    const R = quatToMat(this.q);
    this.pos = add([x, y, 0], mv(R, this.cg)); // sprung CG, world
    const v = pose.speed || 0;
    this.vel = mv(R, [v, 0, 0]); this.om = [0, 0, 0];
    this.sq = [0, 0, 0, 0]; this.sqd = [0, 0, 0, 0];
    if (this.road) { const h = this.road.height(x, y), f = this.road.height(x + 1.3 * Math.cos(yaw), y + 1.3 * Math.sin(yaw)), b = this.road.height(x - 1.3 * Math.cos(yaw), y - 1.3 * Math.sin(yaw)); if (h || f || b) this._setDown(x, y, yaw); }
    this.ws = this.T.map(t => v / t.rollingRadius);
    this.u = [0, 0, 0, 0]; this.v = [0, 0, 0, 0]; this.tw = [0, 0];
    this.latDef = [0, 0, 0, 0]; this.deflWas = [0, 0, 0, 0];
    this.st = 0; this.sd = 0; // road-wheel mean steer angle and rate
    this.we = pose.running === false ? 0 : this.P.engine.idleRpm * RPM; this.wi = this.we;
    this.pm = this._pmSteady(this.Aidle, this.we || 1); if (!this.we) this.pm = this.P.env.p0;
    this.running = pose.running !== false; this.prime = this.running ? 1 : 0; this.ignition = true;
    this.gear = 0; this.sg = [this.ws[2], this.ws[3]]; this.st2 = [0, 0]; this.Tin = 0; // side gears, half-shaft twist, gearbox input torque
    this.fuelRate = 0; this.fuelUsed = 0; this.Toil = pose.oil ?? 95; this.Tcool = pose.oil ?? 90;
    this.pBrake = 0; this.Tdisc = [0, 1, 2, 3].map(() => pose.discs ? pose.discs + 273.15 : 294.15);
    this.cs = [0, 0, 0, 0]; this.twist = 0; this.turbo = 3000; this.gate = 0; this.p3 = this.P.env.p0; this.plate = 0;
    // tyres: at working temperature unless told otherwise (deg C)
    const warm = i => this.T[i].tempBest; this.Tsurf = [0, 1, 2, 3].map(i => pose.tyres ?? warm(i)); this.Tcore = [0, 1, 2, 3].map(i => pose.tyres ?? warm(i) - 15);
    this.time = 0; this.dist = 0; this.wallHit = 0;
    this.tel = { Fz: this.staticLoads.slice(), Fx: [0, 0, 0, 0], Fy: [0, 0, 0, 0], slip: [0, 0, 0, 0], alpha: [0, 0, 0, 0], camber: [0, 0, 0, 0], pitchSense: 0, cosYaw: 1, sinYaw: 0, axle: 0, charge: 0, use: [0, 0, 0, 0], over: [0, 0, 0, 0], acc: [0, 0, 0], brakeT: [0, 0, 0, 0], handT: 0, clutchCap: 0, engT: 0, travel: [0, 0, 0, 0], hubs: [], axles: [], boost: 0, lock: 0, clutchT: 0, clutchSlip: 0, power: 0 };
    this.ecu.reset();
  }

  // put the car rolling in gear at a steady speed (used by tests)
  setSpeed(v, gear) {
    const R = quatToMat(this.q);
    this.vel = mv(R, [v, 0, 0]); this.ws = this.T.map(t => v / t.rollingRadius); this.sg = [this.ws[2], this.ws[3]];
    this.gear = this.controls.gear = gear;
    if (gear) { this.we = this.wi = this.ratio(gear) * v / this.re; }
    this.ecu.sync(gear);
  }

  ratio(g) { const D = this.P.drive; return g === 0 ? 0 : (g > 0 ? D.gears[g - 1] : -D.reverse) * D.final; }
  get speed() { return dot(this.vel, mv(quatToMat(this.q), [1, 0, 0])); }
  get re() { return this.T[2].rollingRadius; } // rolling radius of the driven wheels
  get yawRate() { const R = quatToMat(this.q); return this.om[0] * R[2] + this.om[1] * R[5] + this.om[2] * R[8]; }
  get rpm() { return this.we / RPM; }
  get handAngle() { return this.handOf(this.st); }

  // place the car at rest on sloping ground
  _setDown(x, y, yaw) {
    const c = Math.cos(yaw), s = Math.sin(yaw), L = this.P.geom.wheelbase, t = this.P.geom.trackFront / 2, H = (a, b) => this.road.height(x + c * a - s * b, y + s * a + c * b), h = [[0, t], [0, -t], [-L, t], [-L, -t]].map(p => H(...p));
    const X = norm([c * L, s * L, (h[0] + h[1] - h[2] - h[3]) / 2]), Y0 = norm([-s * 2 * t, c * 2 * t, (h[0] + h[2] - h[1] - h[3]) / 2]), Z = norm(cross(X, Y0)), Y = cross(Z, X), m = [X[0], Y[0], Z[0], X[1], Y[1], Z[1], X[2], Y[2], Z[2]];
    const w = Math.sqrt(Math.max(0, 1 + m[0] + m[4] + m[8])) / 2; this.q = [w, (m[7] - m[5]) / 4 / w, (m[2] - m[6]) / 4 / w, (m[3] - m[1]) / 4 / w];
    const o = mv(m, [this.cg[0], this.cg[1], this.cg[2]]); this.pos = add([x, y, (h[0] + h[1]) / 2], o); this.vel = mv(m, [Math.hypot(...this.vel), 0, 0]);
  }
  // ---------- one fixed step ----------
  step(dt = DT) {
    const P = this.P, g = P.env.g, c = this.controls, tel = this.tel;
    const R = quatToMat(this.q), X = mv(R, [1, 0, 0]), Z = mv(R, [0, 0, 1]);
    const om = this.om;
    this.ecu.update(dt);
    this._steerAngles();
    // hydraulics, drum torque capacity
    const Tb = this._brakes(dt);

    let F = [0, 0, -this.ms * g], M = [0, 0, 0]; // on the sprung body, about its CG
    const links = [], cap = [0, 0, 0, 0], drag = [0, 0, 0, 0], Mspin = [0, 0, 0, 0], rrShare = [0, 0, 0, 0];
    const travel = this.sq.slice();
    let Mkp = 0;

    for (let i = 0; i < 4; i++) {
      const fr = i < 2, sd = i & 1 ? -1 : 1, T = this.T[i], side = this.anti[i >> 1];
      let r, J, Jd, w, a, kinSteer = 0, kpAxis, kpShift = 0;
      if (fr) {
        // the wheel follows the linkage, and the steering axis leans with it
        const z = this.sq[i], k = this.wbF(z), t = -sd * k.g, del = this.del[i], cm = P.front.camber * DEG, rel = sub(this.hub0[i], this.kpPoint[i]);
        kpAxis = rotX(this.kp[i], t); w = [-sd * k.dg, side.wy, 0]; kpShift = [side.jx * z, sd * k.y, z];
        const s = rotX(sub(rotate(rel, this.kp[i], del), rel), t);
        r = sub(add(add(this.hub0[i], s), kpShift), this.cg);
        J = add([side.jx, sd * k.dy, 1], cross([w[0], 0, 0], s)); Jd = [0, sd * k.ddy, 0];
        a = rotX(rotate([0, Math.cos(cm), -sd * Math.sin(cm)], this.kp[i], del), t);
        kinSteer = this.ddel[i] * this.sd;
      } else {
        const z = this.sq[i], k = this.wbR(z), cm = P.rear.camber * DEG + k.g, toe = -sd * P.rear.toeTotal * DEG / 2 + this.cs[i];
        r = sub(add(this.hub0[i], [side.jx * z, sd * k.y, z]), this.cg); J = [side.jx, sd * k.dy, 1]; Jd = [0, sd * k.ddy, 0]; w = [-sd * k.dg, side.wy, 0];
        a = [-Math.sin(toe) * Math.cos(cm), Math.cos(toe) * Math.cos(cm), -sd * Math.sin(cm)];
      }
      const rW = mv(R, r), JW = mv(R, J), wW = mv(R, w), aW = mv(R, a), qd = this.sqd[i];
      const kW = fr ? mv(R, kpAxis) : null;
      const hub = add(this.pos, rW);
      const vHub = add(add(this.vel, cross(om, rW)), mul(JW, qd));
      let omL = add(om, mul(wW, qd)); if (fr) omL = add(omL, mul(kW, kinSteer));

      // contact patch of a round-shouldered tyre. On the test lanes the tyre first filters the bumps into an
      // equivalent flat plane (height and slopes); everywhere else that plane is simply the level road.
      const el = Math.hypot(aW[0], aW[1]) || 1, hx = aW[1] / el, hy = -aW[0] / el; // level heading of the wheel
      const G0 = this._ground(i, hub, hx, hy), N = G0.n;
      const az = dot(aW, N), dn = norm(sub(mul(aW, az), N));
      const sec = add(hub, mul(dn, T.r0 - T.crownRadius));
      const ex = norm(cross(aW, N)), ey = cross(N, ex);
      const ds = (sec[2] - G0.w) * N[2] - (sec[0] - hub[0]) * -N[0] - (sec[1] - hub[1]) * -N[1];
      const defl = T.crownRadius - ds;
      const Cp = [sec[0] - N[0] * ds + ey[0] * this.latDef[i], sec[1] - N[1] * ds + ey[1] * this.latDef[i], sec[2] - N[2] * ds + ey[2] * this.latDef[i]];
      const arm = sub(Cp, hub);
      const vC = add(vHub, cross(omL, arm));
      let Fz = 0, Fx = 0, Fy = 0, Mz = 0, rr = 0;
      const upright = Math.abs(az) < 0.85;
      if (defl > 0 && upright) {
        const rate = G0 === FLAT ? -vC[2] : (defl - this.deflWas[i]) / dt; // on bumps the ground moves under the tyre too
        Fz = Math.max(0, this.kz[i] * defl + T.cz * clamp(rate, -4, 4) + (defl > T.rimGap ? T.rimStiffness * (defl - T.rimGap) : 0));
      }
      this.deflWas[i] = Math.max(defl, 0); if (Fz > 1) { this.press[i] = this._pressure(this.cold[i], this.Tcore[i]); this.kz[i] = T.kzBase + T.kzSlope * this.press[i]; }
      const Vx = dot(vHub, ex), Vsy = dot(vC, ey), Re = T.r0 - this.reC[i] * clamp(defl, 0, T.rimGap);
      const camber = Math.asin(clamp(az, -1, 1)) * -1; // + : top leans to the left (toward +y) is negative; force follows the lean
      if (Fz > 1) {
        const Vsx = Vx - this.ws[i] * Re, aV = Math.abs(Vx);
        // stiffness with load and pressure
        const ph = this.press[i] / T.p0, xl = Fz / (T.loadPeak * T.Fz0 * ph);
        const aCoef = T.corneringCoeff / Math.sin(2 * Math.atan(1 / T.loadPeak));
        const Cy0 = aCoef * ph * T.Fz0 * Math.sin(2 * Math.atan(xl));
        const hot = T.tempBest !== undefined, kT = hot ? clamp(1 - T.tempSoften * (this.Tcore[i] - T.tempBest + 15), 0.6, 1.35) : 1, gT = hot ? Math.max(0.6, 1 - 0.1 * ((this.Tsurf[i] - T.tempBest) / T.tempWidth) ** 2) : 1;
        const Cx = T.longCoeff * Fz * kT;
        const Cy = Cy0 * kT;
        const sl = Math.sqrt(clamp(Fz / T.Fz0, 0.1, 2)), sgx = T.relaxLong * sl, sgy = T.relaxLat * sl;
        const mf = Math.max(0.3, 1 - T.muLoad * (Fz - T.Fz0) / T.Fz0) / (1 + T.muSpeed * Math.hypot(Vsx, Vsy)) * gT * G0.mu;
        const mx = T.muX * mf, my = T.muY * mf;
        // carcass deflection states: relaxation length at speed, a spring when parked
        this.u[i] = (this.u[i] - Vsx * dt) / (1 + aV * dt / sgx);
        this.v[i] = (this.v[i] - Vsy * dt) / (1 + aV * dt / sgy);
        const camF = T.camberFraction * Cy * -az; // camber thrust toward the lean
        let sx = Cx * this.u[i] / sgx / (mx * Fz), sy = (Cy * this.v[i] / sgy) / (my * Fz);
        const smax = 3 + 12 * Math.min(1, aV / 3), s0 = Math.hypot(sx, sy);
        if (s0 > smax) { const f = smax / s0; this.u[i] *= f; this.v[i] *= f; sx *= f; sy *= f; }
        sy += camF / (my * Fz);
        const s = Math.hypot(sx, sy);
        if (s > 1e-9) {
          const B = 1 / T.shapeC, bs = B * s, f = Math.sin(T.shapeC * Math.atan(bs - T.shapeE * (bs - Math.atan(bs))));
          let nx = sx / s, ny = sy / s;
          const mix = smooth(2, 6, s); // when sliding, friction opposes the actual sliding direction
          if (mix > 0) {
            const kx = this.u[i] / sgx, ky = this.v[i] / sgy, l = Math.hypot(kx, ky) || 1;
            nx += mix * (kx / l - nx); ny += mix * (ky / l - ny); const q = Math.hypot(nx, ny) || 1; nx /= q; ny /= q;
          }
          Fx = mx * Fz * f * nx; Fy = my * Fz * f * ny;
          tel.use[i] = f; tel.over[i] = s / 2.44; // 1 = the slip at which this tyre pulls hardest; beyond it, it slides
          // self-aligning torque: trail shrinks to nothing as the patch starts to slide
          const half = Fz / this.press[i] / T.treadWidth / 2;
          const tr = T.trailFraction * half * Math.max(0, 1 - s / 3);
          Mz = -tr * (Fy - camF * Math.min(1, 1 / Math.max(1, s)));
          // turning the wheel on the spot: patch twist acts as a limited spring
          if (fr) {
            const lim = T.scrubFactor * my * Fz * half, kt = lim / T.scrubAngle;
            this.tw[i] = (this.tw[i] - (kinSteer + om[2]) * dt) / (1 + aV * dt / (half * 2));
            this.tw[i] = clamp(this.tw[i], -T.scrubAngle, T.scrubAngle);
            Mz += kt * this.tw[i];
          }
          // tyre carcass damping, only significant at walking pace
          const lv = Math.max(0, 1 - aV / 2);
          if (lv > 0) { const cd = 2 * T.carcassDamping * Math.sqrt(Cx / sgx * this.mass / 4) * lv * Math.max(0, 1 - s / 3); Fx -= cd * Vsx; Fy -= cd * Vsy; }
        }
        rr = (T.crr0 + (G0.roll || 0) + T.crr2 * Vx * Vx) * Math.pow(T.p0 / this.press[i], T.crrPressureExp) * Fz * Re;
        if (hot) { // rubbing heats the tread, flexing heats the carcass; air and road cool the tread
          const air = T.heatAir[0] + T.heatAir[1] * aV, flow = T.heatLink * (this.Tsurf[i] - this.Tcore[i]), amb = P.env.T0 - 273.15;
          this.Tsurf[i] += (0.5 * Math.abs(Fx * Vsx + Fy * Vsy) - flow - air * (this.Tsurf[i] - amb)) * dt / T.heatSurface; this.Tcore[i] += (flow + Math.abs(rr * this.ws[i]) * 0.7) * dt / T.heatCore;
        }
        tel.slip[i] = aV > 0.5 ? -Vsx / aV : 0; tel.alpha[i] = aV > 0.5 ? Math.atan2(-Vsy, aV) / DEG : 0;
      } else { this.u[i] = this.v[i] = 0; tel.use[i] = 0; tel.over[i] = 0; tel.slip[i] = 0; tel.alpha[i] = 0; }
      const cst = (fr ? P.front : P.rear).compSteer; if (cst) this.cs[i] += (-cst * DEG * Fy / 1000 - this.cs[i]) * Math.min(1, dt / 0.01);
      this.latDef[i] += (clamp(Fy / T.kLat, -0.05, 0.05) - this.latDef[i]) * Math.min(1, dt / 0.02);

      const Fw = add(add(mul(ex, Fx), mul(ey, Fy)), mul(N, Fz));
      const Mt = add(cross(arm, Fw), mul(N, Mz));
      if (fr) { // torque about the steering axis
        const rk = sub(Cp, add(this.pos, mv(R, sub(kpShift ? add(this.kpPoint[i], kpShift) : this.kpPoint[i], this.cg))));
        const kt = dot(add(cross(rk, Fw), mul(N, Mz)), kW);
        Mkp += kt * this.ddel[i];
      }
      Mspin[i] = dot(Mt, aW); cap[i] = Tb[i] + rr; rrShare[i] = rr; if (!fr && P.drive.axleDrag) { drag[i] = (P.drive.axleDrag[0] + P.drive.axleDrag[1] * Math.abs(this.ws[i])) / 2; cap[i] += drag[i]; }
      tel.Fz[i] = Fz; tel.Fx[i] = Fx; tel.Fy[i] = Fy; tel.travel[i] = travel[i];
      tel.camber[i] = sd * Math.asin(clamp(-az, -1, 1)) / DEG; // + = top outward, relative to the road
      tel.hubs[i] = hub; tel.axles[i] = aW;

      // springs, anti-roll bar, equaliser, dampers and stops as a generalised force on this link
      let Q;
      const A = fr ? P.front : P.rear, zt = travel[i], tw = this.twist ? (fr ? -0.25 : 0.25) * sd * this.twist * (fr ? P.geom.trackFront : P.geom.trackRear) : 0, zs = zt + tw;
      const vz = qd, dsc = this.ecu.damp[i], damp = -(vz > 0 ? A.damperBump : A.damperRebound) * dsc * vz / (1 + P.rear.damperDigression * Math.abs(vz));
      let stop = 0; const ks = P.rear.bumpStopRate, over = zt > 0 ? zt - (A.bumpTravel - P.rear.bumpStopLength[0]) : zt + (A.droopTravel - P.rear.bumpStopLength[1]);
      if ((zt > 0 && over > 0) || (zt < 0 && over < 0)) stop = -ks * over * (0.25 + Math.abs(over) / 0.02) - 0.02 * ks * vz * 0.5;
      Q = -(this.preF[i] + A.wheelRate * zs) - A.arb * (zt - travel[i ^ 1] + 2 * tw) + damp + stop;
      links.push({ m: this.mu[i], r: rW, J: JW, Jd: mv(R, Jd), w: wW, a: aW, qd, Q, Fw, Mt, omL });
    }

    if (P.geom.torsion) { // the body itself twists a little between the axles
      const T = (-(links[0].Q - links[1].Q) * P.geom.trackFront + (links[2].Q - links[3].Q) * P.geom.trackRear) / 4; this.twist += (T / (P.geom.torsion / DEG) - this.twist) * Math.min(1, dt / 0.02);
    }
    // wheel spin, engine, clutch, gearbox
    const dl = this._driveline(dt, Mspin, cap);
    const Jw = [P.tyre.spinInertiaFront, P.tyre.spinInertiaFront, P.tyre.spinInertiaRear, P.tyre.spinInertiaRear];
    M = add(M, mul(mv(R, this.engAxis), -P.engine.inertia * dl.engAcc)); // reaction to the crankshaft speeding up

    // assemble the coupled body + suspension equations
    const Ib = this.Ib, RI = new Array(9), Iw = new Array(9);
    for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) RI[a * 3 + b] = R[a * 3] * Ib[b] + R[a * 3 + 1] * Ib[3 + b] + R[a * 3 + 2] * Ib[6 + b];
    for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) Iw[a * 3 + b] = RI[a * 3] * R[b * 3] + RI[a * 3 + 1] * R[b * 3 + 1] + RI[a * 3 + 2] * R[b * 3 + 2];
    const K = new Float64Array(36), rhs = new Float64Array(6);
    let mt = this.ms;
    M = sub(M, cross(om, mv(Iw, om)));
    this._aero(R, X, F0 => { F = add(F, F0); }, M0 => { M = add(M, M0); });
    this._contacts(R, (f, rc) => { F = add(F, f); M = add(M, cross(rc, f)); });
    for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) K[(a + 3) * 6 + b + 3] = Iw[a * 3 + b];
    const elim = [];
    for (let i = 0; i < 4; i++) {
      const L = links[i], m = L.m, r = L.r;
      const share = cap[i] > 0 ? rrShare[i] / cap[i] : 0, brakeT = dl.fric[i] * (1 - share);
      tel.brakeT[i] = drag[i] ? dl.fric[i] * (1 - (rrShare[i] + drag[i]) / cap[i]) : brakeT;
      // the wheel bearing passes everything except torque about the axle; that goes via drive or brake
      const Tdrive = Jw[i] * dl.acc[i] - dl.fric[i] - Mspin[i];
      let Ml = add(L.Mt, mul(L.a, -Mspin[i] - brakeT));
      Ml = sub(Ml, mul(cross(L.omL, L.a), Jw[i] * this.ws[i])); // gyroscopic
      const bias = add(add(cross(om, cross(om, r)), mul(cross(om, L.J), 2 * L.qd)), mul(L.Jd, L.qd * L.qd));
      const Fl = [L.Fw[0] - m * bias[0], L.Fw[1] - m * bias[1], L.Fw[2] - m * bias[2] - m * g];
      F = add(F, Fl); M = add(M, add(cross(r, Fl), Ml));
      if (i > 1) M = sub(M, mul(L.a, Tdrive));
      const q = L.Q + dot(L.J, Fl) + dot(L.w, Ml);
      mt += m;
      const rr2 = dot(r, r);
      const sk = [0, r[2], -r[1], -r[2], 0, r[0], r[1], -r[0], 0]; // -[r]x
      for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) {
        K[a * 6 + b + 3] += m * sk[a * 3 + b]; K[(b + 3) * 6 + a] += m * sk[a * 3 + b];
        K[(a + 3) * 6 + b + 3] += m * ((a === b ? rr2 : 0) - r[a] * r[b]) + (a === b ? this.Id : 0);
      }
      const cm = cross(r, L.J), col = [m * L.J[0], m * L.J[1], m * L.J[2], m * cm[0] + this.Id * L.w[0], m * cm[1] + this.Id * L.w[1], m * cm[2] + this.Id * L.w[2]];
      const d = m * dot(L.J, L.J) + this.Id * dot(L.w, L.w);
      elim.push({ col, d, q });
    }
    for (let a = 0; a < 3; a++) K[a * 7] += mt;
    for (let a = 0; a < 3; a++) { rhs[a] = F[a]; rhs[a + 3] = M[a]; }
    for (const e of elim) for (let a = 0; a < 6; a++) { const f = e.col[a] / e.d; rhs[a] -= f * e.q; for (let b = 0; b < 6; b++) K[a * 6 + b] -= f * e.col[b]; }
    const x = solve6(K, rhs);
    const acc = [x[0], x[1], x[2]], al = [x[3], x[4], x[5]];

    // integrate (semi-implicit Euler)
    this.vel = add(this.vel, mul(acc, dt)); this.om = add(om, mul(al, dt));
    for (let i = 0; i < 4; i++) {
      const e = elim[i]; let s = e.q; for (let a = 0; a < 6; a++) s -= e.col[a] * x[a];
      this.sqd[i] += s / e.d * dt; this.sq[i] += this.sqd[i] * dt;
    }
    this.pos = add(this.pos, mul(this.vel, dt));
    const [w0, x0, y0, z0] = this.q, o = this.om, h = dt / 2;
    let q = [w0 - h * (o[0] * x0 + o[1] * y0 + o[2] * z0), x0 + h * (o[0] * w0 + o[1] * z0 - o[2] * y0), y0 + h * (o[1] * w0 + o[2] * x0 - o[0] * z0), z0 + h * (o[2] * w0 + o[0] * y0 - o[1] * x0)];
    const ql = Math.hypot(...q); this.q = q.map(v => v / ql);
    this._steering(dt, Mkp);
    // heat into the discs; when very hot they also glow it away
    const B = P.brake, sp = Math.hypot(this.vel[0], this.vel[1]);
    for (let i = 0; i < 4; i++) {
      const pw = Math.abs(tel.brakeT[i] * this.ws[i]), C = (i < 2 ? B.discMassFront : B.discMassRear) * B.discCp;
      this.Tdisc[i] += (pw - (B.coolA + B.coolB * sp) * (this.Tdisc[i] - P.env.T0) - B.radiate * 5.67e-8 * (this.Tdisc[i] ** 4 - P.env.T0 ** 4)) / C * dt;
    }
    // accelerometer at the sprung CG, body axes, in g (gravity removed)
    const ab = mtv(R, acc), f = Math.min(1, dt / 0.03);
    for (let a = 0; a < 3; a++) tel.acc[a] += (ab[a] / g - tel.acc[a]) * f;
    tel.pitchSense = X[2]; { const l = Math.hypot(X[0], X[1]) || 1; tel.cosYaw = X[0] / l; tel.sinYaw = X[1] / l; } // at rest the accelerometer shows the slope
    this.dist += sp * dt; this.time += dt; this.up = Z[2];
  }

  _steerAngles() {
    const s = this.st, k = this.sK, tf = this.P.front.toeTotal * DEG / 2;
    // left wheel is the inner one for a left (+) turn; the right wheel is the mirror image
    this.del = [s + k * s * s - tf + this.cs[0], s - k * s * s + tf + this.cs[1]];
    this.ddel = [1 + 2 * k * s, 1 - 2 * k * s];
  }
  _steering(dt, Mkp) {
    const S = this.P.steer, c = this.controls, n = this.steerRatio * (1 - 3 * this.sB * this.st * this.st);
    const J = 2 * S.knuckleInertia + S.wheelInertia * n * n;
    let hand = 0;
    if (c.hands) { // the driver's arms: a spring and damper toward the wanted wheel angle, limited to human strength
      const want = clamp(c.steer, -1, 1) * this.handMax, e = want - this.handAngle;
      hand = clamp(S.armStiffness * e - S.armDamping * this.sd * n, -S.armTorque, S.armTorque);
    }
    this.tel.handT = hand;
    let sd = this.sd + (Mkp + hand * n * (1 + this.ecu.assist) - S.damping * n * n * this.sd) / J * dt;
    const fr = S.friction * n / J * dt; sd = Math.abs(sd) <= fr ? 0 : sd - Math.sign(sd) * fr;
    this.sd = sd; this.st += sd * dt;
    if (Math.abs(this.st) > this.sMax) { this.st = Math.sign(this.st) * this.sMax; this.sd = 0; }
  }

  _brakes(dt) {
    const B = this.P.brake, c = this.controls;
    const Am = Math.PI / 4 * B.masterDia ** 2;
    const pT = clamp(c.brake, 0, 1) * B.pedalForceMax * B.pedalRatio * B.hydraulicEff * B.servo * this.ecu.pedalGain / Am;
    this.pBrake += (pT - this.pBrake) * Math.min(1, dt / B.lag);
    const out = [], pw = this.ecu.brakes(dt, this.pBrake); // two pads per disc
    for (let i = 0; i < 4; i++) { const mu = B.mu0 / (1 + B.fadePerK * Math.max(0, this.Tdisc[i] - B.fadeFrom - 273.15));
      out.push(2 * mu * pw[i] * (i < 2 ? B.pistonAreaFront : B.pistonAreaRear) * (i < 2 ? B.radiusFront : B.radiusRear) + (i > 1 ? this.ecu.park * B.handbrakeTorque * mu / B.mu0 : 0)); }
    return out;
  }

  // Torque converter: pump torque and turbine torque for the two shaft speeds
  _converter(we, wi) {
    const D = this.P.drive, u = we > 8 ? wi / we : 0; if (we <= 8 && wi <= 8) return [0, 0];
    if (we > 8 && u <= 1) { const cap = lerpTab(D.convSpeed, D.convCapacity, Math.max(u, 0)), t = D.convStall * cap * we * we; return [t, t * lerpTab(D.convSpeed, D.convRatio, Math.max(u, 0))]; }
    const t = -D.convStall * D.convCoast * Math.min(1, (wi - Math.max(we, 0)) / Math.max(wi, 1) * 4) * wi * wi; return [t, t];
  }

  // Engine, turbochargers, torque converter with lock-up clutch, planetary gears whose clutches hand over from one gear to the next,
  // propeller shaft, locking differential, springy half shafts, wheels and brakes. Friction parts are solved together as true stick and slip.
  _driveline(dt, Mspin, cap) {
    const P = this.P, E = P.engine, D = P.drive, T = P.tyre, c = this.ecu.cmd, acc = [0, 0, 0, 0], fric = [0, 0, 0, 0], Ts = [0, 0, 0, 0];
    for (let i = 2; i < 4; i++) Ts[i] = D.shaftStiffness * this.st2[i - 2] + D.shaftDamping * (this.sg[i - 2] - this.ws[i]);
    for (let i = 0; i < 4; i++) {
      const J = i < 2 ? T.spinInertiaFront : T.spinInertiaRear, w = this.ws[i] + (Mspin[i] + Ts[i]) * dt / J, lim = cap[i] * dt / J, f = clamp(-w, -lim, lim);
      acc[i] = (w + f - this.ws[i]) / dt; fric[i] = f * J / dt; this.ws[i] = w + f;
    }
    // throttle, boost, manifold
    const a0 = E.throttleClosed; this.plate += (clamp(c.throttle, 0, 1) - this.plate) * Math.min(1, dt / E.throttleLag);
    const ang = a0 + this.plate * (Math.PI / 2 - a0), p0 = P.env.p0, pr = 1 + (this.turbo / (E.turboSpeed * RPM)) ** 2, flow = this._flowEngine(this.pm, this.we), limit = this._interp(E.boost, Math.max(this.we / RPM, 0));
    this.gate = clamp(this.gate + (pr - 1 - limit) * 40 * dt * 4, 0, 0.9); const x = clamp(this.gate + (pr - 1 - limit) * 4, 0, 0.92), tb = this._turbine(flow * 1.08 * (1 - x)); tb.power *= 1 + E.retardHeat[1] * c.retard; // late spark in launch control: less torque, hotter exhaust, quicker boost
    this.p3 = p0 * tb.pr; this.turbo = Math.max(1500, this.turbo + (tb.power - this._compressor(flow, pr) - 3e-6 * this.turbo * this.turbo) / (E.turboInertia * this.turbo) * dt); const up = p0 * pr; this.tel.boost = Math.max(0, Math.max(this.pm, p0) / p0 - 1); this.tel.charge = pr - 1;
    const A = this.Aidle * (1 + c.idle) + (this.Amax - this.Aidle) * (1 - Math.cos(ang) / Math.cos(a0)), w = this.we, n = w / RPM, ns = 8;
    for (let k = 0; k < ns; k++) this.pm = clamp(this.pm + (this._flowThrottle(A, this.pm, up) - this._flowEngine(this.pm, w)) * this.sqrtRT * this.sqrtRT / E.manifoldVolume * dt / ns, 5000, up);
    const cranking = c.starter && this.ignition && n < 500;
    if (cranking) this.prime = Math.min(1, this.prime + Math.max(w, 0) * dt / (2 * Math.PI) / E.primeTurns);
    let fire = this.ignition && this.fuel > 0 && this.prime >= 1 ? smooth(E.fireLow, E.fireFull, n) : 0;
    if (cranking && this.prime >= 1 && n > 60) fire = Math.max(fire, E.crankFire);
    if (n < 120 && !cranking) this.prime = 0; // stalled
    this.running = fire > 0.05;
    let Te = this._gross(this.pm, w) * fire * (1 - c.cut) * (1 - c.fuelCut) * (1 - E.retardHeat[0] * c.retard); if (cranking) Te += E.starterStall * Math.max(0, 1 - n / E.starterFree);
    const cold = 1 + E.coldFriction * clamp((90 - this.Toil) / 70, 0, 1), engFric = n > 100 ? this.fmepT(w) * cold + this._pump(this.pm, this.p3) : E.breakaway;
    this.tel.engT = Te - engFric; this.tel.cranking = cranking; this.tel.power = this.tel.engT * w;

    // gearbox and differential
    const Jg = D.sideInertia, Ji = D.inputInertia, Je = E.inertia, sh = c.shift; if (!sh) this.gear = c.gear;
    const G = this.ratio(this.gear), rigid = !sh && this.gear !== 0, a = ((rigid ? Ji * G * G : 0) + D.propInertia * D.final * D.final) / 4, d = Jg * Jg + 2 * Jg * a, mLL = (Jg + a) / d, mLR = -a / d, mS = mLL + mLR;
    let wl = this.sg[0] - (mLL * Ts[2] + mLR * Ts[3]) * dt, wr = this.sg[1] - (mLR * Ts[2] + mLL * Ts[3]) * dt, wi = rigid ? G * (wl + wr) / 2 : this.wi;
    const [Tp, Tt] = this._converter(this.we, this.wi).map(t => t * c.conv); let we = this.we + (Te - Tp) * dt / Je;
    const pushIn = imp => { if (rigid) { const k = G / 2 * mS * imp; wl += k; wr += k; wi = G * (wl + wr) / 2; } else wi += imp / Ji; }, kIn = rigid ? G * G / 2 * mS : 1 / Ji; pushIn(Tt * dt);
    const eff = this.gear > 0 ? D.meshEff[this.gear - 1] : 0.95, capDrag = (D.spinDrag0 + D.spinDrag1 * Math.abs(this.wi) + (this.gear ? (1 - eff) * Math.abs(this.Tin) : 0)) * dt, cE = (engFric + D.pumpDrag) * dt, capL = c.lock * dt;
    // locking differential: clutch packs resist a speed difference between the two sides, harder the more torque passes, plus what the computer adds
    const Tax = this.Tin * G, capX = (D.lsdPreload + (Tax > 0 ? D.lsdPower : D.lsdCoast) * Math.abs(Tax) + this.ecu.lock) * dt / 2, kX = mLL - mLR;
    const Ga = sh ? this.ratio(sh.from) : 0, Gb = sh ? this.ratio(sh.to) : 0, cA = sh ? sh.cA * dt : 0, cB = sh ? sh.cB * dt : 0, kA = 1 / Ji + Ga * Ga / 2 * mS, kB = 1 / Ji + Gb * Gb / 2 * mS;
    let lE = 0, lC = 0, lD = 0, lX = 0, lA = 0, lB = 0;
    for (let it = sh ? 40 : 20; it--;) {
      let o = lX; lX = clamp(lX - (wl - wr) / (2 * kX), -capX, capX); o = lX - o; wl += kX * o; wr -= kX * o;
      o = lE; lE = clamp(lE - we * Je, -cE, cE); we += (lE - o) / Je;
      o = lD; lD = clamp(lD - wi / kIn, -capDrag, capDrag); pushIn(lD - o);
      o = lC; lC = clamp(lC + (we - wi) / (1 / Je + kIn), -capL, capL); o = lC - o; we -= o / Je; pushIn(o);
      if (cA) { o = lA; lA = clamp(lA + (wi - Ga * (wl + wr) / 2) / kA, -cA, cA); o = lA - o; wi -= o / Ji; wl += Ga / 2 * mS * o; wr += Ga / 2 * mS * o; }
      if (cB) { o = lB; lB = clamp(lB + (wi - Gb * (wl + wr) / 2) / kB, -cB, cB); o = lB - o; wi -= o / Ji; wl += Gb / 2 * mS * o; wr += Gb / 2 * mS * o; }
    }
    this.Tin = Tt + lC / dt; this.tel.lock = 2 * lX / dt; this.tel.clutchT = this.Tin; this.tel.clutchSlip = we - wi; this.tel.axle = Ts[2] + Ts[3];
    const engAcc = (we - this.we) / dt; this.we = we; this.wi = wi; this.sg = [wl, wr]; for (let i = 0; i < 2; i++) this.st2[i] += (this.sg[i] - this.ws[i + 2]) * dt;

    // petrol burnt, and where its heat goes
    const rich = 1 + E.enrich * smooth(0.6, 1, this.pm / (p0 * 2.1)); this.fuelRate = fire * (1 - c.fuelCut) * this._flowEngine(this.pm, Math.max(w, 0)) / 14.6 * rich;
    const dm = Math.min(this.fuelRate * dt, this.fuel * P.mass.fuelDensity); this.fuel -= dm / P.mass.fuelDensity; this.fuelUsed += dm; this.ms -= dm;
    const Q = this.fuelRate * 43e6, V = Math.hypot(this.vel[0], this.vel[1]), Ta = P.env.T0 - 273.15, rad = (E.radiator[0] + E.radiator[1] * V) * clamp((this.Tcool - 88) / 14, 0.01, 1), oc = (E.oilCooler[0] + E.oilCooler[1] * V) * clamp((this.Toil - 95) / 20, 0.02, 1), q = E.oilLink * (this.Toil - this.Tcool);
    this.Tcool += (E.heatShare[0] * Q + q - rad * (this.Tcool - Ta)) / E.heatCapacity[0] * dt; this.Toil += (E.heatShare[1] * Q + 0.7 * engFric * Math.max(w, 0) - q - oc * (this.Toil - Ta)) / E.heatCapacity[1] * dt;
    return { acc, fric, engAcc };
  }

  // Ground under a wheel: height in the middle of the contact patch, normal and grip. Flat, a smooth slope, or bumps filtered through the tyre
  _ground(i, hub, hx, hy) {
    if (this.road && this.road.find) return this._onRoad(i, hub, hx, hy);
    const road = this.road, L = road && road.lane(hub[0], hub[1], 0.6); if (!L) return FLAT; const mu = L.grip ?? (road.grip ? road.grip(hub[0], hub[1]) : 1);
    if (!L.smooth) { const g = this._envelope(i, hub, hx, hy); g.mu = mu; return g; }
    const e = 0.10, h = (a, b) => road.height(hub[0] + a, hub[1] + b), w = h(0, 0); return { w, n: norm([(h(-e, 0) - h(e, 0)) / 2 / e, (h(0, -e) - h(0, e)) / 2 / e, 1]), mu };
  }
  // Tyre enveloping: two elliptical cams one behind the other, on the left and right edges of the tread, roll over
  // the true profile. Their mean height is the effective road height and their differences give its slopes.
  // Sample points stay fixed on the road, so a sharp edge is met smoothly instead of in steps.
  _envelope(i, hub, hx, hy) {
    const T = this.T[i], ae = T.camLength * T.r0, be = T.camHeight * T.r0, half = clamp(this.tel.Fz[i] / this.press[i] / T.treadWidth / 2, 0.02, 0.15), ls = T.camSpacing * 2 * half, ds = 0.02, lw = T.treadWidth * 0.8;
    const key = i > 1 && this.P.tyreRear ? 'camR' : 'camF'; if (!this[key]) { const n = Math.floor(0.8 * ae / 0.001); const tb = this[key] = new Float64Array(n + 2); for (let k = 0; k < n + 2; k++) tb[k] = be * (1 - Math.pow(1 - Math.pow(Math.min(1, k * 0.001 / ae), T.camPower), 1 / T.camPower)); }
    const tab = this[key], reach = 0.55 * ae, road = this.road, s0 = hub[0] * hx + hub[1] * hy; const H = [0, 0, 0, 0];
    for (let c = 0; c < 4; c++) {
      const off = (c & 1 ? -0.5 : 0.5) * ls, lat = (c & 2 ? -0.5 : 0.5) * lw, bx = hub[0] - hy * lat, by = hub[1] + hx * lat, sc = s0 + off;
      let best = road.height(bx + hx * off, by + hy * off);
      for (let k = Math.ceil((sc - reach) / ds); k * ds <= sc + reach; k++) { const u = k * ds - sc, q = off + u, t = Math.abs(u) * 1000, j = t | 0, h = road.height(bx + hx * q, by + hy * q) - (tab[j] + (tab[j + 1] - tab[j]) * (t - j)); if (h > best) best = h; }
      H[c] = best;
    }
    const w = (H[0] + H[1] + H[2] + H[3]) / 4, sf = (H[0] + H[2] - H[1] - H[3]) / 2 / ls, sl = (H[0] + H[1] - H[2] - H[3]) / 2 / lw;
    return { w, n: norm([-hx * sf + hy * sl, -hy * sf - hx * sl, 1]) };
  }

  // The same tyre filter on the winter road. The road is asked once where the wheel is; every sample is then taken from that point
  _onRoad(i, hub, hx, hy) {
    const T = this.T[i], ae = T.camLength * T.r0, be = T.camHeight * T.r0, half = clamp(this.tel.Fz[i] / this.press[i] / T.treadWidth / 2, 0.02, 0.15), ls = T.camSpacing * 2 * half, ds = 0.025, lw = T.treadWidth * 0.8, road = this.road;
    const key = i > 1 && this.P.tyreRear ? 'camR' : 'camF'; if (!this[key]) { const n = Math.floor(0.8 * ae / 0.001), tb = this[key] = new Float64Array(n + 2); for (let k = 0; k < n + 2; k++) tb[k] = be * (1 - Math.pow(1 - Math.pow(Math.min(1, k * 0.001 / ae), T.camPower), 1 / T.camPower)); }
    const f = road.find(hub[0], hub[1], i), S = road.under(i, f), tab = this[key], reach = 0.45 * ae, s0 = hub[0] * hx + hub[1] * hy, H = this.camH ||= [0, 0, 0, 0];
    for (let c = 0; c < 4; c++) { const off = (c & 1 ? -0.5 : 0.5) * ls, lat = (c & 2 ? -0.5 : 0.5) * lw, bx = -hy * lat, by = hx * lat, sc = s0 + off; let best = road.near(f, bx + hx * off, by + hy * off);
      for (let k = Math.ceil((sc - reach) / ds); k * ds <= sc + reach; k++) { const u = k * ds - sc, q = off + u, t = Math.abs(u) * 1000, j = t | 0, h = road.near(f, bx + hx * q, by + hy * q) - (tab[j] + (tab[j + 1] - tab[j]) * (t - j)); if (h > best) best = h; } H[c] = best; }
    const w = (H[0] + H[1] + H[2] + H[3]) / 4, sf = (H[0] + H[2] - H[1] - H[3]) / 2 / ls, sl = (H[0] + H[1] - H[2] - H[3]) / 2 / lw; return { w, n: norm([-hx * sf + hy * sl, -hy * sf - hx * sl, 1]), mu: S.mu, roll: S.roll };
  }

  _aero(R, X, addF, addM) {
    const A = this.P.aero, L = this.P.geom.wheelbase, v = this.vel, V2 = dot(v, v); if (V2 < 0.01) return;
    const vb = mtv(R, v), q = 0.5 * this.P.env.rho * A.area * V2, V = Math.sqrt(V2);
    const be = Math.atan2(vb[1], Math.abs(vb[0]) + 1e-6), sb = Math.sin(be), fwd = clamp(vb[0] / V, -1, 1), f2 = fwd * fwd;
    // drag along the airflow; side force, lift and yawing moment from the air slip angle
    const mid = -L / 2, clF = A.clFront;
    const cd = A.cd;
    let F = [-q * cd * fwd, -q * (cd * vb[1] / V * (1 - Math.abs(sb)) + A.cySlope * 0.5 * Math.sin(2 * be) * Math.abs(fwd) + A.crossflow * sb * Math.abs(sb)), q * (clF + A.clRear) * f2];
    let M = [0, 0, 0];
    const at = (p, f) => { M = add(M, cross(sub(p, this.cg), f)); };
    at([mid, 0, A.centreHeight], [F[0], 0, 0]); at([mid, 0, 0.0], [0, F[1], 0]);
    at([0, 0, 0], [0, 0, q * clF * f2]); at([-L, 0, 0], [0, 0, q * A.clRear * f2]);
    M[0] += q * L * A.clRoll * sb; // side force acts above the road
    M[2] += -q * L * A.cnSlope * 0.5 * Math.sin(2 * be) * Math.sign(vb[0] || 1); // turns the nose away from the wind
    addF(mv(R, F)); addM(mv(R, M));
  }

  _contacts(R, push) {
    if (this.road && this.road.find) return this._solids(R, push);
    const S = this.P.body, H = this.wallHalf, sx = Math.abs(this.pos[0]), sy = Math.abs(this.pos[1]);
    const nearWall = Math.max(sx, sy) > H - 4, rough = this.road && this.road.lane(this.pos[0], this.pos[1], 3), near = this.obstacles ? this.obstacles.filter(o => Math.hypot(o.x - this.pos[0], o.y - this.pos[1]) < o.r + 4.5) : [], low = rough || near.length || R[8] < 0.8 || this.pos[2] < 0.35;
    if (!nearWall && !low) return;
    const hit = (rc, v, pen, n, k) => {
      const vn = dot(v, n), fn = Math.max(0, k * pen * (vn > 0 ? 1 - (1 - S.rebound) * Math.min(1, vn / 0.05) : 1 + 0.9 * Math.min(1, -vn))); if (!fn) return;
      const vt = sub(v, mul(n, vn)), l = Math.hypot(...vt), fr = S.friction * fn / Math.max(l, 0.15);
      push(sub(mul(n, fn), mul(vt, fr)), rc);
    };
    for (const p of this.hull) {
      const rc = mv(R, sub(p, this.cg)), w = add(this.pos, rc), v = add(this.vel, cross(this.om, rc));
      const gz = rough ? this.road.height(w[0], w[1]) : 0; if (w[2] < gz) hit(rc, v, gz - w[2], [0, 0, 1], S.roadStiffness);
      for (const o of near) { const dx = w[0] - o.x, dy = w[1] - o.y, d = Math.hypot(dx, dy); if (d < o.r && w[2] < gz + 1.3) { hit(rc, v, o.r - d, [dx / (d || 1), dy / (d || 1), 0], S.wallStiffness); this.wallHit = this.time; this.hits = (this.hits || 0) + 1; } }
      for (let a = 0; a < 2; a++) if (Math.abs(w[a]) > H) {
        const n = [0, 0, 0]; n[a] = -Math.sign(w[a]); hit(rc, v, Math.abs(w[a]) - H, n, S.wallStiffness); this.wallHit = this.time;
      }
    }
  }
}

// Bodywork against the winter road's ground, crash barriers, trees, poles, stones and walls
Car.prototype._solids = function (R, push) {
  const S = this.P.body, road = this.road, G = this.P.geom, hit = (rc, v, pen, n, k) => { const vn = dot(v, n), fn = Math.max(0, k * pen * (vn > 0 ? 1 - (1 - S.rebound) * Math.min(1, vn / 0.05) : 1 + 0.9 * Math.min(1, -vn))); if (!fn) return; const vt = sub(v, mul(n, vn)), l = Math.hypot(...vt), fr = S.friction * fn / Math.max(l, 0.15); push(sub(mul(n, fn), mul(vt, fr)), rc); };
  // floor and corners on the ground: looked at every 10 ms, and in every step while something is close
  if ((this.lowT = (this.lowT ?? 0) - DT) <= 0 || this.low) { this.lowT = 0.01; this.low = false; for (const p of this.hull) { const rc = mv(R, sub(p, this.cg)), w = add(this.pos, rc), gz = road.height(w[0], w[1], 4) , pen = gz - w[2]; if (pen > -0.04) this.low = true; if (pen > 0) { hit(rc, add(this.vel, cross(this.om, rc)), pen, [0, 0, 1], S.roadStiffness); if (Math.abs(this.speed) > 2) this.scrape = this.time; } } }
  const near = this.obstacles, mid = -G.wheelbase / 2, hl = G.length / 2, hw = G.width / 2, xc = S.nose - hl, rc0 = 0.35; // outline: a rectangle with rounded corners, centred at xc
  if (near) for (const o of near) { const dx = o.x - this.pos[0], dy = o.y - this.pos[1]; if (dx * dx + dy * dy > (o.r + 3.2) ** 2 || o.top < this.pos[2] - 0.35) continue; const b = mtv(R, [dx, dy, 0]), px = b[0] + this.cg[0] - xc, py = b[1] + this.cg[1], cx = clamp(px, -hl + rc0, hl - rc0), cy = clamp(py, -hw + rc0, hw - rc0); let ex = px - cx, ey = py - cy, d = Math.hypot(ex, ey), pen; if (d < 1e-6) { const a = hl - Math.abs(px), c = hw - Math.abs(py); if (a < c) { ex = Math.sign(px) || 1; ey = 0; d = 1; pen = a + o.r; } else { ex = 0; ey = Math.sign(py) || 1; d = 1; pen = c + o.r; } } else pen = rc0 + o.r - d; if (pen <= 0) continue;
    const nb = [ex / d, ey / d, 0], cp = [px - nb[0] * o.r + xc - this.cg[0], py - nb[1] * o.r - this.cg[1], 0.45 - this.cg[2]], rc = mv(R, cp), n = mv(R, mul(nb, -1)); n[2] = 0; hit(rc, add(this.vel, cross(this.om, rc)), pen, norm(n), o.k || S.wallStiffness); this.wallHit = this.time; this.hits = (this.hits || 0) + 1; }
  const f = road.find(this.pos[0], this.pos[1], 5); if (!f.ok || Math.abs(f.t) < 3.2 || Math.abs(f.t) > 11) return; const sd = Math.sign(f.t), ct = f.t;
  for (const [x, y] of this.outline ||= [[hl - .25, hw - .2], [hl - .25, .2 - hw], [.2 - hl, hw - .15], [.2 - hl, .15 - hw], [hl, .4], [hl, -.4], [-hl, .4], [-hl, -.4], [0, hw], [0, -hw], [hl * .6, hw], [hl * .6, -hw], [-hl * .6, hw], [-hl * .6, -hw]]) { const rc = mv(R, [x + xc - this.cg[0], y - this.cg[1], 0.5 - this.cg[2]]), w = add(this.pos, rc), g = road.find(w[0], w[1], 6); if (!g.ok) continue; const r = road.rail(g.s, sd); if (r === null) continue; const inside = Math.abs(ct) < Math.abs(r), pen = (inside ? 1 : -1) * sd * (g.t - r) + 0.05; if (pen <= 0 || pen > 1.1 || w[2] > road.height(w[0], w[1], 7) + 0.85) continue;
    const q = (inside ? -1 : 1) * sd, n = [-g.hx * q, g.hz * q, 0]; hit(rc, add(this.vel, cross(this.om, rc)), pen, n, 2.2e5 + 6e5 * Math.max(0, pen - .4)); this.wallHit = this.time; this.railHit = this.time; }
};

function solve6(K, b) { // symmetric positive definite: Cholesky
  const L = new Float64Array(36), y = new Float64Array(6), x = new Float64Array(6);
  for (let i = 0; i < 6; i++) for (let j = 0; j <= i; j++) {
    let s = K[i * 6 + j]; for (let k = 0; k < j; k++) s -= L[i * 6 + k] * L[j * 6 + k];
    L[i * 6 + j] = i === j ? Math.sqrt(s) : s / L[j * 6 + j];
  }
  for (let i = 0; i < 6; i++) { let s = b[i]; for (let k = 0; k < i; k++) s -= L[i * 6 + k] * y[k]; y[i] = s / L[i * 7]; }
  for (let i = 5; i >= 0; i--) { let s = y[i]; for (let k = i + 1; k < 6; k++) s -= L[k * 6 + i] * x[k]; x[i] = s / L[i * 7]; }
  return x;
}
export { clamp, smooth, quatToMat, linkage, DEG, RPM };
