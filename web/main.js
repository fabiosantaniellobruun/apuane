// Apuane dal mare: terrain, town and sea in three.js over a Cloud Lab sky.
// World frame (metres): x = east, y = up, z = south; origin at meta.origin (UTM 32N).
// Cloud Lab frame (km): x = east, y = up, z = north, yaw = compass bearing.
import * as THREE from 'three';
import {Reflector} from 'three/addons/objects/Reflector.js';
import {createCloudRenderer, scene as cloudScene, lighting, clouds} from '../vendor/cloud-lab/engine/index.mjs';
import {sunPosition, romeTime, sunTimes} from './sun.js';
import {lang, tr, translate} from './i18n.js';

const $ = id => document.getElementById(id);
const status = $('status');
translate();
const rad = Math.PI / 180;

const meta = await (await fetch('data/meta.json')).json();
const [E0, N0] = meta.origin;
const rect = b => new THREE.Vector4(b[0] - E0, N0 - b[3], b[2] - b[0], b[3] - b[1]);

async function inflate(url) {
  const res = await fetch(url);
  if (!res.ok) throw Error(`${url}: ${res.status}`);
  return new Response(res.body.pipeThrough(new DecompressionStream('deflate'))).arrayBuffer();
}
// Half float of every int16 height times heightStep: one table, not 22 million conversions.
const halfOf = new Uint16Array(65536);
for (let k = -32768; k < 32768; k++) halfOf[k & 0xffff] = THREE.DataUtils.toHalfFloat(k * meta.heightStep);
async function heightTexture(name, n) {
  const d = new Int16Array(await inflate(`data/height-${name}.bin`));
  const f = new Float32Array(n * n);
  // build.py stores differences along x then y: add them back up row by row, then column by column
  for (let y = 0, i = 0; y < n; y++) for (let x = 0, s = 0; x < n; x++, i++) f[i] = s += d[i];
  for (let i = n; i < f.length; i++) f[i] += f[i - n];
  const h = new Uint16Array(f.length);
  for (let i = 0; i < f.length; i++) h[i] = halfOf[f[i] & 0xffff];   // f holds the stored int16 values
  // Half floats: whole metres up to 2048 m, 2 m steps above (only the far grid), half the GPU memory
  // (45 MB instead of 89), and filterable everywhere (iPhones can't filter 32-bit floats: no OES_texture_float_linear).
  const t = new THREE.DataTexture(h, n, n, THREE.RedFormat, THREE.HalfFloatType);
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}
function photo(name, bounds) {
  if (!bounds) return [Object.assign(new THREE.DataTexture(new Uint8Array(4), 1, 1), {needsUpdate: true}), 0, new THREE.Vector4()];
  const t = new THREE.TextureLoader().load(`data/${name}`);
  t.flipY = false;   // row 0 is north, as in the height grids
  t.anisotropy = 8;
  return [t, 1, rect(bounds)];
}

const [nearH, farH] = await Promise.all([heightTexture('near', meta.near.n), heightTexture('far', meta.far.n)]);
const [ortho, hasOrtho, orthoRect] = photo('ortho.webp', meta.ortho);
const [coast, hasCoast, coastRect] = photo('ortho_coast.webp', meta.orthoCoast);
const [orthoMask] = photo('ortho-mask.png', meta.ortho);

const v3 = () => ({value: new THREE.Vector3()});
const U = {
  nearH: {value: nearH}, farH: {value: farH},
  nearRect: {value: rect(meta.near.bounds)}, farRect: {value: rect(meta.far.bounds)},
  ortho: {value: ortho}, orthoRect: {value: orthoRect}, hasOrtho: {value: hasOrtho},
  orthoCoast: {value: coast}, coastRect: {value: coastRect}, hasCoast: {value: hasCoast}, orthoMask: {value: orthoMask},
  sun: v3(), zenith: v3(), horizon: v3(), below: v3(), direct: v3(), skyFill: v3(), bounce: v3(),
  halo: {value: 1}, haze: {value: 1}, exposure: {value: 0}, curve: {value: 1}, display: {value: 1}, sea: {value: 1}, ghost: {value: 1},
  resolution: {value: new THREE.Vector2()}, time: {value: 0},
};

const COMMON = /* glsl */`
uniform sampler2D nearH, farH, ortho, orthoCoast, orthoMask;
uniform vec4 nearRect, farRect, orthoRect, coastRect;
uniform float hasOrtho, hasCoast, halo, haze, exposure, time, display, sea;
uniform vec3 sun, zenith, horizon, below, direct, skyFill, bounce;
uniform vec2 resolution;
varying vec3 vWorld;

vec2 rectUv(vec4 r, vec2 xz) { return (xz - r.xy) / r.zw; }
float inside(vec2 uv) { return step(0., uv.x) * step(0., uv.y) * step(uv.x, 1.) * step(uv.y, 1.); }
float heightAt(vec2 xz) {
  vec2 u = rectUv(nearRect, xz);
  return inside(u) > .5 ? textureLod(nearH, u, 0.).r : textureLod(farH, rectUv(farRect, xz), 0.).r;
}
// Soft shadow: march towards the sun over the heightfield. 28 steps growing by 1.32 reach as far (~28 km) as
// 52 by 1.16, at about half the cost: the land is seen from kilometres away.
float terrainShadow(vec3 p) {
  if (sun.y <= 0.) return 0.;
  float res = 1., t = 12.;
  for (int i = 0; i < 28; i++) {
    vec3 q = p + sun * t;
    if (q.y > 2200.) break;
    res = min(res, 9. * (q.y - heightAt(q.xz)) / t);
    if (res < 0.) break;
    t *= 1.32;
  }
  return clamp(res, 0., 1.) * smoothstep(0., .04, sun.y);
}
// Cloud Lab's skyLight, without the vapour noise, so land and sea share its sky.
vec3 skyAir(vec3 ray, float disk) {
  float mu = dot(ray, sun);
  float y = ray.y + .047;
  float fall = sqrt(.0009 + y * y);
  vec3 high = mix(zenith, horizon, exp(-9.1 * fall));
  vec3 low = mix(below, horizon, exp(-6.5 * fall));
  vec3 color = mix(low, high, smoothstep(-.09, .06, y));
  float a = max(0., 1. - mu);
  vec3 hc = direct * halo;
  color += hc * (.028 * exp(-4.9 * a) + .152 * exp(-30. * a));
  color += disk * hc * (.34 * exp(-170. * a) + 1.5 * exp(-1470. * a) + 7. * exp(-14500. * a));
  return color;
}
vec3 atmosphere(vec3 radiance, vec3 p) {
  vec3 d = p - cameraPosition;
  float dist = length(d);
  vec3 rd = d / dist;
  float fog = 1. - exp(-haze * .024 * dist / 1000.);
  return mix(radiance, skyAir(normalize(vec3(rd.x, max(rd.y, 0.), rd.z)), 0.), fog);
}
vec3 lit(vec3 albedo, vec3 n, float shadow) {
  vec3 light = direct * max(dot(n, sun), 0.) * shadow + skyFill * (.55 + .45 * n.y) + bounce * (.5 - .5 * n.y);
  return albedo * light;
}
// Cloud Lab's film curve and vignette. With display = 0 the output stays linear and
// Cloud Lab applies the same curve when it composites the clouds over this image.
vec3 finish(vec3 x) {
  if (display < .5) return x;
  vec2 e = gl_FragCoord.xy / resolution - .5;
  x *= exp2(exposure) * (1. - .47 * dot(e, e));
  vec3 v = x * (1.32 * x + .159) / (x * (1.32 * x + .95) + .224);
  return pow(max(v, vec3(0.)), vec3(.48));
}
vec3 toLinear(vec3 c) { return pow(c, vec3(2.2)); }
`;

const CURVE = /* glsl */`
uniform float curve;
// Earth curvature with standard refraction (k = 1/7).
vec4 curved(vec4 w) {
  vec2 d = w.xz - cameraPosition.xz;
  w.y -= curve * dot(d, d) / (2. * 7432833.);
  return w;
}`;

const terrainVertex = /* glsl */`
#include <common>
#include <logdepthbuf_pars_vertex>
uniform sampler2D heightMap;
uniform vec4 heightRect;
varying vec3 vWorld;
${CURVE}
void main() {
  vec4 w = modelMatrix * vec4(position, 1.);
  w.y = textureLod(heightMap, (w.xz - heightRect.xy) / heightRect.zw, 0.).r;
  vWorld = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * curved(w);
  #include <logdepthbuf_vertex>
}`;

const terrainFragment = /* glsl */`
#include <logdepthbuf_pars_fragment>
uniform sampler2D heightMap;
uniform vec4 heightRect;
uniform float texel, isFar;
${COMMON}
vec3 groundColor(float h, float up) {
  vec3 c = mix(vec3(.04, .055, .028), vec3(.085, .09, .05), smoothstep(1000., 1500., h));
  c = mix(c, vec3(.24, .235, .22), smoothstep(.8, .55, up) * smoothstep(300., 900., h));
  return mix(vec3(.32, .28, .21), c, smoothstep(1., 4., h));
}
void main() {
  if (isFar > .5 && inside(rectUv(nearRect, vWorld.xz)) > .5) discard;
  vec2 u = rectUv(heightRect, vWorld.xz);
  float cell = heightRect.z * texel;
  float hl = textureLod(heightMap, u - vec2(texel, 0.), 0.).r, hr = textureLod(heightMap, u + vec2(texel, 0.), 0.).r;
  float hu = textureLod(heightMap, u - vec2(0., texel), 0.).r, hd = textureLod(heightMap, u + vec2(0., texel), 0.).r;
  vec3 n = normalize(vec3(hl - hr, 2. * cell, hu - hd));
  float h = textureLod(heightMap, u, 0.).r;
  vec2 uo = rectUv(orthoRect, vWorld.xz), uc = rectUv(coastRect, vWorld.xz);
  vec3 o = toLinear(texture2D(ortho, uo).rgb) * .8, c = toLinear(texture2D(orthoCoast, uc).rgb) * .8;
  vec3 albedo = groundColor(h, n.y);
  float cover = texture2D(orthoMask, rectUv(nearRect, vWorld.xz)).r;   // the ortho is blank outside Tuscany
  albedo = mix(albedo, o, hasOrtho * inside(uo) * cover);
  albedo = mix(albedo, c, hasCoast * inside(uc) * cover);
  vec3 p = vec3(vWorld.x, h + 1.5, vWorld.z);
  gl_FragColor = vec4(finish(atmosphere(lit(albedo, n, terrainShadow(p)), vWorld)), 1.);
  #include <logdepthbuf_fragment>
}`;

const buildingVertex = /* glsl */`
#include <common>
#include <logdepthbuf_pars_vertex>
attribute vec3 tint;
varying vec3 vWorld, vTint;
${CURVE}
void main() {
  vec4 w = modelMatrix * vec4(position, 1.);
  vWorld = w.xyz;
  vTint = tint;
  gl_Position = projectionMatrix * viewMatrix * curved(w);
  #include <logdepthbuf_vertex>
}`;

const buildingFragment = /* glsl */`
uniform float ghost;
#include <logdepthbuf_pars_fragment>
varying vec3 vTint;
${COMMON}
void main() {
  vec3 n = normalize(cross(dFdx(vWorld), dFdy(vWorld)));
  if (dot(n, cameraPosition - vWorld) < 0.) n = -n;
  vec3 albedo = toLinear(vTint) * .75;
  gl_FragColor = vec4(finish(atmosphere(lit(albedo, n, terrainShadow(vWorld + n * 2.)), vWorld)), ghost);
  #include <logdepthbuf_fragment>
}`;

const waterVertex = /* glsl */`
#include <common>
#include <logdepthbuf_pars_vertex>
uniform mat4 textureMatrix;
varying vec4 vMirror;
varying vec3 vWorld;
${CURVE}
void main() {
  vMirror = textureMatrix * vec4(position, 1.);
  vec4 w = modelMatrix * vec4(position, 1.);
  vWorld = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * curved(w);
  #include <logdepthbuf_vertex>
}`;

const waterFragment = /* glsl */`
#include <logdepthbuf_pars_fragment>
uniform sampler2D tDiffuse;
uniform vec3 color;
uniform float mirror;
varying vec4 vMirror;
${COMMON}
// Slope of a sum of deep-water swells, finest ones fading with distance.
vec2 slope(vec2 p, float foot) {   // foot: pixel footprint in metres
  vec2 g = vec2(0.);
  float amp = .32 * (.3 + .7 * sea), k = .045;
  for (int i = 0; i < 16; i++) {
    // wind sea from the south-west, directions scattered around it
    float a = .79 + 1.1 * (fract(sin(float(i) * 78.233) * 43758.5) - .5);
    vec2 dir = vec2(cos(a), sin(a));
    float phase = fract(sin(float(i) * 12.9898) * 43758.5) * 6.2832;
    float aa = smoothstep(2., 6., 6.2832 / k / foot);   // drop waves shorter than a few pixels
    g += dir * amp * k * cos(dot(dir, p) * k - time * sqrt(9.81 * k) + phase) * aa;
    k *= 1.37; amp *= .74;
  }
  return g;
}
void main() {
  vec3 d = vWorld - cameraPosition;
  float dist = length(d);
  vec3 rd = d / dist;
  vec2 g = slope(vWorld.xz, dist * .0009 + .05);
  vec3 n = normalize(vec3(-g.x, 1., -g.y));
  vec3 r = reflect(rd, n);
  r.y = abs(r.y);
  float fres = .02 + .98 * pow(1. - max(dot(-rd, n), 0.), 5.);
  vec3 body = vec3(.003, .016, .022) * (skyFill + direct * max(sun.y, 0.) * .4);
  vec3 col = finish(atmosphere(mix(body, skyAir(r, 1.), fres), vWorld));
  if (mirror > .5) {
    // Away from the boat the mirror image smears into soft vertical streaks and fades out.
    float far = smoothstep(200., 3500., dist);
    vec2 uv = (vMirror.xy + vec2(n.x, n.z) * 18.) / vMirror.w;
    vec4 m = vec4(0.);
    for (int i = -2; i <= 2; i++) m += textureLod(tDiffuse, uv + vec2(0., float(i) * .006 * (.3 + far)), 1. + 4. * far);
    m /= 5.;
    col = mix(col, m.rgb * .85, m.a * fres * .45 * (1. - .85 * far));
  }
  gl_FragColor = vec4(col, 1.);
  #include <logdepthbuf_fragment>
}`;

function grid(r, seg) {
  const n = seg + 1, pos = new Float32Array(n * n * 3), idx = new Uint32Array(seg * seg * 6);
  for (let j = 0, k = 0; j < n; j++) for (let i = 0; i < n; i++, k += 3) {
    pos[k] = r.x + r.z * i / seg;
    pos[k + 2] = r.y + r.w * j / seg;
  }
  for (let j = 0, k = 0; j < seg; j++) for (let i = 0; i < seg; i++, k += 6) {
    const a = j * n + i;
    idx.set([a, a + n, a + 1, a + 1, a + n, a + n + 1], k);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  return g;
}
function terrain(level, seg, isFar) {
  const m = new THREE.Mesh(grid(U[level + 'Rect'].value, seg), new THREE.ShaderMaterial({
    vertexShader: terrainVertex, fragmentShader: terrainFragment, side: THREE.DoubleSide,
    uniforms: {...U, heightMap: U[level + 'H'], heightRect: U[level + 'Rect'],
      texel: {value: 1 / meta[level].n}, isFar: {value: isFar}},
  }));
  m.frustumCulled = false;
  return m;
}

// Footprints from build.py -> extruded blocks: a roof (triangulated) and walls from base to top.
async function townGeometry(B) {
  const buf = await inflate('data/buildings.bin');
  let o = 0;
  const take = (T, n) => { const a = new T(buf, o, n); o += n * T.BYTES_PER_ELEMENT; return a; };
  const ringSize = take(Uint16Array, B.rings), base = take(Int16Array, B.count), tall = take(Uint16Array, B.count),
    rings = take(Uint8Array, B.count), wall = take(Uint8Array, B.count), flat = take(Uint8Array, B.count);
  // xy: zigzag LEB128 varints to the end of the file (build.py varint)
  const bytes = new Uint8Array(buf, o), xy = new Int32Array(B.vertices * 2);
  for (let i = 0, p = 0; i < xy.length; i++) {
    let u = 0, s = 0, c;
    do { c = bytes[p++]; u |= (c & 127) << s; s += 7; } while (c & 128);
    xy[i] = (u >>> 1) ^ -(u & 1);
  }
  const V = B.vertices;
  const pos = new Float32Array(V * 9), tint = new Uint8Array(V * 9);
  const index = new Uint32Array(3 * (V + 2 * B.rings) + 6 * V);   // earcut gives n + 2·holes − 2 triangles per roof
  let x = 0, z = 0, v = 0, r = 0, out = 0, ii = 0;
  const put = (px, py, pz, c) => { pos.set([px, py, pz], out * 3); tint.set(c, out * 3); return out++; };
  for (let b = 0; b < B.count; b++) {
    const y0 = base[b] / 10, y1 = y0 + tall[b] / 10, wc = B.walls[wall[b]], rc = B.roofs[flat[b]];
    const shape = [];
    for (let k = 0; k < rings[b]; k++) {
      const ring = [];
      for (let j = ringSize[r++]; j--; v++) { x += xy[2 * v]; z += xy[2 * v + 1]; ring.push(new THREE.Vector2(x / 10, z / 10)); }
      shape.push(ring);
      const first = out;
      for (const p of ring) { put(p.x, y0, p.y, wc); put(p.x, y1, p.y, wc); }
      for (let j = 0, n = ring.length; j < n; j++) {
        const a = first + 2 * j, c = first + 2 * ((j + 1) % n);
        index.set([a, c, c + 1, a, c + 1, a + 1], ii);
        ii += 6;
      }
    }
    const roof = out;
    for (const ring of shape) for (const p of ring) put(p.x, y1, p.y, rc);
    for (const f of THREE.ShapeUtils.triangulateShape(shape[0], shape.slice(1))) { index.set([roof + f[0], roof + f[1], roof + f[2]], ii); ii += 3; }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos.subarray(0, out * 3), 3));
  g.setAttribute('tint', new THREE.BufferAttribute(tint.subarray(0, out * 3), 3, true));
  g.setIndex(new THREE.BufferAttribute(index.subarray(0, ii), 1));
  return g;
}

const scene = new THREE.Scene();
scene.add(terrain('near', 1600, 0), terrain('far', 500, 1));

if (meta.buildings) {
  const g = await townGeometry(meta.buildings);
  const town = new THREE.Mesh(g, new THREE.ShaderMaterial({
    vertexShader: buildingVertex, fragmentShader: buildingFragment, side: THREE.DoubleSide, uniforms: U, transparent: true}));
  town.frustumCulled = false;
  scene.add(town);
}

const land = $('land');
const renderer = new THREE.WebGLRenderer({canvas: land, antialias: true, alpha: true, logarithmicDepthBuffer: true});
renderer.setClearColor(0x000000, 0);
const camera = new THREE.PerspectiveCamera(32, 1, 1, 400000);
// Land and sea go to a linear HDR target; its depth tells Cloud Lab where each ray hits the ground.
const landRT = new THREE.WebGLRenderTarget(1, 1, {type: THREE.HalfFloatType, samples: 4, depthTexture: new THREE.DepthTexture(1, 1)});

const water = new Reflector(new THREE.PlaneGeometry(300000, 300000, 300, 300), {
  multisample: 0, textureWidth: 512, textureHeight: 512,
  shader: {name: 'sea', vertexShader: waterVertex, fragmentShader: waterFragment,
    uniforms: {tDiffuse: {value: null}, textureMatrix: {value: null}, color: {value: null}, mirror: {value: 1}}},
});
Object.assign(water.material.uniforms, U);
Object.assign(water.getRenderTarget().texture, {generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter});   // blur far reflections
water.rotation.x = -Math.PI / 2;
water.frustumCulled = false;
const reflect = water.onBeforeRender;
water.onBeforeRender = (...args) => {   // mirror a flat world: Reflector's clip plane is y = 0
  if (!water.material.uniforms.mirror.value) return;
  U.curve.value = 0;
  U.ghost.value = .05;   // houses are small and set back from the water: barely there in the mirror
  reflect.apply(water, args);
  U.curve.value = 1;
  U.ghost.value = 1;
};
scene.add(water);

// --- controls -------------------------------------------------------------
const A = new THREE.Vector2(...meta.coast.a), B = new THREE.Vector2(...meta.coast.b);
const inland = new THREE.Vector2(...meta.coast.inland);
const inlandBearing = Math.atan2(inland.x, -inland.y) / rad;
const coastKm = A.distanceTo(B) / 1000;
const shoreAt = s => {   // shoreline offset from the A–B line, metres inland
  const f = s * (meta.coast.shore.length - 1), i = Math.min(Math.floor(f), meta.coast.shore.length - 2);
  return THREE.MathUtils.lerp(meta.coast.shore[i], meta.coast.shore[i + 1], f - i);
};
const view = {yaw: 0, pitch: 2.5, sailing: false};
const km = v => `${v} km`, times = v => `×${v}`, deg = v => `${v}°`, plain = v => v;
const units = {along: v => `${(v * coastKm).toFixed(1)} km`, off: km, eye: v => `${v} m`, fov: deg, rock: v => v ? `×${v}` : tr('fermo', 'still'),
  speed: v => `${v} km/h`, day: v => new Intl.DateTimeFormat(tr('it-IT', 'en-GB'), {day: 'numeric', month: 'short', timeZone: 'UTC'}).format(Date.UTC(year(), 0, v)),
  hour: v => clock(v), flow: v => v ? `${v} min/s` : tr('fermo', 'paused'), haze: times, seed: plain, cAlong: km, cInland: km,
  cSpread: km, cAlt: v => `${v > 0 ? '+' : ''}${v} km`, cSize: times, density: times, erosion: plain, wind: times,
  shear: plain, lift: plain, swirl: plain, scattering: times, rays: times};
const inputs = Object.keys(units);
for (const [key, l] of Object.entries(lighting)) $('light').add(new Option(l.name, key));

// --- sun from date and time, seen from the Versilia coast ---------------------
const LAT = 44.0, LON = 10.1;
const clock = h => `${String(Math.floor(h)).padStart(2, '0')}:${String(Math.floor(h % 1 * 60)).padStart(2, '0')}`;
const romeDate = d => new Intl.DateTimeFormat('en-CA', {timeZone: 'Europe/Rome'}).format(d);   // YYYY-MM-DD
const NOW = {};   // one formatter per language
const nowText = d => (NOW[lang] ??= new Intl.DateTimeFormat(tr('it-IT', 'en-GB'), {timeZone: 'Europe/Rome', weekday: 'short',
  day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit'})).format(d);
const year = () => +$('date').value.slice(0, 4);
const isoOfDay = (y, d) => new Date(Date.UTC(y, 0, d)).toISOString().slice(0, 10);   // day 366 of a short year = 1 Jan
const dayOf = iso => Math.round((Date.parse(iso) - Date.UTC(+iso.slice(0, 4), 0, 1)) / 864e5) + 1;
let sunInfoDay = '';
function sunInfo(iso) {   // sunrise and sunset of the shown day, recomputed only when the day changes
  if (iso === sunInfoDay) return;
  sunInfoDay = iso;
  const {rise, set} = sunTimes(iso, LAT, LON);
  $('sun-info').textContent = rise === null ? '' : tr(`Alba ${clock(rise)} · tramonto ${clock(set)}`, `Sunrise ${clock(rise)} · sunset ${clock(set)}`);
}
function setDate(iso) {   // calendar and day slider move together
  $('date').value = iso;
  $('day').max = dayOf(`${iso.slice(0, 4)}-12-31`);
  $('day').value = dayOf(iso);
}
setDate(romeDate(new Date()));
$('date').addEventListener('change', () => { if ($('date').value) { setDate($('date').value); labels(); } });
$('day').addEventListener('input', () => setDate(isoOfDay(year(), +$('day').value)));
const mode = () => document.querySelector('[name=mode]:checked').value;
function showMode() {
  $('free').hidden = mode() === 'now';
  $('now-info').hidden = mode() !== 'now';
}
$('time').addEventListener('change', e => { if (e.target.name === 'mode') showMode(); });
$('time').addEventListener('input', () => labels());
// Cloud Lab presets placed along the sun's height; morning and evening get different warm tones.
function autoLamp(el, morning) {
  const stops = [[-8, 'moon'], [-1.5, 'ember'], [5, morning ? 'dawn' : 'gold'], [28, 'alpine']];
  let i = stops.findIndex(([e]) => e > el);
  if (i <= 0) return lighting[stops[i < 0 ? stops.length - 1 : 0][1]];
  const [[e0, a], [e1, b]] = [stops[i - 1], stops[i]], f = (el - e0) / (e1 - e0);
  const mix = (x, y) => Array.isArray(x) ? x.map((v, k) => v + (y[k] - v) * f) : x + (y - x) * f;
  return Object.fromEntries(Object.keys(lighting[a]).map(k => [k, typeof lighting[a][k] === 'string' ? 'Auto' : mix(lighting[a][k], lighting[b][k])]));
}
for (const [key, c] of Object.entries(clouds)) $('cloud').add(new Option(c.name, key, false, key === 'cumulonimbus'));
const val = id => +$(id).value;
function labels() { for (const id of inputs) $('o-' + id).value = units[id](val(id)); }
$('panel').addEventListener('input', labels);
// Every control of the panel and the time bar, plus where the camera looks: paste it back as defaults or presets.
function settings() {
  const out = {mode: mode(), look: {yaw: +view.yaw.toFixed(2), pitch: +view.pitch.toFixed(2)}};
  for (const el of document.querySelectorAll('#panel [id]:is(input, select):not(#lang), #time [id]:is(input, select)'))
    out[el.id] = el.type === 'checkbox' ? el.checked : el.type === 'range' ? +(+el.value).toFixed(4) : el.value;
  return out;
}
$('copy').onclick = async () => {
  const json = JSON.stringify(settings(), null, 2);
  try {
    await navigator.clipboard.writeText(json);
    $('copy').textContent = tr('Copiate negli appunti', 'Copied to clipboard');
  } catch {
    prompt(tr('Copia le impostazioni:', 'Copy the settings:'), json);   // clipboard blocked: let the user copy by hand
  }
  setTimeout(() => { $('copy').textContent = copyText(); }, 1800);
};
// Startup view, pasted from «Copia impostazioni». Date and day are left out so Libero opens on today.
const DEFAULTS = {
  mode: 'now', look: {yaw: 7.99, pitch: 7.88},
  along: 0.5516, off: 3, eye: 2.5, fov: 32, rock: 0, speed: 5, dir: '-1', mirror: true,
  light: 'auto', haze: 1,
  cloud: 'stratocumulus', cq: '1', seed: 19, seedRandom: true, cAlong: 12.5, cInland: 20, cAlt: 0, cSize: 1, cSpread: 30,
  density: 1, erosion: 1.4, wind: 1, shear: 0.36, lift: 0.56, swirl: 0.32, scattering: 1, rays: 0,   // rays: Cloud Lab's cloud shadows in the haze draw dark vertical bands in the sky
  hour: 15.75, flow: 0,
};
function apply(s) {   // the inverse of settings(): also takes a preset or a pasted JSON
  for (const [id, v] of Object.entries(s)) {
    const el = $(id);
    if (el?.type === 'checkbox') el.checked = v;
    else if (el) el.value = v;
  }
  if (s.look) Object.assign(view, s.look);
  if (s.mode) document.querySelector(`[name=mode][value=${s.mode}]`).checked = true;
  if (s.date) setDate(s.date);
  showMode();
  labels();
}
apply(DEFAULTS);
window.apuane = {apply, settings};   // console and screenshot scripts
if ($('seedRandom').checked) {   // only at load, so applying a preset later keeps its seed
  const r = $('seed');
  r.value = +r.min + Math.floor(Math.random() * (r.max - r.min + 1));
  labels();
}
const copyText = () => tr('Copia impostazioni (JSON)', 'Copy settings (JSON)');
const sailText = () => view.sailing ? tr('Ferma', 'Stop') : tr('Naviga', 'Sail');
$('sail').onclick = () => { view.sailing = !view.sailing; $('sail').textContent = sailText(); };

let drag = null;
land.addEventListener('pointerdown', e => { drag = [e.clientX, e.clientY]; land.setPointerCapture(e.pointerId); });
land.addEventListener('pointerup', () => { drag = null; });
land.addEventListener('pointermove', e => {
  if (!drag) return;
  const k = camera.fov / innerHeight;
  view.yaw -= (e.clientX - drag[0]) * k;
  view.pitch = THREE.MathUtils.clamp(view.pitch + (e.clientY - drag[1]) * k, -30, 60);
  drag = [e.clientX, e.clientY];
});
land.addEventListener('wheel', e => {
  e.preventDefault();
  $('fov').value = THREE.MathUtils.clamp(val('fov') * Math.exp(e.deltaY * .001), 6, 70);
  labels();
}, {passive: false});

function texts() {   // everything written from JS; translate() handles the page
  const credits = [tr('Rilievo: Copernicus GLO-30 © DLR e.V. 2010-2014, © Airbus 2014-2018, fornito da UE/ESA',
    'Terrain: Copernicus GLO-30 © DLR e.V. 2010-2014, © Airbus 2014-2018, provided by the EU and ESA')];
  if (meta.regionalDtm) credits.push('DTM 10 m © Regione Toscana (CC BY 4.0)');
  if (meta.ortho) credits.push(tr('Ortofoto', 'Orthophoto') + ' 2024/2025 © Regione Toscana (CC BY 4.0)');
  if (meta.buildings) credits.push(tr('Edifici', 'Buildings') + ' © OpenStreetMap contributors (ODbL)');
  credits.push(tr('Nuvole: Cloud Lab di Lovis Odin (MIT)', 'Clouds: Cloud Lab by Lovis Odin (MIT)'));
  $('credits').textContent = credits.join(' · ');
  $('sail').textContent = sailText();
  $('copy').textContent = copyText();
  sunInfoDay = '';
  labels();
}
$('lang').value = lang;
$('lang').onchange = () => { translate($('lang').value); texts(); };
texts();

// --- render loop ----------------------------------------------------------
let clouds3d;
try { clouds3d = await createCloudRenderer(land); } catch (e) { console.warn(e); }   // same canvas: shares three's WebGL2 context
U.display.value = clouds3d ? 0 : 1;

function resize() {
  const dpr = Math.min(devicePixelRatio, 1.5);   // per-pixel shadow march: full Retina halves the frame rate
  renderer.setPixelRatio(dpr);
  renderer.setSize(innerWidth, innerHeight, false);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  U.resolution.value.set(innerWidth * dpr, innerHeight * dpr);
  water.getRenderTarget().setSize(Math.round(innerWidth * dpr / 2), Math.round(innerHeight * dpr / 2));
  landRT.setSize(innerWidth * dpr, innerHeight * dpr);
}
addEventListener('resize', resize);

const sunVec = (az, el) => new THREE.Vector3(Math.sin(az * rad) * Math.cos(el * rad), Math.sin(el * rad), -Math.cos(az * rad) * Math.cos(el * rad));
// Cloud Lab shares three's context: hand it a clean GL state, then tell three to forget its cache.
function drawClouds(light, az, el, p, bearing, pitch, roll) {
  const gl = renderer.getContext(), kind = $('cloud').value, size = val('cSize');
  gl.bindVertexArray(null);
  for (const cap of [gl.DEPTH_TEST, gl.BLEND, gl.CULL_FACE, gl.SCISSOR_TEST, gl.STENCIL_TEST]) gl.disable(cap);
  gl.colorMask(true, true, true, true);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
  for (const k of [gl.UNPACK_ROW_LENGTH, gl.UNPACK_IMAGE_HEIGHT, gl.UNPACK_SKIP_ROWS, gl.UNPACK_SKIP_PIXELS, gl.UNPACK_SKIP_IMAGES]) gl.pixelStorei(k, 0);
  const anchor = A.clone().lerp(B, val('cAlong') / coastKm).addScaledVector(inland, val('cInland') * 1000);
  const away = kind ? 0 : 1e4;   // "no cloud": park it far beyond the sky
  const state = cloudScene({cloud: kind || 'cumulus', lighting: light, seed: val('seed'), bearing: az, elevation: el,
    haze: val('haze'), ...Object.fromEntries(['density', 'erosion', 'wind', 'shear', 'lift', 'swirl', 'scattering', 'rays'].map(k => [k, val(k)]))});
  // Cloud km = world km / size, so the cloud grows by `size` around its anchor and lifts by cAlt.
  clouds3d.draw(state, {
    position: [(p.x - anchor.x) / 1000 / size + away, (camera.position.y / 1000 - val('cAlt')) / size, -(p.y - anchor.y) / 1000 / size],
    yaw: bearing * rad, pitch: pitch * rad, roll, fov: camera.fov,
  }, t, {quality: val('cq'), land: {   // Cloud Lab averages frames while the view is unchanged (dondolio 0, barca ferma) and restarts when it moves
    color: renderer.properties.get(landRT.texture).__webglTexture,
    depth: renderer.properties.get(landRT.depthTexture).__webglTexture,
    far: camera.far, scale: size, sea: -val('cAlt') / size,
  }, blanket: val('cSpread') / size});
  renderer.resetState();
}

let last = performance.now(), t = 0;
function frame(now) {
  const dt = Math.min(.1, (now - last) / 1000);
  last = now;
  t += dt;
  if (view.sailing) {
    let s = val('along') + val('dir') * val('speed') / 3.6 * dt / (coastKm * 1000);
    if (s > 1 || s < 0) { $('dir').value = -val('dir'); s = THREE.MathUtils.clamp(s, 0, 1); }   // turn around at the ends
    $('along').value = s;
    labels();
  }
  const rock = val('rock');
  const heave = .25 * rock * Math.sin(t * .8), roll = .7 * rock * Math.sin(t * .9) * rad, nod = .35 * rock * Math.sin(t * 1.3 + 1);
  const p = A.clone().lerp(B, val('along')).addScaledVector(inland, shoreAt(val('along')) - val('off') * 1000);
  const bearing = inlandBearing + view.yaw, pitch = view.pitch + nod;
  camera.position.set(p.x, val('eye') + heave, p.y);
  camera.fov = val('fov');
  camera.updateProjectionMatrix();
  camera.lookAt(camera.position.clone().add(sunVec(bearing, pitch)));
  camera.rotateZ(roll);

  let when;
  if (mode() === 'now') {
    when = new Date();
    const text = tr('Ora di Roma: ', 'Rome time: ') + nowText(when);
    if ($('now-info').textContent !== text) $('now-info').textContent = text;
    sunInfo(romeDate(when));
  } else {
    if (val('flow')) {
      let h = val('hour') + val('flow') * dt / 60;
      if (h >= 24) { h -= 24; setDate(new Date(Date.parse($('date').value) + 864e5).toISOString().slice(0, 10)); }
      $('hour').value = h;
      labels();
    }
    when = romeTime($('date').value, val('hour'));
    sunInfo($('date').value);
  }
  const sun = sunPosition(when, LAT, LON);
  const az = Math.round(sun.az * 20) / 20, el = Math.round(sun.el * 20) / 20;   // fewer light-cache rebakes in Cloud Lab
  if ($('light').value === 'auto') lighting.auto = autoLamp(el, az < 180);
  const light = $('light').value, lamp = lighting[light];
  U.sun.value.copy(sunVec(az, el));
  for (const k of ['zenith', 'horizon', 'below', 'direct', 'bounce']) U[k].value.fromArray(lamp[k]);
  U.skyFill.value.fromArray(lamp.sky);
  U.halo.value = lamp.halo;
  U.haze.value = val('haze') * lamp.mist;
  U.time.value = t;
  U.sea.value = rock;
  water.material.uniforms.mirror.value = $('mirror').checked ? 1 : 0;
  water.position.set(Math.round(p.x / 1000) * 1000, 0, Math.round(p.y / 1000) * 1000);
  if (!clouds3d) {
    renderer.render(scene, camera);
  } else {
    renderer.setRenderTarget(landRT);
    renderer.clear();
    renderer.render(scene, camera);
    renderer.setRenderTarget(null);
    drawClouds(light, az, el, p, bearing, pitch, roll);
  }
  requestAnimationFrame(frame);
}

resize();
labels();
status.hidden = true;
$('panel').hidden = false;
$('time').hidden = false;
requestAnimationFrame(frame);
