// The winter road as the car's physics sees it: heights under every part of each tyre, grip of whatever lies there, and solid things.
// All of it comes from world.js, which also draws the road. No graphics here, so it runs headless too.
// Physics axes: x forward (= -z of the scene), y left (= -x of the scene), z up. Road axes: t metres right of the middle, s metres driven.
import * as W from './world.js';
const { clamp, smooth, nz } = W;

// How a surface compares with the clean, dry test track the car's tyre data was fitted on. Published friction tables put worn, travelled asphalt
// at roughly 0.6-0.8 against 0.8-1.0 and more for new asphalt, and grassy gravel at 0.4-0.5. Those tables give wide ranges, so these are estimates.
// [name, grip, extra rolling resistance]
export const SURFACES = {
  old: ['Old tarmac', .88, 0], crazed: ['Cracked tarmac', .85, 0], young: ['Newer tarmac', .93, 0], slab: ['Concrete slabs', .86, 0], patch: ['Tar repair', .82, 0],
  dirt: ['Grit and leaves on tarmac', .62, .004], moss: ['Moss on tarmac', .55, .002], hole: ['Pothole, loose stones', .60, .02], verge: ['Gravel and mud', .46, .045], grass: ['Wet grass and soil', .40, .06], wood: ['Forest floor', .38, .08] };
const out = { mu: 1, roll: 0, name: '', t: 0, s: 0 };
// what lies at a place on or beside the road. Same formulas as the picture (ground.js)
export function surfaceAt(x, z, t, v) {
  const a = Math.abs(t), n1a = nz(x / 61, z / 61, 0), n1b = nz(x / 61, z / 61, 2), u = x / 9.7 + .37, w = z / 9.7 + .37, n2g = nz(u, w, 1), n2b = nz(u, w, 2), n3x = x / 2.3 + .71, n3y = z / 2.3 + .71, n3g = nz(n3x, n3y, 1), n3r = nz(n3x, n3y, 0);
  const edge = 5.3 + (n2b - .5) * .55 + (n3g - .5) * .42 - .45 * smooth(.62, .8, n1b); let q, mu, roll;
  if (a > edge) { const o = a - 5.4, F = W.forest(x, z); q = o < 1.4 ? SURFACES.verge : F > .5 && o > 8 ? SURFACES.wood : SURFACES.grass; out.mu = q[1]; out.roll = q[2]; out.name = q[0]; return out; }
  const sl = W.slabAt(v), yo = W.youngAt(v), n1g = nz(x / 61, z / 61, 1), n2r = nz(u, w, 0), n2a = nz(u, w, 3), S = SURFACES;
  const craze = (1 - .9 * sl) * (1 - .75 * yo) * smooth(.5, .64, n1g + (n2r - .5) * .5 + .1 * Math.exp(-(((a - 2.8) / .8) ** 2))); q = S.old; mu = q[1]; roll = 0;
  if (craze > .5) q = S.crazed; mu += (S.crazed[1] - mu) * craze; if (yo > .5) q = S.young; mu += (S.young[1] - mu) * yo; if (sl > .5) q = S.slab; mu += (S.slab[1] - mu) * sl;
  const p = W.PATCHES[Math.floor(v / 17) - W.PATCH0]; if (p && Math.abs(t - p[0]) < p[2] && Math.abs(v - p[1]) < p[3]) { q = S.patch; mu = q[1]; }
  const side = smooth(2.6, 5.2, a + (n2g - .5) * 2.6), dirt = smooth(.55, .95, side * .8 + (n3g - .5) * 1.1 + (n2b - .5) * .9), moss = smooth(.6, .74, n2a * .55 + side * .45 + (n3r - .5) * .3) * side;
  mu += (S.moss[1] - mu) * moss * .8; roll += S.moss[2] * moss; if (moss > .5) q = S.moss; mu += (S.dirt[1] - mu) * dirt; roll += S.dirt[2] * dirt; if (dirt > .5) q = S.dirt;
  const h = W.holeAt(t, v); if (h > .02) { mu += (S.hole[1] - mu) * h; roll += S.hole[2] * h; if (h > .5) q = S.hole; } out.mu = mu; out.roll = roll; out.name = q[0]; return out;
}

const CA = .05, CT = .07, CB = .125, TN = 16, LIM = 5.6; // road grid: 5 cm along, 7 cm across. Beside the road: 12.5 cm
export class WinterRoad {
  constructor() { this.A = new Map(); this.B = new Map(); this.C = new Map(); this.patch = { smooth: false }; this.warm = new Float64Array(8).fill(NaN); this.fr = { x: 0, z: 0, t: 0, s: 0, hx: 0, hz: 0, ok: false }; this.seen = [0, 1, 2, 3].map(() => ({ x: 1e9, z: 0, mu: 1, roll: 0, name: '' })); this.solid = null; this.made = 0; }
  lane() { return this.patch; }
  // where a point is on the road; k remembers the last answer, so the next one is found in a step or two
  find(x, y, k) {
    const X = -y, Z = -x, f = this.fr; let s = this.warm[k]; if (!(s >= 0)) { f.ok = W.locate(X, Z); if (!f.ok) { f.x = X; f.z = Z; return f; } s = W.along(W.LV); }
    let p, e = 9, n = 0; for (; n < 4 && Math.abs(e) > .0005; n++) { p = W.at(40 - s); e = (X - p.x) * p.hx + (Z - p.z) * p.hz; s += clamp(e, -12, 12); if (s < 0) s += W.LEN; else if (s >= W.LEN) s -= W.LEN; }
    f.t = (Z - p.z) * p.hx - (X - p.x) * p.hz; if (Math.abs(e) > .3 || Math.abs(f.t) > 90) { this.warm[k] = NaN; f.ok = W.locate(X, Z) && Math.abs(W.LT) < 90; if (f.ok) { s = W.along(W.LV); f.t = W.LT; p = W.at(40 - s); this.warm[k] = s; } } else { this.warm[k] = s; f.ok = true; }
    f.x = X; f.z = Z; f.s = s; f.hx = p.hx; f.hz = p.hz; return f;
  }
  _tileA(i, j) { const k = i * 4096 + j + 2048; let t = this.A.get(k); if (!t) { t = new Float32Array(289); for (let a = 0; a < 17; a++) { const v = 40 - (i * TN + a) * CA, p = W.at(v); for (let b = 0; b < 17; b++) { const tt = (j * TN + b) * CT; t[a * 17 + b] = W.heightTV(p.x - p.hz * tt, p.z + p.hx * tt, tt, v); } } this._keep(this.A, k, t); } return t; }
  _tileB(i, j) { const k = i * 4096 + j + 2048; let t = this.B.get(k); if (!t) { t = new Float32Array(289); for (let a = 0; a < 17; a++) { const v = 40 - (i * TN + a) * CB, p = W.at(v); for (let b = 0; b < 17; b++) { const tt = (j * TN + b) * CB; t[a * 17 + b] = W.heightTV(p.x - p.hz * tt, p.z + p.hx * tt, tt, v); } } this._keep(this.B, k, t); } return t; }
  _tileC(i, j) { const k = i * 65536 + j; let t = this.C.get(k); if (!t) { t = new Float32Array(289); for (let a = 0; a < 17; a++) for (let b = 0; b < 17; b++) t[a * 17 + b] = W.height((i * TN + a) * .5, (j * TN + b) * .5); this._keep(this.C, k, t); } return t; }
  _keep(m, k, t) { this.made++; if (m.size > 1500) { let n = 500; for (const q of m.keys()) { m.delete(q); if (!--n) break; } } m.set(k, t); }
  _st(s, t) { const ax = Math.abs(t); let m, cs, ct; if (ax < LIM) { m = 0; cs = CA; ct = CT; } else { m = 1; cs = ct = CB; } if (s < 0) s += W.LEN; const u = s / cs, w = t / ct, a = Math.floor(u), b = Math.floor(w), i = a >> 4, j = b >> 4, T = m ? this._tileB(i, j) : this._tileA(i, j), q = (a & 15) * 17 + (b & 15), f = u - a, g = w - b; return (T[q] + (T[q + 1] - T[q]) * g) * (1 - f) + (T[q + 17] + (T[q + 18] - T[q + 17]) * g) * f; }
  _xz(X, Z) { const u = X * 2, w = Z * 2, a = Math.floor(u), b = Math.floor(w), T = this._tileC(a >> 4, b >> 4), q = (a & 15) * 17 + (b & 15), f = u - a, g = w - b; return (T[q] + (T[q + 1] - T[q]) * g) * (1 - f) + (T[q + 17] + (T[q + 18] - T[q + 17]) * g) * f; }
  height(x, y, k = 4) { const f = this.find(x, y, k); return f.ok ? this._st(f.s, f.t) : this._xz(-y, -x); }
  // height near a point already found with find(): dx, dy are physics metres from it
  near(f, dx, dy) { if (!f.ok) return this._xz(f.x - dy, f.z - dx); return this._st(f.s - dy * f.hx - dx * f.hz, f.t - dx * f.hx + dy * f.hz); }
  // grip and drag under wheel i, looked up again every 4 cm
  under(i, f) { const q = this.seen[i]; if ((f.x - q.x) ** 2 + (f.z - q.z) ** 2 > .0016) { q.x = f.x; q.z = f.z; if (f.ok) { const o = surfaceAt(f.x, f.z, f.t, 40 - f.s); q.mu = o.mu; q.roll = o.roll; q.name = o.name; } else { q.mu = SURFACES.grass[1]; q.roll = SURFACES.grass[2]; q.name = SURFACES.grass[0]; } q.t = f.t; q.s = f.s; } return q; }
  // crash barrier beside a place: how far out it stands (metres right of the middle, signed), or null where there is none
  rail(s, sd) { const v = 40 - s; for (const r of W.RAILS) { if (r[2] !== sd || v > r[0] || v < r[1]) continue; return W.railGone(v) ? null : W.railOff(v, sd); } return null; }
}
export const toPhysics = (x, z) => [-z, -x], toWorld = (x, y) => [-y, -x];
// place on the road for the car's front axle, facing along it
export function pose(s, t = 2.7) { const v = 40 - s, [x, z] = W.pos(v, t); return { x: -z, y: -x, yaw: W.heading(v) }; }
