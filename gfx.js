// Light, haze and surface shaders shared by everything in the scene. All light comes from one real photographed overcast sky.
import * as T from './three.module.min.js';
import { NOISE } from './world.js';
// The sky photo reduced to nine numbers per colour: how much light reaches a surface facing any given way (work done offline from the HDR file).
const SHD = [[2.0597, 2.0084, 1.972], [1.0572, 1.0662, 1.0958], [-0.0491, -0.0462, -0.0433], [-0.0651, -0.052, -0.04], [-0.0128, -0.0091, -0.0056], [-0.033, -0.0322, -0.0315], [-0.0573, -0.057, -0.0584], [0.0167, 0.0159, 0.0153], [-0.1203, -0.12, -0.1221]];
// The same for the sunset (Belfast Sunset) and for a moonlit night (Qwantani Moon Noon). Sun and moon themselves are left out here: they are direct light, with shadows
const SHS = [[2.0393, 1.8181, 2.1747], [0.6567, 0.674, 0.9907], [-0.5357, -0.4476, -0.4322], [-0.6758, -0.5375, -0.4229], [-0.1121, -0.0932, -0.0928], [-0.0727, -0.069, -0.087], [0.0286, 0.0147, -0.0002], [0.2115, 0.1734, 0.1387], [0.1731, 0.1178, 0.0403]], SHN = [[2.5236, 2.7297, 3.0967], [0.148, 0.418, 0.7928], [-0.1166, -0.137, -0.1622], [-0.3279, -0.3977, -0.4767], [-0.129, -0.1588, -0.1965], [-0.0434, -0.0529, -0.0652], [-0.0086, -0.0178, -0.0322], [0.0369, 0.0404, 0.0447], [0.0673, 0.065, 0.0552]];
export const SUN = new T.Vector3(-0.8779, 0.1063, -0.4668); // 6 degrees up, over the valley. Its colour was measured on a second photo (Qwantani Sunset) whose sun is not clipped; its strength against the sky follows the IES clear-sky formulas: 18.5 klx on a surface facing the sun, 5.9 klx from the sky
// light arriving from the sun or moon on a surface facing it, divided by pi, in the units of its sky picture
export const SUNC = [4.33, 2.12, 1.03], MOONC = [4.347, 4.124, 4.072];
export const MOON = new T.Vector3(-0.4595, 0.8723, -0.1668), NIGHT_CD = 0.0177; // moon direction; cd/m2 of one unit of the night sky picture (0.25 lux of moonlight on the ground)
export const NS = 11; // small lamps on the car
const v3s = n => Array.from({ length: n }, () => new T.Vector3());
export const U = { tSky: { value: null }, tNoise: { value: null }, uHaze: { value: 1 }, uClay: { value: 0 }, uTime: { value: 0 }, uSH: { value: SHD.map(c => new T.Vector3(...c)) }, uPx: { value: 0.001 }, uEye: { value: new T.Vector3() }, uUp: { value: null },
  uNight: { value: 0 }, uLampOn: { value: 0 }, uSkyM: { value: 4 }, uSunOn: { value: 0 }, uSunDir: { value: new T.Vector3(0, 1, 0) }, uSunCol: { value: new T.Vector3() }, tSh0: { value: null }, tSh1: { value: null }, tSh2: { value: null }, mSh: { value: [new T.Matrix4(), new T.Matrix4(), new T.Matrix4()] }, uShW: { value: v3s(3) }, uFrm: { value: 0 }, uGlow: { value: 0 }, uSkyK: { value: 1 }, tBeam: { value: null }, uHp: { value: v3s(2) }, uHr: { value: v3s(2) }, uHu: { value: v3s(2) }, uHf: { value: v3s(2) }, uHc: { value: new T.Vector3() }, uCp: { value: v3s(2) }, uCd: { value: v3s(2) }, uCc: { value: v3s(2) }, uLp: { value: v3s(NS) }, uLc: { value: v3s(NS) }, uLd: { value: v3s(NS) }, uSmall: { value: 0 }, uRL: { value: 0.012 }, uCar: { value: new T.Matrix4() }, uCarOn: { value: 0 } };
// light on a surface that faces straight up, worked out once
U.uUp.value = new T.Vector3();
// k: brightness of the sky picture compared with one unit of the scene
export function setSky(mode, k) { const S = [SHD, SHS, SHN][mode], c = [[0, 0, 0], SUNC, MOONC][mode]; U.uSH.value.forEach((v, i) => v.set(...S[i]).multiplyScalar(k)); U.uUp.value.set(...[0, 1, 2].map(c => k * Math.max(0, S[0][c] * .282095 + .488603 * S[1][c] - S[6][c] * .315392 - .546274 * S[8][c]))); U.uSkyK.value = k; U.uSkyM.value = mode === 1 ? 9 : 4; U.uNight.value = mode === 2 ? 1 : 0; U.uLampOn.value = mode ? 1 : 0; U.uSunOn.value = mode ? 1 : 0; U.uSunDir.value.copy(mode === 2 ? MOON : SUN).normalize(); U.uSunCol.value.set(...c).multiplyScalar(k); }
setSky(0, 1);
export const COMMON = /* glsl */`
precision highp float; precision highp sampler2DArray;
uniform sampler2D tSky, tNoise; uniform float uHaze, uClay, uTime, uPx; uniform vec3 uSH[9]; uniform vec3 uEye, uUp;
uniform float uNight, uLampOn, uSkyM, uSunOn, uGlow, uSkyK, uSmall, uRL, uCarOn; uniform sampler2D tBeam; uniform vec3 uHp[2], uHr[2], uHu[2], uHf[2], uHc, uCp[2], uCd[2], uCc[2], uLp[11], uLc[11], uLd[11]; uniform mat4 uCar; uniform vec3 uSunDir, uSunCol;
#define PI 3.14159265
vec3 skyLod(vec3 d, float lod) { vec3 c = textureLod(tSky, vec2(atan(d.x, -d.z) / 6.2831853 + 0.5, max(0.003, asin(clamp(d.y, -1.0, 1.0)) / 1.5707963)), lod).rgb; return c * c * uSkyM * uSkyK; }
vec3 irr(vec3 n) { return max(vec3(0.0), uSH[0] * .282095 + .488603 * (uSH[1] * n.y + uSH[2] * n.z + uSH[3] * n.x) + 1.092548 * (uSH[4] * n.x * n.y + uSH[5] * n.y * n.z + uSH[7] * n.x * n.z) + uSH[6] * .315392 * (3.0 * n.z * n.z - 1.0) + uSH[8] * .546274 * (n.x * n.x - n.y * n.y)); }
// light of the car's own lamps at a point: headlamps with their measured-style beam pattern, cornering lamps, and close to the car the small ones.
// Returns light on the surface (divided by pi, like the sky light). rl: extra light sent straight back to the driver by glass beads and rough tar
vec3 lampsAt(vec3 p, vec3 n, float soft, float back) { if (uLampOn < 0.5) return vec3(0.0); vec3 s = vec3(0.0); vec3 e = normalize(uEye - p);
  for (int i = 0; i < 2; i++) { vec3 v = p - uHp[i]; float z = dot(v, uHf[i]); if (z < 0.05) continue; vec2 q = vec2(dot(v, uHr[i]), dot(v, uHu[i])) / (z * 1.191754); if (max(abs(q.x), abs(q.y)) > 0.99) continue; float d2 = dot(v, v); vec3 l = -v * inversesqrt(d2); vec2 fd = 1.0 - smoothstep(vec2(0.6, 0.6), vec2(0.97), abs(q)); float E = texture(tBeam, q * 0.5 + 0.5).r * fd.x * fd.y / max(d2, 0.05), g = mix(max(0.0, dot(n, l)), 0.5, soft); s += uHc * E * (g / PI + back * max(0.0, dot(l, e)) * max(0.0, dot(l, e))); }
  for (int i = 0; i < 2; i++) { if (uCc[i].r <= 0.0) continue; vec3 v = p - uCp[i]; float d2 = dot(v, v); vec3 l = -v * inversesqrt(d2); s += uCc[i] * smoothstep(0.80, 0.97, dot(-l, uCd[i])) / max(d2, 0.05) * mix(max(0.0, dot(n, l)), 0.5, soft) / PI; }
  if (uSmall > 0.5) { vec3 c = p - uLp[0]; if (dot(c, c) < 1400.0) for (int k = 0; k < 11; k++) { if (uLc[k].r <= 0.0) continue; vec3 v = uLp[k] - p; float d2 = dot(v, v); vec3 l = v * inversesqrt(d2); float a = max(0.0, dot(-l, uLd[k])); s += uLc[k] * (0.85 * a + 0.15 * smoothstep(0.0, 0.4, a)) * mix(max(0.0, dot(n, l)), 0.5, soft) / max(d2, 0.02) / PI; } }
  return s; }
// how much of the sky the car hides from a point on the ground: exact share taken by a flat rectangle overhead (floor at 0.2 m, body at 0.62 m)
float rect(vec2 lo, vec2 hi, float h) { float f = 0.0; vec4 X = vec4(lo.x, hi.x, lo.x, hi.x) / h, Y = vec4(lo.y, lo.y, hi.y, hi.y) / h; vec4 a = inversesqrt(1.0 + X * X), b = inversesqrt(1.0 + Y * Y); vec4 q = X * a * atan(Y * a) + Y * b * atan(X * b); return (q.x + q.w - q.y - q.z) / 6.2831853; }
float carShade(vec3 p) { if (uCarOn < 0.5) return 1.0; vec3 c = (uCar * vec4(p, 1.0)).xyz; if (abs(c.x) > 5.0 || abs(c.z + 1.35) > 7.0 || abs(c.y) > 1.5) return 1.0; float g = clamp(c.y, -0.1, 0.12); float a = rect(vec2(-0.80, -3.35) - c.xz, vec2(0.80, 0.78) - c.xz, 0.20 - g), b = rect(vec2(-0.93, -3.55) - c.xz, vec2(0.93, 0.92) - c.xz, 0.62 - g); return 1.0 - 0.97 * clamp(max(a, b), 0.0, 1.0); }
#define LIT(N) (irr(N) + sunAt(vP, N) + lampsAt(vP, N, 0.0, 0.0))
#define LITS (uUp + sunThrough(vP) + lampsAt(vP, vec3(0.0, 1.0, 0.0), 1.0, 0.0))
vec4 nz(vec2 p) { return texture(tNoise, p); }
// haze: thin everywhere, thicker near the river. rgb = colour of the haze in that direction, a = how much of the object still gets through
vec4 hazeAt(vec3 p) { vec3 v = p - uEye; float l = length(v), dy = v.y; vec3 d = v / max(l, 1e-4);
  float a = 0.00052 * exp(-max(uEye.y, -30.0) / 160.0) * (abs(dy) < 0.5 ? l : l * (1.0 - exp(-dy / 160.0)) / (dy / 160.0));
  float b = 0.0004 * exp(-(uEye.y + 25.0) / 11.0) * (abs(dy) < 0.1 ? l : l * (1.0 - exp(-clamp(dy, -60.0, 400.0) / 11.0)) / (dy / 11.0));
  return vec4(skyLod(normalize(vec3(d.x, 0.075, d.z)), 6.5) * vec3(0.97, 1.0, 1.04) * 0.98, exp(-(a + min(b, 1.2)) * uHaze)); }
vec3 haze(vec3 c, vec3 p) { vec4 h = hazeAt(p); return mix(h.rgb, c, h.a); }
`;
// ---------- sun and moon shadows ---------- three maps seen from the sun: close round the car, the road, the wider land. Soft edges grow with the distance to
// whatever throws the shadow, as they do for a sun half a degree wide
export const SHADOW = /* glsl */`
uniform sampler2D tSh0, tSh1, tSh2; uniform mat4 mSh[3]; uniform vec3 uShW[3]; uniform float uFrm;
#define SEARCH 0.55
#define RANGE 1600.0
float shPick(sampler2D t, vec3 q, vec3 w) { float a = 6.2831853 * fract(52.9829189 * fract(dot(gl_FragCoord.xy + 5.588238 * uFrm, vec2(0.06711056, 0.00583715)))), bl = 0.0, n = 0.0, z = q.z - w.z; vec2 k = w.xy;
  for (int i = 0; i < 5; i++) { float r = sqrt((float(i) + 0.5) / 5.0), b = a + float(i) * 2.399963; float d = textureLod(t, q.xy + vec2(cos(b), sin(b)) * r * k * SEARCH, 0.0).r; if (d < z) { bl += d; n += 1.0; } }
  if (n < 0.5) return 1.0; float pen = clamp((z - bl / n) * RANGE * 0.0046, 0.012, SEARCH), s = 0.0; for (int i = 0; i < 8; i++) { float r = sqrt((float(i) + 0.5) / 8.0), b = a + 1.0 + float(i) * 2.399963; s += step(z, textureLod(t, q.xy + vec2(cos(b), sin(b)) * r * k * pen, 0.0).r); } return s / 8.0; }
bool shIn(vec3 q) { return max(abs(q.x - 0.5), abs(q.y - 0.5)) < 0.485 - 0.09 * fract(52.9829189 * fract(dot(gl_FragCoord.yx + 5.588238 * uFrm, vec2(0.06711056, 0.00583715)))) && q.z < 1.0; }
float sunQuick(vec3 p);
float sunVis(vec3 p) { vec3 q = (mSh[0] * vec4(p, 1.0)).xyz; if (shIn(q)) return shPick(tSh0, q, uShW[0]) * sunQuick(p); q = (mSh[1] * vec4(p, 1.0)).xyz; if (shIn(q)) return shPick(tSh1, q, uShW[1]) * ((q = (mSh[2] * vec4(p + vec3(0.0, 0.8, 0.0), 1.0)).xyz), shIn(q) ? step(q.z - uShW[2].z * 3.0, textureLod(tSh2, q.xy, 0.0).r) : 1.0); q = (mSh[2] * vec4(p + vec3(0.0, 0.8, 0.0), 1.0)).xyz; if (shIn(q)) return shPick(tSh2, q, uShW[2]); return 1.0; }
// one look instead of thirteen, for the thousands of thin things drawn over each other
float sunQuick(vec3 p) { float a = 6.2831853 * fract(52.9829189 * fract(dot(gl_FragCoord.xy + 5.588238 * uFrm, vec2(0.06711056, 0.00583715)))); vec2 o = vec2(cos(a), sin(a)); vec3 q = (mSh[1] * vec4(p, 1.0)).xyz; if (shIn(q)) return step(q.z - uShW[1].z * 6.0, textureLod(tSh1, q.xy + o * uShW[1].xy * 0.16, 0.0).r); q = (mSh[2] * vec4(p + vec3(0.0, 0.8, 0.0), 1.0)).xyz; return shIn(q) ? step(q.z - uShW[2].z, textureLod(tSh2, q.xy + o * uShW[2].xy * 0.4, 0.0).r) : 1.0; }
vec3 sunAt(vec3 p, vec3 n) { float l = dot(n, uSunDir); if (uSunOn < 0.5 || l <= 0.0) return vec3(0.0); return uSunCol * l * sunVis(p); }
// thin leaves and stalks: light falls on them from any side, and shines through towards you when the sun is behind them
vec3 sunThrough(vec3 p) { if (uSunOn < 0.5) return vec3(0.0); float f = max(0.0, dot(normalize(p - uEye), uSunDir)); return uSunCol * sunQuick(p) * (0.32 + 1.1 * f * f * f * f); }
// the sun's own reflection in a rough surface
vec3 sunSpec(vec3 p, vec3 n, float rough) { float l = dot(n, uSunDir); if (uSunOn < 0.5 || l <= 0.0) return vec3(0.0); vec3 v = normalize(uEye - p), h = normalize(v + uSunDir); float a = rough * rough, a2 = a * a, nh = max(0.0, dot(n, h)), d = nh * nh * (a2 - 1.0) + 1.0, nv = max(0.05, dot(n, v)), F = 0.04 + 0.96 * pow(1.0 - max(0.0, dot(v, h)), 5.0); return uSunCol * min(l * a2 / (d * d) * F * 0.25 / (max(l, 0.05) * nv + 0.05), 6.0) * sunVis(p); }
`;
// haze changes slowly, so it is worked out at the corners of each triangle and not again for every pixel
const bake = o => { const v = o.vert, i = v.lastIndexOf('gl_Position'); return o.pixelHaze || !/\bvP\b/.test(v) ? { vertexShader: COMMON + v, fragmentShader: COMMON + SHADOW + o.frag } : { vertexShader: COMMON + 'varying vec4 vHz;\n' + v.slice(0, i) + 'vHz = hazeAt(vP); ' + v.slice(i), fragmentShader: COMMON + SHADOW + 'varying vec4 vHz;\n' + o.frag.replace(/\bhaze\(/g, 'hazed(').replace('void main()', 'vec3 hazed(vec3 c, vec3 p) { return mix(vHz.rgb, c, vHz.a); }\nvoid main()') }; };
// Full detail adds up many frames (camera.js), so soft edges of grass, leaves and bark are drawn as fine dots that change every frame and melt together. Light detail uses the graphics chip's own edge smoothing
export const OPT = { dots: false };
const dots = f => { const i = f.lastIndexOf('void main()'); return f.slice(0, i) + 'void mainA()' + f.slice(i + 11) + '\nvoid main() { mainA(); if (gl_FragColor.a < 0.03 + 0.94 * fract(52.9829189 * fract(dot(gl_FragCoord.xy + 5.588238 * uFrm, vec2(0.06711056, 0.00583715))))) discard; gl_FragColor.a = 1.0; }'; };
export function mat(o) { const D = o.a2c && OPT.dots, B = bake(o); if (D) B.fragmentShader = dots(B.fragmentShader);
  return new T.ShaderMaterial({ uniforms: { ...U, ...(o.uniforms || {}) }, ...B, side: o.side ?? T.FrontSide, transparent: !!o.blend, depthWrite: o.depthWrite ?? !o.blend, depthTest: o.depthTest ?? true, alphaToCoverage: !!o.a2c && !D, defines: o.defines || {}, polygonOffset: !!o.offset, polygonOffsetFactor: -(o.offset || 0), polygonOffsetUnits: -(o.offset || 0) * 2,
    ...(o.blend ? { blending: T.CustomBlending, blendSrc: T.OneFactor, blendDst: T.OneMinusSrcAlphaFactor, blendEquation: T.AddEquation, premultipliedAlpha: true } : {}) });
}
export const TBN = /* glsl */`mat3 tbn(vec3 N, vec3 p, vec2 uv) { vec3 a = dFdx(p), b = dFdy(p); vec2 c = dFdx(uv), d = dFdy(uv); vec3 bp = cross(b, N), ap = cross(N, a); vec3 t = bp * c.x + ap * d.x, s = bp * c.y + ap * d.y; float m = inversesqrt(max(max(dot(t, t), dot(s, s)), 1e-20)); return mat3(t * m, s * m, N); }`;
// reflections of the sky for rough things, with the woods beside the road hiding the low sky
export const SPEC = /* glsl */`
vec3 envSpec(vec3 N, vec3 V, float rough, float woods, vec2 side) { vec3 r = reflect(-V, N); r.y = abs(r.y); float h = max(1e-3, length(r.xz)), sx = abs(dot(r.xz / h, side)), tree = 1.35 * sx * woods, seen = smoothstep(tree * 0.35 - 0.02, tree * 1.15 + 0.06, r.y / h);
  vec3 c = mix(vec3(0.16, 0.15, 0.14) * uUp, skyLod(r, 3.0 + rough * 5.0), mix(1.0, seen, 0.92)); float nv = clamp(dot(N, V), 0.0, 1.0); vec4 q = rough * vec4(-1.0, -0.0275, -0.572, 0.022) + vec4(1.0, 0.0425, 1.04, -0.04); float a = min(q.x * q.x, exp2(-9.28 * nv)) * q.x + q.y; vec2 ab = vec2(-1.04, 1.04) * a + q.zw; return c * (0.04 * ab.x + ab.y); }`;

// ---------- loading ----------
export async function bitmap(url, w, h) { const r = await fetch(url); if (!r.ok) throw new Error(url + ' did not load (' + r.status + ')'); const b = await r.blob(), im = new Image(); im.src = URL.createObjectURL(b); await im.decode(); const c = document.createElement('canvas'); c.width = w || im.naturalWidth; c.height = h || im.naturalHeight; const x = c.getContext('2d', { willReadFrequently: true }); x.imageSmoothingQuality = 'high'; x.drawImage(im, 0, 0, c.width, c.height); URL.revokeObjectURL(im.src); return { c, x, w: c.width, h: c.height, data: () => x.getImageData(0, 0, c.width, c.height).data }; }
export function tex(b, { srgb = false, repeat = false, flip = false, aniso = 8, mips = true } = {}) { const t = new T.CanvasTexture(b.c); t.flipY = flip; t.colorSpace = srgb ? T.SRGBColorSpace : T.NoColorSpace; t.wrapS = t.wrapT = repeat ? T.RepeatWrapping : T.ClampToEdgeWrapping; t.anisotropy = aniso; t.generateMipmaps = mips; t.minFilter = mips ? T.LinearMipmapLinearFilter : T.LinearFilter; return t; }
export async function layers(urls, size, srgb, aniso = 8) { const d = new Uint8Array(size * size * 4 * urls.length); for (let i = 0; i < urls.length; i++) { const b = await bitmap(urls[i], size, size); d.set(b.data(), size * size * 4 * i); b.c.width = 1; } const t = new T.DataArrayTexture(d, size, size, urls.length); t.colorSpace = srgb ? T.SRGBColorSpace : T.NoColorSpace; t.wrapS = t.wrapT = T.RepeatWrapping; t.minFilter = T.LinearMipmapLinearFilter; t.magFilter = T.LinearFilter; t.generateMipmaps = true; t.anisotropy = aniso; t.needsUpdate = true; return t; }
export async function cut(colour, alpha, scale = 1) { const a = await bitmap(colour), w = a.w * scale, h = a.h * scale, c = await bitmap(colour, w, h), o = await bitmap(alpha, w, h), d = c.data(), e = o.data(); for (let i = 0; i < d.length; i += 4) d[i + 3] = e[i]; const t = new T.DataTexture(new Uint8Array(d.buffer), w, h); t.colorSpace = T.SRGBColorSpace; t.minFilter = T.LinearMipmapLinearFilter; t.magFilter = T.LinearFilter; t.generateMipmaps = true; t.anisotropy = 4; t.needsUpdate = true; return t; }
// the same, with the colour already multiplied by the see-through amount: small copies of the picture then keep clean edges
export async function cutPre(colour, alpha, scale = 1) { const t = await cut(colour, alpha, scale), d = t.image.data, L = new Uint8Array(65536); for (let a = 0; a < 256; a++) for (let c = 0; c < 256; c++) L[a * 256 + c] = Math.round(255 * ((c / 255) ** 2.2 * a / 255) ** (1 / 2.2)); for (let i = 0; i < d.length; i += 4) { const a = d[i + 3] * 256; d[i] = L[a + d[i]]; d[i + 1] = L[a + d[i + 1]]; d[i + 2] = L[a + d[i + 2]]; } return t; }
// a small repeating noise picture: four sizes of cloudy noise in r, g, b, a
export function noiseTexture() { const N = 256, t = new T.DataTexture(NOISE, N, N); t.wrapS = t.wrapT = T.RepeatWrapping; t.minFilter = T.LinearMipmapLinearFilter; t.magFilter = T.LinearFilter; t.generateMipmaps = true; t.needsUpdate = true; return t; }

// the same material, drawn only as a shape for the shadow maps
export function shadowOf(m, cut = 0.35, extra = {}) { const f = m.fragmentShader, i = f.lastIndexOf('void main()'); return new T.ShaderMaterial({ uniforms: m.uniforms, defines: { ...m.defines }, vertexShader: m.vertexShader, fragmentShader: f.slice(0, i) + 'void main_()' + f.slice(i + 11) + `\nvoid main() { main_(); if (gl_FragColor.a < ${cut.toFixed(2)}) discard; gl_FragColor = vec4(1.0); }`, side: T.DoubleSide, ...extra }); }
