// Cameras that are not in the driver's hands: bolted beside the wheel, standing by the road, and a helicopter. Also draws the robot's planned line.
import * as T from './three.module.min.js';
import * as W from './world.js';
import { mat } from './gfx.js';
import { quatToMat, clamp } from './physics.js';
const V = p => new T.Vector3(-p[1], p[2], -p[0]);
export class AutoCams {
  constructor(scene, road) { this.scene = scene; this.road = road; this.posts = []; for (let k = 0, s = 30; s < W.LEN - 40; s += 96, k++) { const sd = W.hash(k, 1, 950) < .5 ? -1 : 1, t = sd * (W.HALF + .75), v = 40 - s, [x, z] = W.pos(v, t); this.posts.push({ s, x, z, y: W.height(x, z) + [1.2, 2.1, 1.5, 2.8][k % 4] }); } this.post = null; this.aim = null; this.fov = 30; this.heli = null; this.line = null; }
  // the planned line: green where the robot accelerates, red where it brakes
  showLine(path) {
    if (this.line) { this.scene.remove(this.line); this.line.geometry.dispose(); this.line = null; } if (!path) return; const pos = [], col = [], idx = [], n = path.n;
    for (let i = 0; i <= n; i++) { const k = i % n, p = path.xy[k], h = path.head[k], a = (path.v[(k + 1) % n] ** 2 - path.v[k] ** 2) / 2 / path.ds[k], c = a > .3 ? [.05, .42, .12] : a < -.6 ? [.55, .05, .03] : [.55, .36, .04]; for (const s of [-.10, .10]) { const x = p[0] - Math.sin(h) * s, y = p[1] + Math.cos(h) * s; pos.push(-y, W.height(-y, -x) + .035, -x); col.push(...c); } }
    for (let i = 0; i < n; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); } const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(pos, 3)); g.setAttribute('col', new T.Float32BufferAttribute(col, 3)); g.setIndex(idx);
    this.line = new T.Mesh(g, mat({ blend: true, offset: 6, side: T.DoubleSide, vert: 'attribute vec3 col; varying vec3 vP, vC; void main() { vP = position; vC = col; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }', frag: 'varying vec3 vP, vC; void main() { float a = 0.6 * smoothstep(260.0, 90.0, length(vP - uEye)); gl_FragColor = vec4(vC * mix(1.0, 0.35, uNight) * a, a); }' })); this.line.frustumCulled = false; this.line.renderOrder = 1.6; this.scene.add(this.line);
  }
  // view: 3 wheel, 4 roadside, 5 helicopter. o = car position now, s = metres round the loop
  place(cam, view, car, o, s, dt, snap) {
    const R = quatToMat(car.q), c = V(o), v = V(car.vel), gy = o[2] - .5;
    if (view === 4) { // somebody standing beside the road: pans with a little lag and zooms to keep the car the same size
      const ahead = q => ((q.s - s) % W.LEN + W.LEN) % W.LEN, d = p => Math.hypot(p.x - c.x, p.z - c.z); let cur = this.post; const a0 = cur ? ahead(cur) : 0, gone = a0 > W.LEN / 2 ? W.LEN - a0 : 0;
      if (!cur || snap || gone > 42 || d(cur) > 200) { let best = null; for (const p of this.posts) { const a = ahead(p); if (a > 28 && a < 190 && (!best || a < ahead(best))) best = p; } cur = this.post = best || this.posts[0]; this.aim = null; }
      const at = new T.Vector3(cur.x, cur.y, cur.z), to = c.clone().addScaledVector(v, .05); if (!this.aim) { this.aim = to.clone(); this.fov = 0; } this.aim.addScaledVector(v, dt).lerp(to, 1 - Math.exp(-dt * 7)); const D = Math.max(at.distanceTo(to), 4), f = clamp(2 * Math.atan(3.4 / D) * 57.3, 3.4, 58); this.fov = this.fov ? this.fov + (f - this.fov) * (1 - Math.exp(-dt * 5)) : f; cam.position.copy(at); cam.fov = this.fov; cam.lookAt(this.aim);
    } else if (view === 5) { // follows from above the trees and drifts slowly round the car
      const h = this.heli ||= { a: 2.6, p: null }; h.a += dt * .05; const yaw = Math.atan2(R[3], R[0]), r = 20, a = yaw + h.a, to = V([o[0] + Math.cos(a) * r, o[1] + Math.sin(a) * r, gy + 30 + 3 * Math.sin(h.a * .7)]); if (!h.p || snap) h.p = to; h.p.addScaledVector(v, dt).lerp(to, 1 - Math.exp(-dt * 1.6)); cam.position.copy(h.p); cam.fov = 34; cam.lookAt(c.clone().addScaledVector(v, .10));
    } else { // bolted to the body behind the front wheel, looking forward along the car: shows steering, suspension and the road
      const L = car.P.geom.wheelbase, w = car.P.geom.width / 2, b = (x, y, z) => { const p = [x - car.cg[0], y - car.cg[1], z - car.cg[2]]; return V([0, 1, 2].map(k => o[k] + R[k * 3] * p[0] + R[k * 3 + 1] * p[1] + R[k * 3 + 2] * p[2])); };
      cam.position.copy(b(-L * .72, w + .62, .62)); cam.fov = 58; cam.up.set(-R[5], R[8], -R[2]); cam.lookAt(b(1.2, w * .86, .36)); cam.up.set(0, 1, 0);
    }
  }
}

// How each camera is held. The mounts are springs shaken by the car's own computed acceleration, a thousand times a second; nothing is played back.
// f: how fast the mount swings by itself (per second), z: how quickly that dies away, g: how far it tips for 1 g (radians: nod, roll, turn), l: how far a head is carried (metres for 1 g: left, up, ahead)
const HOLD = { dash: { f: 14, z: .10, g: [.0042, .0030, .0016], l: 0 }, head: { f: 2.4, z: .42, g: [.010, .012, .004], l: [.030, .016, .038] }, pole: { f: 4.2, z: .22, g: [.0040, .0036, .0020], l: 0 }, cup: { f: 21, z: .07, g: [.0062, .0050, .0030], l: 0 }, hand: { f: 0 }, drone: { f: 0 } };
export class Mount {
  constructor() { this.a = [0, 0, 0]; this.v = [0, 0, 0]; this.x = [0, 0, 0]; this.w = [0, 0, 0]; this.ang = [0, 0, 0]; this.rate = [0, 0, 0]; this.lean = new T.Vector3(); this.t = 0; this.last = [0, 0, 0]; this.kind('pole'); }
  kind(k) { if (k === this.k) return; this.k = k; this.h = HOLD[k]; this.a.fill(0); this.v.fill(0); this.x.fill(0); this.w.fill(0); }
  step(dt, g) { const h = this.h; if (!h.f) return; const w = 6.2832 * h.f, c = 2 * h.z * w, k = w * w, q = [clamp(g[2], -4, 4), clamp(g[1], -3, 3), clamp(g[1], -3, 3)], u = [clamp(g[1], -3, 3), clamp(g[2], -4, 4), clamp(g[0], -3, 3)]; q[0] += .5 * u[2]; for (let i = 0; i < 3; i++) { this.v[i] += (k * (h.g[i] * q[i] - this.a[i]) - c * this.v[i]) * dt; this.a[i] += this.v[i] * dt; if (h.l) { this.w[i] += (k * (-h.l[i] * u[i] - this.x[i]) - c * this.w[i]) * dt; this.x[i] += this.w[i] * dt; } } }
  // hands and breathing: slow wandering made of a few unrelated swings, larger the wider the lens
  hand(dt, fov) { this.t += dt; const t = this.t, n = (a, b, c, d) => .5 * Math.sin(t * a + d) + .3 * Math.sin(t * b + 2 * d) + .14 * Math.sin(t * c + 3 * d) + .06 * Math.sin(t * d * 21), z = this.k === 'hand' ? .0055 * (.35 + fov / 40) : this.k === 'drone' ? .0007 : this.k === 'head' ? .0022 : 0, m = [n(1.13, 2.71, 6.9, 1.1), .6 * n(.83, 2.17, 5.3, 1.7), n(.97, 3.03, 7.7, 2.3)]; for (let i = 0; i < 3; i++) { const a = this.a[i] + m[i] * z; this.rate[i] = this.v[i] * .7 + (m[i] - this.last[i]) * z / Math.max(dt, .008) * .3; this.last[i] = m[i]; this.ang[i] = a; } this.lean.set(this.x[0], this.x[1], this.x[2]); }
}
