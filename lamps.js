// Draws what lights.js has switched on: glowing lenses, beams on the road, glare, and the day and night scenes.
// Working in real units (candela, lux) divided by one exposure for day and one for night, so a tail lamp that is
// plain at night is hard to see in sunshine, and headlights make no visible pool of light at noon.
import * as THREE from './three.module.min.js';
import { beam, white } from './lights.js';
import { clamp } from './physics.js';
import { U, setSky, NIGHT_CD, SUNC, MOONC } from './gfx.js';

export const RED = [1, 0.004, 0.002], AMBER = [1, 0.33, 0.0];
export const UNIT = { day: 4000, dusk: 2400, night: 2 }; // cd/m^2 that one unit of the scene stands for: a bright overcast sky by day; by night it follows the eye
const HALF = 50 * Math.PI / 180, V3 = THREE.Vector3, EM = 2.4; // EM: what the camera shows as full white

export class LampView {
  constructor(scene, renderer, lights, cfg) {
    this.cfg = cfg;
    this.scene = scene; this.renderer = renderer; this.lights = lights; const L = lights.L; this.night = false; this.mode = 0; this.u = UNIT.day;
    this.warm = white(L.headTemp); this.bulb = white(L.bulbTemp); this.root = new THREE.Group();
    const col = c => new THREE.Color(c[0], c[1], c[2]);
    // beam patterns as pictures projected by two spotlights
    const tex = (lobes, cut) => { const n = 768, d = new Uint16Array(n * n * 4), tn = Math.tan(HALF); let pk = 0; const a = new Float32Array(n * n);
      for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const x = ((i + 0.5) / n * 2 - 1) * tn, y = ((j + 0.5) / n * 2 - 1) * tn, v = beam(lobes, Math.atan2(y, Math.hypot(1, x)) * 57.2958, Math.atan(x) * 57.2958, cut); a[j * n + i] = v; if (v > pk) pk = v; }
      const h = THREE.DataUtils.toHalfFloat; for (let k = 0; k < n * n; k++) { const v = h(a[k] / pk); d[k * 4] = d[k * 4 + 1] = d[k * 4 + 2] = v; d[k * 4 + 3] = 15360; }
      const t = new THREE.DataTexture(d, n, n, THREE.RGBAFormat, THREE.HalfFloatType); t.minFilter = t.magFilter = THREE.LinearFilter; t.needsUpdate = true; return { t, pk }; };
    this.pat = { low: tex(L.lowBeam, L.lowCut), high: tex(L.highBeam) };
    // the small lamps light the scenery only (gfx.js), so they cannot shine through the bodywork
    const colour = { red: RED, amber: AMBER, bulb: this.bulb, warm: this.warm };
    this.small = cfg.small.flatMap(([k, c, x, y, z, d]) => (x ? [1, -1] : [1]).map(q => ({ s: q, k, c: colour[c], p: new V3(q * x, y, z), d })));
    if (this.small.length !== U.uLp.value.length) throw new Error('lamp count');
    // glare spots seen by the eye
    const gc = document.createElement('canvas'); gc.width = gc.height = 128; const g = gc.getContext('2d'), im = g.createImageData(128, 128);
    for (let j = 0; j < 128; j++) for (let i = 0; i < 128; i++) { const r = Math.hypot(i - 63.5, j - 63.5) / 63.5, x = 0.05 * (1 / (r * r + 0.002) - 1), v = r >= 1 ? 0 : x / (1 + x) * (1 - r), k = (j * 128 + i) * 4; im.data[k] = im.data[k + 1] = im.data[k + 2] = 255; im.data[k + 3] = Math.round(255 * v); }
    g.putImageData(im, 0, 0); this.glareTex = new THREE.CanvasTexture(gc);
    this.zones = {}; this.glares = []; this.mats = {};
    // name, kind of lamp, colour, x, y, z, direction (1 ahead, -1 behind, 0 sideways), lens area
    for (const [n, kind, c, x, y, z, dir, area] of cfg.zones) for (const q of x ? [1, -1] : [1]) {
      const g = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.glareTex, color: 0, blending: THREE.AdditiveBlending, depthTest: false, depthWrite: false, toneMapped: false, fog: false, transparent: true })); g.visible = false; g.renderOrder = 12; scene.add(g);
      this.zones[n + (q > 0 ? 'L' : 'R')] = { kind, s: q, p: new V3(q * x, y, z), dir, c: colour[c], area, mats: [], glare: g };
    }
    this.dash = []; // instrument lighting: [material, brightness by day, by night]
  }

  // axial intensity in candela of each kind of small lamp
  level(kind, s) {
    const o = this.lights.out, L = this.lights.L, l = s > 0, t = l ? o.turnL : o.turnR, w = l ? o.drlL : o.drlR;
    switch (kind) {
      case 'tail': return o.tail * L.tail + o.stop * L.stop;
      case 'stop': return o.stop * L.stop * 0.5;
      case 'stop3': return o.stop3 * L.stop3;
      case 'turn': return t * L.rearTurn;
      case 'turnF': return t * L.frontTurn;
      case 'white': return w * Math.max(o.drl * L.drl, o.park * L.park);
      case 'strip': return t > 0 ? t * L.frontTurn : w * Math.max(o.drl * L.drl, o.park * L.park);
      case 'side': return t * L.side;
      case 'corner': return (l ? o.cornerL : o.cornerR) * 300;
      case 'plate': return o.plate * L.plate;
      default: return o.reverse * L.reverse;
    }
  }

  setMode(m, env) { // m: 0 day, 1 sunset, 2 night. env: { scene, sun, maps } - maps: the three surroundings for reflections in the paint
    this.mode = m; this.night = m === 2; this.env = env; this.u = [UNIT.day, UNIT.dusk, UNIT.night][m]; env.scene.environment = env.maps[m]; env.sun.visible = m > 0; setSky(m, 1); env.scene.environmentIntensity = 1; U.uGlow.value = m === 1 ? 6 / this.u : 0; U.uSmall.value = 0; U.uHc.value.set(0, 0, 0); for (const c of [...U.uLc.value, ...U.uCc.value]) c.set(0, 0, 0);
    if (m) env.sun.color.setRGB(...(m === 1 ? SUNC : MOONC)); env.sun.intensity = Math.PI;
  }

  update(cam, carUp, dt = 0.016) {
    const o = this.lights.out, L = this.lights.L, night = this.night, dark = this.mode > 0, useHigh = o.high > o.low, pat = useHigh ? this.pat.high : this.pat.low, lev = Math.max(o.high, o.low);
    if (night) { // the eye adapts: dark roads become visible by moonlight a few seconds after the headlights go off
      const to = lev > 0.1 ? UNIT.night * Math.max(1, pat.pk * lev / 16000) ** 0.42 : o.reverse > 0.1 ? 0.5 : o.stop > 0.1 ? 0.3 : o.tail > 0.1 ? 0.16 : o.drl > 0.1 ? 0.9 : 0.07; this.u *= (to / this.u) ** (1 - Math.exp(-dt / (to > this.u ? 0.4 : 2.5)));
      const k = NIGHT_CD / this.u, e = this.env; setSky(2, k); e.scene.environmentIntensity = k; e.sun.intensity = Math.PI * k; U.uGlow.value = 6 / this.u;
    }
    const u = this.u, white = dark ? 1.5 * u : 4500, root = this.root, world = p => root.localToWorld(p), q = root.getWorldQuaternion(new THREE.Quaternion()), p0 = this.cfg.head();
    for (const [i, s] of [[0, 1], [1, -1]]) { this.zones[s > 0 ? 'headL' : 'headR'].p.set(s * p0[0], p0[1], p0[2] + 0.011); if (!dark) continue; const a = this.lights.swivel / 57.3; // left of the car is +x here, so right is -x
      world(U.uHp.value[i].set(s * p0[0], p0[1], p0[2])); U.uHf.value[i].set(Math.sin(a), 0, Math.cos(a)).applyQuaternion(q); U.uHr.value[i].set(-Math.cos(a), 0, Math.sin(a)).applyQuaternion(q); U.uHu.value[i].set(0, 1, 0).applyQuaternion(q);
      const c = this.cfg.corner; world(U.uCp.value[i].set(s * c[0], c[1], c[2])); U.uCd.value[i].set(s * 6.5, -0.9, 6).normalize().applyQuaternion(q); U.uCc.value[i].set(...this.warm).multiplyScalar((s > 0 ? o.cornerL : o.cornerR) * L.corner / u); }
    if (dark) { U.tBeam.value = pat.t; U.uHc.value.set(...this.warm).multiplyScalar(lev * pat.pk / u); let any = 0; this.small.forEach((q2, i) => { const cd = this.level(q2.k, q2.s) / u; if (cd > 0) any = 1; U.uLc.value[i].set(q2.c[0] * cd, q2.c[1] * cd, q2.c[2] * cd); world(U.uLp.value[i].copy(q2.p)); U.uLd.value[i].set(0, 0, q2.d).applyQuaternion(q); }); U.uSmall.value = any; }
    const cp = cam.position, w = new V3(), d = new V3(), fwd = new V3(0, 0, 1).applyQuaternion(this.root.getWorldQuaternion(new THREE.Quaternion())), rightV = new V3().crossVectors(fwd, carUp).normalize();
    for (const n in this.zones) {
      const z = this.zones[n], s = z.s, head = z.kind === 'head'; let cd = 0; if (z.kind === 'strip') { const c = (s > 0 ? o.turnL : o.turnR) > 0 ? AMBER : this.bulb; if (z.c !== c) { z.c = c; for (const m of z.mats) m.emissive.setRGB(...c); } }
      this.root.localToWorld(w.copy(z.p)); d.subVectors(cp, w); const dist = Math.max(d.length(), 0.3); d.divideScalar(dist); const face = z.dir ? d.dot(fwd) * z.dir : -s * d.dot(rightV);
      if (z.kind === 'plate') { z.glare.visible = false; for (const m of z.mats) m.emissiveIntensity = EM * o.plate * (night ? 1 : 0.5); continue; } // shines down on the number plate, not at you
      if (head) { const up = Math.asin(clamp(d.dot(carUp), -1, 1)) * 57.3, rt = Math.atan2(d.dot(rightV), Math.max(d.dot(fwd), 1e-3)) * 57.3 + this.lights.swivel; cd = face > 0 ? Math.max(o.low * beam(L.lowBeam, up, rt, L.lowCut), o.high * beam(L.highBeam, up, rt), 25 * lev * face) : 0; }
      else { z.axis = this.level(z.kind, s); cd = z.axis * Math.max(0, face) ** 1.5; }
      // lens brightness: luminance = candela / lens area, relative to what the eye now sees as white
      const lum = (head ? Math.max(cd, 160 * lev) : z.axis) / z.area / white, top = z.c === RED ? 0.75 : z.c === AMBER ? 1.1 : 2.2, e = EM * top * (dark ? lum / (lum + 0.8) : Math.min(1, lum));
      for (const m of z.mats) m.emissiveIntensity = m.transparent ? e * 0.8 : e;
      // glare: veiling brightness = 10 x illuminance / angle^2 (Stiles-Holladay), drawn out to where it fades from view
      const E = cd / (dist * dist), th = clamp(Math.sqrt(10 * E / (0.05 * white)), 0, this.film ? Math.min(11, cam.fov * 0.06) : 11) /* a camera has its own glare, made in its lens (camera.js) */, sp = z.glare; sp.visible = th > 0.5 && face > 0.03;
      if (sp.visible) { sp.position.copy(w); sp.scale.setScalar(2 * dist * Math.tan(th / 57.3)); const k = EM * Math.min(1, th / 2); sp.material.color.setRGB(z.c[0] * k, z.c[1] * k, z.c[2] * k); }
    }
    for (const [m, day, low] of this.dash) m.emissiveIntensity = night ? low * EM * 0.8 * o.dash : dark ? low * 0.12 * o.dash : day;
  }
}
