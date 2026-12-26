// The car's electronics: 8-speed automatic, M Setup, launch control, ABS with brake-force distribution, DSC, M Dynamic Mode,
// M Traction Control, active M differential, adaptive dampers, power steering, cruise control, collision braking and hill holding.
// They work the way the real units do: they only read sensors (wheel speeds, accelerometer, yaw rate, steering angle, pedals, engine
// speed, a forward radar) and only move real actuators (throttle, spark, gearbox clutches, brake valves, damper valves). None adds grip.
// Every threshold comes from the data file, group "elec". The names and the choices in each menu are the real car's.
import { clamp, smooth, DEG, RPM } from './physics.js';

export const MENU = { engine: ['EFFICIENT', 'SPORT', 'SPORT PLUS'], logic: ['1', '2', '3'], chassis: ['COMFORT', 'SPORT', 'SPORT PLUS'], steering: ['COMFORT', 'SPORT'], brake: ['COMFORT', 'SPORT'], dsc: ['ON', 'MDM', 'OFF'], mtc: ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', '10'], view: ['ROAD', 'SPORT', 'TRACK'] };
export const PRESETS = [ // SETUP is what the car starts with. M1 and M2 are the two red buttons on the wheel and can be changed
  { name: 'SETUP', engine: 0, logic: 0, chassis: 0, steering: 0, brake: 0, dsc: 0, mtc: 0, view: 0 },
  { name: 'M1', engine: 1, logic: 1, chassis: 1, steering: 1, brake: 1, dsc: 1, mtc: 0, view: 1 },
  { name: 'M2', engine: 2, logic: 2, chassis: 2, steering: 1, brake: 1, dsc: 2, mtc: 4, view: 2 }];

export class Electronics {
  constructor(car) {
    this.car = car; this.E = car.P.elec; this.top = car.P.drive.gears.length; this.presets = PRESETS.map(p => ({ ...p })); this.preset = 0; this.set = { ...this.presets[0] };
    this.sel = 'N'; this.manual = false; this.autoHold = false; this.cruise = { on: false, set: 0, int: 0 }; this.reset();
  }
  reset() {
    this.cmd = { throttle: 0, gear: 0, shift: null, lock: 0, conv: 1, starter: false, cut: 0, fuelCut: 0, idle: 0, retard: 0 };
    this.since = 9; this.ts = 0; this.lc = 0; this.crank = false; this.starts = 0; this.v = this.car.q ? this.car.speed : 0; this.pw = [0, 0, 0, 0]; this.valve = [0, 0, 0, 0]; this.was = [0, 0, 0, 0]; this.clock = 0;
    this.absOn = this.tcOn = this.escOn = 0; this.tcInt = this.tcCut = this.escCut = this.cutNow = this.idleInt = 0; this.escP = [0, 0, 0, 0]; this.lock = 0; this.damp = [1, 1, 1, 1]; this.lim = false; this.shiftLog = 0; this.shiftCut = 0;
    this.actP = 0; this.holdP = 0; this.holdT = 0; this.park = 0; this.fcm = { state: 0, d: null, t: 9 }; this.brkWas = 0; this.assistT = 0; this.assist = 1; this.pedalGain = 1; this.cruise.on = false; this.ess = 0; this.kick = false; this.beta = 0;
  }
  // choose a preset: 0 as started, 1 M1, 2 M2
  use(i) { this.preset = i; this.set = { ...this.presets[i] }; }
  change(k, v) { this.set[k] = v; if (k === 'dsc' && v !== 2) this.set.mtc = 0; if (k === 'mtc' && v > 0) this.set.dsc = 2; if (k === 'view' && v > 0) this.cruise.on = false; }
  store(i) { this.presets[i] = { ...this.set, name: PRESETS[i].name }; this.preset = i; }
  get mode() { return this.preset; } set mode(i) { this.use(i); }
  get label() { const s = this.set; return (this.manual ? 'S' : 'D') + (s.logic + 1); }
  select(s) { this.sel = s; if (this.car.gear && (s === 'N' || s === 'P')) { this.cmd.gear = 0; this.cmd.shift = null; } }
  // the car is already rolling in this gear (tests)
  sync(g) { this.cmd.gear = g; this.cmd.shift = null; this.cmd.lock = g ? this.E.lockMax : 0; this.v = this.car.speed; this.sel = g > 0 ? 'D' : g < 0 ? 'R' : 'N'; this.since = 9; }

  update(dt) {
    const car = this.car, c = car.controls, E = this.E, P = car.P, tel = car.tel, g = P.env.g, S = this.set, w = car.ws, re = car.T.map(t => t.rollingRadius), L = P.geom.wheelbase;
    const r = car.yawRate, ax = tel.acc[0] * g, D = P.drive, vw = w.map((q, i) => q * re[i]), front = (vw[0] + vw[1]) / 2, braking = car.pBrake > 2e5 || this.actP > 2e5;
    let thr = clamp(c.throttle, 0, 1), brk = clamp(c.brake, 0, 1); const rpm = car.rpm;
    // ---- road speed: accelerometer, corrected by the wheels that can be trusted
    const V0 = Math.abs(this.v); this.v += ax * dt; const sorted = vw.slice().sort((a, b) => b - a), best = braking ? (V0 > 6 ? sorted[0] : (sorted[0] + sorted[1] + sorted[2]) / 3) : front, tau = braking ? (best > this.v ? 0.03 : 0.12 + 0.04 * V0) : 0.03; this.v += (best - this.v) * Math.min(1, dt / tau); const v = this.v, V = Math.abs(v);
    const drive = (vw[2] + vw[3]) / 2, fast = Math.max(vw[2], vw[3]);
    this.assist = E.steerAssist[S.steering] / (1 + V / E.steerFade); this.pedalGain = E.brakeGain[S.brake];
    this.kick = thr > 0.95;

    // ---- helpers that work the pedals: cruise control, collision braking, hill holding
    [thr, brk] = this._assists(dt, thr, brk, V, v);
    const M = E.pedal[S.engine], ask = thr <= 0 ? 0 : M[0] * thr ** M[1] + (1 - M[0]) * thr ** 3; this.ask = thr;

    // ---- traction control: spark first, throttle after. DSC on, M Dynamic Mode, or the ten steps of M Traction Control
    const slip = S.dsc < 2 ? E.tcSlip[S.dsc] : S.mtc ? E.mtc[0] + (E.mtc[1] - E.mtc[0]) * (S.mtc - 1) / 9 : 0, lc = this.lc === 2, tc = lc ? E.launchSlip : slip;
    const back = this.cmd.gear < 0, over = (0.5 * (back ? -drive + Math.max(-vw[2], -vw[3]) : drive + fast) - V - Math.max(tc * V, V < 8 ? (lc ? 1.1 : 0.5 + 8 * tc) : 0.5)) / Math.max(V, 6);
    if (tc && this.cmd.gear && thr > 0.02) { if (!this.cmd.shift) this.tcInt = clamp(this.tcInt + over * E.tcGain[1] * (over < 0 ? 2.5 : 1) * dt, 0, 0.9); this.tcCut = clamp(over * E.tcGain[0] + this.tcInt, 0, 1); } else { this.tcInt = this.tcCut = 0; }
    this.tcOn = this.tcCut > 0.04 ? 0.2 : Math.max(0, this.tcOn - dt);

    // ---- stability control: compares the turn rate with what the steering asks for. M Dynamic Mode waits for a much bigger slide
    const st = car.st, lim = E.yawModel[1] * P.tyre.muY * g / Math.max(V, 3); let ref = clamp(v * st / (L + E.yawModel[0] * v * v), -lim, lim); this.escP.fill(0); let cutE = 0;
    this.beta += ((tel.acc[1] * g / Math.max(V, 5) - r) - this.beta * 0.8) * dt; if (V < 5) this.beta = 0; // slide angle, estimated from the sensors
    if (S.dsc < 2 && V > 5 && v > 0) {
      const y0 = E.yawError[S.dsc], s = Math.sign(r) || 1, err = (r - ref) * s, bx = Math.max(0, Math.abs(this.beta) - E.betaMax[S.dsc] * DEG), e = err - y0 + 1.5 * bx;
      const spin = e > 0 && Math.abs(r) > 0.05, push = !S.dsc && -err > y0 * 2.2 && Math.sign(ref) === s && Math.abs(st) > 0.03;
      if (spin) { const p = Math.min(E.escMax, e * E.escGain[0]); this.escP[s > 0 ? 1 : 0] = p; this.escP[s > 0 ? 3 : 2] = p * 0.25; cutE = clamp(e * (S.dsc ? 2.5 : 6), 0, 1); }
      else if (push) { const p = Math.min(E.escMax * 0.5, (-err - y0 * 2.2) * E.escGain[0] * 0.5); this.escP[s > 0 ? 2 : 3] = p; cutE = clamp((-err - y0 * 2.2) * 4, 0, 0.8); }
      if (spin || push) this.escOn = 0.25;
    }
    this.escOn = Math.max(0, this.escOn - dt); this.escCut += (cutE - this.escCut) * Math.min(1, dt / (cutE > this.escCut ? 0.02 : E.escGain[1]));

    this._gearbox(dt, thr, brk, V, v, rpm, drive, ask);
    // ---- engine: idle control, fuel shut off when coasting in gear, limiters, all torque reductions together
    const N = P.engine, idle = N.idleRpm, k = N.idleControl; this.dn = (this.dn || 0) + ((rpm - (this.nWas ?? rpm)) / dt - (this.dn || 0)) * Math.min(1, dt / 0.03); this.nWas = rpm; if (car.running && thr < 0.03 && rpm < idle * 1.8) { const e = idle - rpm - 0.10 * Math.min(0, this.dn) * (rpm < idle * 1.5 ? 1 : 0.4); this.idleInt = clamp(this.idleInt + (idle - rpm) * k[1] * dt, -0.25, 4); this.cmd.idle = clamp(e * k[0] + this.idleInt, -0.7, 6); } else { this.idleInt *= 1 - dt; this.cmd.idle = this.idleInt; }
    const coast = thr < 0.02 && this.cmd.gear > 0 && !this.cmd.shift && rpm > (this.coasting ? 1150 : 1500) && this.cmd.throttle < 0.02; this.coasting = coast; this.cmd.fuelCut += ((coast ? 1 : 0) - this.cmd.fuelCut) * Math.min(1, dt / 0.08);
    const top = this.lc === 1 ? E.launchRpm : this.cmd.gear === 0 && V < 1 ? N.parkLimit : N.limiter; this.lim = this.lim ? rpm > top - 40 : rpm > top; const fastest = clamp((V - E.vMax) / 0.4, 0, 1);
    const keep = clamp((rpm - 1.2 * idle) / (0.7 * idle), 0, 1), cut = Math.max(this.shiftCut * keep, this.tcCut * keep, this.escCut * keep, fastest, this.lim ? 1 : 0); // never strangles the engine near idle
    this.cutNow += (cut - this.cutNow) * Math.min(1, dt / (this.lim ? 0.004 : E.cutLag)); this.cmd.cut = this.cutNow;
    this.cmd.throttle *= 1 - 0.7 * Math.max(this.tcInt, this.escCut);

    // ---- active M differential: locks with throttle and wheel speed difference, and to calm a slide; opens while the ABS works
    const want = this.absOn > 0 ? 0 : clamp(E.diff[S.chassis] * (E.diffGain[0] * thr + E.diffGain[1] * Math.max(0, Math.abs(w[2] - w[3]) - 0.6)) + (V > 8 ? 900 * Math.max(0, Math.abs(r) - Math.abs(ref) - 0.03) : 0), 0, D.lockMax); this.lock += (want - this.lock) * Math.min(1, dt / 0.04);
    // ---- adaptive dampers
    const dive = smooth(0.4, 0.9, -tel.acc[0]), roll = smooth(0.3, 0.9, Math.abs(tel.acc[1])), squat = smooth(0.3, 0.7, tel.acc[0]); const Zb = car.up ?? 1, tf = P.geom.trackFront / 2;  // the body's own movement: firmer whenever the damper can slow it, softer when it would only pass on the bump
    const bz = car.vel[2] * Zb - v * (tel.pitchSense || 0); for (let i = 0; i < 4; i++) { const px = (i < 2 ? 0 : -L) - car.cg[0], py = (i & 1 ? -1 : 1) * tf, ox = car.om[0] * tel.cosYaw + car.om[1] * tel.sinYaw, oy = -car.om[0] * tel.sinYaw + car.om[1] * tel.cosYaw, vb = bz + ox * py - oy * px, k = clamp(-vb * car.sqd[i] * 60, -1, 1); const to = E.damper[S.chassis] * (1 + 0.35 * roll + (i < 2 ? 0.5 * dive : 0.4 * squat)) + (k > 0 ? E.sky[0] * k : E.sky[1] * E.damper[S.chassis] * k); this.damp[i] += (to - this.damp[i]) * Math.min(1, dt / 0.015); }
  }

  _assists(dt, thr, brk, V, v) {
    const car = this.car, E = this.E, c = car.controls, S = this.set, C = this.cruise, F = this.fcm; let act = 0;
    // cruise control: holds the chosen speed with the engine, and with the brakes downhill. Any press of the brake ends it
    if (C.on && (brk > 0.02 || c.handbrake > 0.5 || this.sel !== 'D' || V < 6 || S.view > 0 || this.escOn > 0)) C.on = false;
    if (C.on) { const e = C.set - V; C.int = clamp(C.int + e * E.cruise[1] * dt, 0, 0.9); const u = clamp(e * E.cruise[0] + C.int, 0, 0.85); if (thr < u) { thr = u; } if (e < -0.35) act = Math.max(act, clamp((-e - 0.35) * 1.4e6, 0, 3e6)); } else C.int = clamp(thr, 0, 0.6);
    // forward collision mitigation: radar looks along the path the steering is taking. Warns, then brakes. Off in TRACK
    if ((F.clock = (F.clock || 0) + dt) > 0.02) { F.clock = 0; F.d = S.view < 2 && v > 1.4 ? this._radar(v) : null; }
    const d = F.d === null ? null : Math.max(0.1, F.d), need = d === null ? 0 : V * V / 2 / Math.max(0.2, d - 0.6), late = d === null ? 9 : d / Math.max(V, 0.1), dodge = Math.abs(car.sd * car.steerRatio) > E.fcm[3] || this.kick;
    F.t = late; const was = F.state; F.state = d === null || dodge ? 0 : need > E.fcm[2] || was === 3 && V > 0.2 ? 3 : late < E.fcm[1] ? 2 : late < E.fcm[0] || need > 4.5 ? 1 : 0;
    if (F.state === 3) { act = 1.6e7; thr = 0; F.hold = 1.5; C.on = false; } else if (F.state === 2) { act = Math.max(act, 1.5e6); thr = Math.min(thr, 0.2); } else if (was === 3) F.hold = 1.5;
    if (F.hold > 0) { F.hold -= dt; if (V < 0.4 && thr < 0.3) act = Math.max(act, 3e6); }
    // brake assist: a quick stab at the pedal gets full pressure
    const rate = (brk - this.brkWas) / dt; this.brkWas = brk; if (rate > 6 && brk > 0.35 && V > 3) this.assistT = 1; if (brk < 0.25) this.assistT = 0; if (this.assistT) act = Math.max(act, 1.6e7);
    // drive-off assistant: holds the pressure for two seconds on a slope. Automatic Hold: until you press the throttle
    const slope = Math.abs(car.tel.pitchSense || 0) > 0.02; if (V < 0.15 && brk > 0.08) { this.holdP = Math.max(3e6, car.pBrake); this.holdT = this.autoHold ? 1e9 : slope ? 2 : 0; }
    if (this.holdP) { if (brk < 0.08) this.holdT -= dt; const pull = Math.abs(car.tel.axle) / car.re; if (this.holdT <= 0 || V > 0.8 || this.sel === 'N' || thr > 0.02 && pull > car.mass * 9.81 * Math.abs(car.tel.pitchSense || 0) * 1.05 + 300) this.holdP = 0; else act = Math.max(act, this.holdP); }
    // electric parking brake: motors on the rear calipers at rest. On the move the button brakes all four wheels through the ABS unit
    const pk = c.handbrake > 0.5 || this.sel === 'P'; if (c.handbrake > 0.5 && V > 1) { act = Math.max(act, 7e6); thr = 0; } this.park = clamp(this.park + (pk && V < 1 ? 1 : -1) * dt / E.parkTime, 0, 1);
    this.actP += (act - this.actP) * Math.min(1, dt / 0.06); if (this.actP < 1e3) this.actP = 0; return [thr, brk];
  }
  // distance from the front bumper to the first solid thing on the path, or null
  _radar(v) {
    const car = this.car, q = car.q, h = Math.atan2(2 * (q[0] * q[3] + q[1] * q[2]), 1 - 2 * (q[2] * q[2] + q[3] * q[3])), c = Math.cos(h), s = Math.sin(h), kap = clamp(car.yawRate / Math.max(v, 3), -0.1, 0.1), nose = car.P.body.nose - car.cg[0], hw = car.P.geom.width / 2 + 0.1, R = this.E.fcm[4]; let best = null;
    const see = (d) => { if (d < R && d > -1 && (best === null || d < best)) best = d; };
    for (const o of car.obstacles || []) { const dx = o.x - car.pos[0], dy = o.y - car.pos[1], x = dx * c + dy * s; if (x < 0 || x > R + 5) continue; const y = -dx * s + dy * c; if (Math.abs(y - kap * x * x / 2) < hw + o.r) see(x - o.r - nose); }
    const H = car.wallHalf; if (H < 1e6) for (const [p, u] of [[car.pos[0], c], [car.pos[1], s]]) if (Math.abs(u) > 0.2 && Math.abs(kap) < 0.02) see((H - Math.sign(u) * p) / Math.abs(u) - nose);
    return best;
  }

  _gearbox(dt, thr, brk, V, v, rpm, drive, ask) {
    const car = this.car, c = car.controls, D = car.P.drive, E = this.E, k = this.cmd, L = E.logic[this.set.logic], max = E.lockMax, m = (car.sg[0] + car.sg[1]) / 2, at = q => Math.abs(car.ratio(q)) * Math.max(V, 0) / car.re / RPM, cur = k.gear, N = car.P.engine;
    this.since += dt; this.shiftCut = 0; k.throttle = ask;
    // starter button: cranks until the engine runs. With D or R chosen it also starts when you press the throttle
    if (!car.running && (c.starter || (this.sel !== 'N' && this.sel !== 'P' && !this.manual && (thr > 0.03 || this.ran)))) { if (!this.crank) this.starts++; this.crank = true; } if (car.running && rpm > 600) { this.crank = false; this.ran = true; } k.starter = this.crank; if (this.crank) k.throttle = Math.min(ask, 0.1);
    // ---- which gear?
    let want = cur;
    if (!k.shift) {
      if (this.sel === 'N' || this.sel === 'P' || !car.running) want = this.sel === 'D' && V > 2 ? cur : 0; else if (this.sel === 'R') want = v < 0.8 ? -1 : cur > 0 ? cur : 0; else if (cur <= 0) { want = v > -0.8 ? 1 : cur; if (V > 6) for (let q = this.top; q > 1; q--) if (at(q) > 1500) { want = q; break; } }
      else if (this.manual && this.lc !== 2 && !this.chain) { const w = clamp(c.gear || 1, 1, this.top); want = w < cur && at(w) > E.downMax ? cur : w; if (want > 1 && at(want) < 900) { want = cur - 1; c.gear = want; } }
      else if (this.since > L.pause && !this.fixed) {
        const full = thr > 0.95, late = 900 * Math.min(1, Math.abs(car.tel.acc[1])) * (thr > 0.2 ? 0 : 1), up = Math.min(E.upMax, L.up[0] + (E.upMax - L.up[0]) * thr ** L.up[1] + late), low = Math.max(L.low[0], Math.min(0.59, L.low[1] * (full ? 1.25 : 1)) * up + L.low[2] * smooth(0.02, 0.35, brk)), n = at(cur);
        if (cur < this.top && (n > up || rpm > E.upMax && n > up * 0.93) && brk < 0.05 && this.tcCut < 0.5 && at(cur + 1) > low * 1.05) want = cur + 1;
        else if (cur > 1 && n < low) { let q = cur; while (q > 1 && at(q) < low && at(q - 1) < E.downMax * (full ? 1 : 0.93)) q--; want = q; }
      } else if (this.fixed && cur < this.top && rpm > this.fixed && this.since > 0.15) want = cur + 1;
      if (want !== cur) { k.shift = { from: cur, to: want, cA: 4000, cB: 0 }; this.ts = 0; this.T0 = Math.abs(car.Tin); }
    }
    // ---- launch control, as in the owner's manual: DSC off, sequential mode, first gear, program 3, brake, throttle to the floor, let the brake go
    this.lcWhy = this.set.dsc < 2 ? 'DSC OFF' : !this.manual ? 'sequential mode (M)' : this.set.logic < 2 ? 'shift program 3' : cur !== 1 ? 'first gear' : car.Toil < 70 ? 'a warm engine' : '';
    if (this.lc === 0 && V < 0.3 && brk > 0.25 && this.kick && cur === 1 && !k.shift && !this.lcWhy) this.lc = 1; else if (this.lc === 1) { if (thr < 0.5) this.lc = 0; else if (brk < 0.1) { this.lc = 2; this.chain = true; } } else if (this.lc === 2 && (thr < 0.8 || V > 40)) this.lc = 0;
    if (this.chain && (thr < 0.8 || brk > 0.05)) this.chain = false; if (this.chain) c.gear = Math.max(1, cur);
    if (this.chain && !k.shift && cur < this.top && rpm > E.launchShift && this.since > 0.15) { k.shift = { from: cur, to: cur + 1, cA: 4000, cB: 0 }; this.ts = 0; this.T0 = Math.abs(car.Tin); }
    // ---- changing gear: fill the next clutch, hand the torque over, then pull the engine to its new speed
    const s = k.shift; k.conv = 1; k.retard = this.lc === 1 ? 1 : 0;
    if (s) {
      this.ts += dt; const t = this.ts, tgt = car.ratio(s.to) * m, gap = car.wi - tgt, up = s.to > s.from && s.from > 0, soft = 1 + (1 - thr) * L.soft, fill = L.fill * soft, ramp = L.ramp * soft, len = L.sync * soft, T = Math.abs(car.Tin), J = (car.P.engine.inertia + D.inputInertia);
      if (s.from <= 0 || s.to <= 0) { s.cA = 0; s.cB = s.to ? 60 + 900 * clamp((t - 0.12) / 0.5, 0, 1) : 0; if (!s.to || Math.abs(gap) < 3 && t > 0.15 || t > 1.5) this._done(s); }
      else if (t < fill) { s.cA = 4000; s.cB = 0; }
      else if (up) {
        const x = clamp((t - fill) / ramp, 0, 1), dw = Math.abs(car.ratio(s.from) - car.ratio(s.to)) * Math.max(m, 0), pull = J * dw / len; s.cA = x < 1 ? (1 - x) * (this.T0 + 100) : 0; s.cB = x * (this.T0 * (1 - 0.8 * L.cut * thr) + pull + 40);
        if (x >= 1) { this.shiftCut = L.cut * Math.max(0.3, thr) * (gap > 0.12 * dw ? 1 : 0.4); if (gap < 2 || t > fill + ramp + 0.8) this._done(s); }
      } else { // changing down: let the engine rise to meet the lower gear, then take the drive
        const x = clamp((t - fill) / ramp, 0, 1), under = gap < -4; s.cA = (1 - x) * (this.T0 + 60) + x * (thr > 0.3 ? 0.25 * this.T0 : 0); s.cB = under ? 0 : 60 + 300 * x; if (x > 0.5 && under && thr < 0.6) k.throttle = Math.max(ask, clamp(-gap / RPM / 1100 + 0.10, 0, 0.75));
        if (x > 0.5 && !under || t > fill + 0.9) this._done(s);
      }
    }
    // ---- converter lock-up clutch: open to move off, closed once under way, eased during changes in the soft programs
    const wi = Math.abs(car.wi) / RPM, on = this.lockUp ? wi > 950 : wi > L.lockAt + 500 * (cur === 1 ? thr : 0); this.lockUp = on && cur !== 0 && car.running; const T = Math.abs(car.tel.engT), to = !this.lockUp ? 0 : s ? T * 1.25 + 120 : max, rate = this.lockUp && Math.abs(car.we - car.wi) > 3 ? 2600 + 2500 * thr : 2e4; k.lock += clamp(to - k.lock, -3e4 * dt, rate * dt);
    if (V < 0.3 && thr < 0.02 && (brk > 0.05 || this.holdP || this.park > 0.5)) k.conv = 0.3; // idles free against the brakes
  }
  _done(s) { this.cmd.gear = s.to; this.cmd.shift = null; this.since = 0; this.shiftLog = this.ts; if (s.to > 0 && !this.manual) this.car.controls.gear = s.to; }

  // Brake valves: takes the pressure from the pedal, returns the pressure at each caliper
  brakes(dt, p) {
    const E = this.E, car = this.car, r = car.yawRate, tr = [car.P.geom.trackFront / 2, car.P.geom.trackRear / 2]; this.clock += dt; const tick = this.clock >= E.absCycle; if (tick) this.clock = 0; let any = false; p = Math.max(p, this.actP);
    for (let i = 0; i < 4; i++) {
      const ask = Math.max(p * (i > 1 ? E.rearShare : 1), this.escP[i]), vi = this.v - (i & 1 ? -1 : 1) * r * tr[i >> 1], re = car.T[i].rollingRadius;
      if (tick) { const s = (vi - car.ws[i] * re) / Math.max(vi, 0.1), hold = Math.max(E.absSlip[0] * (i > 1 ? 0.8 : 1), E.absBand[0] / vi), dump = Math.max(E.absSlip[1] * (i > 1 ? 0.75 : 1), E.absBand[1] / vi); this.valve[i] = vi < E.absMinSpeed || ask < 1e5 ? 0 : s > dump ? -1 : s > hold ? 0.12 : this.valve[i] !== 0 || this.pw[i] < ask - 2e5 && this.was[i] ? 0.6 : 0; }
      const k = this.valve[i];
      if (k === 0) { this.was[i] = 0; this.pw[i] += (ask - this.pw[i]) * Math.min(1, dt / 0.012); }
      else { this.was[i] = 1; this.pw[i] = clamp(this.pw[i] + (k < 0 ? -E.absRates[0] * clamp((1 - car.ws[i] * re / Math.max(vi, 0.1)) / E.absSlip[1] - 0.6, 0.2, 1) : k * E.absRates[1]) * dt, 0, ask); if (k < 0) any = true; }
      if (this.pw[i] >= ask - 1e4 && k > 0) this.valve[i] = 0;
    }
    this.absOn = any ? 0.12 : Math.max(0, this.absOn - dt); return this.pw;
  }
}
