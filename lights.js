// Lighting circuits of the M2 CS. Every lamp is an LED: full light within a millisecond, steady whatever the battery does.
// Behaviour follows the owner's manual and the UN rules for lamps (R48 and R148, as recalled): daytime lights with the engine on, dimmed to
// position lights when the headlamps come on; the white strip gives way to amber while indicating; adaptive beams and a cornering
// lamp; brake lamps that flash in an emergency stop, then the hazard lights.
import { clamp } from './physics.js';

// Luminous intensity in candela at an angle from the lamp axis, from the lobes in the data file
// cut = [dip of the edge, slope on the right, softness, light above]: the European low beam with its sharp upper edge
export function beam(lobes, up, right, cut) {
  let s = 0; for (const [A, v, h, su, sd, sl, sr] of lobes) { const a = (up - v) / (up > v ? su : sd), b = (right - h) / (right > h ? sr : sl); s += A * Math.exp(-0.5 * (a * a + b * b)); }
  if (cut) { const edge = -cut[0] + (right > 0 ? right * Math.tan(cut[1] / 57.2958) : 0); s *= cut[3] + (1 - cut[3]) / (1 + Math.exp(clamp((up - edge) / cut[2], -50, 50))); }
  return s;
}
// Colour of white light of a given temperature, linear RGB, as seen by an eye partly adapted to it
export function white(T, eye = 5200) {
  const bb = t => { t /= 100; const lin = v => { v = clamp(v / 255, 0, 1); return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return [lin(t <= 66 ? 255 : 329.7 * (t - 60) ** -0.1332), lin(99.4708 * Math.log(t) - 161.1196), lin(t >= 66 ? 255 : 138.5177 * Math.log(t - 10) - 305.0448)]; };
  const a = bb(T), w = bb(eye), c = a.map((v, i) => v / w[i]), m = Math.max(...c); return c.map(v => v / m);
}

export class Lights {
  constructor(data) {
    const L = {}; for (const k in data.parameters.lights) L[k] = data.parameters.lights[k].value; this.L = L;
    this.knob = 3;        // 0 off (daytime lights only), 1 position lights, 2 low beam, 3 automatic
    this.lux = 30000;     // daylight, for the automatic setting
    this.high = false; this.stalk = 0; this.hazard = false; this.fog = false; // stalk: 1 left, -1 right
    this.phase = 0; this.armed = false; this.swivel = 0; this.ess = false; this.essT = 0; this.autoHazard = 0; this.accF = 0;
    this.out = { low: 0, high: 0, tail: 0, stop: 0, stop3: 0, turnL: 0, turnR: 0, drl: 0, park: 0, drlL: 0, drlR: 0, reverse: 0, plate: 0, dash: 0, fog: 0, cornerL: 0, cornerR: 0 }; // 1 = rated brightness
    this.tell = {};
  }
  cycle() { this.knob = (this.knob + 1) % 4; }
  indicate(s) { this.stalk = this.stalk === s ? 0 : s; this.armed = false; }
  get head() { return this.knob === 2 || this.knob === 3 && this.lux < this.L.autoLux; }
  update(dt, car) {
    const L = this.L, V = Math.abs(car.speed), km = V * 3.6, ready = car.running || car.ecu.crank, head = this.head, side = head || this.knob === 1;
    // indicators: the lever is knocked back by the steering wheel after the turn
    if (this.stalk) { const a = car.handAngle * 57.2958 * this.stalk; if (a > L.cancelAngle) this.armed = true; else if (this.armed && a < L.cancelAngle * 0.35) { this.stalk = 0; this.armed = false; } }
    // emergency stop signal: brake lamps flash above 31 mph in very hard braking. The hazard lights take over when the car has nearly stopped
    this.accF += (-car.tel.acc[0] * 9.81 - this.accF) * Math.min(1, dt / 0.05); const braking = car.pBrake > L.stopPressure || car.ecu.actP > 6e5 && V > 0.3 || car.ecu.holdP > 0;
    if (!this.ess && braking && km > L.essFrom[0] && this.accF > L.essFrom[1]) { this.ess = true; this.essT = 0; } if (this.ess) { this.essT += dt; if (!braking || this.accF < L.essFrom[2] || km < 10) { if (km < 12 && braking) this.autoHazard = 1; this.ess = false; } }
    if (this.autoHazard && car.controls.throttle > 0.05) this.autoHazard = 0;
    const hz = this.hazard || this.autoHazard > 0, flashing = hz || !!this.stalk; this.phase = flashing ? (this.phase + dt * L.flashRate / 60) % 1 : 0;
    const lit = flashing && this.phase < L.flashOn, uL = hz || this.stalk > 0, uR = hz || this.stalk < 0, drl = ready && !side, rev = car.ecu.sel === 'R' && ready;
    // adaptive beams: turned towards where the car will be in a second and a half. Cornering lamp: inside of the bend at low speed
    const bend = Math.atan(car.st / car.P.geom.wheelbase * Math.min(V * 1.5, 40)) * 57.3 * L.swivel[1], to = head && V > 0.5 && !rev ? clamp(bend, -L.swivel[0], L.swivel[0]) : 0; this.swivel += clamp((to - this.swivel) * 8, -30, 30) * dt;
    const corner = s => head && km < L.cornerSpeed && !this.high && (s * car.st * 57.3 > 5 || this.stalk === s && km < 40 || rev);
    const on = { low: head, high: head && this.high, tail: side, stop: braking && !(this.ess && (this.essT * L.essRate) % 1 >= 0.5), turnL: lit && uL, turnR: lit && uR, drl, park: side, drlL: (drl || side) && !uL, drlR: (drl || side) && !uR, reverse: rev, plate: side, dash: side, fog: this.fog && side, cornerL: corner(1), cornerR: corner(-1) }; on.stop3 = on.stop;
    for (const k in on) { const v = on[k] ? 1 : 0, tau = k[0] === 'c' ? 0.12 : v > this.out[k] ? L.filamentRise[0] : L.filamentFall[0]; this.out[k] += (v - this.out[k]) * Math.min(1, dt / tau); if (this.out[k] < 1e-3) this.out[k] = 0; }
    this.tell = { high: on.high, turn: !!lit, left: lit && uL, right: lit && uR, low: head, side };
  }
}
