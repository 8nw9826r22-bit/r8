// The winter road and the car, together. Car behaviour is in physics.js, the road under it in surface.js, the place in world.js.
// This file is the screen, the controls and the cameras: it only reads the physics.
import * as THREE from './three.module.min.js';
import { GLTFLoader } from './GLTFLoader.js';
import * as W from './world.js';
import { U, OPT, bitmap, tex, layers, cut, cutPre, noiseTexture, mat } from './gfx.js';
import { groundLooks, holeLook, river } from './ground.js';
import { Land } from './land.js';
import { Plants } from './plants.js';
import { built, Props, town } from './things.js';
import { Camera, FX, KINDS, LOOK } from './camera.js';
import { SunShadows } from './shadow.js';
import { teach, R as MIRROR } from './carlook.js';
import { Car, DT, clamp, quatToMat } from './physics.js';
import { WinterRoad, pose } from './surface.js';
import { Solids, SkidMarks } from './contact.js';
import { makeDriver } from './driver.js';
import { Lights } from './lights.js';
import { LampView } from './lamps.js';
import { CAR as cfg } from './car.js';
import { MENU, PRESETS } from './electronics.js';
import { PAGES } from './screens.js';
import { Loop, Pilot } from './autopilot.js';
import { AutoCams, Mount } from './cameras.js';
import { Pads } from './pads.js';
import { Limits } from './limits.js';

const $ = id => document.getElementById(id), qs = new URLSearchParams(location.search);
const store = { get(k, d) { try { return JSON.parse(localStorage.getItem('m2winter-' + k)) ?? d; } catch { return d; } }, set(k, v) { try { localStorage.setItem('m2winter-' + k, JSON.stringify(v)); } catch { /* storage can be blocked */ } } };
FX.filter = store.get('film', true); FX.flaw = store.get('flaw', .55); FX.lock30 = store.get('lock30', true);
let units = store.get('units', 'mph') === 'km/h' ? 'km/h' : 'mph';
const isTouch = matchMedia('(pointer: coarse)').matches || qs.has('touch');
if (isTouch) { document.body.classList.add('touch'); $('touch').hidden = false; }
const level = qs.get('q') || store.get('quality', isTouch ? 'light' : 'full'), q = { light: level === 'light', aniso: level === 'light' ? 4 : 8, touch: isTouch };
const load = (t, p) => { $('loadText').textContent = t; $('bar').style.transform = `scaleX(${p})`; return new Promise(r => setTimeout(r, 16)); };
const fail = e => { console.error(e); $('load').hidden = false; $('load').classList.add('bad'); $('loadText').textContent = location.protocol === 'file:' ? 'Browsers block a page opened straight from a folder. Put the files on GitHub Pages, or run a small local server (see README).' : 'Could not start: ' + (e.message || e); };
export const AIR = 4; // degrees C on this road

// physics axes (x forward, y left, z up) to the scene's axes (x right, y up, z back)
const V = p => new THREE.Vector3(-p[1], p[2], -p[0]);

// ---------- scene ----------
let renderer, scene, cam, post, land, plants, props, things, noise, sunLight, shadows, env, road, lights, lamps, solids, marks, limits, scale = +(qs.get('s') || store.get('sharp', 1));
const eyeV = new THREE.Vector3(), mount = new Mount();
// Surroundings for the reflections in paint and glass: the sky picture above, the road and verges below, and a dark band of woods on both sides
function makeEnv(sky, mode) { const night = mode === 2, G = [.95, .85, 4.2][mode], B = [.9, .8, 3.0][mode];
  const s = new THREE.Scene(), m = new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, uniforms: { tS: { value: sky }, uM: { value: mode === 1 ? 9 : 4 } }, vertexShader: 'varying vec3 d; void main() { d = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `varying vec3 d; uniform sampler2D tS; uniform float uM; float h(float x) { return fract(sin(x * 12.9898) * 43758.5453); } float n(float x) { float i = floor(x), f = x - i; return mix(h(i), h(i + 1.0), f * f * (3.0 - 2.0 * f)); }
      void main() { vec3 v = normalize(d); float el = asin(clamp(v.y, -1.0, 1.0)), az = atan(v.x, -v.z); vec3 c = texture2D(tS, vec2(az / 6.2831853 + 0.5, max(0.01, el / 1.5707963))).rgb; c = c * c * uM;
        float wall = abs(sin(az)), t = (0.42 * wall + 0.05) * (0.75 + 0.35 * n(az * 9.0 + 3.0) + 0.18 * n(az * 41.0)); vec3 g = mix(vec3(0.105, 0.10, 0.092), vec3(0.075, 0.072, 0.045), smoothstep(0.25, 0.6, wall)) * ${G.toFixed(2)}; c = el > 0.0 ? mix(vec3(0.17, 0.155, 0.14) * ${B.toFixed(2)}, c, smoothstep(t - 0.05, t + 0.06, el)) : g; gl_FragColor = vec4(c, 1.0); }` });
  s.add(new THREE.Mesh(new THREE.SphereGeometry(50, 48, 24), m)); const p = new THREE.PMREMGenerator(renderer), t = p.fromScene(s, 0.0, 0.1, 100).texture; p.dispose(); return t;
}
const carRoot = new THREE.Group(), wheels = [0, 1, 2, 3].map(() => { const g = new THREE.Group(), spin = new THREE.Group(); g.matrixAutoUpdate = false; g.add(spin); return { g, spin, ang: 0 }; });
let look = null; // { body, handwheel, axis, update }
async function build() {
  const canvas = $('view'); try { renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', depth: false, stencil: false, alpha: false }); } catch (e) { throw new Error('this browser could not start WebGL 2, which the scene needs.'); }
  const gl = renderer.getContext(); if (!gl.getExtension('EXT_color_buffer_float') && !gl.getExtension('EXT_color_buffer_half_float')) throw new Error('this graphics chip cannot draw to the high-range pictures the scene needs.');
  OPT.dots = !q.light; { const x = gl.getExtension('WEBGL_debug_renderer_info'); chip = String(gl.getParameter(x ? x.UNMASKED_RENDERER_WEBGL : gl.RENDERER)).replace(/^ANGLE \(([^,]*, )?/, '').replace(/( Direct3D| \(0x|, D3D|, Unspecified|, OpenGL).*$/, '').slice(0, 60); if (/swiftshader|llvmpipe|basic render|software/i.test(chip)) setTimeout(() => say('The browser is not using your graphics card. Turn on hardware acceleration in its settings', 12), 1500); } renderer.outputColorSpace = THREE.LinearSRGBColorSpace; renderer.toneMapping = THREE.NoToneMapping; renderer.setClearColor(0x808080); renderer.info.autoReset = false;
  scene = new THREE.Scene(); cam = new THREE.PerspectiveCamera(50, 1, 0.12, 7000); await load('Loading the sky and the trees', .04);
  const L = q.light, h = (a, b) => L ? [a, b] : [0, 0], pr = [[1024, 1024], [1024, 1024], [1024, 1024], [1024, 1024], [1024, 1024], [2048, 1024], [2048, 2048], [2048, 1024]].map(p => p.map(v => L ? v / 2 : v));
  const [sky, sky2, sky3, tw, tr, fac, facd, fac2, conc, cards, con, stand, sf, meta, buf, bC, bN, ...pp] = await Promise.all([bitmap('./sky.jpg'), bitmap('./sky2.jpg'), bitmap('./sky3.jpg'), bitmap('./twigs.jpg', ...h(2048, 416)), bitmap('./trees.jpg', ...h(1600, 1280)), bitmap('./fac.jpg', ...h(2048, 1024)), bitmap('./facd.png'), bitmap('./fac2.jpg', ...h(1024, 1048)), bitmap('./conc.jpg'), cut('./cards.jpg', './carda.jpg', L ? .5 : 1), cutPre('./con.jpg', './cona.jpg', L ? .5 : 1), cutPre('./stand.jpg', './standa.jpg', L ? .5 : 1), layers([0, 1, 2, 3].map(i => `./sf${i}.jpg`), 512, true, 4), fetch('./props.json').then(r => r.json()), fetch('./props.bin').then(r => r.arrayBuffer()), layers([0, 1, 2].map(i => `./bc${i}.jpg`), L ? 512 : 1024, true, 4), layers([0, 1, 2].map(i => `./bn${i}.jpg`), L ? 512 : 1024, false, 4), ...pr.flatMap((p, i) => [bitmap(`./pc${i}.jpg`, ...p), bitmap(`./pn${i}.jpg`, ...p)])]);
  const t = { sky: tex(sky, { flip: true }), sky2: tex(sky2, { flip: true }), sky3: tex(sky3, { flip: true }), twigs: tex(tw), trees: tex(tr), fac: tex(fac, { srgb: true, flip: true }), facd: tex(facd, { flip: true }), fac2: tex(fac2, { srgb: true }), con, stand, sf, conc: tex(conc, { srgb: true, repeat: true }), cards, bC, bN, pc: [], pn: [] }; t.sky.wrapS = t.sky2.wrapS = t.sky3.wrapS = THREE.RepeatWrapping; pp.forEach((b, i) => (i % 2 ? t.pn : t.pc).push(tex(b, { srgb: i % 2 === 0, repeat: true, aniso: 4 }))); U.tSky.value = t.sky; noise = U.tNoise.value = noiseTexture(); build.sky = [t.sky, t.sky3, t.sky2]; MIRROR.tStand.value = stand;
  const shade = new THREE.DataTexture(new Uint8Array(1024 * 1024).fill(190), 1024, 1024, THREE.RedFormat); shade.wrapS = shade.wrapT = THREE.RepeatWrapping; shade.minFilter = shade.magFilter = THREE.LinearFilter; shade.needsUpdate = true;
  await load('Laying the road', .24); const looks = await groundLooks(q, shade, stand); holeLook(looks.uniforms); land = new Land(q, looks, shade); const G = built(t, looks.uniforms); things = G; const far = town(t); scene.add(land.group, river(), G, far);
  // the sky itself, drawn last behind everything
  const dome = new THREE.Mesh(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3)), mat({ depthWrite: false, vert: `varying vec3 vD; void main() { vec4 p = inverse(projectionMatrix * mat4(mat3(viewMatrix))) * vec4(position.xy, 1.0, 1.0); vD = p.xyz / p.w; gl_Position = vec4(position.xy, 0.9999999, 1.0); }`, frag: `varying vec3 vD; void main() { vec3 d = normalize(vD); vec3 c = skyLod(d, 0.0); if (uNight > 0.5) { float m = acos(clamp(dot(d, uSunDir), -1.0, 1.0)) * 57.2958; vec4 q = nz(d.xz * 9.0); c += vec3(1.0, 0.93, 0.86) * uSkyK * (900.0 * smoothstep(0.275, 0.25, m) * (0.7 + 0.5 * q.b) + 14.0 * exp(-m * 1.1) + 2.0 * exp(-m * 0.22)); } else if (uSunOn > 0.5) { float m = acos(clamp(dot(d, uSunDir), -1.0, 1.0)) * 57.2958; vec3 s = uSunCol / max(uSunCol.r, 1e-3); c += s * s * (9000.0 * smoothstep(0.28, 0.25, m) + 9.0 * exp(-m * 1.0) * vec3(1.0, 1.15, 1.3) + 1.1 * exp(-m * 0.20)); } vec3 h = skyLod(normalize(vec3(d.x, 0.075, d.z)), 6.5) * vec3(0.97, 1.0, 1.04) * 0.98; float a = exp(-max(0.0, d.y) * 13.0 / max(0.25, uHaze)) * min(1.0, uHaze); gl_FragColor = vec4(mix(c, h, d.y < 0.0 ? 1.0 : a), 1.0); }` })); dome.frustumCulled = false; dome.renderOrder = 2; dome.material.transparent = true; dome.material.blending = THREE.NoBlending; scene.add(dome);
  await load('Growing trees and putting up houses', .36); plants = new Plants(q, t); props = new Props(t, looks.uniforms, meta, buf, q.light); scene.add(plants.group, props.group); post = new Camera(renderer, q); shadows = new SunShadows(renderer, q); shadows.group(G, [0, 1, 2]); shadows.group(far, [2]); shadows.group(props.group, [0, 1, 2]); for (const f of plants.bush) shadows.add(f.mesh, [0, 1]); shadows.add(plants.grass.mesh, [0]); shadows.trees(plants, land); land.group.overrideMaterial = null;
  env = { scene, sun: new THREE.DirectionalLight(0xffffff, 0), maps: [makeEnv(t.sky, 0), makeEnv(t.sky3, 1), makeEnv(t.sky2, 2)] }; sunLight = env.sun; sunLight.visible = false; scene.add(sunLight, sunLight.target, carRoot, ...wheels.map(w => w.g)); return { meta, buf };
}

// ---------- state ----------
let car, auto, mode = 'auto', view = 0, hudOn = true, handbrake = true, holdStart = false, started = false, night = false, sky = 0;
const inp = { t: 0, b: 0, c: 0, h: 1 }, tch = { t: null, b: null, c: null, s: null }, key = {}; let steerT = 0, steerHold = 0, sel = 'D', gearWant = 0;
const LANE = 2.7, START = 10; let warmth = { tyres: 15, oil: 90 }; // the car has been driven here gently, so its tyres are only a little warmer than the air
let pilot = null, circuit = null, track = null, showLine = false, msgNow = '', msgT = 0, moving = false; const pads = new Pads(), rec = { on: false, rows: [], t: 0 };
const say = (m, t = 4) => { msgNow = m; msgT = t; };

function setMode(m) {
  mode = m; document.body.classList.toggle('auto', m === 'auto'); const E = car.ecu; E.manual = m !== 'auto';
  if (m === 'auto') { if (sel === 'S') sel = 'D'; auto = makeDriver(car); auto.select(sel); } else { gearWant = Math.max(1, car.gear); if (car.gear < 0) gearWant = -1; paddle(gearWant); }
  $('mode').textContent = m === 'auto' ? 'Automatic' : 'Sequential'; $('tMode').textContent = m === 'auto' ? 'Automatic' : 'Sequential'; drawGate(); drawKeys();
}
const RANGE = ['P', 'R', 'N', 'D'];
function choose(q) { if (q === 'P' && Math.abs(car.speed) > 1) { say('P only when the car has stopped', 2.5); return; } if (mode === 'auto') { sel = q; auto.select(q); } else { gearWant = q === 'R' ? -1 : q === 'D' ? 1 : 0; sel = q; car.controls.gear = Math.max(1, gearWant); car.ecu.select(q); } drawGate(); }
function setGear(g) { if (mode === 'auto') choose(g > 0 ? 'D' : g < 0 ? 'R' : 'N'); else paddle(g); drawGate(); }
function paddle(g) { gearWant = g; sel = g > 0 ? 'D' : g < 0 ? 'R' : 'N'; car.controls.gear = Math.max(1, g); car.ecu.select(sel); }
function stepGear(d) { if (mode === 'auto') choose(RANGE[clamp(RANGE.indexOf(sel) + d, 0, 3)]); else setGear(clamp(gearWant + d, -1, car.P.drive.gears.length)); }
function drawGate() {
  const g = $('gate'), items = mode === 'auto' ? RANGE.map(q => [q, q]) : [['−', 'dn'], ['+', 'up'], ['N', 0], ['R', -1]]; g.textContent = '';
  for (const [t, v] of items) { const b = document.createElement('button'); b.textContent = t; if (mode === 'auto' ? sel === t : gearWant === v) b.className = 'on'; tap(b, () => typeof v === 'number' ? setGear(v) : v === 'up' ? stepGear(1) : v === 'dn' ? stepGear(-1) : choose(v)); g.append(b); }
}
const here = () => { const f = road.find(car.pos[0], car.pos[1], 5); return f.ok ? f.s : 0; };
// put the car on the road: s metres round the loop, in the right-hand lane, facing along it
async function put(s, o = {}) { if (pilot) stopPilot(); car.reset({ ...pose(((s % W.LEN) + W.LEN) % W.LEN, o.t ?? LANE), running: car.running, ...warmth, ...o }); if (sel === 'P') sel = 'D'; car.wallHit = -9; handbrake = true; steerT = 0; gearWant = 0; inp.t = inp.b = 0; setMode(mode); snap = true; free.on = false; hist.length = 0; acc = 0; limits?.cancel(); await arrive(); }
function reset(o = {}) { return put(here(), o); }
// after a jump the new place has to be built first; the last picture stays up meanwhile
async function arrive() { moving = true; const n = setTimeout(() => { $('wait').hidden = false; }, 250); await land.settle(V(car.pos).add(new THREE.Vector3(0, 1.3, 0))); clearTimeout(n); $('wait').hidden = true; moving = false; post.first = true; land.fresh = true; snap = true; gov.rest(3); }
// places along the loop, metres driven from the start
const PLACES = [['Start, past the town', 10], ['Town across the valley', 100], ['River crossing', 1050], ['Tightest bend, 113 m', null], ['Climb through the pines', 1700], ['The town from the hills', 2160], ['The empty factory', 3700], ['The abandoned hamlet', 4340], ['Concrete slabs', 4720], ['Village on the far slope', 4980]];
{ let k = 0, b = 0; for (let s = 0; s < W.LEN; s += 4) { const c = Math.abs(W.bend(40 - s)); if (c > b) { b = c; k = s; } } PLACES[3][0] = `Tightest bend, ${Math.round(1 / b)} m`; PLACES[3][1] = k - 170; PLACES.sort((a, c) => a[1] - c[1]); }
// ---------- autodrive ----------
function startPilot() {
  if (mode !== 'auto') setMode('auto'); circuit ||= new Loop(); say('Planning the line', 1); pilot = new Pilot(circuit, car, .74); const i = Math.round(here() / W.STEP) % circuit.n, st = pilot.start(i); car.reset({ ...st, running: true, ...warmth }); car.hits = 0; handbrake = false; inp.h = 0; inp.t = inp.b = 0; sel = 'D'; auto = makeDriver(car); auto.select('D'); { const E = car.ecu; pilot.keep = { ...E.set }; E.set = { ...E.presets[2], dsc: 1, mtc: 0 }; E.ran = true; drawSetupM(); }
  track.showLine(showLine ? pilot.path : null); snap = true; free.on = false; hist.length = 0; started = true; $('tAuto').classList.add('on'); drawAuto(); drawGate(); arrive(); say('Autodrive. Touch any pedal, steering or drive key to take over.', 5);
}
function stopPilot(why) { if (!pilot) return; car.ecu.set = pilot.keep; look.screens.lapText = null; pilot = null; drawSetupM(); track.showLine(null); if (view > 2) { view = 0; snap = true; } steerT = car.handAngle / car.handMax; $('tAuto').classList.remove('on'); drawAuto(); msgT = 0; if (why) say(why, 4); }
const VIEWS = ['Chase', 'Driver', 'Dash cam', 'Wheel', 'Roadside', 'Helicopter'], CAMERA = ['pole', 'head', 'dash', 'cup', 'hand', 'drone'];
function setView(v) { view = v; snap = true; free.on = false; drawAuto(); filmLook(); gov.rest(2); }
// every view is filmed by a camera of its own kind, with its own lens, shutter and mount (camera.js, cameras.js)
function filmLook() { if (post) { post.kind = KINDS[CAMERA[view]]; post.first = true; } mount.kind(CAMERA[view]); }
function toggleFilm() { FX.filter = !FX.filter; store.set('film', FX.filter); filmLook(); say(FX.filter ? 'Camera picture on' : 'Camera picture off: as rendered', 1.5); drawSetup(); }
function drawAuto() {
  const b = $('autod'); b.textContent = ''; const but = (t, on, fn, p = b) => { const e = document.createElement('button'); e.textContent = t; if (on) e.className = 'on'; e.addEventListener('click', fn); p.append(e); return e; }, row = () => { const d = document.createElement('div'); d.className = 'row'; b.append(d); return d; }, p = (t, id) => { const e = document.createElement('p'); e.textContent = t; if (id) e.id = id; b.append(e); };
  p(`The car drives the ${(W.LEN / 1000).toFixed(1)} km loop by itself, with the same steering wheel and pedals you use. It uses the whole width of the road.`);
  if (!pilot) but('Start autodrive from here', false, () => { startPilot(); pop(null); }); else but('Stop and take over', false, () => stopPilot('You have control'));
  but(showLine ? 'Hide the planned line' : 'Show the planned line', false, () => { showLine = !showLine; if (pilot) track.showLine(showLine ? pilot.path : null); drawAuto(); });
  p('Camera'); const r = row(); VIEWS.forEach((n, i) => but(n, view === i, () => setView(i), r));
}
const lapTime = t => t === null ? '–' : `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0')}`;
function lapText() { const f = lapTime; look.screens.lapText = [f(pilot.t), f(pilot.last), f(pilot.best)]; return `Lap ${f(pilot.t)}   Last ${f(pilot.last)}   Best ${f(pilot.best)}`; }
const SKIES = ['Day', 'Sunset', 'Night'];
function setSkyTo(m) { sky = m; night = m === 2; lights.lux = [9000, 700, 0.25][m]; U.tSky.value = build.sky[m]; lamps.setMode(m, env); $('tNight').textContent = SKIES[(m + 1) % 3]; plants.sun = m > 0; land.fresh = true; if (post) { post.mode = m; post.first = true; } if (shadows) shadows.done = false; gov.rest(4); drawSetup(); }
const setNight = on => setSkyTo(on ? 2 : 0);
// like a recording: the buttons step aside when the mouse rests
if (!isTouch) { let n = 0; const wake = () => { document.body.classList.remove('idle'); clearTimeout(n); n = setTimeout(() => { if (Object.keys(POPS).every(k => $(k).hidden)) document.body.classList.add('idle'); }, 3500); }; for (const e of ['pointermove', 'pointerdown', 'focusin']) addEventListener(e, wake); wake(); }
const tap = (el, fn) => el.addEventListener('pointerdown', e => { e.preventDefault(); fn(e); });

// ---------- keyboard ----------
const KEYS = () => [['W or ↑', 'Throttle'], ['S or ↓', 'Brake'], ['A D or ← →', 'Steer. Let go and it returns to straight'], ['H', 'Parking brake on or off'], ['F', 'Start the engine'], ['M', 'Automatic (D) or sequential (S)'],
  ...(mode === 'auto' ? [['E and Q', 'Selector along P R N D'], ['1, N, R', 'Forward, neutral, reverse']] : [['E and Q', 'Paddles: gear up, down'], ['1 to 8', 'Choose a gear'], ['N or 0, R', 'Neutral, reverse']]),
  ['U', 'SETUP, M1, M2'], ['O', 'M Setup menu: every drive setting'], ['S + W', 'Launch control: DSC OFF, sequential, first gear, program 3, hold both, let go of S'], ['Z', 'Cruise control on at this speed, or off'], ['[ and ]', 'Cruise speed down, up'], ['X', 'Next page of the control display'], ['Y', 'Autodrive on or off'], ['V', 'Next camera'], ['Drag', 'Move the camera. It returns by itself'], ['Right-drag', 'Slide the camera sideways or up'], ['Wheel', 'Camera closer or further'], ['T', 'Hide or show the readout'], ['P', 'Data: g meter, wheel loads, slip'], ['Backspace', 'Put the car back on the road'], ['G', 'Limits: what the tyres are doing, and a report to send'], ['Space', 'Mark this moment in the report'], ['I', 'Camera picture on, or the plain rendering'], ['K', 'This list']];
const KEYS_EXTRA = [['L', 'Lights: off, side, low beam, automatic'], ['B', 'High beam'], [', and .', 'Indicate left, right'], ['J', 'Hazard lights'], ['C', 'Day, sunset or night']];
function drawKeys() { $('keys').innerHTML = '<dl>' + [...KEYS(), ...KEYS_EXTRA].map(([k, d]) => `<dt>${k}</dt><dd>${d}</dd>`).join('') + '</dl><p>' + cfg.credit + '</p>'; }
addEventListener('keydown', e => {
  if (e.metaKey || e.ctrlKey || e.altKey || !car) return; const k = e.code;
  if (/^(Arrow|Space|Backspace)/.test(k)) e.preventDefault(); if (e.repeat) return; key[k] = true;
  const d = /^(?:Digit|Numpad)([0-8])$/.exec(k); if (d && +d[1] <= car.P.drive.gears.length) setGear(+d[1]);
  ({ KeyE: () => stepGear(1), KeyQ: () => stepGear(-1), KeyN: () => setGear(0), KeyR: () => setGear(-1), KeyM: () => setMode(mode === 'auto' ? 'manual' : 'auto'), KeyV: camera, KeyT: hud, KeyP: panel, KeyK: keys, KeyL: () => { lights.cycle(); drawLights(); }, KeyB: () => { lights.high = !lights.high; drawLights(); }, Comma: () => lights.indicate(1), Period: () => lights.indicate(-1), KeyJ: () => { lights.hazard = !lights.hazard; drawLights(); }, KeyC: () => { setSkyTo((sky + 1) % 3); say(SKIES[sky], 1.5); }, KeyG: () => pop('limits'), Space: () => limits.mark(), KeyI: toggleFilm, KeyO: () => pop('cars'), KeyU: () => preset(), KeyZ: () => cruise(), BracketLeft: () => cruise(-1), BracketRight: () => cruise(1), KeyX: () => page(), KeyY: () => pilot ? stopPilot('You have control') : startPilot(), KeyH: () => { handbrake = !handbrake; }, Backspace: () => reset() }[k] || (() => {}))();
});
addEventListener('keyup', e => { key[e.code] = false; if (e.code === 'Space' && !/TEXTAREA|INPUT/.test(e.target.tagName)) e.preventDefault(); }); addEventListener('blur', () => { for (const k in key) key[k] = false; holdStart = false; });
function camera() { setView((view + 1) % (pilot ? 6 : 4)); say(VIEWS[view] + ' camera', 1.5); }
function preset(i) { const E = car.ecu; i ??= (E.preset + 1) % 3; if (pilot) { say('Autodrive chooses its own settings', 2); return; } E.use(i); if (i === 2 && E.set.dsc === 2) say('M2: DSC OFF, M Traction Control ' + E.set.mtc, 3); else say(PRESETS[i].name, 1.5); drawSetupM(); }
function cruise(d) { const E = car.ecu, C = E.cruise, k = units === 'mph' ? 0.44704 : 1 / 3.6, big = units === 'mph' ? 5 : 10; if (E.set.view > 0) { say('Cruise control works only in M MODE ROAD', 3); return; } if (d) { if (C.on) C.set = Math.max(30 / 3.6, (Math.round(C.set / k / big) + d) * big * k); return; } if (C.on) { C.on = false; return; } if (car.speed < 30 / 3.6) { say('Cruise control needs at least 20 mph', 3); return; } C.on = true; C.set = Math.round(car.speed / k) * k; }
function page(i) { const S = look.screens; S.page = i ?? (S.page + 1) % PAGES.length; S.t[1] = 9; if (view !== 1) say('Control display: ' + PAGES[S.page], 1.5); drawSetup(); }
function hud() { hudOn = !hudOn; $('hud').hidden = !hudOn; $('tHud').textContent = hudOn ? 'Hide' : 'Show'; }
function panel() { if (!hudOn) hud(); $('panel').hidden = !$('panel').hidden; $('tPanel').classList.toggle('on', !$('panel').hidden); }
const POPS = { cars: 'tCar', keys: 'tKeys', lamps: 'tLamps', tests: 'tTests', autod: 'tAuto', setup: 'tSetup', limits: 'tLimits' };
function pop(id) { const top = $('tools').offsetHeight + $('tools').offsetTop + 6; for (const k in POPS) { const show = k === id && $(k).hidden; $(k).hidden = !show; if (!isTouch) { $(k).style.top = top + 'px'; $(k).style.maxHeight = `calc(100% - ${top + 10}px)`; } $(POPS[k]).classList.toggle('on', show); } if (id === 'limits') limits.draw(true); if (id === 'tests') drawTests(); }
function keys() { pop('keys'); }
function drawLights() {
  const box = $('lamps'); box.textContent = ''; const row = (name, items) => { const d = document.createElement('div'); d.className = 'row'; d.setAttribute('role', 'group'); d.setAttribute('aria-label', name); const s = document.createElement('span'); s.textContent = name; d.append(s); for (const [t, on, fn] of items) { const b = document.createElement('button'); b.textContent = t; if (on) b.className = 'on'; tap(b, () => { fn(); drawLights(); }); d.append(b); } box.append(d); };
  row('Switch', ['Off', 'Side', 'Low', 'Auto'].map((n, i) => [n, lights.knob === i, () => { lights.knob = i; }]));
  row('Beam', [['Low', !lights.high, () => { lights.high = false; }], ['High', lights.high, () => { lights.high = true; }]]);
  row('Signal', [['Left', lights.stalk === 1, () => lights.indicate(1)], ['Hazard', lights.hazard, () => { lights.hazard = !lights.hazard; }], ['Right', lights.stalk === -1, () => lights.indicate(-1)]]);
}
// M Setup: the same choices as in the car
function drawSetupM() {
  const b = $('cars'), E = car.ecu, S = E.set, y = b.scrollTop; b.textContent = ''; const row = (name, items) => { const d = document.createElement('div'); d.className = 'row'; d.setAttribute('role', 'group'); d.setAttribute('aria-label', name); const t = document.createElement('span'); t.textContent = name; d.append(t); for (const [n, on, fn] of items) { const e = document.createElement('button'); e.textContent = n; if (on) e.className = 'on'; e.setAttribute('aria-pressed', !!on); e.addEventListener('click', () => { fn(); drawSetupM(); }); d.append(e); } b.append(d); return d; }, p = t => { const e = document.createElement('p'); e.textContent = t; b.append(e); };
  const set = k => MENU[k].map((n, i) => [n, S[k] === i, () => { if (pilot) { say('Autodrive chooses its own settings', 2); return; } E.change(k, i); }]);
  row('Settings', PRESETS.map((q, i) => [q.name, E.preset === i, () => preset(i)])); row('Engine', set('engine')); row('Drivelogic', set('logic')); row('Chassis', set('chassis')); row('Steering', set('steering')); row('Brake', set('brake')); row('DSC', set('dsc')); row('M Traction', set('mtc')).classList.add('many'); row('M Mode', set('view'));
  row('Store in', [1, 2].map(i => ['M' + i, false, () => { E.store(i); store.set('presets', E.presets); say('Stored in M' + i, 2); }])); row('Auto Hold', [['Off', !E.autoHold, () => { E.autoHold = false; }], ['On', E.autoHold, () => { E.autoHold = true; }]]);
  p('M Traction Control works with DSC OFF: 10 helps most, 0 not at all. Cruise control and collision warning follow M Mode, as in the car: SPORT ends cruise control, TRACK also ends collision braking.'); b.scrollTop = y;
}
function setUnits(u) { units = u; look.screens.units = u; $('unit').textContent = u; store.set('units', u); drawSetup(); }
function drawSetup(note) {
  const b = $('setup'); b.textContent = ''; const p = t => { const e = document.createElement('p'); e.textContent = t; b.append(e); }, but = (t, on, fn) => { const e = document.createElement('button'); e.textContent = t; if (on) e.className = 'on'; e.addEventListener('click', fn); b.append(e); };
  p('Speed in'); but('mph', units === 'mph', () => setUnits('mph')); but('km/h', units === 'km/h', () => setUnits('km/h'));
  p('Control display, in the middle of the dashboard'); PAGES.forEach((n, i) => but(n, look.screens.page === i, () => page(i))); but('Head-up display', look.screens.showHud, () => { look.screens.showHud = !look.screens.showHud; drawSetup(); });
  p('Temperatures'); but('Everything cold, as after a night outside', false, () => { warmth = { oil: AIR, tyres: AIR }; reset(); say('Cold engine, cold tyres. The red line starts lower', 4); }); but('As after a gentle drive (usual)', false, () => { warmth = { oil: 90, tyres: 15 }; reset(); }); but('Hot tyres, as after hard driving', false, () => { warmth = { oil: 95, tyres: 60 }; reset(); });
  p('Picture'); but('Camera picture', FX.filter, toggleFilm); but('Text in the picture', FX.stamp, () => { FX.stamp = !FX.stamp; drawSetup(); }); but('Dirt on the glass', FX.dirt, () => { FX.dirt = !FX.dirt; drawSetup(); }); { const l = document.createElement('label'); l.className = 'rng'; l.innerHTML = '<span>Camera flaws</span><input type="range" min="0" max="1.4" step=".05">'; const r = l.lastChild; r.value = FX.flaw; r.addEventListener('input', () => { FX.flaw = +r.value; store.set('flaw', FX.flaw); }); b.append(l); } but('Hold 30 frames a second', FX.lock30, () => { FX.lock30 = !FX.lock30; store.set('lock30', FX.lock30); drawSetup(); }); but('Adjusts itself to keep 30', FX.auto, () => { FX.auto = !FX.auto; drawSetup(); }); if (!q.light) but('Light bouncing between things', bounceOn, () => { bounceOn = !bounceOn; gov.use(); drawSetup(); }); but('Frames per second on screen', fpsOn, () => { fpsOn = !fpsOn; store.set('fps', fpsOn); drawSetup(); }); but('Mirrors', mirrorsOn, () => { mirrorsOn = !mirrorsOn; store.set('mirrors', mirrorsOn); drawSetup(); });
  { const l = document.createElement('label'); l.className = 'rng'; l.innerHTML = '<span>Recording size</span><input type="range" min=".5" max="1" step=".05">'; const r = l.lastChild; r.value = scale; r.addEventListener('input', () => { scale = +r.value; store.set('sharp', scale); size(); }); b.append(l); const l2 = document.createElement('label'); l2.className = 'rng'; l2.innerHTML = '<span>Haze</span><input type="range" min="0" max="3" step=".05">'; const r2 = l2.lastChild; r2.value = U.uHaze.value; r2.addEventListener('input', () => { U.uHaze.value = +r2.value; }); b.append(l2); }
  but(q.light ? 'Switch to full detail (reloads)' : 'Switch to light detail (reloads)', false, () => { store.set('quality', q.light ? 'full' : 'light'); const u = new URL(location.href); u.searchParams.delete('q'); location.href = u; });
  p('Wheel, pedals or game controller'); p(note || (pads.pad() ? `Connected: ${pads.pad().id.slice(0, 60)}` : 'None seen. Connect one and press any of its buttons. A standard controller then works at once: left stick, triggers, shoulder buttons for gears.'));
  if (pads.step === null) but('Set up a steering wheel', false, () => drawSetup(pads.begin())); else but('Next', true, () => drawSetup(pads.next())); if (pads.map) but('Forget the wheel setup', false, () => { pads.forget(); drawSetup(); });
  p(`Record the drive: 50 readings a second, up to 10 minutes${rec.rows.length ? `. ${(rec.rows.length / 50).toFixed(0)} s held` : ''}`); but(rec.on ? 'Stop recording' : 'Start recording', rec.on, () => { rec.on = !rec.on; if (rec.on) rec.rows = []; drawSetup(); }); if (rec.rows.length && !rec.on) but('Save as CSV', false, saveCsv);
}
const COLS = 'time_s,x_m,y_m,speed_kmh,g_forward,g_left,g_up,yaw_rate_deg_s,rpm,gear,boost_bar,throttle,brake,converter_slip_rpm,handwheel_deg,load_FL_N,load_FR_N,load_RL_N,load_RR_N,slip_FL,slip_FR,slip_RL,slip_RR,angle_FL_deg,angle_FR_deg,angle_RL_deg,angle_RR_deg,travel_FL_mm,travel_FR_mm,travel_RL_mm,travel_RR_mm,tyre_FL_C,tyre_FR_C,tyre_RL_C,tyre_RR_C,brake_FL_C,brake_FR_C,brake_RL_C,brake_RR_C,ABS,TC,ESC';
function record(dt) { if (!rec.on || (rec.t += dt) < 0.02) return; rec.t = 0; const T = car.tel, c = car.controls, e = car.ecu; rec.rows.push([car.time, car.pos[0], car.pos[1], car.speed * 3.6, ...T.acc, car.yawRate * 57.2958, car.rpm, car.gear, T.boost || 0, c.throttle, c.brake, T.clutchSlip * 9.5493, car.handAngle * 57.2958, ...T.Fz, ...T.slip, ...T.alpha, ...T.travel.map(v => v * 1000), ...car.Tsurf, ...car.Tdisc.map(v => v - 273.15), e && e.absOn ? 1 : 0, e && e.tcOn ? 1 : 0, e && e.escOn ? 1 : 0].map(v => +v.toFixed(4)).join()); if (rec.rows.length >= 30000) { rec.on = false; drawSetup(); } }
function saveCsv() { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([COLS + '\n' + rec.rows.join('\n')], { type: 'text/csv' })); a.download = 'winter-drive.csv'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); }
function drawTests() { const b = $('tests'), H = here(); b.innerHTML = '<p>Put the car somewhere on the loop.</p>'; for (const [n, s] of PLACES) { const e = document.createElement('button'); e.innerHTML = `<b>${n}</b><i>${(s / 1000).toFixed(1)} km round</i>`; e.addEventListener('click', () => { put(s); pop(null); }); b.append(e); } const c = document.createElement('canvas'); c.width = 560; c.height = 640; c.className = 'map'; b.append(c); drawMap(c, H); }
function drawMap(c, s) { const x = c.getContext('2d'), k = c.width / 2150, mx = X => (X + 1990) * k, mz = Z => (Z + 1500) * k; x.fillStyle = 'rgba(232,232,226,.4)'; for (const b of W.TOWN) x.fillRect(mx(b[0]) - 3, mz(b[1]) - 3, 6, 6); x.lineWidth = 5; x.strokeStyle = '#a9aba6'; x.beginPath(); for (let m = 0; m <= W.LEN; m += 25) { const p = W.at(40 - m); x.lineTo(mx(p.x), mz(p.z)); } x.stroke(); const p = W.at(40 - s); x.fillStyle = '#e2a63b'; x.beginPath(); x.arc(mx(p.x), mz(p.z), 11, 0, 7); x.fill(); }
for (const [id, fn] of [['tMode', () => setMode(mode === 'auto' ? 'manual' : 'auto')], ['tCam', camera], ['tPanel', panel], ['tHud', hud], ['tReset', () => reset()], ['tKeys', keys], ['tCar', () => pop('cars')], ['tLamps', () => pop('lamps')], ['tTests', () => pop('tests')], ['tLimits', () => pop('limits')], ['tAuto', () => { drawAuto(); pop('autod'); }], ['tSetup', () => { drawSetup(); pop('setup'); }], ['tNight', () => setSkyTo((sky + 1) % 3)]]) { $(id).addEventListener('click', e => { fn(); e.currentTarget.blur(); }); }

// ---------- touch ----------
function slider(el, k) {
  const set = e => { const r = el.getBoundingClientRect(); tch[k] = clamp((r.bottom - 14 - e.clientY) / (r.height - 30), 0, 1); }; let id = null;
  el.addEventListener('pointerdown', e => { e.preventDefault(); id = e.pointerId; el.setPointerCapture(id); set(e); });
  el.addEventListener('pointermove', e => { if (e.pointerId === id) set(e); });
  for (const n of ['pointerup', 'pointercancel']) el.addEventListener(n, e => { if (e.pointerId === id) { id = null; tch[k] = null; } });
}
slider($('sT'), 't'); slider($('sB'), 'b');
{ // steering strip: slide from where you touch; fine near the middle, full lock at the ends. Letting go frees the wheel.
  const el = $('wheel'); let id = null, x0 = 0, s0 = 0; const inv = s => Math.sign(s) * Math.pow(Math.abs(s), 1 / 1.7), cur = x => Math.sign(x) * Math.pow(Math.abs(x), 1.7);
  el.addEventListener('pointerdown', e => { e.preventDefault(); id = e.pointerId; el.setPointerCapture(id); x0 = e.clientX; s0 = inv(car.handAngle / car.handMax); tch.s = cur(s0); });
  el.addEventListener('pointermove', e => { if (e.pointerId === id) tch.s = cur(clamp(s0 - (e.clientX - x0) / (el.clientWidth * 0.5), -1, 1)); });
  for (const n of ['pointerup', 'pointercancel']) el.addEventListener(n, e => { if (e.pointerId === id) { id = null; tch.s = null; } });
}
$('bStart').addEventListener('pointerdown', e => { e.preventDefault(); holdStart = true; }); for (const n of ['pointerup', 'pointercancel', 'pointerleave']) $('bStart').addEventListener(n, () => { holdStart = false; });
tap($('bHand'), () => { handbrake = !handbrake; });
for (const n of ['gesturestart', 'gesturechange', 'dblclick', 'contextmenu']) document.addEventListener(n, e => e.preventDefault(), { passive: false });
document.addEventListener('touchmove', e => { if (!e.target.closest('#keys, #tests, #cars, #autod, #setup, #limits')) e.preventDefault(); }, { passive: false });

// Turn keys and fingers into pedal positions at human speeds. These are the driver's limbs, not driving aids.
function controls(dt) {
  const c = car.controls, go = (v, to, up, dn) => v + clamp(to - v, -dn * dt, up * dt), K = (...a) => a.some(k => key[k]);
  inp.t = tch.t !== null ? go(inp.t, tch.t, 8, 8) : go(inp.t, K('KeyW', 'ArrowUp') ? 1 : 0, 1.7, 4);
  inp.b = tch.b !== null ? go(inp.b, tch.b, 6, 8) : go(inp.b, K('KeyS', 'ArrowDown') ? 1 : 0, 1.5, 4);
  inp.h = go(inp.h, handbrake ? 1 : 0, 4, 6); const pd = padNow;
  if (pilot) { // the robot has the wheel until you touch something
    if (K('KeyW', 'KeyS', 'KeyA', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight') || tch.t !== null || tch.b !== null || tch.s !== null || (pd && pd.active && (pd.throttle > 0.2 || pd.brake > 0.2))) stopPilot('You have control');
    else { const u = pilot.update(dt); c.hands = true; c.steer = u.steer; steerT = u.steer; inp.t = u.throttle; inp.b = u.brake; c.handbrake = inp.h; c.starter = false; auto.update(u.throttle, u.brake, dt); if (car.wallHit > (pilot.lastHit ?? 0) + 1) pilot.hits = (pilot.hits || 0) + 1; if (car.wallHit > 0) pilot.lastHit = Math.max(pilot.lastHit ?? 0, car.wallHit);
      if (pilot.stuck > 3 || car.up < 0.3) { const i = pilot.i; pilot.stuck = 0; car.reset({ ...pilot.start((i + 6) % circuit.n), running: true, ...warmth }); auto = makeDriver(car); auto.select('D'); snap = true; say('It got stuck, so it was put back on the road', 4); } return; } }
  if (pd && pd.active) { if (!K('KeyW', 'ArrowUp') && tch.t === null) inp.t = pd.throttle; if (!K('KeyS', 'ArrowDown') && tch.b === null) inp.b = pd.brake; }
  const L = K('KeyA', 'ArrowLeft'), R = K('KeyD', 'ArrowRight');
  if (tch.s !== null) { steerT = go(steerT, tch.s, 2.4, 2.4); c.hands = true; }
  else if (pd && pd.active && L === R) { steerT = pd.wheel ? pd.steer : go(steerT, pd.steer / (1 + Math.abs(car.speed) / 14), 2.0, 2.0); c.hands = true; steerHold = 0; }
  else if (L !== R) { // hands move slowly at first, then faster, and more gently at speed
    if (!steerHold) steerT = car.handAngle / car.handMax; steerHold += dt; const dir = L ? 1 : -1, against = steerT * dir < 0 ? 1.8 : 1;
    const rate = (0.28 + 1.5 * Math.min(1, steerHold / 0.7)) * against / (1 + Math.abs(car.speed) / 9); steerT = clamp(steerT + dir * rate * dt, -1, 1); c.hands = true;
  } else { steerHold = 0; steerT = go(steerT, 0, 1.2, 1.2); c.hands = true; } // hands bring the wheel back to straight
  c.steer = steerT; c.handbrake = inp.h; c.starter = K('KeyF') || holdStart;
  if (inp.t > 0.05 && (sel === 'D' || sel === 'R') && car.running) handbrake = false; // the parking brake lets go by itself when you drive off, as in the car
  c.throttle = inp.t; c.brake = inp.b; if (mode !== 'auto') { if (gearWant > 0) gearWant = c.gear; if (!car.running && !started && inp.t > 0.05) c.starter = true; }
}


// ---------- cameras ----------
// Drag to put the camera anywhere around the car. It stays there for 15 s after the last touch, then glides back over 15 s.
const HOLD = 15, BACK = 15;
let snap = true; const chase = { yaw: 0 };
// a: sideways angle, e: height angle, d: distance, x y z: slid by (metres ahead, left, up), l: how far ahead of the car it looks, m: look up or down
const free = { on: false, t: 0, now: null, goal: null, head: { a: 0, e: 0, f: 0 }, headGoal: { a: 0, e: 0, f: 0 }, down: 0 };
const glide = t => { t = clamp(t, 0, 1); return t * t * t * (t * (6 * t - 15) + 10); }, near = (v, a) => v + 2 * Math.PI * Math.round((a - v) / (2 * Math.PI)); // eases away from rest and into rest
function base() { const c = cfg.chase, d = c.back, h = c.up - 0.6; return { a: Math.PI, e: Math.atan2(h, d), d: Math.hypot(d, h), x: 0, y: 0, z: 0, l: 4, m: c.look - 0.6 }; }
function grab() { if (!free.on) { free.on = true; free.now = base(); free.goal = { ...free.now, l: 0, m: 0 }; free.head = { a: 0, e: 0, f: 0 }; free.headGoal = { a: 0, e: 0, f: 0 }; } else if (free.t > HOLD) { free.goal = { ...free.now, l: 0, m: 0 }; free.headGoal = { ...free.head }; } free.t = 0; }
function orbit(dx, dy) { if (view > 2) return; grab(); if (view) { free.headGoal.a = clamp(free.headGoal.a + dx * 0.004, -2.4, 2.4); free.headGoal.e = clamp(free.headGoal.e + dy * 0.004, -0.9, 0.9); return; } free.goal.a -= dx * 0.006; free.goal.e = clamp(free.goal.e + dy * 0.005, -0.25, 1.54); }
function slide(dx, dy) { if (view > 0) return; grab(); const g = free.goal, k = g.d * 0.0012, sa = Math.sin(g.a), ca = Math.cos(g.a), se = Math.sin(g.e); g.x += (-dx * sa + dy * ca * se * -1) * k; g.y += (dx * ca - dy * sa * se) * k; g.z = clamp(g.z + dy * Math.cos(g.e) * k, -0.5, 30); const r = Math.hypot(g.x, g.y); if (r > 40) { g.x *= 40 / r; g.y *= 40 / r; } }
function zoom(f) { if (view > 2) return; grab(); if (view) free.headGoal.f = clamp(free.headGoal.f + (f - 1) * 45, -32, 25); else free.goal.d = clamp(free.goal.d * f, 1.4, 90); }
{
  const el = $('view'), pts = new Map(); let gap = 0;
  el.addEventListener('contextmenu', e => e.preventDefault());
  el.addEventListener('pointerdown', e => { e.preventDefault(); el.setPointerCapture(e.pointerId); pts.set(e.pointerId, { x: e.clientX, y: e.clientY, pan: e.button > 0 || e.shiftKey }); free.down = pts.size; gap = 0; });
  el.addEventListener('pointermove', e => { const p = pts.get(e.pointerId); if (!p || !car) return; const dx = e.clientX - p.x, dy = e.clientY - p.y; p.x = e.clientX; p.y = e.clientY;
    if (pts.size === 1) { if (dx || dy) p.pan ? slide(dx, dy) : orbit(dx, dy); }
    else if (pts.size === 2) { const [a, b] = [...pts.values()], g = Math.hypot(a.x - b.x, a.y - b.y); slide(dx / 2, dy / 2); if (gap > 20 && g > 20) zoom(gap / g); gap = g; } });
  for (const n of ['pointerup', 'pointercancel']) el.addEventListener(n, e => { pts.delete(e.pointerId); free.down = pts.size; gap = 0; });
  el.addEventListener('wheel', e => { e.preventDefault(); if (car) zoom(Math.exp(clamp(e.deltaY, -240, 240) * 0.0012)); }, { passive: false });
}

function place(dt) {
  const R = quatToMat(car.q), T = car.tel, ex = acc; // carry the picture forward by the unused part of a step
  const o = car.pos.map((p, i) => p + car.vel[i] * ex), org = [0, 1, 2].map(i => o[i] - (R[i * 3] * car.cg[0] + R[i * 3 + 1] * car.cg[1] + R[i * 3 + 2] * car.cg[2]));
  carRoot.position.copy(V(org));
  const X = V([R[1], R[4], R[7]]), Y = V([R[2], R[5], R[8]]), Z = V([R[0], R[3], R[6]]); carRoot.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(X, Y, Z));
  for (let i = 0; i < 4; i++) { const w = wheels[i]; if (!T.hubs[i]) continue;
    const a = V(T.axles[i]).normalize(), up = Math.abs(a.y) > 0.9 ? Y : new THREE.Vector3(0, 1, 0), z = new THREE.Vector3().crossVectors(a, up).normalize(), y = new THREE.Vector3().crossVectors(z, a), h = V(T.hubs[i].map((p, k) => p + car.vel[k] * ex));
    if (z.dot(Z) < 0) { z.negate(); y.negate(); }
    w.g.matrix.makeBasis(a, y, z).setPosition(h); w.ang = (w.ang + car.ws[i] * dt) % (2 * Math.PI); w.spin.rotation.x = w.ang; }
  if (look.handwheel) look.handwheel.quaternion.setFromAxisAngle(look.axis, -car.handAngle);
  look.update(car, lights, dt, view);
  if (free.on) { free.t = free.down ? Math.min(free.t, 0) : free.t + dt; if (free.t >= HOLD + BACK) free.on = false; }
  const s = free.on ? 1 - glide((free.t - HOLD) / BACK) : 0, ease = 1 - Math.exp(-dt * 11);
  const c = V(o); sunLight.position.copy(c).addScaledVector(U.uSunDir.value, 30); sunLight.target.position.copy(c); sunLight.target.updateMatrixWorld();
  if (view > 2) track.place(cam, view, car, o, here(), dt, snap);
  else if (view > 0) { // driver's eye, or a dash camera stuck to the windscreen below the mirror
    const dash = view === 2, eye = new THREE.Vector3(...(dash ? [0.0, 1.175, 0.50] : cfg.eye)), f = $('view').clientWidth / $('view').clientHeight; cam.fov = dash ? 66 : f > 1.9 ? 54 : 62; if (FX.filter) eye.add(mount.lean); const h = free.head;
    if (free.on) { if (free.t <= HOLD) for (const k in h) h[k] += (free.headGoal[k] - h[k]) * ease; cam.fov = clamp(cam.fov + h.f * s, 18, 90); }
    look.body.updateWorldMatrix(true, false); cam.position.copy(look.body.localToWorld(eye)); cam.quaternion.copy(carRoot.quaternion).multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler((dash ? -0.07 : cfg.tilt) + (free.on ? h.e * s : 0), Math.PI + (free.on ? h.a * s : 0), 0, 'YXZ')));
  } else {
    let yaw = Math.atan2(R[3], R[0]); const v = car.speed, sp = Math.hypot(car.vel[0], car.vel[1]);
    if (sp > 4 && v > 0) { const vy = Math.atan2(car.vel[1], car.vel[0]); yaw += 0.55 * Math.atan2(Math.sin(vy - yaw), Math.cos(vy - yaw)); }
    if (snap) chase.yaw = yaw; chase.yaw += Math.atan2(Math.sin(yaw - chase.yaw), Math.cos(yaw - chase.yaw)) * (1 - Math.exp(-dt * 5));
    const cy = Math.cos(chase.yaw), sy = Math.sin(chase.yaw), ground = (x, y) => road.height(x, y, 7); cam.fov = 46;
    const m = cfg.chase.mid, at = [org[0] + R[0] * m, org[1] + R[3] * m], B = base(); let q = B;
    if (free.on) { const n = free.now; if (free.t <= HOLD) for (const k in n) n[k] += (free.goal[k] - n[k]) * ease; q = {}; B.a = near(B.a, n.a); for (const k in B) q[k] = B[k] + (n[k] - B[k]) * s; }
    if (snap) chase.z = org[2]; chase.z += (org[2] - chase.z) * (1 - Math.exp(-dt * 9)); const base0 = chase.z; const pt = (f, l, z) => [at[0] + cy * f - sy * l, at[1] + sy * f + cy * l, z], ce = Math.cos(q.e), eyeAt = pt(q.x + q.d * ce * Math.cos(q.a), q.y + q.d * ce * Math.sin(q.a), 0.6 + q.z + q.d * Math.sin(q.e));
    cam.position.copy(V([eyeAt[0], eyeAt[1], Math.max(eyeAt[2] + base0, 0.25 + ground(eyeAt[0], eyeAt[1]))])); cam.lookAt(V(pt(q.x + q.l, q.y, 0.6 + base0 + q.z + q.m)));
  }
  if (snap) post.first = true; snap = false; lamps.film = FX.filter; cam.near = view > 3 ? 1 : view === 1 || view === 2 ? 0.06 : 0.12; cam.updateProjectionMatrix(); cam.updateMatrixWorld(); carRoot.updateMatrixWorld(); lamps.update(cam, Y, dt); U.uCar.value.copy(carRoot.matrixWorld).invert(); U.uCarOn.value = 1; { const f = road.find(car.pos[0], car.pos[1], 5); if (f.ok) { scene.environmentRotation.y = Math.atan2(-f.hx, -f.hz); const p = V(car.pos), r = MIRROR.uRoad.value.set(f.hx, f.hz, -f.hz, f.hx); MIRROR.uRoadP.value.set(p.x - r.z * f.t, road.height(car.pos[0], car.pos[1], 5), p.z - r.w * f.t, f.s); const op = (d, k) => { const v = 40 - f.s - d, [x, z] = W.pos(v, k * 18); return (1 - W.open(v, k)) * W.forest(x, z) * .92; }; MIRROR.uWall.value.set(op(0, -1), op(0, 1), 13, 13); MIRROR.uWallA.value.set(op(45, -1), op(45, 1), op(90, -1), op(90, 1)); } } MIRROR.uIn.value = view === 1 || view === 2 ? 1 : 0;
  if (FX.filter) { mount.hand(dt, cam.fov); const a = mount.ang; cam.rotateY(a[2]); cam.rotateX(a[0]); cam.rotateZ(a[1]); cam.updateMatrixWorld(); }
}

// ---------- mirrors ----------
let turn = 0, mirrorsOn = store.get('mirrors', true); function mirrors() { // one of the three each frame, seen only from the driver's seat
  if (view !== 1 || !mirrorsOn) return; const M = look.mirrors[turn = (turn + 1) % 3], hid = [carRoot, ...wheels.map(w => w.g), ...Object.values(lamps.zones).map(z => z.glare)], was = hid.map(o => o.visible); hid.forEach(o => { o.visible = false; });
  M.cam.updateWorldMatrix(true, false); eyeV.copy(U.uEye.value); const px = U.uPx.value; U.uEye.value.setFromMatrixPosition(M.cam.matrixWorld); U.uPx.value = 2 * Math.tan(M.cam.fov * Math.PI / 360) / M.rt.height; renderer.setRenderTarget(M.rt); renderer.clear(); renderer.render(scene, M.cam); renderer.setRenderTarget(null); U.uEye.value.copy(eyeV); U.uPx.value = px; hid.forEach((o, i) => { o.visible = was[i]; });
}
// ---------- readout ----------
const NAMES = ['Front left', 'Front right', 'Rear left', 'Rear right']; $('wheels').innerHTML = NAMES.map(n => `<tr><td>${n}</td>${'<td></td>'.repeat(8)}</tr>`).join(''); const cells = [...$('wheels').rows].map(r => [...r.cells].slice(1));
let ht = 0;
function trace() { // suspension movement over the last six seconds, up = compressed
  const c = $('trace'), g = c.getContext('2d'), w = c.width, h = c.height; g.clearRect(0, 0, w, h); g.strokeStyle = 'rgba(243,239,228,.25)'; g.beginPath(); g.moveTo(0, h / 2); g.lineTo(w, h / 2); g.stroke(); g.lineWidth = 2;
  ['#8fb3c9', '#e2a63b', '#7fb685', '#d9604c'].forEach((col, i) => { g.strokeStyle = col; g.beginPath(); hist.forEach((t, k) => { const x = w - (hist.length - k) * w / 300, y = h / 2 - t[i] / 0.11 * h / 2; k ? g.lineTo(x, y) : g.moveTo(x, y); }); g.stroke(); }); g.lineWidth = 1;
}
const gm = { trail: [], peak: [0, 0, 0, 0] }; // peak: forward, braking, left, right
function gmeter(T) {
  const show = !$('panel').hidden, a = T.acc[0], l = T.acc[1], P = gm.peak; if (car.time < 1) P.fill(0); if (Math.abs(a) < 3 && Math.abs(l) < 3) { P[0] = Math.max(P[0], a); P[1] = Math.max(P[1], -a); P[2] = Math.max(P[2], l); P[3] = Math.max(P[3], -l); } gm.trail.push([l, a]); if (gm.trail.length > 45) gm.trail.shift(); if (!show) return;
  const c = $('gm'), g = c.getContext('2d'), wd = c.width, m = wd / 2, top = Math.max(1, Math.ceil(Math.max(...P) * 2) / 2), k = (m - 26) / top; g.clearRect(0, 0, wd, wd); g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = '600 17px system-ui,sans-serif';
  for (let r = 0.5; r <= top + 0.01; r += 0.5) { g.strokeStyle = r % 1 ? 'rgba(243,239,228,.16)' : 'rgba(243,239,228,.38)'; g.lineWidth = 1.5; g.beginPath(); g.arc(m, m, r * k, 0, 7); g.stroke(); if (r % 1 === 0 || top < 1.6) { g.fillStyle = 'rgba(243,239,228,.55)'; g.font = '500 13px system-ui,sans-serif'; g.fillText(r.toFixed(1), m + r * k * 0.71 + 9, m + r * k * 0.71 + 7); } } g.strokeStyle = 'rgba(243,239,228,.22)'; g.beginPath(); g.moveTo(26, m); g.lineTo(wd - 26, m); g.moveTo(m, 26); g.lineTo(m, wd - 26); g.stroke();
  // the dot moves the way your body is pushed: back when accelerating, outward in a bend
  gm.trail.forEach(([x, y], i) => { g.fillStyle = `rgba(226,166,59,${i / 45 * 0.5})`; g.beginPath(); g.arc(m + x * k, m + y * k, 3, 0, 7); g.fill(); }); g.fillStyle = '#ffd27a'; g.beginPath(); g.arc(m + clamp(l, -top, top) * k, m + clamp(a, -top, top) * k, 8, 0, 7); g.fill(); g.fillStyle = '#f3efe4'; g.font = '650 17px system-ui,sans-serif'; g.fillText(P[1].toFixed(2), m, 13); g.fillText(P[0].toFixed(2), m, wd - 12); g.fillText(P[3].toFixed(2), 21, m - 12); g.fillText(P[2].toFixed(2), wd - 21, m - 12); $('gnow').textContent = `${Math.hypot(a, l).toFixed(2)} g`;
}
function readout(dt) {
  if (isTouch) { $('sT').firstChild.style.height = inp.t * 100 + '%'; $('sB').firstChild.style.height = inp.b * 100 + '%'; $('wheel').firstChild.style.left = 50 - 40 * Math.sign(car.handAngle) * Math.pow(Math.abs(car.handAngle / car.handMax), 1 / 1.7) + '%'; }
  if ((ht += dt) < 0.066) return; ht = 0; const T = car.tel, c = car.controls, E = car.ecu, g = car.gear === 0 ? 'N' : car.gear < 0 ? 'R' : car.gear;
  $('spd').textContent = Math.round(Math.abs(car.speed) * (units === 'mph' ? 2.236936 : 3.6)); $('rpm').textContent = Math.max(0, Math.round(car.rpm / 10) * 10); $('gear').textContent = look.screens.gearText(car);
  $('revbar').firstChild.style.width = clamp(car.rpm / cfg.rev * 100, 0, 100) + '%'; $('revbar').classList.toggle('hot', car.rpm > cfg.red); $('bB').style.width = c.brake * 100 + '%'; $('bT').style.width = c.throttle * 100 + '%'; $('bS').style.left = `calc(${50 - 47 * car.handAngle / car.handMax}% - 2px)`;
  if (pilot) { $('lap').hidden = false; $('lap').textContent = lapText(); } else $('lap').hidden = true; gmeter(T);
  for (const [k, v] of [['abs', E.absOn], ['tc', E.tcOn || E.escOn], ['esc', E.set.dsc === 2], ['mdm', E.set.dsc === 1], ['cc', E.cruise.on], ['hold', E.holdP > 0], ['fcm', E.fcm.state > 0]]) $('k_' + k).classList.toggle('lit', !!v);
  if (!$('panel').hidden) { for (let i = 0; i < 4; i++) [T.Fz[i].toFixed(0), (T.slip[i] * 100).toFixed(1), T.alpha[i].toFixed(1), (T.travel[i] * 1000).toFixed(0), T.camber[i].toFixed(1), Math.round(T.use[i] * 100) + '%', car.Tsurf[i].toFixed(0), (car.Tdisc[i] - 273).toFixed(0)].forEach((t, k) => { cells[i][k].textContent = t; });
    $('gs').textContent = `Sideways ${(Math.abs(T.acc[1])).toFixed(2)} g ${Math.abs(T.acc[1]) < 0.02 ? '' : T.acc[1] > 0 ? 'left' : 'right'}   ${T.acc[0] < 0 ? 'Braking' : 'Forward'} ${Math.abs(T.acc[0]).toFixed(2)} g   Up ${T.acc[2].toFixed(2)} g   Gearbox input ${Math.abs(T.clutchT || 0).toFixed(0)} N m`; $('gs').textContent += `\nBoost ${T.charge.toFixed(2)} bar   Diff lock ${Math.abs(T.lock || 0).toFixed(0)} N m   Dampers ${E.damp.map(d => Math.round(d * 100)).join(' ')} %   Tyres ${car.press.map(p => (p / 1e5).toFixed(2)).join(' ')} bar   Oil ${car.Toil.toFixed(0)} °C   Under the tyres: ${[...new Set(road.seen.map(s => s.name))].join(', ')}`; trace(); }
  for (const k of ['turn', 'high']) $('k_' + k).classList.toggle('lit', !!lights.tell[k]);
  $('bHand').className = handbrake ? 'warn' : ''; let m = '';
  if (!car.running) m = T.cranking ? 'Starting…' : isTouch ? 'Press Throttle to start and drive' : 'Press W to start and drive'; else { started = true; if (sel === 'P' && inp.t > 0.05) m = isTouch ? 'In P: choose D' : 'In P: press 1 for D'; else if (sel === 'N' && inp.t > 0.05) m = isTouch ? 'In neutral: choose D' : 'In neutral: press 1 for D'; else if (E.lc === 1) m = isTouch ? 'Launch control: let go of Brake' : 'Launch control: let go of S'; else if (inp.t > 0.9 && inp.b > 0.3 && Math.abs(car.speed) < 0.3 && E.lcWhy) m = 'Launch control needs ' + E.lcWhy; else if (E.fcm.state > 1) m = 'Collision braking'; }
  if (msgT > 0) { msgT -= 0.066; m = msgNow; } if ($('msg').textContent !== m) $('msg').textContent = m;
}


// ---------- loop ----------
let acc = 0, last = 0, fpsOn = store.get('fps', true); const fps = { n: 0, t: 0, now: 0, low: [], show: 0 };
function size() { const w = innerWidth, h = innerHeight, H = Math.min(h * Math.min(devicePixelRatio || 1, 3), gov.lines()), k = H / h; renderer.setPixelRatio(1); renderer.setSize(Math.max(320, Math.round(w * k / 2) * 2), Math.max(180, Math.round(H / 2) * 2), false); const c = renderer.domElement; post.s = gov.inner(); post.iw = 0; post.size(c.width, c.height); cam.aspect = w / h; cam.updateProjectionMatrix(); }
const hist = []; let ha = 0, padNow = null;
function pollPad() { padNow = pads.read(); if (!padNow) return; if (padNow.up) stepGear(1); if (padNow.down) stepGear(-1); if (padNow.camera) camera(); if (padNow.handbrake) handbrake = !handbrake; const e = car.ecu; pads.rumble(e && e.absOn ? 0.5 : Math.max(0, Math.max(...car.tel.use) > 0.99 && Math.abs(car.speed) > 3 ? 0.25 : 0)); }
function advance(dt) { acc += dt; while (acc >= DT) { controls(DT); car.step(DT); mount.step(DT, car.tel.acc, car.speed); lights.update(DT, car); limits.step(DT, car); record(DT); acc -= DT; if ((ha += DT) >= 0.02) { ha = 0; hist.push(car.tel.travel.slice()); if (hist.length > 300) hist.shift(); marks.lay(car, night); } } solids.update(car, dt);
  if (car.pos[2] < W.RIVER - 0.2 || !Number.isFinite(car.pos[0])) { say('The car went into the river, so it was put back on the road', 5); put(2 + lastS); } else { const f = road.find(car.pos[0], car.pos[1], 5); if (f.ok && Math.abs(f.t) < 6) lastS = f.s; } }
let lastS = START;
function draw(dt) {
  U.uTime.value += dt; U.uEye.value.copy(cam.position); const tv = Math.tan(cam.fov * Math.PI / 360), half = Math.atan(tv * cam.aspect * 1.06), d = cam.getWorldDirection(eyeV), yaw = Math.atan2(-d.x, -d.z), up = Math.abs(d.y); U.uPx.value = 2 * tv / post.ih; land.zk = clamp(tv / .5, .2, 1); land.update(V(car.pos).lerp(cam.position, 0.5));
  const all = up > .8 ? 3 : half + (up > .45 ? .5 : 0); if (plants.update(land, cam.position, yaw, all, view === 1 && mirrorsOn)) props.update(land, cam.position, yaw, sky ? 3 : all); things.userData.cull(cam.position); renderer.info.reset(); const foc = V(car.pos), fw = cam.getWorldDirection(new THREE.Vector3()).setY(0).normalize(); shadows.render(foc, cam.position, fw, land.group); mirrors();
  const t = new Date(), p = (v, n = 2) => String(v).padStart(n, '0'); post.stamp(`${t.getFullYear()}/${p(t.getMonth() + 1)}/${p(t.getDate())} ${p(t.getHours())}:${p(t.getMinutes())}:${p(t.getSeconds())}  ${p(Math.round(Math.abs(car.speed) * 3.6), 3)} KM/H`); const g = road.find(cam.position.x === undefined ? 0 : -cam.position.z, -cam.position.x, 4), tf = 2 * tv, rs = mount.rate; seen += ((sunSeen(cam.position) ? 1 : 0) - seen) * Math.min(1, dt * 14);
  post.render(scene, cam, dt, noise, { carM: carRoot.matrixWorld, shake: [rs[2] / 30 / tf, rs[0] / 30 / tf], sun: U.uSunDir.value, sunSeen: seen, ground: g.ok ? cam.position.y - Math.min(6, Math.max(.4, cam.position.y - road.height(-cam.position.z, -cam.position.x, 4))) : cam.position.y - 2, meter: view === 1 ? .60 : view === 5 ? .5 : .46, look: LOOK[sky], noStamp: false });
}
// Is the sun behind a trunk or a hill? Asked of the trees near the line to the sun, for the glare on the windscreen
let seen = 0, due = 0; function sunSeen(e) { if (sky !== 1) return false; const s = U.uSunDir.value, h = Math.hypot(s.x, s.z), ux = s.x / h, uz = s.z / h, up = s.y / h; for (const w of land.wood || []) for (let i = 0, A = w.list; i < A.length; i += 8) { const dx = A[i] - e.x, dz = A[i + 2] - e.z, a = dx * ux + dz * uz; if (a < 2 || a > 200 || Math.abs(dx * uz - dz * ux) > .28 * A[i + 4]) continue; if (e.y + a * up < A[i + 1] + 14 * A[i + 4]) return false; } for (let a = 40; a < 900; a += 60) if (W.height(e.x + ux * a, e.z + uz * a) > e.y + a * up) return false; return true; }
// Tries to keep 30 frames a second, but never by shrinking the picture into blocks: it gives up a little sharpness, then bounced light, then mist, and stops there.
// Loading, compiling and jumping about are not counted, nor is time that sharpness could not win back because the processor, not the graphics chip, is late.
const gov = { list: q.light ? [[1, 1, 1, 900], [1, 1, 1, 720], [.88, 1, 1, 720], [.75, 1, 1, 720]] : [[.8, 1, 1, 1440], [1, 1, 1, 1080], [.85, 1, 1, 1080], [.75, 1, 1, 1080], [.67, 1, 1, 1080], [.67, 0, 1, 1080], [.67, 0, 0, 1080], [.6, 0, 0, 1080]], i: q.light ? 1 : 2, gaps: [], js: 0, wait: 6, bar: -1, barT: 0, back: 40, qs: [], gpu: 0, now: null, told: false, why: '',
  lines() { return this.list[this.i][3] * Math.min(1, scale); }, inner() { return this.list[this.i][0]; },
  set(i) { const o = this.lines(); this.i = i; this.use(); if (this.lines() !== o) size(); else post.inner(this.inner()); this.rest(1.5); },
  rest(s) { this.wait = Math.max(this.wait, s); this.gaps.length = 0; this.gpu = 0; },
  use() { const L = this.list[this.i]; FX.bounce = !!L[1] && bounceOn; FX.mist = !!L[2]; },
  begin(gap) { this.t0 = performance.now(); if (this.ext === undefined) { const g = renderer.getContext(); this.g = g; this.ext = g.getExtension('EXT_disjoint_timer_query_webgl2'); }
    if (this.ext) { const g = this.g; while (this.qs.length && g.getQueryParameter(this.qs[0], g.QUERY_RESULT_AVAILABLE)) { const k = this.qs.shift(), v = g.getQueryParameter(k, g.QUERY_RESULT) / 1e6; g.deleteQuery(k); if (!g.getParameter(this.ext.GPU_DISJOINT_EXT) && v > 0 && v < 500) this.gpu = this.gpu ? this.gpu * .85 + v * .15 : v; } if (this.qs.length < 5) { this.now = g.createQuery(); g.beginQuery(this.ext.TIME_ELAPSED_EXT, this.now); } }
    if (!FX.auto || gap > 1.5) return; this.barT -= gap; if ((this.wait -= gap) > 0) return; this.gaps.push(gap); if (this.gaps.length < 40) return;
    const s = this.gaps.slice().sort((a, b) => a - b).slice(0, 34), ms = s.reduce((a, b) => a + b, 0) / s.length * 1000, last = this.list.length - 1; this.gaps.length = 0; const slow = ms > 37.5, cpu = this.js > .7 * ms; this.why = slow ? cpu ? 'processor' : 'graphics' : '';
    if (slow && !cpu && this.i < last) { if (this.up) { this.back = Math.min(600, this.back * 2); this.up = false; } this.bar = this.i; this.barT = this.back; this.set(this.i + 1); }
    else if (slow && !this.told && (cpu || this.i === last)) { this.told = true; say('This computer cannot hold 30 here. Setup has a light detail version', 7); }
    else if (!slow) { this.up = false; if (this.i > 0 && (this.gpu ? this.gpu < 20 : this.js < 14) && !(this.i - 1 <= this.bar && this.barT > 0)) { this.up = true; this.set(this.i - 1); } } },
  end() { if (this.now) { this.g.endQuery(this.ext.TIME_ELAPSED_EXT); this.qs.push(this.now); this.now = null; } this.js = this.js * .9 + (performance.now() - this.t0) * .1; } };
let bounceOn = true, chip = '';
function countFps(gap) { fps.n++; fps.t += gap; if (gap > 0 && gap < 1) fps.low.push(gap); if (fps.low.length > 300) fps.low.shift(); if (fps.t > 0.6) { fps.now = fps.n / fps.t; fps.n = fps.t = 0; const s = fps.low.slice().sort((a, b) => b - a), c = renderer.domElement; $('fps').hidden = !fpsOn; $('fps').textContent = `${Math.round(fps.now)} fps   lowest ${Math.round(1 / (s[Math.floor(s.length * 0.02)] || 1))}   ${post.iw} × ${post.ih} drawn, ${c.width} × ${c.height} shown\n${chip}`; } }
function frame(t) { if (!window.__hold) requestAnimationFrame(frame); if (FX.lock30) { if (t < due - 3) return; due = Math.max(due + 1000 / 30, t - 1000 / 60); } const gap = (t - last) / 1000 || 0, dt = Math.min(0.1, gap); last = t; if (!moving) try { countFps(gap); gov.begin(gap); pollPad(); advance(dt); place(dt); readout(dt); limits.live(dt); draw(dt); gov.end(); } catch (e) { window.__hold = true; fail(e); return; } }

try {
  const D = fetch(cfg.data).then(r => { if (!r.ok) throw new Error(cfg.data + ' ' + r.status); return r.json(); }), M = new GLTFLoader().loadAsync(cfg.model), { meta, buf } = await build(), data = await D; await load('Parking the car', .46); const gltf = await M;
  data.parameters.env.T0.value = 273.15 + AIR; data.parameters.env.rho.value = 101325 / 287.05 / (273.15 + AIR); // cold air is denser: more drag, more downforce, more power
  road = new WinterRoad(); lights = new Lights(data); lamps = new LampView(scene, renderer, lights, cfg.lamps); car = new Car(data, { wallHalf: 1e7, road, obstacles: [] }); solids = new Solids(land, meta, buf); marks = new SkidMarks(scene, road); track = new AutoCams(scene, road);
  car.reset({ ...pose(START, LANE), running: false, ...warmth }); look = cfg.build({ gltf, car, lamps, root: carRoot, wheels, touch: q.light }); look.screens.units = units; $('unit').textContent = units; { const seenM = new Set(); for (const g of [carRoot, ...wheels.map(w => w.g)]) { g.traverse(o => { if (!o.isMesh || seenM.has(o.material) || !o.material.isMeshStandardMaterial) return; seenM.add(o.material); const n = o.material.name || ''; teach(o.material, !/^(Interior|Carbon1Details|Badge|Base)/.test(n), /^(Window|Glass)/.test(n)); }); shadows.group(g, [0], /^(Interior|Carbon1Details|Badge)/); } }
  { const P = store.get('presets', null); if (Array.isArray(P) && P.length === 3) P.forEach((q, i) => { if (i) for (const k in MENU) if (Number.isInteger(q[k]) && MENU[k][q[k]]) car.ecu.presets[i][k] = q[k]; }); }
  limits = new Limits({ car, road, box: $('limits'), units: () => units, say, info: () => ({ night, sky: SKIES[sky].toLowerCase(), view: VIEWS[view], fps: Math.round(fps.now), mode: car.ecu.manual ? 'sequential' : 'automatic' }) });
  setMode('auto'); setSkyTo(qs.has('night') ? 2 : qs.has('sunset') ? 1 : 0); filmLook(); drawLights(); drawSetupM(); drawAuto(); addEventListener('resize', size); addEventListener('orientationchange', () => setTimeout(size, 250)); size(); drawSetup(); place(0.016);
  await load('Building the land around you', .55); await land.settle(V(car.pos), p => { $('bar').style.transform = `scaleX(${.55 + .43 * p})`; }); await load('Ready', 1); if (!isTouch) keys(); $('load').hidden = true; document.body.classList.add('ready');
  window.sim = { startPilot, stopPilot, setView, preset, cruise, page, pads, rec, gm, get pilot() { return pilot; }, get circuit() { return circuit; }, track, get view() { return view; }, get car() { return car; }, get auto() { return auto; }, road, lights, lamps, free, orbit, slide, zoom, setNight, setSkyTo, gov, shadows, mount, MIRROR, LOOK, put, pop, key, tch, setGear, choose, setMode, camera, hud, panel, reset, advance, arrive, limits, solids, marks, land, post, FX, U, W, toggleFilm, draw: (dt = 0.016) => { place(dt); ht = 1; readout(0.1); limits.live(0.2); draw(dt); }, info: () => ({ tri: renderer.info.render.triangles, calls: renderer.info.render.calls, tex: renderer.info.memory.textures }), wheels, cam, look, set handbrake(v) { handbrake = v; }, scene, renderer };
  requestAnimationFrame(frame);
} catch (e) { fail(e); }
