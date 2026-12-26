// Automatic mode: two pedals and the selector lever. The gearbox computer does the rest.
export class Driver {
  constructor(car) { this.car = car; this.sel = 'P'; }
  select(s) { this.sel = s; this.car.ecu.select(s); }
  update(thr, brk) { const c = this.car.controls; c.throttle = thr; c.brake = brk; }
  get crank() { return this.car.ecu.crank ? 1 : 0; }
}
export const makeDriver = car => new Driver(car);
