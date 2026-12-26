// The instrument cluster, the control display and the head-up display. They show what the simulation is doing at that moment:
// every number comes from the physics or from the car's electronics. The design is this simulator's own, laid out like the car's.
import * as THREE from './three.module.min.js';
import { MENU } from './electronics.js';
import { clamp, RPM } from './physics.js';
const FONT = '"Avenir Next","Segoe UI",Roboto,Arial,sans-serif', BLUE = '#5fb4ff', RED = '#ff3b30', YEL = '#ffc531', DIM = '#8794a6', INK = '#f4f7fb', GRN = '#39d873';
export const PAGES = ['M Setup', 'Tyres and brakes', 'Sport displays', 'G-force', 'Lap timer'];

export class Screens {
  constructor([a, b], body, touch) {
    this.page = 1; this.units = 'mph'; this.k = touch ? 0.6 : 1; this.t = [0, 0, 0]; this.sm = {}; this.lapText = null; this.bestG = [0, 0, 0, 0];
    this.cl = this._screen(a, 1240, 560, body); this.cd = this._screen(b, 1240, 560, body);
    // head-up display: a faint picture floating ahead of the windscreen, seen only from the driver's seat
    const h = this.hud = this._canvas(640, 200); h.mesh = new THREE.Mesh(new THREE.PlaneGeometry(0.74, 0.74 * 200 / 640), new THREE.MeshBasicMaterial({ map: h.tx, transparent: true, blending: THREE.AdditiveBlending, depthTest: false, depthWrite: false, toneMapped: false, fog: false })); h.mesh.position.set(0.375, 0.985, 2.3); h.mesh.rotation.y = Math.PI; h.mesh.renderOrder = 50; h.mesh.visible = false; body.add(h.mesh); this.showHud = true;
  }
  _canvas(w, h) { const c = document.createElement('canvas'); c.width = Math.round(w * this.k); c.height = Math.round(h * this.k); const g = c.getContext('2d'); g.scale(this.k, this.k); g.textBaseline = 'middle'; const tx = new THREE.CanvasTexture(c); tx.colorSpace = THREE.SRGBColorSpace; tx.anisotropy = 4; tx.generateMipmaps = true; return { c, g, tx, w, h }; }
  _screen(geo, w, h, body) {
    const s = this._canvas(w, h), a = geo.attributes.uv1, u = [9, -9, 9, -9]; for (let i = 0; i < a.count; i++) { u[0] = Math.min(u[0], a.getX(i)); u[1] = Math.max(u[1], a.getX(i)); u[2] = Math.min(u[2], a.getY(i)); u[3] = Math.max(u[3], a.getY(i)); }
    const o = new Float32Array(a.count * 2); for (let i = 0; i < a.count; i++) { o[i * 2] = (a.getX(i) - u[0]) / (u[1] - u[0]); o[i * 2 + 1] = (a.getY(i) - u[2]) / (u[3] - u[2]); } geo.setAttribute('uv', new THREE.BufferAttribute(o, 2));
    s.mat = new THREE.MeshBasicMaterial({ map: s.tx, toneMapped: false, side: THREE.DoubleSide }); s.mesh = new THREE.Mesh(geo, s.mat); body.add(s.mesh); return s;
  }
  get conv() { return this.units === 'mph' ? 2.236936 : 3.6; }

  update(car, lights, dt, view, night) {
    const inside = view === 1, t = this.t, g = car.tel.acc, P = this.bestG; if (car.time > 1) { P[0] = Math.max(P[0], g[0]); P[1] = Math.max(P[1], -g[0]); P[2] = Math.max(P[2], g[1]); P[3] = Math.max(P[3], -g[1]); }
    const s = this.sm, f = Math.min(1, dt / 0.25); s.kw = (s.kw || 0) + (Math.max(0, car.tel.power / 1000) - (s.kw || 0)) * f; s.nm = (s.nm || 0) + (car.tel.engT - (s.nm || 0)) * f; s.use = (s.use || 0) + (car.fuelRate / 0.745 * 3600 - (s.use || 0)) * f * 0.4;
    this.hud.mesh.visible = inside && this.showHud && car.ignition; const lum = night ? 0.75 : 1.9; this.cl.mat.color.setScalar(lum); this.cd.mat.color.setScalar(lum); this.hud.mesh.material.color.setScalar(night ? 1.6 : 2.6);
    for (let i = 0; i < 3; i++) t[i] += dt; const k = this.k < 1 ? 1.6 : 1;
    // at most one picture is redrawn per frame: the one that is most overdue
    const due = [t[0] / (inside ? 0.045 * k : 0.35), t[1] / (inside ? (this.page === 3 ? 0.06 : 0.15) * k : 0.7), this.hud.mesh.visible ? t[2] / (0.05 * k) : 0], i = due.indexOf(Math.max(...due)); if (due[i] < 1) return; t[i] = 0;
    if (i === 0) { this.cluster(car, lights); this.cl.tx.needsUpdate = true; } else if (i === 1) { this.control(car, lights); this.cd.tx.needsUpdate = true; } else { this.headUp(car); this.hud.tx.needsUpdate = true; }
  }

  // engine speed from which the scale turns yellow and red: lower while the oil is cold
  warm(car) { const w = clamp((car.Toil - 20) / 60, 0, 1), red = 5500 + 1700 * w; return [red - 700, red]; }
  gearText(car) { const E = car.ecu, c = car.gear, s = E.sel; return s === 'P' || s === 'N' || s === 'R' ? s : (E.manual ? 'S' : 'D') + (E.cmd.shift ? Math.max(E.cmd.shift.to, 1) : Math.max(c, 1)); }

  cluster(car, L) {
    const { g, w, h } = this.cl, E = car.ecu, S = E.set, v = Math.abs(car.speed) * this.conv, n = Math.max(0, car.rpm), sport = S.view > 0, top = this.units === 'mph' ? 200 : 330, step = this.units === 'mph' ? 20 : 30, [yel, red] = this.warm(car), T = L.tell, blink = (car.time * 4 | 0) % 2;
    const tx = (s, x, y, size, col = INK, al = 'center', wt = 600) => { g.fillStyle = col; g.font = `${wt} ${size}px ${FONT}`; g.textAlign = al; g.fillText(s, x, y); };
    g.fillStyle = '#04070c'; g.fillRect(0, 0, w, h);
    // the two angular scales: speed on the left, engine speed on the right, both from the bottom up
    const pt = (u, d, m) => { const y = 480 - 400 * u, x = 150 + Math.abs(u - 0.5) * 130 + d; return [m ? w - x : x, y]; }, arc = (a, b, d, m, col, lw) => { g.strokeStyle = col; g.lineWidth = lw; g.beginPath(); g.moveTo(...pt(a, d, m)); if (a < 0.5 && b > 0.5) g.lineTo(...pt(0.5, d, m)); g.lineTo(...pt(b, d, m)); g.stroke(); };
    g.lineJoin = 'miter'; arc(0, 1, 26, 0, '#22344c', 26); arc(0, 1, 26, 1, '#22344c', 26); arc(yel / 8000, red / 8000, 48, 1, YEL, 7); arc(red / 8000, 1, 48, 1, RED, 7);
    const us = clamp(v / top, 0, 1), un = clamp(n / 8000, 0, 1); if (us > 0.002) arc(0, us, 26, 0, sport ? '#e8edf5' : '#2f8dff', 22); if (un > 0.002) arc(0, un, 26, 1, n > red ? RED : n > yel ? YEL : sport ? '#ff5a45' : '#2f8dff', 22);
    for (const [m, u] of [[0, us], [1, un]]) { const a = pt(u, 6, m), b = pt(u, 62, m); g.strokeStyle = '#fff'; g.lineWidth = 6; g.beginPath(); g.moveTo(...a); g.lineTo(...b); g.stroke(); }
    for (let k = 0; k <= top; k += step) { const [x, y] = pt(k / top, -34, 0); tx(k, x, y, 27, INK, 'center', 500); } for (let k = 0; k <= 8; k++) { const [x, y] = pt(k / 8, -34, 1); tx(k, x, y, 29, k * 1000 >= red ? RED : INK, 'center', 500); } tx(this.units, 190, 528, 22, DIM); tx('1/min x 1000', w - 200, 528, 20, DIM);
    // left middle: road speed. right middle: gear and shift program
    tx(Math.round(v), 372, 250, 104); tx(this.units, 372, 322, 26, DIM); const gt = this.gearText(car); tx(gt, w - 372, 250, 104, E.cmd.shift ? '#9fb4cc' : INK); if (E.sel === 'D') for (let i = 0; i < 3; i++) { g.fillStyle = i <= S.logic ? INK : '#33445a'; g.fillRect(w - 372 - 45 + i * 32, 312, 24, 12); }
    // fuel and oil
    const fuel = car.fuel / car.P.mass.fuelTank, l = s => s * 116; g.fillStyle = '#22344c'; g.fillRect(314, 372, l(1), 10); g.fillRect(w - 430, 372, l(1), 10); g.fillStyle = fuel < 0.15 ? YEL : INK; g.fillRect(314, 372, l(clamp(fuel, 0, 1)), 10); const oil = clamp((car.Toil - 50) / 100, 0, 1); g.fillStyle = car.Toil < 70 ? BLUE : car.Toil > 135 ? RED : INK; g.fillRect(w - 430, 372, l(oil), 10);
    const per = Math.max(4, this.avg(car)), rg = car.fuel / per * 100; tx(`${Math.round(this.units === 'mph' ? rg * 0.6214 : rg)} ${this.units === 'mph' ? 'mi' : 'km'} range`, 372, 402, 21, DIM); tx(`Oil ${Math.round(car.Toil)} °C`, w - 372, 402, 21, DIM);
    // middle
    const cx = w / 2; if (sport) { [['Boost', car.tel.charge.toFixed(2), 'bar', clamp(car.tel.charge / 1.6, 0, 1)], ['Torque', Math.max(0, Math.round(this.sm.nm)), 'N m', clamp(this.sm.nm / 650, 0, 1)], ['Power', Math.round(this.sm.kw * 1.35962), 'PS', clamp(this.sm.kw / 390, 0, 1)]].forEach(([a, b, c, u], i) => { const y = 176 + i * 88; tx(a, cx - 118, y, 22, DIM, 'left', 500); tx(b, cx + 66, y, 40, INK, 'right'); tx(c, cx + 76, y + 3, 20, DIM, 'left', 500); g.fillStyle = '#22344c'; g.fillRect(cx - 118, y + 28, 236, 7); g.fillStyle = '#ff5a45'; g.fillRect(cx - 118, y + 28, 236 * u, 7); }); }
    else { const now = Math.abs(car.speed) > 3 ? this.sm.use / (Math.abs(car.speed) * 3.6) * 100 : null; tx('Consumption', cx, 172, 22, DIM); tx(now === null ? `${this.sm.use.toFixed(1)}` : Math.min(99, now).toFixed(1), cx, 222, 58); tx(now === null ? 'L/h' : 'L/100 km', cx, 262, 20, DIM); tx(`Average ${this.avg(car).toFixed(1)}`, cx, 306, 22, INK, 'center', 500); tx(`Trip ${(car.dist / (this.units === 'mph' ? 1609.34 : 1000)).toFixed(1)} ${this.units === 'mph' ? 'mi' : 'km'}`, cx, 342, 22, INK, 'center', 500); }
    // top: time, shift lights in sequential mode, outside temperature
    const now = new Date(); tx(now.toTimeString().slice(0, 5), 250, 40, 26, INK, 'center', 500); tx(`${car.P.env.T0 > 273 ? '+' : ''}${Math.round(car.P.env.T0 - 273.15)} °C`, w - 250, 40, 26, INK, 'center', 500); if (E.manual && E.sel === 'D') { const lim = red, u = (n - (lim - 1700)) / 1500, all = n > lim - 60; for (let i = 0; i < 10; i++) { const on = u > i / 10; g.fillStyle = all ? (blink ? RED : '#3a1512') : on ? (u > 0.95 ? RED : YEL) : '#1a2738'; g.fillRect(cx - 178 + i * 36, 28, 30, 22); } } else tx(['ROAD', 'SPORT', 'TRACK'][S.view], cx, 40, 24, DIM);
    // signs
    const arrow = (x, d, on) => { g.fillStyle = on ? GRN : '#0d1a12'; g.beginPath(); g.moveTo(x + d * 24, 100); g.lineTo(x, 78); g.lineTo(x, 91); g.lineTo(x - d * 20, 91); g.lineTo(x - d * 20, 109); g.lineTo(x, 109); g.lineTo(x, 122); g.fill(); }; arrow(372, -1, T.left); arrow(w - 372, 1, T.right);
    const sign = [[T.high, 'HIGH BEAM', BLUE], [T.low && !T.high, 'LOW BEAM', GRN], [!T.low && T.side, 'LIGHTS', GRN], [E.park > 0.5 || car.controls.handbrake > 0.5, 'PARK (P)', RED], [E.absOn, 'ABS', YEL], [E.tcOn || E.escOn, 'DSC ACTIVE', blink ? YEL : '#6b5210'], [S.dsc === 1, 'MDM', YEL], [S.dsc === 2, S.mtc ? 'DSC OFF  MTC ' + S.mtc : 'DSC OFF', YEL], [E.holdP > 0 && E.autoHold, 'AUTO H', GRN], [fuel < 0.15, 'FUEL', YEL], [!car.running, 'START ENGINE', INK]].filter(q => q[0]); g.font = `600 21px ${FONT}`; let x = cx - sign.reduce((s, q) => s + g.measureText(q[1]).width + 26, -26) / 2; for (const [, t, c] of sign) { tx(t, x, 440, 21, c, 'left'); x += g.measureText(t).width + 26; }
    if (E.cruise.on) tx(`Cruise ${Math.round(E.cruise.set * this.conv)} ${this.units}`, cx, 484, 24, GRN); else if (E.lc) tx(E.lc === 1 ? 'LAUNCH CONTROL: release the brake' : 'LAUNCH CONTROL', cx, 484, 25, YEL);
    if (E.fcm.state) { g.fillStyle = E.fcm.state > 1 ? (blink ? RED : '#7a1410') : '#7a1410'; g.fillRect(cx - 210, 138, 420, 230); tx(E.fcm.state > 1 ? 'BRAKE!' : 'Obstacle ahead', cx, 250, 56); }
  }
  avg(car) { const d = car.dist / 1000; return (3 + car.fuelUsed / 0.745) / (30 + d) * 100; } // starts from BMW's combined 10.0 L/100 km over 30 km

  control(car) {
    const { g, w, h } = this.cd, E = car.ecu, S = E.set, tx = (s, x, y, size, col = INK, al = 'left', wt = 600) => { g.fillStyle = col; g.font = `${wt} ${size}px ${FONT}`; g.textAlign = al; g.fillText(s, x, y); };
    const bg = g.createLinearGradient(0, 0, w, h); bg.addColorStop(0, '#060a12'); bg.addColorStop(1, '#0d1c34'); g.fillStyle = bg; g.fillRect(0, 0, w, h); tx(PAGES[this.page], 70, 52, 34); tx(new Date().toTimeString().slice(0, 5), w - 70, 52, 28, INK, 'right', 500); g.fillStyle = '#ffffff22'; g.fillRect(60, 84, w - 120, 2); PAGES.forEach((_, i) => { g.fillStyle = i === this.page ? INK : '#33445a'; g.fillRect(w / 2 - 80 + i * 36, 532, 26, 6); });
    if (this.page === 0) { const R = [['Engine', 'engine'], ['Drivelogic', 'logic'], ['Chassis', 'chassis'], ['Steering', 'steering'], ['Brake', 'brake'], ['DSC', 'dsc'], ['M Traction Control', 'mtc'], ['M Mode', 'view']]; R.forEach(([a, k], i) => { const y = 118 + i * 50; tx(a, 80, y, 27, DIM, 'left', 500); if (k === 'mtc') { for (let j = 1; j <= 10; j++) { g.fillStyle = j <= S.mtc ? '#ff5a45' : '#22344c'; g.fillRect(440 + (j - 1) * 48, y - 8, 40, 16); } tx(S.dsc < 2 ? 'needs DSC OFF' : S.mtc ? S.mtc : '0 (OFF)', 1140, y, 24, S.dsc < 2 ? '#55657a' : INK, 'right'); } else MENU[k].forEach((o, j) => { const on = S[k] === j; if (on) { g.fillStyle = '#1b6fd8'; g.fillRect(430 + j * 240, y - 21, 226, 42); } tx(o, 543 + j * 240, y, 25, on ? '#fff' : '#7f8da0', 'center'); }); }); }
    else if (this.page === 1) { const cx = w / 2; g.strokeStyle = '#5b7694'; g.lineWidth = 4; g.beginPath(); g.roundRect(cx - 92, 116, 184, 388, 56); g.stroke(); g.strokeRect(cx - 66, 210, 132, 52); g.strokeRect(cx - 60, 390, 120, 34); const col = t => t < 40 ? BLUE : t > 120 ? RED : t > 105 ? YEL : GRN; for (let i = 0; i < 4; i++) { const l = !(i & 1), x = cx + (l ? -110 : 110), y = i < 2 ? 190 : 420, T = car.Tsurf[i], B = car.Tdisc[i] - 273.15, a = l ? 'right' : 'left', q = x + (l ? -44 : 44); g.fillStyle = col(T); g.fillRect(x - 15, y - 44, 30, 88); tx(`${(car.press[i] / 1e5).toFixed(2)} bar`, q, y - 32, 44, INK, a); tx(`Tyre ${Math.round(T)} °C   core ${Math.round(car.Tcore[i])} °C`, q, y + 14, 25, DIM, a, 500); tx(`Disc ${Math.round(B)} °C`, q, y + 48, 25, B > 480 ? RED : DIM, a, 500); } }
    else if (this.page === 2) { const D = [['Power', Math.round(this.sm.kw * 1.35962), 'PS', this.sm.kw / 390], ['Torque', Math.round(Math.max(0, this.sm.nm)), 'N m', this.sm.nm / 650], ['Boost', car.tel.charge.toFixed(2), 'bar', car.tel.charge / 1.6], ['Engine oil', Math.round(car.Toil), '°C', (car.Toil - 20) / 130], ['Coolant', Math.round(car.Tcool), '°C', (car.Tcool - 20) / 110], ['Differential lock', Math.round(Math.abs(car.tel.lock)), 'N m', Math.abs(car.tel.lock) / 2200]]; D.forEach(([a, b, c, u], i) => { const x = 80 + (i % 3) * 374, y = 150 + (i / 3 | 0) * 190; tx(a, x, y, 26, DIM, 'left', 500); tx(b, x, y + 56, 66); tx(c, x + 240, y + 66, 26, DIM, 'left', 500); g.fillStyle = '#22344c'; g.fillRect(x, y + 102, 300, 10); g.fillStyle = '#ff5a45'; g.fillRect(x, y + 102, 300 * clamp(u, 0, 1), 10); }); }
    else if (this.page === 3) { const cx = w / 2, cy = 308, k = 140, a = car.tel.acc, P = this.bestG; g.strokeStyle = '#3a516e'; g.lineWidth = 3; for (const r of [0.5, 1, 1.5]) { g.beginPath(); g.arc(cx, cy, r * k, 0, 7); g.stroke(); } g.fillStyle = '#ff5a45'; g.beginPath(); g.arc(cx + clamp(a[1], -1.5, 1.5) * k, cy + clamp(a[0], -1.5, 1.5) * k, 17, 0, 7); g.fill(); tx(Math.hypot(a[0], a[1]).toFixed(2) + ' g', 80, 150, 60); [['Braking', P[1]], ['Accelerating', P[0]], ['Left', P[2]], ['Right', P[3]]].forEach(([n, v], i) => { tx(n, 900, 170 + i * 72, 27, DIM, 'left', 500); tx(v.toFixed(2), 1160, 170 + i * 72, 40, INK, 'right'); }); tx('Highest', 900, 116, 24, DIM); }
    else { const t = this.lapText; tx(t ? t[0] : '–', w / 2, 220, 110, INK, 'center'); tx(t ? `Last ${t[1]}     Best ${t[2]}` : 'Runs during Autodrive', w / 2, 350, 36, DIM, 'center', 500); }
  }

  headUp(car) {
    const { g, w, h } = this.hud, E = car.ecu, n = car.rpm, [yel, red] = this.warm(car), tx = (s, x, y, size, col, al = 'center') => { g.fillStyle = col; g.font = `700 ${size}px ${FONT}`; g.textAlign = al; g.fillText(s, x, y); }; g.clearRect(0, 0, w, h); g.fillStyle = '#000'; g.fillRect(0, 0, w, h);
    tx(Math.round(Math.abs(car.speed) * this.conv), 235, 118, 92, '#e9f3ff', 'right'); tx(this.units, 246, 140, 26, '#a8bdd6', 'left'); tx(this.gearText(car), 480, 118, 92, '#e9f3ff');
    if (E.set.view > 0 || E.manual) { const u = clamp(n / 8000, 0, 1); g.fillStyle = '#1c2836'; g.fillRect(60, 36, 520, 16); g.fillStyle = n > red ? RED : n > yel ? YEL : '#e9f3ff'; g.fillRect(60, 36, 520 * u, 16); }
    if (E.cruise.on) tx(`SET ${Math.round(E.cruise.set * this.conv)}`, 320, 182, 28, GRN); if (E.fcm.state) tx(E.fcm.state > 1 ? 'BRAKE!' : 'Obstacle ahead', 320, 182, 34, RED); else if (E.lc === 1) tx('LAUNCH CONTROL', 320, 182, 28, YEL);
  }
}
