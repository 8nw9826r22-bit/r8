// How the car looks: takes the 3D model apart so that wheels, brake discs, steering wheel, lamps and screens can work.
// Nothing here affects how the car drives; that is in physics.js and the data file.
import * as THREE from './three.module.min.js';
import { Screens } from './screens.js';
const V3 = THREE.Vector3;

// geometry made of the triangles for which keep(centre, first vertex) is true
function split(geo, keep) {
  const src = geo.index.array, p = geo.attributes.position, out = [], c = new V3();
  for (let i = 0; i < src.length; i += 3) { const [a, b, d] = [src[i], src[i + 1], src[i + 2]]; c.set((p.getX(a) + p.getX(b) + p.getX(d)) / 3, (p.getY(a) + p.getY(b) + p.getY(d)) / 3, (p.getZ(a) + p.getZ(b) + p.getZ(d)) / 3); if (keep(c, a, b, d)) out.push(a, b, d); }
  return pack(geo, out);
}
function pack(geo, idx) { // only the vertices that are used
  const map = new Map(), order = []; const ix = idx.map(i => { let k = map.get(i); if (k === undefined) { k = order.length; map.set(i, k); order.push(i); } return k; }), g = new THREE.BufferGeometry();
  for (const n in geo.attributes) { const a = geo.attributes[n], s = a.itemSize, o = new Float32Array(order.length * s), get = ['getX', 'getY', 'getZ', 'getW']; order.forEach((v, i) => { for (let k = 0; k < s; k++) o[i * s + k] = a[get[k]](v); }); g.setAttribute(n, new THREE.BufferAttribute(o, s)); } g.setIndex(ix); return g;
}
function islands(geo) { // label connected pieces, joining vertices at the same place
  const p = geo.attributes.position, n = p.count, par = new Int32Array(n), map = new Map(); const f = x => { while (par[x] !== x) { par[x] = par[par[x]]; x = par[x]; } return x; };
  for (let i = 0; i < n; i++) { par[i] = i; const k = `${Math.round(p.getX(i) * 1e4)},${Math.round(p.getY(i) * 1e4)},${Math.round(p.getZ(i) * 1e4)}`; if (map.has(k)) par[i] = f(map.get(k)); else map.set(k, i); }
  const t = geo.index.array; for (let i = 0; i < t.length; i += 3) { const a = f(t[i]); par[f(t[i + 1])] = a; par[f(t[i + 2])] = f(a); }
  const box = {}, q = new V3(); for (let i = 0; i < n; i++) { const r = f(i); (box[r] ||= new THREE.Box3()).expandByPoint(q.fromBufferAttribute(p, i)); } return { f, box };
}
// chain of transforms from a mesh up to, but not including, a named node (or the top)
function chain(o, stop) { const M = new THREE.Matrix4(); for (let n = o; n && n !== stop; n = n.parent) { n.updateMatrix(); M.premultiply(n.matrix); } return M; }
const FLIP = new THREE.Matrix4().makeRotationY(Math.PI), S100 = new THREE.Matrix4().makeScale(100, 100, 100);
// reads one channel of a texture at a triangle's middle, to find which part of the model a picture falls on
function sampler(tex) { const im = tex.image, c = document.createElement('canvas'); c.width = im.width; c.height = im.height; const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(im, 0, 0); const d = g.getImageData(0, 0, c.width, c.height).data; return (u, v) => { const x = Math.min(c.width - 1, Math.max(0, Math.floor((u - Math.floor(u)) * c.width))), y = Math.min(c.height - 1, Math.max(0, Math.floor((v - Math.floor(v)) * c.height))), k = (y * c.width + x) * 4; return Math.max(d[k], d[k + 1], d[k + 2]) / 255; }; }
const uvMid = (geo, name) => { const a = geo.attributes[name]; return (i, j, k) => [(a.getX(i) + a.getX(j) + a.getX(k)) / 3, (a.getY(i) + a.getY(j) + a.getY(k)) / 3]; };

// a mirror: a small camera at the glass looking back, as if adjusted for the driver. The outer ones are slightly convex and show more
function mirror(geo, k, body, touch) {
  geo.computeBoundingBox(); const b = geo.boundingBox, c = b.getCenter(new V3()), w = b.max.x - b.min.x, h = b.max.y - b.min.y, a = geo.attributes.position, uv = new Float32Array(a.count * 2); for (let i = 0; i < a.count; i++) { uv[i * 2] = (a.getX(i) - b.min.x) / w; uv[i * 2 + 1] = (a.getY(i) - b.min.y) / h; } geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  const s = touch ? 0.6 : 1, rt = new THREE.WebGLRenderTarget(Math.round(512 * s), Math.round(512 * s * h / w), { samples: touch ? 0 : 4, type: THREE.HalfFloatType }), m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ map: rt.texture, color: 0xd8dde0, side: THREE.DoubleSide })); body.add(m); const D = k === 3 ? 0.75 : k === 1 ? 0.95 : 1.55, view = 2 * Math.atan(h / 2 / D) * (k === 3 ? 1.25 : 2.0) * 57.3;
  const cam = new THREE.PerspectiveCamera(view, w / h, 0.3, 3000), out = k === 1 ? 0.21 : k === 2 ? -0.21 : 0; cam.position.copy(c); body.add(cam); cam.lookAt(0, 0, 0); cam.rotation.set(k === 3 ? -0.010 : -0.022, -out, 0, 'YXZ'); return { cam, rt, mesh: m }; // a camera looks along its own -z, which is backwards here
}
export const CAR = {
  short: 'M2 CS', data: './m2cs-data.json', model: './m2cs.glb', chase: { back: 6.3, up: 1.85, look: 0.85, mid: -1.35 }, eye: [0.375, 1.135, -0.36], tilt: -0.115, rev: 8000, red: 7200,
  credit: 'Car model: “2026 BMW M2 CS” by Ddiaz Design, Sketchfab, CC BY-NC-SA 4.0, adapted here.',
  lamps: {
    head: () => [0.724, 0.668, 1.885], corner: [0.616, 0.682, 1.905],
    // lamps that light the road around the car: kind, colour, x, y, z, direction
    small: [['tail', 'red', 0.65, 0.835, -2.12, -1], ['stop3', 'red', 0, 1.278, -1.27, -1], ['turn', 'amber', 0.60, 0.80, -2.12, -1], ['turnF', 'amber', 0.665, 0.64, 1.98, 1], ['white', 'bulb', 0.665, 0.64, 1.98, 1], ['rev', 'bulb', 0.56, 0.78, -2.14, -1]],
    // what the eye sees: name, kind, colour, x, y, z, direction (1 ahead, -1 behind, 0 sideways), lit area
    zones: [['head', 'head', 'warm', 0.724, 0.668, 1.896, 1, 0.0030], ['strip', 'strip', 'bulb', 0.665, 0.640, 1.955, 1, 0.0075], ['corner', 'corner', 'warm', 0.616, 0.682, 1.908, 1, 0.0008], ['side', 'side', 'amber', 0.985, 0.998, 0.40, 0, 0.0012],
      ['tail', 'tail', 'red', 0.65, 0.848, -2.10, -1, 0.0085], ['stop', 'stop', 'red', 0.715, 0.807, -2.06, -1, 0.0040], ['turn', 'turn', 'amber', 0.60, 0.798, -2.13, -1, 0.0036], ['rev', 'rev', 'bulb', 0.545, 0.775, -2.15, -1, 0.0022], ['stop3', 'stop3', 'red', 0, 1.278, -1.262, -1, 0.0045], ['plate', 'plate', 'bulb', 0.134, 0.855, -2.215, -1, 0.0012]]
  },
  build({ gltf, car, lamps, root, wheels, touch }) {
    const Z0 = 1.3955, Y0 = 0.337, body = new THREE.Group(); root.add(body); body.position.set(0, car.hub0[0][2] - Y0, -Z0); body.add(lamps.root);
    const out = { body, wobble: [], mirrors: [] }, mats = new Map(), list = []; gltf.scene.traverse(o => { if (o.isMesh) list.push(o); });
    const kind = m => m.name.replace(/^BMWBMW_M2CSG87RewardRecycled_2025_?|^emissBMW_M2CSG87RewardRecycled_2025|_?Material1$/g, '') || m.name;
    const mesh = (g, m, parent) => { if (!g.index.count) return null; const q = new THREE.Mesh(g, m); if (m.transparent) q.renderOrder = 10; parent.add(q); return q; };
    const fix = m => { if (mats.has(m)) return mats.get(m); const n = kind(m); let r;
      if (/^Window/.test(n)) r = new THREE.MeshStandardMaterial({ color: 0x20262a, transparent: true, opacity: 0.07, roughness: 0.02, metalness: 0.1, depthWrite: false, side: THREE.DoubleSide });
      else if (n === 'Glass_Light') r = new THREE.MeshStandardMaterial({ color: 0x9aa4a8, transparent: true, opacity: 0.10, roughness: 0.02, metalness: 0.1, depthWrite: false, side: THREE.DoubleSide });
      else if (n === 'Red_glass') r = new THREE.MeshStandardMaterial({ color: 0x8c0a06, transparent: true, opacity: 0.38, roughness: 0.06, metalness: 0, depthWrite: false, side: THREE.DoubleSide });
      else if (n === 'Paint') r = new THREE.MeshPhysicalMaterial({ color: m.color, roughness: 0.34, metalness: 0.45, clearcoat: 1, clearcoatRoughness: 0.03, envMapIntensity: 1.1, side: THREE.DoubleSide });
      else { r = new THREE.MeshStandardMaterial(); THREE.MeshStandardMaterial.prototype.copy.call(r, m); r.defines = { STANDARD: '' }; if (r.transparent) { r.transparent = false; r.alphaTest = 0.4; r.depthWrite = true; } r.emissive = new THREE.Color(0); r.emissiveMap = null; if (/Wheel/.test(n)) { r.metalness = 0.55; r.roughness = 0.42; } if (/Carbon/.test(n)) r.roughness = 0.35; if (n === 'Coloured' || n === 'Interior' || n === 'InteriorA') { r.metalness = Math.min(r.metalness, 0.25); r.roughness = 0.75; r.metalnessMap = r.roughnessMap = null; } }
      r.name = n; if (/^(Interior|Carbon1Details)/.test(n)) r.envMapIntensity = 0.38; mats.set(m, r); return r; }; // inside, the roof hides most of the sky

    // ---- wheels, discs, calipers. The model has each wheel leaning in its node; that lean is left out here, because the physics leans the
    // axle itself. The tyre is then centred on the axle, so it turns true however much camber the suspension gives it
    for (const o of list) { const n = kind(o.material); if (!/Wheel1A|Calliper|Caliper/.test(n)) continue; let h = o; while (h.parent && !/^(3DWheel|Calliper) ?_?(Front|Rear)/.test(h.name)) h = h.parent; const rear = /Rear/.test(h.name), left = /(Front|Rear)_L/.test(h.name.replace(/ /g, '_')), i = (rear ? 2 : 0) + (left ? 0 : 1), geo = o.geometry.clone().applyMatrix4(chain(o, h)); (o.userData.w = { i, geo, n }); }
    const all = list.filter(o => o.userData.w), off = [0, 0, 0, 0]; for (const o of all) { const { i, geo, n } = o.userData.w; if (/Wheel/.test(n)) { geo.computeBoundingBox(); const b = geo.boundingBox, p = geo.attributes.position; let lo = 9, hi = -9; for (let k = 0; k < p.count; k++) if (Math.hypot(p.getY(k), p.getZ(k)) > 0.30) { lo = Math.min(lo, p.getX(k)); hi = Math.max(hi, p.getX(k)); } off[i] = (lo + hi) / 2; o.userData.w.c = [(b.min.y + b.max.y) / 2, (b.min.z + b.max.z) / 2]; } }
    const discs = [null, null, null, null];
    for (const o of all) { const { i, geo, n, c } = o.userData.w, spins = /Wheel/.test(n); /* the pads and the shield behind the disc stay with the caliper */ geo.translate(-off[i], c ? -c[0] : 0, c ? -c[1] : 0); if (i & 1) geo.applyMatrix4(FLIP); let m = fix(o.material); if (spins) { const r = i < 2 ? [0.10, 0.205] : [0.10, 0.20], { f, box } = islands(geo), dk = {}; for (const k in box) { const b = box[k], y = (b.max.y - b.min.y) / 2, z = (b.max.z - b.min.z) / 2; dk[k] = Math.abs(y - z) < 0.01 && y > 0.15 && y < 0.215 && b.max.x - b.min.x < 0.06; } const isDisc = (q, a) => { const d = Math.hypot(q.y, q.z); return dk[f(a)] && d > r[0]; }; const dm = m.clone(); dm.emissive = new THREE.Color(1, 0.16, 0.02); dm.emissiveIntensity = 0; discs[i] = dm; const g = split(geo, isDisc); out.discTris = (out.discTris || 0) + g.index.count / 3; mesh(g, dm, wheels[i].spin); mesh(split(geo, (q, a) => !isDisc(q, a)), m, wheels[i].spin); } else mesh(geo, m, wheels[i].g); if (c) out.wobble.push(c); }

    // ---- steering wheel, lamps, screens, everything else
    const hub = new V3(0.375, 0.866, 0.205), axis = out.axis = new V3(0, -0.372, 0.928), column = out.handwheel = new THREE.Group(); column.position.copy(hub); body.add(column);
    const onWheel = (c, s) => Math.abs(c.x - hub.x) < 0.17 && Math.abs(c.y - 0.866) < 0.14 && s.x < 0.42 && c.z - (0.215 + 0.42 * (c.y - 0.879)) < 0.065 && c.z > 0.15 && c.z < 0.30;
    const glow = (zone, base) => { const z = lamps.zones[zone]; if (!z) return base; const m = base.clone(); m.emissive = new THREE.Color(...z.c); m.emissiveIntensity = 0; z.mats.push(m); return m; };
    for (const o of list) { if (o.userData.w) continue; const geo = o.geometry.clone().applyMatrix4(chain(o).premultiply(S100)), n = kind(o.material), mat = fix(o.material);
      if (n === 'LightA') { this.lampParts(o, geo, mat, glow, body, mesh); continue; }
      if (/^(Interior|Carbon1Details|Badge)/.test(n)) { const { f, box } = islands(geo), own = {}, c = new V3(), s = new V3(); for (const k in box) if (onWheel(box[k].getCenter(c), box[k].getSize(s))) own[k] = 1; const sw = split(geo, (q, a) => own[f(a)]); sw.translate(-hub.x, -hub.y, -hub.z); mesh(sw, mat, column);
        if (/^Interior/.test(n)) { const mid = uvMid(geo, 'uv1'), scr = (a, b, d) => { const [u, v] = mid(a, b, d); return u > 0.02 && v > 0.57 ? 1 : u > 0.005 && v > 0.235 && v < 0.57 ? 2 : 0; }; const near = c => c.z > 0.33 && c.z < 0.48 && c.y > 0.82 && c.y < 1.0 && c.x > -0.22 && c.x < 0.56, sm = n => split(geo, (q, a, b, d) => !own[f(a)] && near(q) && scr(a, b, d) === n);
          out.screens = new Screens([sm(1), sm(2)], body, touch); const im = mat.clone(); im.emissive = new THREE.Color(1, 1, 1); im.emissiveMap = o.material.emissiveMap; im.emissiveIntensity = 0; lamps.dash.push([im, 0.0, 0.55]); mesh(split(geo, (q, a, b, d) => !own[f(a)] && !(near(q) && scr(a, b, d))), im, body); }
        else mesh(split(geo, (q, a) => !own[f(a)]), mat, body); continue; }
      if (/^(Coloured|2025Coloured)/.test(n)) { // the three mirror glasses are cut out, so they can show what is behind the car
        const A = new V3(), B = new V3(), p = geo.attributes.position, glass = (c, a, b, d) => { const s = Math.abs(c.x) > 0.8 && Math.abs(c.x) < 1.05 && c.y > 0.92 && c.y < 1.08 && c.z > 0.1 && c.z < 0.5 ? (c.x > 0 ? 1 : 2) : Math.abs(c.x) < 0.14 && Math.abs(c.y - 1.185) < 0.04 && Math.abs(c.z - 0.227) < 0.05 ? 3 : 0; if (!s) return 0; const o = new V3().fromBufferAttribute(p, a); A.fromBufferAttribute(p, b).sub(o); B.fromBufferAttribute(p, d).sub(o); A.cross(B).normalize(); return Math.abs(A.z) > 0.85 ? s : 0; };
        for (const k of [1, 2, 3]) out.mirrors.push(mirror(split(geo, (c, a, b, d) => glass(c, a, b, d) === k), k, body, touch)); mesh(split(geo, (c, a, b, d) => !glass(c, a, b, d)), mat, body); continue; }
      if (/ManufacturerPlate/.test(n)) { const m = mat.clone(); m.emissive = new THREE.Color(1, 1, 1); m.emissiveMap = o.material.map; m.emissiveIntensity = 0; lamps.plate = m; mesh(geo, m, body); continue; }
      if (n === 'Base') mat.color.set(0x050505); mesh(geo, mat, body); }

    const heat = new THREE.Color(); out.update = (car, lights, dt, view) => { out.screens.update(car, lights, dt, view, lamps.night); lamps.plate.emissiveIntensity = lights.out.plate * (lamps.night ? 0.35 : 0.02); discs.forEach((m, i) => { const T = car.Tdisc[i] - 273.15; m.emissiveIntensity = T > 480 ? 2.4 * Math.min(1.6, ((T - 480) / 260) ** 2) * (lamps.night ? 1 : 0.35) : 0; }); };
    return out;
  },
  // One mesh holds every lamp. Pieces are told apart by where they are and by the model's own light picture
  lampParts(o, geo, mat, glow, body, mesh) {
    const em = o.material.emissiveMap, E = sampler(em), B = sampler(o.material.map), u1 = uvMid(geo, 'uv1'), u0 = uvMid(geo, 'uv'), { f, box } = islands(geo), c = new V3(), s = new V3(), name = {};
    for (const k in box) { const b = box[k]; b.getCenter(c); b.getSize(s); const X = Math.abs(c.x), z = c.z; name[k] = z > 1.5 ? (X > 0.70 && s.x < 0.08 ? 'proj' : X < 0.63 && s.x < 0.03 ? 'corner' : X > 0.66 && s.y > 0.13 && s.y < 0.16 ? 'strip' : '') : z > 0 ? 'side' : c.y > 1.2 ? 'stop3' : X < 0.3 ? 'plate' : s.x > 0.33 ? 'tail' : s.x > 0.25 ? 'panel' : c.y > 0.7 && s.x > 0.08 ? 'stop' : ''; }
    const bag = {}, t = geo.index.array, p = geo.attributes.position; for (let i = 0; i < t.length; i += 3) { const [a, b, d] = [t[i], t[i + 1], t[i + 2]], x = (p.getX(a) + p.getX(b) + p.getX(d)) / 3, y = (p.getY(a) + p.getY(b) + p.getY(d)) / 3; let n = name[f(a)];
      if (n === 'proj') n = 'head'; else if (n === 'strip' || n === 'tail') { if (E(...u1(a, b, d)) < 0.06) n = ''; } else if (n === 'panel') n = B(...u0(a, b, d)) < 0.42 ? '' : Math.abs(x) < 0.617 && y < 0.786 ? 'rev' : 'turn';
      const k = n ? n + (n === 'stop3' ? 'L' : x > 0 ? 'L' : 'R') : ''; (bag[k] ||= []).push(a, b, d); }
    for (const k in bag) { const g = pack(geo, bag[k]); if (!k) { mesh(g, mat, body); continue; } const m = glow(k, mat); if (/^(strip|head)/.test(k)) m.emissiveMap = em; if (/^(turn|rev|stop[LR])/.test(k)) m.emissiveMap = o.material.map; mesh(g, m, body); }
    this.found = Object.fromEntries(Object.entries(bag).map(([k, v]) => [k, v.length / 3]));
  }
};
