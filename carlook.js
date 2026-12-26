// The car's own materials, taught two things about this place: the sun reaches them only where the shadow maps say so, and shiny paint and glass
// reflect the rows of trees on both sides where they really stand, so the reflections slide over the bodywork as you drive.
import * as T from './three.module.min.js';
import { U, COMMON, SHADOW } from './gfx.js';
export const R = { tStand: { value: null }, uRoad: { value: new T.Vector4() }, uRoadP: { value: new T.Vector4() }, uWall: { value: new T.Vector4(1, 1, 13, 13) }, uWallA: { value: new T.Vector4(1, 1, 1, 1) }, uIn: { value: 0 } };
// uRoad: direction along the road (x, z) and across it; uRoadP: a point on its middle line (x, height, z) and metres driven; uWall: how closed the woods are left and right, how far off they stand
const MIRROR = `
uniform sampler2D tStand; uniform vec4 uRoad, uRoadP, uWall, uWallA; uniform float uIn;
vec3 around(vec3 p, vec3 r, float rough) { float lod = 1.0 + rough * 9.0; vec3 up = normalize(vec3(r.x, max(r.y, 0.02), r.z)); vec3 c = skyLod(up, lod); c = mix(skyLod(normalize(vec3(r.x, 0.075, r.z)), 6.5), c, smoothstep(0.02, 0.2, r.y));
  vec2 q = p.xz - uRoadP.xz; float t = dot(q, uRoad.zw), s = dot(q, uRoad.xy), across = dot(r.xz, uRoad.zw), ahead = dot(r.xz, uRoad.xy), side = across > 0.0 ? 1.0 : -1.0, wall = side > 0.0 ? uWall.w - t : uWall.z + t, l = wall / max(0.02, abs(across)), h = p.y + r.y * l - uRoadP.y, a = uRoadP.w + s + ahead * l, to = clamp(s + ahead * l, 0.0, 90.0) / 45.0, op = side > 0.0 ? mix(mix(uWall.y, uWallA.y, min(to, 1.0)), uWallA.w, max(0.0, to - 1.0)) : mix(mix(uWall.x, uWallA.x, min(to, 1.0)), uWallA.z, max(0.0, to - 1.0));
  if (l > 0.0 && l < 420.0 && h < 21.0 && r.y > -0.2) { float g = floor(a / 38.0); vec2 u = vec2(fract(a / 38.0) * 0.88 + 0.06, 1.0 - clamp(h / 21.0, 0.004, 0.99)); vec4 k = textureLod(tStand, vec2((mod(g, 2.0) + u.x) * 0.5, (mod(floor(g * 0.5), 2.0) + u.y) * 0.25), max(0.0, log2(1.0 + l * 0.05) + rough * 7.0)); float f = exp(-l * 0.0022); c = mix(c, k.rgb * (uUp + uSunCol * uSunOn * 0.35) + c * (1.0 - k.a), op * f); }
  if (r.y < 0.0) { float d = (p.y - uRoadP.y) / max(0.01, -r.y); vec3 g = p + r * d; float tt = abs(dot(g.xz - uRoadP.xz, uRoad.zw)); vec3 A = mix(vec3(0.105, 0.10, 0.092), vec3(0.085, 0.080, 0.048), smoothstep(5.0, 5.8, tt)); vec3 gc = A * (uUp * 0.92 + uSunCol * max(0.0, uSunDir.y) * uSunOn * 0.6); c = mix(c, gc, smoothstep(0.0, -0.04, r.y)); }
  return c; }`;
export function teach(m, shiny, glass) { // shiny: also use the moving surroundings. glass: mirror images on it are not weakened by how clear it is
  if (glass) m.premultipliedAlpha = true;
  m.onBeforeCompile = sh => { for (const k of ['tSky', 'tNoise', 'uHaze', 'uClay', 'uTime', 'uPx', 'uSH', 'uEye', 'uUp', 'uNight', 'uLampOn', 'uGlow', 'uSkyK', 'uSkyM', 'uSunOn', 'uSmall', 'uRL', 'uCarOn', 'tBeam', 'uHp', 'uHr', 'uHu', 'uHf', 'uHc', 'uCp', 'uCd', 'uCc', 'uLp', 'uLc', 'uLd', 'uCar', 'uSunDir', 'uSunCol', 'tSh0', 'tSh1', 'tSh2', 'mSh', 'uShW', 'uFrm']) sh.uniforms[k] = U[k]; if (shiny) for (const k in R) sh.uniforms[k] = R[k];
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWp;').replace('#include <project_vertex>', '#include <project_vertex>\n vWp = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    const body = COMMON.replace(/precision[^;]*;/g, '').replace('#define PI 3.14159265', '');
    let f = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vWp;\n' + body + SHADOW + (shiny ? MIRROR : ''));
    f = f.replace('#include <lights_fragment_begin>', T.ShaderChunk.lights_fragment_begin.replace('getDirectionalLightInfo( directionalLight, directLight );', 'getDirectionalLightInfo( directionalLight, directLight ); directLight.color *= sunVis(vWp);'));
    if (shiny) f = f.replace('#include <envmap_physical_pars_fragment>', T.ShaderChunk.envmap_physical_pars_fragment.replace(/envMapColor = textureCubeUV\( envMap, envMapRotation \* reflectVec, roughness \);|vec4 envMapColor = textureCubeUV\( envMap, envMapRotation \* reflectVec, roughness \);/, 'vec4 envMapColor = vec4(around(vWp, reflectVec, roughness) / max(envMapIntensity, 1e-6), 1.0);'));
    if (shiny && !f.includes('around(vWp')) throw new Error('paint reflection patch did not apply'); if (glass) f = f.replace('#include <premultiplied_alpha_fragment>', 'gl_FragColor.rgb *= mix(1.0, gl_FragColor.a, uIn);'); sh.fragmentShader = f; };
  m.customProgramCacheKey = () => (shiny ? 'shiny' : 'sunny') + (glass ? 'g' : ''); return m; }
