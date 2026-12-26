// Steering wheels, pedals and game controllers through the browser's Gamepad interface.
// A plain controller works at once. A wheel needs one setup, because every make numbers its axes differently.
import { clamp } from './physics.js';
const KEY = 'wheel-setup';
export class Pads {
  constructor() { this.map = null; this.step = null; this.rest = null; this.was = []; this.hot = 0; try { this.map = JSON.parse(localStorage.getItem(KEY)); } catch { /* storage blocked */ } }
  pad() { const l = navigator.getGamepads ? [...navigator.getGamepads()].filter(Boolean) : []; return l.find(p => this.map && p.id === this.map.id) || l.find(p => p.axes.length > 1) || null; }
  // returns what the hands and feet are doing, or null when nothing is connected or it is idle
  read() {
    const p = this.pad(); if (!p) { this.name = null; return null; } this.name = p.id; const m = this.map && this.map.id === p.id ? this.map : null, o = { steer: 0, throttle: 0, brake: 0, clutch: null, up: false, down: false, wheel: !!m }, ax = a => a ? clamp((p.axes[a.i] - a.rest) / (a.full - a.rest), 0, 1) : 0;
    if (m) { o.steer = clamp(m.steer.sign * (p.axes[m.steer.i] - m.steer.rest) * -1, -1, 1); o.throttle = ax(m.throttle); o.brake = ax(m.brake); if (m.clutch) o.clutch = ax(m.clutch); }
    else if (p.mapping === 'standard') { const x = p.axes[0]; o.steer = Math.abs(x) < 0.07 ? 0 : -Math.sign(x) * ((Math.abs(x) - 0.07) / 0.93) ** 1.8; o.throttle = p.buttons[7]?.value || 0; o.brake = p.buttons[6]?.value || 0; } else return null;
    const hit = i => { const b = !!p.buttons[i]?.pressed, r = b && !this.was[i]; this.was[i] = b; return r; }; o.up = hit(5); o.down = hit(4); const cam = hit(3), hand = hit(1); o.camera = cam; o.handbrake = hand;
    const busy = Math.abs(o.steer) > 0.02 || o.throttle > 0.03 || o.brake > 0.03; if (busy) this.hot = 4; else this.hot -= 1 / 60; o.active = o.wheel || this.hot > 0; return o;
  }
  rumble(k) { const p = this.pad(), a = p && p.vibrationActuator; if (a && k > 0.05 && performance.now() - (this.shook || 0) > 90) { this.shook = performance.now(); a.playEffect?.('dual-rumble', { duration: 100, strongMagnitude: clamp(k, 0, 1), weakMagnitude: clamp(k * 0.6, 0, 1) }).catch(() => {}); } }
  // setup, one question at a time
  begin() { const p = this.pad(); if (!p) return 'Nothing connected. Plug it in and press any of its buttons.'; this.rest = p.axes.slice(); this.new = { id: p.id }; this.step = 0; return this.ask(); }
  ask() { return ['Turn the wheel a quarter turn to the LEFT and hold it, then press Next.', 'Let the wheel go straight. Press the THROTTLE to the floor and hold it, then press Next.', 'Press the BRAKE to the floor and hold it, then press Next.', 'Press the CLUTCH to the floor and hold it, then press Next. If you have none, leave it alone and press Next.'][this.step]; }
  next() {
    const p = this.pad(); if (!p) return 'The controller has gone. Connect it and start again.'; let i = -1, d = 0; p.axes.forEach((a, k) => { const taken = Object.values(this.new).some(q => q && q.i === k); if (!taken && Math.abs(a - this.rest[k]) > Math.abs(d)) { d = a - this.rest[k]; i = k; } });
    if (Math.abs(d) < 0.12) { if (this.step < 3) return 'No movement seen. ' + this.ask(); this.new.clutch = null; } else { const n = ['steer', 'throttle', 'brake', 'clutch'][this.step]; this.new[n] = this.step ? { i, rest: this.rest[i], full: p.axes[i] } : { i, rest: this.rest[i], sign: Math.sign(d) * -1 }; }
    if (++this.step < 4) return this.ask(); this.step = null; this.map = this.new; try { localStorage.setItem(KEY, JSON.stringify(this.map)); } catch { /* fine */ } return 'Ready. Gear change is on the paddles if they are buttons 5 and 6.';
  }
  forget() { this.map = null; this.step = null; try { localStorage.removeItem(KEY); } catch { /* fine */ } }
}
