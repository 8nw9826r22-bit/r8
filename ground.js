// The look of the road, the land, the water and the holes in the tarmac.
import * as T from './three.module.min.js';
import * as W from './world.js';
import { mat, TBN, SPEC, layers, U } from './gfx.js';

const vert = /* glsl */`attribute vec4 mx; varying vec3 vP, vN; varying vec4 vM;
#ifdef ROAD
attribute vec2 side; varying vec2 vR;
#endif
void main() { vP = position; vN = normal; vM = mx;
#ifdef ROAD
vR = side;
#endif
gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }`;
// light reaching the ground between the trees: a fine map around you (it wraps round as you move), a plain estimate beyond it
export const SHADE = `uniform sampler2D tShade; float shadeAt(vec2 w, float F) { float d = max(abs(w.x - uEye.x), abs(w.y - uEye.z)); return mix(texture(tShade, w / 256.0).r, mix(1.0, 0.62, F), smoothstep(62.0, 78.0, d)); }`;
// colour of the land from far off. Used alone for distant ground, and the near version turns into it, so the change cannot be seen
const FAR = /* glsl */`uniform vec3 uAvg[6];
float sq(float x) { return x * x; } float hash1(float n) { return fract(sin(n * 91.3458) * 47453.5453); }
void weights(float o, float slope, float F, vec4 n1, vec4 n2, out float k[6], out float forest) { forest = smoothstep(3.5, 9.5, o + (n1.g - 0.5) * 9.0 + (n2.r - 0.5) * 5.0) * F; float ditch = exp(-sq((o - 3.6) / 0.9));
  k[4] = (1.0 - smoothstep(0.15, 1.25, o + (n2.g - 0.5) * 2.4)) * 1.25 + 0.25 * smoothstep(0.60, 0.75, n2.r) * (1.0 - forest); k[3] = 0.9 * ditch * smoothstep(0.35, 0.65, n1.b) + smoothstep(0.62, 0.76, n1.a) * 0.55 + smoothstep(0.24, 0.5, slope) * 1.3 * (1.0 - 0.6 * n2.g);
  k[0] = forest * (0.35 + 1.3 * smoothstep(0.36, 0.62, n1.r)); k[1] = forest * (0.35 + 1.2 * smoothstep(0.62, 0.38, n1.r)); k[2] = (1.0 - forest) * (0.35 + 0.95 * smoothstep(0.35, 0.6, n2.b)); k[5] = (1.0 - forest * 0.75) * smoothstep(0.42, 0.68, n1.g) * 0.95 + 0.25 * smoothstep(0.5, 0.75, n2.a); }
vec3 fieldAt(vec2 w, float F) { vec4 a = nz(w / 1900.0), b = nz(w / 420.0), c = nz(w / 70.0), d = nz(w / 13.0); vec2 f = floor(vec2(dot(w, vec2(0.93, 0.36)) / 310.0 + a.r * 0.6, dot(w, vec2(-0.36, 0.93)) / 190.0 + a.g * 0.6)); float h = fract(sin(dot(f, vec2(12.98, 78.23))) * 43758.5);
  vec3 field = h < 0.4 ? mix(vec3(0.130, 0.108, 0.070), vec3(0.070, 0.060, 0.047), b.g) : h < 0.45 ? vec3(0.115, 0.098, 0.062) : vec3(0.080, 0.079, 0.048); field *= 0.75 + 0.5 * c.g * (0.7 + 0.6 * d.g); vec3 wood = mix(vec3(0.050, 0.044, 0.036), vec3(0.032, 0.033, 0.024), smoothstep(0.50, 0.56, b.b)) * (0.6 + 0.8 * d.r); return mix(field, wood, smoothstep(0.35, 0.65, F)); }
vec3 farGround(float t, float o, float slope, float F, vec2 w, vec4 n1, vec4 n2) { float k[6], fo; weights(o, slope, F, n1, n2, k, fo); vec3 g = vec3(0.0); float s = 0.0; for (int i = 0; i < 6; i++) { float q = k[i] * k[i]; g += uAvg[i] * q; s += q; } g /= max(s, 1e-3); g *= 0.72 + 0.56 * n1.b * (0.6 + 0.8 * n2.a); g *= 1.0 - 0.35 * exp(-sq((o - 3.6) / 1.3)); return mix(g * 0.82, fieldAt(w, F), smoothstep(34.0, 80.0, o) * (1.0 - 0.7 * smoothstep(0.2, 0.45, slope))); }
`;
const cheap = /* glsl */`varying vec3 vP, vN; varying vec4 vM; ${FAR}
#ifdef ROAD
varying vec2 vR;
#endif
void main() { vec2 w = vP.xz; vec3 N = normalize(vN); vec4 n1 = nz(w / 61.0), n2 = nz(w / 9.7 + 0.37); float a = abs(vM.x), o = a - 5.4; vec3 A = farGround(vM.x, o, 1.0 - N.y, vM.z, w, n1, n2); float road = 1.0 - smoothstep(-0.10, 0.12, o + (n2.b - 0.5) * 0.4); if (road > 0.0) { float slab = smoothstep(${(-(4700 - 40)).toFixed(1)}, ${(-(4740 - 40)).toFixed(1)}, vM.y) * smoothstep(${(-(5480 - 40)).toFixed(1)}, ${(-(5440 - 40)).toFixed(1)}, vM.y); A = mix(A, mix(vec3(0.118, 0.115, 0.108), vec3(0.140, 0.136, 0.125), slab) * (0.72 + 0.5 * n1.r), road); }
  float d = length(vP - uEye), sh = mix(1.0, 0.62, vM.z * smoothstep(0.0, 8.0, o)); A = mix(A, vec3(0.45), uClay); vec3 c = A * (irr(N) * sh + sunAt(vP, N) + lampsAt(vP, N, 0.0, 0.0)) * mix(0.80, 0.95, road) + lampsAt(vP, vec3(0.0), 0.0, uRL * road); vec3 V = normalize(uEye - vP); c += mix(vec3(0.02), vec3(0.055), road) * uUp * pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 4.0) * sh; gl_FragColor = vec4(haze(c, vP), 1.0); }`;
const frag = /* glsl */`varying vec3 vP, vN; varying vec4 vM; uniform sampler2DArray gC, gN; ${SHADE} ${TBN} ${SPEC} ${FAR}
#ifdef ROAD
uniform sampler2DArray rC, rN; uniform sampler2D tPatch; varying vec2 vR;
#endif
vec3 pick(sampler2DArray c, float id, vec2 uv, vec2 dx, vec2 dy) { return textureGrad(c, vec3(uv, id), dx * SHARP, dy * SHARP).rgb; }
void main() {
  float lineK = 0.0, t = vM.x, z = vM.y, F = vM.z, a = abs(t), dist = length(vP - uEye); vec2 w = vP.xz; vec4 n1 = nz(w / 61.0), n2 = nz(w / 9.7 + 0.37), n3 = nz(w / 2.3 + 0.71); vec3 V = normalize(uEye - vP), N0 = normalize(vN), N = N0; vec3 A = vec3(0.0), Nt = vec3(0.0, 0.0, 1.0); float rough = 0.95, ao = 1.0, sh = shadeAt(w, F * smoothstep(5.4, 13.0, a)), wet = 0.0, road = 0.0, slope = 1.0 - N0.y, o = a - 5.4;
#ifdef ROAD
  float edge = 5.30 + (n2.b - 0.5) * 0.55 + (n3.g - 0.5) * 0.42 - 0.45 * smoothstep(0.62, 0.80, n1.b); // the tarmac has crumbled along its sides
  road = 1.0 - smoothstep(-0.03, 0.05, a - edge);
#endif
  if (road < 0.999) { vec2 u1 = w / 2.1, u2 = mat2(0.8, 0.6, -0.6, 0.8) * w / 5.3; vec2 dx1 = dFdx(u1), dy1 = dFdy(u1), dx2 = dFdx(u2), dy2 = dFdy(u2); float k[6], forest; weights(o, slope, F, n1, n2, k, forest);
    // whichever layer stands highest at this point wins, as gravel pokes through mud
    vec3 c[6], nn[6]; float top = 0.0; for (int i = 0; i < 6; i++) { if (k[i] < 0.03) { k[i] = 0.0; continue; } bool big = i == 0 || i == 2; nn[i] = pick(gN, float(i), big ? u1 * 0.85 : u1, dx1, dy1); c[i] = pick(gC, float(i), big ? u1 * 0.85 : u1, dx1, dy1); k[i] = min(k[i], 1.2) + nn[i].b * 0.55; top = max(top, k[i]); }
    float s = 0.0; vec3 g = vec3(0.0), m = vec3(0.0); float hh = 0.0; for (int i = 0; i < 6; i++) { if (k[i] <= 0.0) continue; float q = max(0.0, k[i] - top + mix(0.20, 0.95, smoothstep(18.0, 90.0, dist))); s += q; g += c[i] * q; m += nn[i] * q; } g /= s; m /= s; hh = m.b;
    vec3 wide = pick(gC, forest > 0.5 ? (n1.r > 0.49 ? 0.0 : 1.0) : 2.0, u2, dx2, dy2); g *= mix(vec3(1.0), clamp(wide / max(vec3(0.02), textureLod(gC, vec3(0.0, 0.0, forest > 0.5 ? (n1.r > 0.49 ? 0.0 : 1.0) : 2.0), 10.0).rgb), 0.5, 1.7), mix(0.22, 0.6, smoothstep(3.0, 25.0, dist)));
    g *= 0.72 + 0.56 * n1.b * (0.6 + 0.8 * n2.a); g = mix(g, g * vec3(0.86, 1.0, 0.74), 0.5 * smoothstep(0.5, 0.75, n2.g)); ao *= 0.48 + 0.72 * smoothstep(0.05, 0.6, hh); wet = 0.25 * exp(-sq((o - 3.6) / 1.4)); g *= 1.0 - 0.35 * exp(-sq((o - 3.6) / 1.3)); vec3 fg = farGround(t, o, slope, F, w, n1, n2); float fw = smoothstep(55.0, 100.0, dist); g = mix(mix(g, g * fg / max(vec3(0.02), g * 0.5 + uAvg[2] * 0.5), smoothstep(34.0, 80.0, o) * (1.0 - F) * 0.8), fg, fw); ao = mix(ao, 0.80, fw);
    A = g; Nt = vec3((m.xy * 2.0 - 1.0) * (1.0 - fw), 1.0); N = normalize(tbn(N0, vP, u1) * normalize(vec3(Nt.xy, max(0.35, sqrt(max(0.0, 1.0 - dot(Nt.xy, Nt.xy)))))));
  }
#ifdef ROAD
  if (road > 0.001) { float slab = smoothstep(-4660.0, -4700.0, z) * smoothstep(-5440.0, -5400.0, z), young = smoothstep(-1160.0, -1200.0, z) * smoothstep(-2010.0, -1960.0, z);
    vec2 u = vec2(t, z) / 3.05, v = vec2(t + 0.7, z) / 4.1; vec2 dx = dFdx(u), dy = dFdy(u), dx2 = dFdx(v), dy2 = dFdy(v); vec3 g = pick(rC, 0.0, u, dx, dy), m = pick(rN, 0.0, u, dx, dy);
    float craze = (1.0 - 0.9 * slab) * (1.0 - 0.75 * young) * smoothstep(0.50, 0.64, n1.g + (n2.r - 0.5) * 0.5 + 0.10 * exp(-sq((a - 2.8) / 0.8))); if (craze > 0.01) { g = mix(g, pick(rC, 1.0, v, dx2, dy2), craze); m = mix(m, pick(rN, 1.0, v, dx2, dy2), craze); }
    float lng = (1.0 - slab) * smoothstep(0.56, 0.66, nz(vec2(t / 40.0, z / 90.0)).a); if (lng > 0.01) { vec2 l = vec2(t, z) / 3.6 + 0.31; vec3 q = pick(rC, 3.0, l, dFdx(l), dFdy(l)); q = mix(vec3(0.140, 0.137, 0.130), q, 0.72); g = mix(g, q, lng * 0.85); m = mix(m, pick(rN, 3.0, l, dFdx(l), dFdy(l)), lng * 0.85); }
    // repairs: rectangles of darker tar, no two alike
    int cell = int(floor(z / 17.0)) - (PATCH0); vec4 pa = texelFetch(tPatch, ivec2(clamp(cell, 0, PATCHN - 1), 0), 0), pb = texelFetch(tPatch, ivec2(clamp(cell, 0, PATCHN - 1), 1), 0); if (pb.y > 0.5) { vec2 mid = pa.xy + vec2(0.0, float(cell + (PATCH0)) * 17.0), hs = pa.zw; vec2 q = abs(vec2(t, z) - mid) - hs + (n3.rg - 0.5) * 0.16; float e = max(q.x, q.y), p = 1.0 - smoothstep(-0.02, 0.02, e); vec2 l = u * 1.3; vec3 tar = pick(rC, 2.0, l, dFdx(l), dFdy(l)); tar *= pb.x; g = mix(g, tar, p * 0.9); m = mix(m, pick(rN, 2.0, l, dFdx(l), dFdy(l)), p * 0.9); g *= 1.0 - 0.55 * exp(-sq(e / 0.035)) * (0.5 + n3.g * 0.5); }
    if (slab > 0.01) { vec3 cs = pick(rC, 0.0, v * 1.4, dx2, dy2); cs = vec3(dot(cs, vec3(0.3, 0.6, 0.1))) * vec3(1.05, 1.02, 0.94) + vec3(0.018, 0.017, 0.014); g = mix(g, cs * (0.86 + 0.28 * hash1(floor(z / 6.0) * 2.0 + step(0.0, t))), slab); float jz = abs(fract(z / 6.0 + 0.5) - 0.5) * 6.0 + (n3.g - 0.5) * 0.10; g *= 1.0 - 0.62 * slab * exp(-sq(jz / 0.045)) - 0.25 * slab * exp(-sq(jz / 0.22)) * n2.r; float cr = abs(sin(t * 0.9 + 3.0 * n1.r + hash1(floor(z / 6.0)) * 6.0) * 2.2 - (fract(z / 6.0) - 0.5) * 6.0 + (n3.r - 0.5) * 0.7 + (n2.b - 0.5)); g *= 1.0 - slab * (0.42 * exp(-sq(cr / 0.035)) + 0.20 * exp(-sq(cr / 0.14))) * (0.4 + 0.9 * n3.b) * smoothstep(45.0, 14.0, dist) * step(0.45, hash1(floor(z / 6.0) + 5.0)); }
    float seam = t + 0.05 * sin(z * 0.21) + (n3.r - 0.5) * 0.09; g *= 1.0 - 0.62 * exp(-sq(seam / 0.028)) - 0.30 * exp(-sq(seam / 0.16)) * n2.g; // the joint between the two laid halves
    g *= mix(1.0, 0.80, young); g *= 0.56 + 0.50 * n1.r * (0.65 + 0.7 * n2.b); g *= 1.0 - 0.10 * exp(-sq((a - 2.7) / 0.45)) - 0.08 * exp(-sq((a - 1.1) / 0.4)); g *= 1.0 - 0.17 * exp(-sq((a - 1.9) / 0.30)) * n2.g; // tyre lanes, oil between them
    // paint: white, thin, mostly gone
    float dash = step(fract((z + 1.5) / 9.0), 0.40), wear = 0.62 * n3.b + 0.38 * n3.a, bare = smoothstep(0.35, 0.65, n1.b), lx = min(0.06 - abs(t - 0.17), 0.0), line = (1.0 - smoothstep(-0.012, 0.0, abs(t - 0.17) - 0.06)) * dash; line = max(line, 1.0 - smoothstep(-0.012, 0.0, abs(a - ${(W.HALF - 0.62).toFixed(2)} - (n2.r - 0.5) * 0.05) - 0.055)); float px = fwidth(t); bare = mix(bare, 0.15, young); line *= (1.0 - 0.85 * slab) * smoothstep(0.42 + bare * 0.17, 0.56 + bare * 0.17, wear + (m.b - 0.5) * 0.35 + 0.05); g = mix(g, vec3(0.50, 0.49, 0.46) * (0.75 + 0.4 * n3.r), line * 0.80); lineK = line;
    // moss and dirt gather in the cracks and along the sides, dead leaves and grit on top
    float low = 1.0 - smoothstep(0.25, 0.62, m.b), side = smoothstep(2.6, 5.2, a + (n2.g - 0.5) * 2.6); g = mix(g, vec3(0.060, 0.064, 0.026) * (0.7 + 0.8 * n3.g), low * smoothstep(0.50, 0.66, n2.a) * (0.35 + 0.65 * side)); float dirt = smoothstep(0.55, 0.95, side * 0.8 + (n3.g - 0.5) * 1.1 + (n2.b - 0.5) * 0.9); vec2 gl = w / 2.1; vec3 grit = pick(gC, 4.0, gl, dFdx(gl), dFdy(gl)); g = mix(g, grit * vec3(0.62, 0.58, 0.52), dirt * 0.85); float moss = smoothstep(0.60, 0.74, n2.a * 0.55 + side * 0.45 + (n3.r - 0.5) * 0.3) * side; g = mix(g, vec3(0.050, 0.052, 0.028) * (0.6 + n3.b), moss * 0.5);
    wet = mix(wet, smoothstep(0.60, 0.78, n1.a + (n2.b - 0.5) * 0.35) * (1.0 - dirt * 0.6), road); g *= 1.0 - 0.38 * wet; vec3 nr = vec3((m.xy * 2.0 - 1.0) * 1.15, 1.0); vec3 Nr = normalize(tbn(N0, vP, u) * normalize(vec3(nr.xy, 1.0)));
    A = mix(A, g, road); N = normalize(mix(N, Nr, road)); ao = mix(ao, 0.72 + 0.32 * smoothstep(0.1, 0.6, m.b), road); rough = mix(rough, mix(0.86, 0.42, wet), road);
  }
#endif
  A = mix(A, vec3(0.45), uClay); sh *= carShade(vP); vec3 c = A * (irr(N) * sh + sunAt(vP, N) + lampsAt(vP, N, 0.0, 0.0)) * ao;
#ifdef ROAD
  c += lampsAt(vP, vec3(0.0), 0.0, uRL * road * (1.0 + 14.0 * lineK));
#endif
 
#ifdef ROAD
  c += envSpec(N, V, mix(rough, 0.6, wet * (1.0 - road)), F * (1.0 - 0.85 * vM.w), vR) * (0.25 + 0.75 * sh) * mix(0.25, 1.0, road) * ao; c += sunSpec(vP, N, mix(0.62, 0.34, wet)) * road * ao;
#else
  c += 0.02 * uUp * pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 4.0) * sh;
#endif
  gl_FragColor = vec4(haze(c, vP), 1.0); }`;

function patchPic() { const n = W.PATCHN, d = new Float32Array(n * 8); W.PATCHES.forEach((p, i) => { if (!p) return; d.set([p[0], p[1] - (i + W.PATCH0) * 17, p[2], p[3]], i * 4); d.set([p[4], 1, 0, 0], (n + i) * 4); }); const t = new T.DataTexture(d, n, 2, T.RGBAFormat, T.FloatType); t.needsUpdate = true; return t; }
export async function groundLooks(q, shade, stand) {
  const S = q.light ? 512 : 1024, R = q.light ? 1024 : 2048, n = (p, k) => Array.from({ length: k }, (_, i) => `./${p}${i}.jpg`), [gC, gN, rC, rN] = await Promise.all([layers(n('gc', 6), S, true, q.aniso), layers(n('gn', 6), S, false, q.aniso), layers(n('rc', 4), R, true, q.aniso), layers(n('rn', 4), R, false, q.aniso)]);
  const lin = Float32Array.from({ length: 256 }, (_, i) => (i / 255) ** 2.2), avg = Array.from({ length: 6 }, (_, l) => { const s = [0, 0, 0], d = gC.image.data, o = l * S * S * 4; let n = 0; for (let i = 0; i < S * S; i += 37, n++) for (let c = 0; c < 3; c++) s[c] += lin[d[o + i * 4 + c]]; return new T.Vector3(...s.map(v => v / n)); });
  const uniforms = { gC: { value: gC }, gN: { value: gN }, rC: { value: rC }, rN: { value: rN }, tShade: { value: shade }, uAvg: { value: avg }, tStand: { value: stand }, tPatch: { value: patchPic() } }, make = (f, d) => mat({ vert, frag: f, uniforms, defines: { SHARP: '0.75', PATCH0: W.PATCH0, PATCHN: W.PATCHN, ...d } });
  return { uniforms, road: make(frag, { ROAD: 1 }), roadFar: make(cheap, { ROAD: 1 }), land: make(frag, {}), landFar: make(cheap, {}) };
}
// river far below
export function river() { const g = new T.PlaneGeometry(420, 7600, 1, 1); g.rotateX(-Math.PI / 2); g.translate(-190, W.RIVER, -100);
  return new T.Mesh(g, mat({ pixelHaze: true, vert: `varying vec3 vP; void main() { vP = position; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }`, frag: /* glsl */`varying vec3 vP; void main() { vec3 V = normalize(uEye - vP); vec2 w = vP.xz; vec4 a = nz(w / 7.0 + vec2(0.004, 0.017) * uTime), b = nz(w / 2.1 - vec2(0.02, 0.011) * uTime); float d = length(uEye - vP); vec3 N = normalize(vec3((a.g + b.r - 1.0) * 0.05 * exp(-d / 160.0), 1.0, (a.b + b.g - 1.0) * 0.05 * exp(-d / 160.0))); float f = 0.02 + 0.98 * pow(1.0 - max(0.0, dot(N, V)), 5.0); vec3 r = reflect(-V, N); r.y = abs(r.y); vec3 c = mix(vec3(0.030, 0.034, 0.028) * uUp, mix(vec3(0.11, 0.105, 0.095) * uUp, skyLod(r, 3.0), smoothstep(0.05, 0.30, r.y)), f); gl_FragColor = vec4(haze(c, vP), 1.0); }` })); }


export function holeMesh(h, uniforms) { const t = new T.DataTexture(h.map, 64, 64); t.minFilter = t.magFilter = T.LinearFilter; t.needsUpdate = true; const ge = new T.BufferGeometry(); ge.setAttribute('position', new T.BufferAttribute(h.pos, 3)); ge.setAttribute('st', new T.BufferAttribute(h.st, 2)); ge.setIndex(new T.BufferAttribute(h.idx, 1)); ge.computeBoundingSphere();
  const me = new T.Mesh(ge, holeMat); me.onBeforeRender = () => { const u = holeMat.uniforms; u.tH.value = t; u.uC.value.set(...h.c); u.uWet.value = h.wet; u.uSide.value.set(...h.side); u.uOpen.value.set(...h.open); holeMat.uniformsNeedUpdate = true; }; me.renderOrder = 1; me.userData.tex = t; return me; }
let holeMat; export function holeLook(uniforms) { holeMat = mat({ blend: true, offset: 1, uniforms: { ...uniforms, tH: { value: null }, uC: { value: new T.Vector4() }, uWet: { value: 0 }, uSide: { value: new T.Vector2() }, uOpen: { value: new T.Vector2() } }, vert: `attribute vec2 st; varying vec3 vP; varying vec2 vS; void main() { vP = position; vS = st; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }`, frag: /* glsl */`varying vec3 vP; varying vec2 vS; uniform sampler2D tH; uniform sampler2D tStand; uniform vec2 uSide, uOpen; uniform vec4 uC; uniform float uWet; uniform sampler2DArray gC, gN, rC, rN; ${SHADE} ${TBN}
      // what the water shows: the sky, and the row of trees on each side, found by following the ray to where the woods begin
      vec3 mirror(vec3 r) { vec3 c = skyLod(r, 0.0); c = mix(skyLod(normalize(vec3(r.x, 0.075, r.z)), 6.5), c, smoothstep(0.02, 0.2, r.y)); float across = dot(r.xz, uSide), ahead = dot(r.xz, vec2(-uSide.y, uSide.x)); float wall = (across > 0.0 ? 14.0 - vS.x : 14.0 + vS.x), l = wall / max(0.03, abs(across)), up = r.y * l, alongr = vS.y + ahead * l; float op = across > 0.0 ? uOpen.y : uOpen.x; if (up < 21.0) { float g = floor(alongr / 38.0); vec2 q = vec2(fract(alongr / 38.0) * 0.88 + 0.06, 1.0 - clamp(up / 21.0, 0.004, 0.99)); vec4 s = textureLod(tStand, vec2((mod(g, 2.0) + q.x) * 0.5, (mod(floor(g * 0.5), 2.0) + q.y) * 0.25), 1.0 + log2(1.0 + l * 0.02)); c = c * (1.0 - s.a * (1.0 - op)) + s.rgb * LIT(vec3(0.0, 1.0, 0.0)) * (1.0 - op); } return c; }
      void main() { vec2 q = (vS - uC.xy) / uC.zw * 0.5 + 0.5; if (max(abs(q.x - 0.5), abs(q.y - 0.5)) > 0.495) discard; vec4 h = texture(tH, q); vec4 n3 = nz(vS / 2.3), n4 = nz(vS / 0.61); float e = h.g * 1.6 + (n4.b - 0.5) * 0.16, in_ = 1.0 - smoothstep(0.95, 1.02, e), rim = exp(-pow((e - 0.98) / 0.05, 2.0)); vec2 u = vP.xz / 1.25; vec3 m = texture(gN, vec3(u, 4.0)).rgb, N = normalize(tbn(vec3(0.0, 1.0, 0.0), vP, u) * normalize(vec3((m.xy * 2.0 - 1.0) * 1.1, 1.0)));
        vec3 A = mix(texture(gC, vec3(u, 4.0)).rgb * vec3(0.60, 0.57, 0.52), vec3(0.055, 0.047, 0.036), 0.45 * smoothstep(0.9, 0.2, e)); A *= 0.65 + 0.55 * m.b; A *= 1.0 - 0.55 * exp(-pow((e - 0.93) / 0.09, 2.0)); float lev = (h.r - 0.5) * 0.12 * 255.0 / 254.0 + (m.b - 0.5) * 0.006; float water = uWet * (1.0 - smoothstep(-0.0015, 0.0015, lev)) * smoothstep(1.10, 0.95, e), damp = uWet * smoothstep(0.022, 0.0, lev); A *= 1.0 - 0.5 * damp; float s = shadeAt(vP.xz, 0.4) * carShade(vP); vec3 c = mix(A, vec3(0.45), uClay) * LIT(N) * s;
        vec3 V = normalize(uEye - vP), W = normalize(vec3((nz(vS / 1.7 + uTime * 0.01).b - 0.5) * 0.006, 1.0, (nz(vS / 1.3 - uTime * 0.012).b - 0.5) * 0.006)), r = reflect(-V, W); r.y = abs(r.y); float f = 0.02 + 0.98 * pow(1.0 - max(0.0, dot(W, V)), 5.0); vec3 rr = r; vec3 bed = c * mix(1.0, 0.35, smoothstep(0.0, -0.03, lev)) + vec3(0.012, 0.010, 0.007) * uUp; c = mix(c, mix(bed, mirror(rr), f), water); float al = max(in_, 0.30 * damp * smoothstep(1.45, 1.0, e)) ; al = max(al, water); vec3 o = mix(c, vec3(0.03, 0.029, 0.027) * uUp, (al > in_ ? 1.0 - water : 0.0) * (1.0 - in_)); gl_FragColor = vec4(haze(o, vP) * al, al); }` }); return holeMat; }
