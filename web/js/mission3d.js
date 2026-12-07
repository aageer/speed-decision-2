// Realistic 3D "Mission" view: one flight of a GENERIC reusable two-stage rocket over the real Earth.
// Launch -> stage separation -> booster flies back and lands on its legs at the pad -> stage 2 reaches
// orbit -> fairing and satellites separate. Physics: mission_sim.js (ILLUSTRATIVE SIMULATION: point
// masses in one plane, inverse-square gravity, no air drag). No company names, liveries or models.
// Frame: Earth-fixed (ECEF-like) kilometres, x = 0° lon, y = 90° E, z = north (same as globe.js).
// Each viewport renders with a floating origin (camera at 0) so 70 m rockets stay sharp next to a
// 6,378 km Earth; a logarithmic depth buffer covers 1 m to 1,000,000 km.
import { audioStart, audioUpdate, audioStop, setMuted, isMuted } from "./mission_audio.js";
import * as THREE from "three";
import { simulateMission } from "./mission_sim.js";
import { OMEGA, LAT_DEG, R } from "./ascent.js";
import { classOf } from "./model.js";

const W = OMEGA * Math.cos((LAT_DEG * Math.PI) / 180);
const PAD_LAT = 28.5, PAD_LON = -80.6;
const SAT_SPREAD = 400; // drawn spacing factor in the wide orbit view (labelled on screen)

/* ---------------- vector helpers (double precision, plain arrays) ---------------- */
const v3 = (x, y, z) => [x, y, z];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const nrm = (a) => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const lerp = (a, b, k) => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const smooth = (x) => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };
const toV = (a) => new THREE.Vector3(a[0], a[1], a[2]);

const lat0 = (PAD_LAT * Math.PI) / 180, lon0 = (PAD_LON * Math.PI) / 180;
const E1 = [Math.cos(lat0) * Math.cos(lon0), Math.cos(lat0) * Math.sin(lon0), Math.sin(lat0)]; // pad up
const E2 = nrm([-Math.sin(lon0), Math.cos(lon0), 0]); // east at the pad
const NORTH = cross(E1, E2); // local north at the pad (up x east = north)
const PLANE_N = cross(E1, E2);

/** Mission inertial plane (x, y) at time t -> Earth-fixed 3D km (pad stays fixed). */
function to3(x, y, t) {
  const a = -W * t, c = Math.cos(a), s = Math.sin(a);
  const p = x * c - y * s, q = x * s + y * c; // pad direction = +p
  return add(mul(E1, p), mul(E2, q));
}
const dir3 = (dx, dy, t) => { const a = -W * t, c = Math.cos(a), s = Math.sin(a); return add(mul(E1, dx * c - dy * s), mul(E2, dx * s + dy * c)); };

/* ---------------- shaders ---------------- */
const LOGV = "#include <common>\n#include <logdepthbuf_pars_vertex>\n";
const LOGF = "#include <logdepthbuf_pars_fragment>\n";
const earthVertex = `${LOGV}
  varying vec2 vUv; varying vec3 vNormalW; varying vec3 vPosW;
  void main() { vUv = uv; vec4 world = modelMatrix * vec4(position, 1.0); vPosW = world.xyz;
    vNormalW = normalize(mat3(modelMatrix) * normal); gl_Position = projectionMatrix * viewMatrix * world;
    #include <logdepthbuf_vertex>
  }`;
const earthFragment = `${LOGF}
  uniform sampler2D dayMap; uniform sampler2D nightMap; uniform sampler2D waterMap; uniform vec3 sunDir; uniform float ready;
  varying vec2 vUv; varying vec3 vNormalW; varying vec3 vPosW;
  void main() {
    #include <logdepthbuf_fragment>
    vec3 n = normalize(vNormalW); vec3 day = texture2D(dayMap, vUv).rgb; vec3 night = texture2D(nightMap, vUv).rgb;
    float water = texture2D(waterMap, vUv).r; vec3 viewDir = normalize(cameraPosition - vPosW);
    float d = dot(n, sunDir); float lambert = max(d, 0.0);
    vec3 halfV = normalize(sunDir + viewDir); float spec = pow(max(dot(n, halfV), 0.0), 60.0) * water * 0.55;
    float dayMix = smoothstep(-0.08, 0.18, d);
    float fres = pow(1.0 - max(dot(n, viewDir), 0.0), 4.0);
    vec3 lit = day * (0.06 + 1.15 * lambert) + spec * vec3(1.0, 0.92, 0.78) * step(0.0, d);
    lit = mix(lit, vec3(0.45, 0.65, 1.0) * lambert, fres * 0.55);           // aerial haze at the limb
    vec3 dark = night * vec3(1.0, 0.80, 0.52) * 1.5 + day * 0.02;
    vec3 color = mix(dark, lit, dayMix);
    color = mix(vec3(0.05, 0.12, 0.2) * (0.3 + lambert), color, ready);
    gl_FragColor = vec4(color, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;
const atmoVertex = `${LOGV}
  varying vec3 vNormalW; varying vec3 vPosW;
  void main() { vec4 world = modelMatrix * vec4(position, 1.0); vPosW = world.xyz; vNormalW = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * world;
    #include <logdepthbuf_vertex>
  }`;
const atmoFragment = `${LOGF}
  uniform vec3 sunDir; varying vec3 vNormalW; varying vec3 vPosW;
  void main() {
    #include <logdepthbuf_fragment>
    vec3 viewDir = normalize(cameraPosition - vPosW); vec3 n = normalize(vNormalW);
    float rim = 1.0 - abs(dot(n, viewDir)); float glow = pow(rim, 4.0) * 1.6;
    float side = 0.08 + 0.92 * smoothstep(-0.25, 0.3, dot(n, sunDir));
    vec3 col = mix(vec3(0.95, 0.55, 0.3), vec3(0.35, 0.62, 1.0), smoothstep(-0.05, 0.25, dot(n, sunDir)));
    gl_FragColor = vec4(col * glow * side, glow * side);
  }`;
// Sky dome around the camera: blue by day near the ground, black in space.
const skyVertex = `${LOGV}
  varying vec3 vDir; void main() { vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    #include <logdepthbuf_vertex>
  }`;
const skyFragment = `${LOGF}
  uniform vec3 up; uniform vec3 sunDir; uniform float alt; varying vec3 vDir;
  void main() {
    #include <logdepthbuf_fragment>
    float el = dot(normalize(vDir), up);
    float dayK = smoothstep(-0.1, 0.25, dot(up, sunDir));
    float thick = 1.0 - smoothstep(5.0, 70.0, alt);
    vec3 zen = vec3(0.12, 0.32, 0.72), hor = vec3(0.62, 0.78, 0.95);
    vec3 col = mix(hor, zen, pow(clamp(el, 0.0, 1.0), 0.45));
    float sunGlow = pow(max(dot(normalize(vDir), sunDir), 0.0), 64.0) * 1.2;
    col = (col + vec3(1.0, 0.9, 0.7) * sunGlow) * dayK * thick;
    float a = thick * dayK * (el > -0.15 ? 1.0 : 0.0);
    gl_FragColor = vec4(col, a);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;
const plumeVertex = `${LOGV}
  varying float vY; varying float vR; void main() { vY = uv.y;
    vec4 mv = modelViewMatrix * vec4(position, 1.0); vec3 nv = normalize(normalMatrix * normal);
    vR = abs(dot(nv, normalize(-mv.xyz)));
    gl_Position = projectionMatrix * mv;
    #include <logdepthbuf_vertex>
  }`;
const plumeFragment = `${LOGF}
  uniform float power; uniform float vac; uniform float flick; varying float vY; varying float vR;
  void main() {
    #include <logdepthbuf_fragment>
    float along = vY;                       // 1 at the nozzle, 0 at the tail
    float core = pow(along, 2.2);
    vec3 hot = vec3(1.0, 0.97, 0.88), mid = vec3(1.0, 0.62, 0.22), cool = mix(vec3(0.85, 0.35, 0.1), vec3(0.45, 0.55, 1.0), vac);
    vec3 col = mix(cool, mid, smoothstep(0.0, 0.6, along)); col = mix(col, hot, smoothstep(0.7, 1.0, along));
    float edge = pow(vR, 1.6);             // soft edges: faces seen side-on fade out
    float a = (0.15 + 0.85 * core) * power * (0.85 + 0.15 * flick) * mix(0.75, 0.42, vac) * edge;
    gl_FragColor = vec4(col * a, a);
  }`;

/* ---------------- textures drawn on canvases ---------------- */
function glowTexture(inner = "rgba(255,245,220,1)", outer = "rgba(255,140,40,0)") {
  const c = document.createElement("canvas"); c.width = c.height = 128; const g = c.getContext("2d");
  const r = g.createRadialGradient(64, 64, 0, 64, 64, 64); r.addColorStop(0, inner); r.addColorStop(0.25, "rgba(255,200,120,0.6)"); r.addColorStop(1, outer);
  g.fillStyle = r; g.fillRect(0, 0, 128, 128); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
function smokeTexture() {
  const c = document.createElement("canvas"); c.width = c.height = 128; const g = c.getContext("2d");
  let seed = 3; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 40; i += 1) {
    const x = 64 + (rnd() - 0.5) * 50, y = 64 + (rnd() - 0.5) * 50, rr = 18 + rnd() * 26;
    const r = g.createRadialGradient(x, y, 0, x, y, rr); r.addColorStop(0, "rgba(235,232,226,0.18)"); r.addColorStop(1, "rgba(235,232,226,0)");
    g.fillStyle = r; g.fillRect(0, 0, 128, 128);
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
function padTexture() {
  const N = 512, c = document.createElement("canvas"); c.width = c.height = N; const g = c.getContext("2d");
  g.fillStyle = "#a7a49b"; g.beginPath(); g.arc(N / 2, N / 2, N / 2, 0, 6.283); g.fill();
  let seed = 9; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 900; i += 1) { g.fillStyle = `rgba(${rnd() < 0.5 ? "70,66,60" : "200,197,188"},0.08)`; g.fillRect(rnd() * N, rnd() * N, 3 + rnd() * 14, 2 + rnd() * 6); }
  const sc = g.createRadialGradient(N / 2, N / 2, 10, N / 2, N / 2, N * 0.28); sc.addColorStop(0, "rgba(40,36,32,0.55)"); sc.addColorStop(1, "rgba(40,36,32,0)");
  g.fillStyle = sc; g.fillRect(0, 0, N, N);
  g.strokeStyle = "#f1efe8"; g.lineWidth = 10; g.beginPath(); g.arc(N / 2, N / 2, N * 0.36, 0, 6.283); g.stroke();
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
}
function groundTexture() {
  const N = 2048, c = document.createElement("canvas"); c.width = c.height = N; const g = c.getContext("2d");
  let seed = 11; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  // land: scrub and wetland greens; ocean to the east (right); beach strip
  g.fillStyle = "#5d6a45"; g.fillRect(0, 0, N, N);
  for (let i = 0; i < 2600; i += 1) {
    const x = rnd() * N, y = rnd() * N, r = 6 + rnd() * 60; const k = rnd();
    g.fillStyle = k < 0.4 ? "rgba(70,86,52,0.35)" : k < 0.7 ? "rgba(112,118,78,0.3)" : k < 0.85 ? "rgba(60,92,86,0.35)" : "rgba(140,130,95,0.25)";
    g.beginPath(); g.ellipse(x, y, r, r * (0.4 + rnd()), rnd() * 3, 0, 6.283); g.fill();
  }
  const coast = N * 0.74;
  g.fillStyle = "#d9cfb3"; g.beginPath(); g.moveTo(coast - 40, 0);
  for (let y = 0; y <= N; y += 32) g.lineTo(coast - 40 + Math.sin(y / 170) * 24, y);
  g.lineTo(N, N); g.lineTo(N, 0); g.closePath(); g.fill();
  const sea = g.createLinearGradient(coast, 0, N, 0); sea.addColorStop(0, "#2f6f86"); sea.addColorStop(0.2, "#1d4f6e"); sea.addColorStop(1, "#163d5c");
  g.fillStyle = sea; g.beginPath(); g.moveTo(coast, 0);
  for (let y = 0; y <= N; y += 32) g.lineTo(coast + Math.sin(y / 170) * 24, y);
  g.lineTo(N, N); g.lineTo(N, 0); g.closePath(); g.fill();
  // roads
  g.strokeStyle = "rgba(170,165,150,0.8)"; g.lineWidth = 3;
  g.beginPath(); g.moveTo(N * 0.5, N); g.lineTo(N * 0.5, N * 0.53); g.lineTo(N * 0.2, N * 0.2); g.moveTo(N * 0.5, N * 0.53); g.lineTo(coast - 60, N * 0.48); g.stroke();
  // pad: concrete circle with a ring mark (centre of the texture = pad)
  const cx = N / 2, cy = N / 2;
  g.fillStyle = "#8f8b80"; g.beginPath(); g.arc(cx, cy, 9, 0, 6.283); g.fill();
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
}

/* ---------------- rocket models (built in metres, scaled to km) ---------------- */
const MAT = {};
function mats() {
  if (MAT.white) return MAT;
  MAT.white = new THREE.MeshStandardMaterial({ color: 0xeeeeea, metalness: 0.25, roughness: 0.45 });
  MAT.soot = new THREE.MeshStandardMaterial({ color: 0x3b3833, metalness: 0.2, roughness: 0.8 });
  MAT.dark = new THREE.MeshStandardMaterial({ color: 0x1d1d1f, metalness: 0.4, roughness: 0.55 });
  MAT.metal = new THREE.MeshStandardMaterial({ color: 0x8d8f93, metalness: 0.9, roughness: 0.32 });
  MAT.nozzle = new THREE.MeshStandardMaterial({ color: 0x5a4636, metalness: 0.8, roughness: 0.4, side: THREE.DoubleSide });
  MAT.panel = new THREE.MeshStandardMaterial({ color: 0x1c2a4a, metalness: 0.6, roughness: 0.3, emissive: 0x050a18 });
  MAT.gold = new THREE.MeshStandardMaterial({ color: 0xc8a050, metalness: 0.95, roughness: 0.35 });
  return MAT;
}
const RAD = 1.83;
function nozzle(r = 0.5, h = 1.4) {
  const pts = []; for (let i = 0; i <= 12; i += 1) { const k = i / 12; pts.push(new THREE.Vector2(r * 0.35 + r * 0.65 * Math.pow(k, 0.7), -h * k)); }
  return new THREE.Mesh(new THREE.LatheGeometry(pts, 24), mats().nozzle);
}
function makePlume(scale) {
  const geo = new THREE.CylinderGeometry(1, 0.25, 1, 32, 1, true); geo.translate(0, -0.5, 0); // top (y=0) at nozzle
  const uni = { power: { value: 1 }, vac: { value: 0 }, flick: { value: 1 } };
  const mat = new THREE.ShaderMaterial({ uniforms: uni, vertexShader: plumeVertex, fragmentShader: plumeFragment, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
  const outer = new THREE.Mesh(geo, mat); const inner = new THREE.Mesh(geo, mat); inner.scale.set(0.45, 0.6, 0.45);
  const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
  const g = new THREE.Group(); g.add(outer, inner, glow); g.userData = { uni, outer, inner, glow, scale };
  return g;
}
function setPlume(p, on, alt, vacFactor, t) {
  p.visible = on; if (!on) return;
  const { uni, outer, inner, glow, scale } = p.userData;
  const vac = clamp(alt / 60, 0, 1) * vacFactor;
  const L = scale * (1.6 + 1.6 * vac), Wd = scale * (0.22 + 0.55 * vac);
  outer.scale.set(Wd, L, Wd); inner.scale.set(Wd * 0.45, L * 0.55, Wd * 0.45);
  uni.vac.value = vac; uni.flick.value = 0.75 + 0.25 * Math.sin(t * 61.0) * Math.sin(t * 23.7);
  glow.scale.setScalar(scale * (0.7 + 0.5 * vac)); glow.position.y = -scale * 0.08; glow.material.opacity = 0.75 - 0.35 * vac;
}
function finSet(group, y) {
  for (let i = 0; i < 4; i += 1) {
    const f = new THREE.Mesh(new THREE.BoxGeometry(1.4, 1.6, 0.12), mats().dark); const a = (i * Math.PI) / 2 + Math.PI / 4;
    f.position.set(Math.cos(a) * (RAD + 0.75), y, Math.sin(a) * (RAD + 0.75)); f.rotation.y = -a; group.add(f);
  }
}
function makeBooster() {
  const m = mats(), g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.CylinderGeometry(RAD, RAD, 42, 40), m.white); body.position.y = 21; g.add(body);
  const sootBand = new THREE.Mesh(new THREE.CylinderGeometry(RAD * 1.002, RAD * 1.002, 9, 40), m.soot); sootBand.position.y = 4.5; g.add(sootBand);
  const inter = new THREE.Mesh(new THREE.CylinderGeometry(RAD, RAD, 4.5, 40), m.dark); inter.position.y = 44.25; g.add(inter);
  const skirt = new THREE.Mesh(new THREE.CylinderGeometry(RAD, RAD * 1.08, 1.2, 40), m.dark); skirt.position.y = 0.4; g.add(skirt);
  finSet(g, 45.2);
  for (let i = 0; i < 9; i += 1) { const nz = nozzle(0.5, 1.4); const a = (i / 8) * Math.PI * 2; nz.position.set(i === 8 ? 0 : Math.cos(a) * 1.15, 0, i === 8 ? 0 : Math.sin(a) * 1.15); g.add(nz); }
  const legs = [];
  for (let i = 0; i < 4; i += 1) {
    const a = (i * Math.PI) / 2; const piv = new THREE.Group(); piv.position.set(Math.cos(a) * RAD, 1.2, Math.sin(a) * RAD); piv.rotation.y = -a;
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.35, 10, 0.7), m.dark); leg.position.y = 5; piv.add(leg);
    const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 0.6, 0.25, 12), m.metal); foot.position.y = 10; piv.add(foot);
    g.add(piv); legs.push(piv);
  }
  g.userData.legs = legs;
  const plume = makePlume(14); plume.position.y = -1.4; g.add(plume); g.userData.plume = plume;
  g.scale.setScalar(0.001); return g;
}
function setLegs(b, k) { // 0 folded up along the body, 1 deployed (feet 6.8 m below the engines)
  for (const p of b.userData.legs) p.rotation.z = -k * 2.5;
}
const LEG_DROP = 0.0068; // km, foot depth below the booster base when the legs are out
function makeStage2() {
  const m = mats(), g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.CylinderGeometry(RAD, RAD, 12, 40), m.white); body.position.y = 6; g.add(body);
  const nz = nozzle(1.25, 4.2); nz.position.y = 0; g.add(nz);
  const payload = new THREE.Group(); payload.position.y = 12;
  const sats = [];
  for (let i = 0; i < 8; i += 1) { const s = makeSat(); s.position.y = 0.4 + i * 0.85; payload.add(s); sats.push(s); }
  g.add(payload); g.userData.sats = sats; g.userData.payload = payload;
  const fair = [];
  for (let h = 0; h < 2; h += 1) {
    const pts = []; for (let i = 0; i <= 20; i += 1) { const k = i / 20; const y = k * 13; const r = y < 6 ? 2.6 : 2.6 * Math.sqrt(Math.max(0, 1 - Math.pow((y - 6) / 7, 2))); pts.push(new THREE.Vector2(Math.max(r, 0.05), y)); }
    const half = new THREE.Mesh(new THREE.LatheGeometry(pts, 24, h * Math.PI, Math.PI), m.white); const piv = new THREE.Group(); piv.position.y = 12; piv.add(half); g.add(piv); fair.push(piv);
  }
  g.userData.fairing = fair;
  const plume = makePlume(20); plume.position.y = -4.2; g.add(plume); g.userData.plume = plume;
  g.scale.setScalar(0.001); return g;
}
function makeSat() {
  const m = mats(), g = new THREE.Group();
  const bus = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.7, 1.6), m.gold); g.add(bus);
  const pan = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.05, 1.5), m.panel); pan.position.y = 0.38; g.add(pan);
  return g;
}

/* ---------------- state ---------------- */
let S = null; // { M, renderer, ... }
let root = null, raf = null, tSim = 0, playing = true, lastNow = null, rate = 1;
const speedAt = (t) => (t < S.M.tDeploy + 40 ? 12 : 240);

function telem(s) {
  const r = Math.hypot(s.x, s.y); const vx = s.vx + W * s.y, vy = s.vy - W * s.x; const v = Math.hypot(s.vx, s.vy);
  const vr = (s.vx * s.x + s.vy * s.y) / r; const g = (Math.asin(clamp(vr / v, -1, 1)) * 180) / Math.PI;
  const c = classOf(r, v, g); return { h: r - R, kmh: Math.hypot(vx, vy) * 3600, fam: c === "impact" ? "impact" : c === "escape" ? "escape" : "closed" };
}
function clock(t) { const s = Math.max(0, Math.floor(t)); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60; return `T+${h ? `${h}:` : ""}${String(m).padStart(2, "0")}:${String(x).padStart(2, "0")}`; }
const fmt = (v, d = 0) => v.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });

function build() {
  const M = simulateMission({ nSats: 8 });
  const canvas = document.createElement("canvas");
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, logarithmicDepthBuffer: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace; renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.2;
  renderer.autoClear = false;
  const scene = new THREE.Scene();
  const sun = nrm(add(add(mul(E1, 0.62), mul(E2, -0.55)), mul(NORTH, 0.45)));
  const sunV = toV(sun);
  // Earth group: positioned per viewport (floating origin)
  const world = new THREE.Group(); scene.add(world);
  const uniforms = { dayMap: { value: null }, nightMap: { value: null }, waterMap: { value: null }, sunDir: { value: sunV }, ready: { value: 0 } };
  const blank = new THREE.DataTexture(new Uint8Array([20, 40, 60, 255]), 1, 1); blank.needsUpdate = true;
  uniforms.dayMap.value = uniforms.nightMap.value = uniforms.waterMap.value = blank;
  const loader = new THREE.TextureLoader(); const aniso = renderer.capabilities.getMaxAnisotropy();
  const ld = (key, url, srgb) => new Promise((res) => loader.load(url, (tx) => { if (srgb) tx.colorSpace = THREE.SRGBColorSpace; tx.anisotropy = aniso; uniforms[key].value = tx; res(true); }, undefined, () => res(false)));
  const texReady = Promise.all([ld("dayMap", "assets/earth/blue-marble-4096.jpg", true), ld("nightMap", "assets/earth/black-marble-2048.jpg", true), ld("waterMap", "assets/earth/water-mask-2048.jpg", false)])
    .then((ok) => { uniforms.ready.value = ok[0] ? 1 : 0; });
  const earth = new THREE.Mesh(new THREE.SphereGeometry(1, 256, 128), new THREE.ShaderMaterial({ uniforms, vertexShader: earthVertex, fragmentShader: earthFragment }));
  earth.rotation.x = Math.PI / 2; const eg = new THREE.Group(); eg.add(earth); eg.scale.setScalar(R); world.add(eg);
  const atmo = new THREE.Mesh(new THREE.SphereGeometry(1, 128, 64), new THREE.ShaderMaterial({ uniforms: { sunDir: uniforms.sunDir }, vertexShader: atmoVertex, fragmentShader: atmoFragment, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.BackSide }));
  atmo.scale.setScalar(R + 90); world.add(atmo);
  // stars (very far, faint)
  const n = 3000, pos = new Float32Array(n * 3); let seed = 5; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < n; i += 1) { const u = rnd() * 2 - 1, ph = rnd() * 6.283, s = Math.sqrt(1 - u * u); pos.set([8e5 * s * Math.cos(ph), 8e5 * s * Math.sin(ph), 8e5 * u], i * 3); }
  const sg = new THREE.BufferGeometry(); sg.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  const stars = new THREE.Points(sg, new THREE.PointsMaterial({ color: 0xbfc6d6, size: 1.1, sizeAttenuation: false, transparent: true, opacity: 0.75, depthWrite: false }));
  scene.add(stars); // follows the camera (directions only)
  // sky dome (follows the camera)
  const skyU = { up: { value: new THREE.Vector3() }, sunDir: { value: sunV }, alt: { value: 0 } };
  const sky = new THREE.Mesh(new THREE.SphereGeometry(5000, 48, 24), new THREE.ShaderMaterial({ uniforms: skyU, vertexShader: skyVertex, fragmentShader: skyFragment, side: THREE.BackSide, transparent: false, depthWrite: false, depthTest: false }));
  sky.renderOrder = -10; sky.frustumCulled = false; scene.add(sky);
  // lights
  const light = new THREE.DirectionalLight(0xfff3e0, 3.0); scene.add(light); scene.add(light.target);
  const hemi = new THREE.HemisphereLight(0x9cc3ff, 0x4a4236, 0.55); scene.add(hemi);
  const amb = new THREE.AmbientLight(0x404858, 0.25); scene.add(amb);
  // ground disc at the pad (tangent plane, 24 km across)
  const ground = new THREE.Mesh(new THREE.CircleGeometry(12, 96), new THREE.MeshStandardMaterial({ map: groundTexture(), roughness: 0.95, metalness: 0, transparent: true }));
  // fade the disc edge into the globe texture
  ground.material.onBeforeCompile = (sh) => { sh.fragmentShader = sh.fragmentShader.replace("#include <dithering_fragment>", "#include <dithering_fragment>\n float rr = length(vMapUv - 0.5) * 2.0; gl_FragColor.a *= 1.0 - smoothstep(0.75, 1.0, rr);"); };
  scene.add(ground);
  const padMesh = new THREE.Mesh(new THREE.CircleGeometry(0.06, 64), new THREE.MeshStandardMaterial({ map: padTexture(), roughness: 0.9, transparent: true }));
  scene.add(padMesh);
  // tower (generic lattice look: a dark box with a lighter arm)
  const tower = new THREE.Group(); const tw = new THREE.Mesh(new THREE.BoxGeometry(5, 80, 5), new THREE.MeshStandardMaterial({ color: 0x6f6a62, metalness: 0.6, roughness: 0.6 })); tw.position.y = 40; tower.add(tw);
  const arm = new THREE.Mesh(new THREE.BoxGeometry(14, 1.5, 2), mats().metal); arm.position.set(-6, 62, 0); tower.add(arm); tower.scale.setScalar(0.001); scene.add(tower);
  // vehicles
  const booster = makeBooster(), stage2 = makeStage2(); scene.add(booster, stage2);
  const fairObjs = stage2.userData.fairing;
  const freeFair = fairObjs.map((f, i) => { const m2 = f.children[0].clone(); const g2 = new THREE.Group(); g2.add(m2); g2.scale.setScalar(0.001); g2.visible = false; scene.add(g2); return g2; });
  const freeSats = []; for (let i = 0; i < 8; i += 1) { const s = makeSat(); s.scale.setScalar(0.001); s.visible = false; scene.add(s); freeSats.push(s); }
  // orbit-view markers (big dots) and orbit line
  const dotMat = new THREE.SpriteMaterial({ map: glowTexture("rgba(160,255,225,1)", "rgba(80,220,180,0)"), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true });
  const satDots = []; for (let i = 0; i < 8; i += 1) { const d = new THREE.Sprite(dotMat); d.visible = false; scene.add(d); satDots.push(d); }
  const orbitGeo = new THREE.BufferGeometry(); const orbitPts = [];
  for (let tt = M.tSECO; tt <= M.tEnd; tt += 20) { const s = M.stack(tt); orbitPts.push(s.x, s.y); }
  orbitGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array((orbitPts.length / 2) * 3), 3));
  const orbitLine = new THREE.Line(orbitGeo, new THREE.LineBasicMaterial({ color: 0x6fa8ff, transparent: true, opacity: 0.8 })); orbitLine.frustumCulled = false; scene.add(orbitLine);
  const ascGeo = new THREE.BufferGeometry(); const ascPts = []; for (let tt = 0; tt <= M.tSECO; tt += 4) ascPts.push(tt);
  ascGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(ascPts.length * 3), 3));
  const ascLine = new THREE.Line(ascGeo, new THREE.LineBasicMaterial({ color: 0xf5c451, transparent: true, opacity: 0.9 })); ascLine.frustumCulled = false; scene.add(ascLine);
  // exhaust smoke at low altitude
  const smokeMat = new THREE.SpriteMaterial({ map: smokeTexture(), transparent: true, depthWrite: false, opacity: 0.8 });
  const smoke = []; for (let i = 0; i < 140; i += 1) { const s = new THREE.Sprite(smokeMat.clone()); s.visible = false; scene.add(s); smoke.push(s); }
  const cam = new THREE.PerspectiveCamera(40, 1, 0.0005, 2e6);
  return { M, renderer, canvas, scene, world, atmo, padMesh, sun, light, hemi, sky, skyU, stars, ground, tower, booster, stage2, freeFair, freeSats, satDots, orbitLine, orbitPts, ascLine, ascPts, smoke, cam, texReady,
    camL: { pos: null, look: null }, camR: { pos: null, look: null } };
}

/* ---------------- per-frame scene state ---------------- */
function stackPos(t) { const s = S.M.stack(t); return to3(s.x, s.y, t); }
function boostPos(t) { const s = S.M.booster(t); return to3(s.x, s.y, t); }
function groundVelDir(fn, t) { const a = fn(Math.max(0, t - 0.5)), b = fn(t + 0.5); const d = sub(b, a); return len(d) < 0.03 ? null : nrm(d); }
function orient(obj, fwd, upHint) {
  // rocket local +Y = nose = fwd
  const y = nrm(fwd); let x = cross(upHint, y); if (len(x) < 1e-6) x = cross([0, 0, 1], y); x = nrm(x); const z = cross(x, y);
  const m = new THREE.Matrix4().makeBasis(toV(x), toV(y), toV(z)); obj.quaternion.setFromRotationMatrix(m);
}
const upAt = (p) => nrm(p);

function placeVehicles(t, origin) {
  const { M, booster, stage2 } = S;
  const sp = stackPos(t); const fwdS = groundVelDir(stackPos, t) || upAt(sp);
  const sep = t >= M.tSep;
  const rel = (p) => toV(sub(p, origin));
  // stage 2 (or the full stack)
  stage2.position.copy(rel(sp)); orient(stage2, fwdS, PLANE_N);
  const altS = len(sp) - R;
  if (!sep) {
    // booster below stage 2 along the same axis
    const bpos = add(sp, mul(fwdS, 0.0016)); booster.position.copy(rel(bpos)); orient(booster, fwdS, PLANE_N);
    setPlume(booster.userData.plume, t > 0, altS, 0.6, t); setLegs(booster, 0);
    setPlume(stage2.userData.plume, false);
    stage2.position.copy(rel(add(bpos, mul(fwdS, 0.0465)))); orient(stage2, fwdS, PLANE_N);
  } else {
    const bs = M.booster(t); const bp = boostPos(t);
    const att = dir3(Math.cos(bs.att), Math.sin(bs.att), t);
    const landed = t >= M.tLand;
    const legK = smooth((t - (M.tLand - 9)) / 5);
    const surf = landed ? to3(M.pad(t).x, M.pad(t).y, t) : bp;
    booster.position.copy(rel(add(surf, mul(upAt(surf), LEG_DROP * legK + 0.0015))));
    orient(booster, landed ? upAt(bp) : att, PLANE_N);
    setPlume(booster.userData.plume, bs.thrust && !landed, len(bp) - R, 1, t);
    setLegs(booster, legK);
    setPlume(stage2.userData.plume, t >= M.tSep + 3 && t < M.tSECO, altS, 1, t);
  }
  // fairing: attached until tSep + 38 s, then two halves drift away
  const tF = M.tSep + 38;
  for (let i = 0; i < 2; i += 1) {
    const f = stage2.userData.fairing[i]; f.visible = t < tF;
    const ff = S.freeFair[i]; ff.visible = t >= tF && t < tF + 40;
    if (ff.visible) {
      const dtF = t - tF; const side = mul(nrm(cross(fwdS, PLANE_N)), (i ? 1 : -1) * (0.002 + 0.004 * dtF));
      const back = mul(fwdS, -0.006 * dtF * dtF * 0.05);
      ff.position.copy(rel(add(add(add(sp, mul(fwdS, 0.012)), side), back))); orient(ff, fwdS, PLANE_N);
      ff.rotateZ((i ? -1 : 1) * 0.04 * dtF);
    }
  }
  // satellites: on stage 2 until deploy, then free with a small visual spread
  const deployed = t >= M.tDeploy;
  stage2.userData.payload.visible = !deployed;
  const sats = M.sats(t);
  S.freeSats.forEach((s, i) => {
    s.visible = deployed;
    if (!deployed) return;
    const q = sats[i]; const base = to3(q.x, q.y, t);
    const dtD = t - M.tDeploy; const side = mul(nrm(cross(fwdS, PLANE_N)), (i - 3.5) * 0.0004 * Math.min(dtD, 120));
    const radial = mul(upAt(sp), 0.0009 * Math.min(dtD, 120) * ((i % 3) - 1));
    s.position.copy(rel(add(add(add(base, mul(fwdS, 0.016 + i * 0.0009)), side), radial)));
    orient(s, upAt(base), fwdS); s.rotateY(dtD * 0.05 * (i % 2 ? 1 : -1));
  });
  // pad ground and tower
  const pad = to3(M.pad(t).x, M.pad(t).y, t);
  S.ground.position.copy(rel(add(pad, mul(E1, 0.0005)))); S.ground.lookAt(S.ground.position.clone().add(toV(E1)));
  S.tower.position.copy(rel(add(pad, mul(NORTH, 0.12)))); orient(S.tower, E1, E2);
  S.padMesh.position.copy(rel(add(pad, mul(E1, 0.0007)))); S.padMesh.lookAt(S.padMesh.position.clone().add(toV(E1)));
  // smoke puffs along the low part of the ascent
  const k0 = Math.max(0, t - 70);
  S.smoke.forEach((s, i) => {
    const tt = k0 + (i / S.smoke.length) * (t - k0);
    const p = stackPos(tt); const alt = len(p) - R; const age = t - tt;
    s.visible = t > 0.5 && alt < 28 && age > 0.4;
    if (!s.visible) return;
    s.position.copy(rel(p)); const size = 0.03 + age * 0.006 + alt * 0.004; s.scale.set(size, size, 1);
    s.material.opacity = 0.75 * (1 - smooth(alt / 28)) * Math.exp(-age / 90);
  });
  return { sp, fwdS };
}

function placeWorld(origin, t) {
  const o = toV(origin).negate();
  S.world.position.copy(o);
  S.orbitLine.position.copy(o); S.ascLine.position.copy(o);
  // orbit and ascent lines in the Earth-fixed frame of time t
  const a = S.orbitLine.geometry.attributes.position; const pts = S.orbitPts;
  for (let i = 0; i < pts.length / 2; i += 1) { const p = to3(pts[2 * i], pts[2 * i + 1], t); a.setXYZ(i, p[0], p[1], p[2]); } a.needsUpdate = true;
  const b = S.ascLine.geometry.attributes.position;
  S.ascPts.forEach((tt, i) => { const s = S.M.stack(tt); const p = to3(s.x, s.y, tt); b.setXYZ(i, p[0], p[1], p[2]); }); b.needsUpdate = true;
}

function renderView(vp, camPos, look, upHint, fov, opts = {}) {
  const { renderer, cam, sky, skyU, stars, light, scene } = S;
  const t = tSim;
  placeWorld(camPos, t);
  placeVehicles(t, camPos);
  S.orbitLine.visible = Boolean(opts.wide); S.ascLine.visible = Boolean(opts.wide);
  S.satDots.forEach((d, i) => {
    d.visible = Boolean(opts.wide) && t >= S.M.tDeploy;
    if (!d.visible) return;
    const st = S.M.stack(t), q = S.M.sats(t)[i]; const th0 = Math.atan2(st.y, st.x); let dd = Math.atan2(q.y, q.x) - th0; dd = Math.atan2(Math.sin(dd), Math.cos(dd));
    const th = th0 + dd * SAT_SPREAD + (i - 3.5) * 0.018 * smooth((t - S.M.tDeploy) / 900), rr = Math.hypot(q.x, q.y); d.position.copy(toV(sub(to3(rr * Math.cos(th), rr * Math.sin(th), t), camPos))); d.scale.setScalar(opts.dotSize || 260);
  });
  cam.fov = fov; cam.aspect = vp.w / vp.h; cam.near = opts.near ?? 0.0005; cam.far = 2e6; cam.updateProjectionMatrix();
  cam.position.set(0, 0, 0); cam.up.copy(toV(nrm(upHint))); cam.lookAt(toV(sub(look, camPos)));
  sky.position.set(0, 0, 0); skyU.up.value.copy(toV(nrm(camPos))); skyU.alt.value = len(camPos) - R;
  stars.position.set(0, 0, 0);
  S.atmo.visible = len(camPos) - R > 95;
  const thick = 1 - smooth((len(camPos) - R) / 70); const dayK = smooth((dot(nrm(camPos), S.sun) + 0.1) / 0.35);
  stars.material.opacity = 0.8 * (1 - thick * dayK);
  light.position.copy(toV(mul(S.sun, 1000))); light.target.position.set(0, 0, 0);
  S.hemi.intensity = 0.25 + 0.45 * thick * dayK;
  const dpr = renderer.getPixelRatio();
  renderer.setViewport(vp.x, vp.y, vp.w, vp.h); renderer.setScissor(vp.x, vp.y, vp.w, vp.h); renderer.setScissorTest(true);
  renderer.setClearColor(0x000000, 1); renderer.clear();
  renderer.render(scene, cam);
}

/* ---------------- cameras ---------------- */
function cameras(t) {
  const { M } = S;
  const sp = stackPos(t); const upS = upAt(sp); const fwd = groundVelDir(stackPos, t) || upS;
  const side = nrm(cross(fwd, upS)); const sideOk = len(cross(fwd, upS)) > 1e-3 ? side : nrm(cross(E2, upS));
  // LEFT: chase camera behind/beside the vehicle; then a wide orbital view
  const chasePos = add(add(add(sp, mul(fwd, -0.07)), mul(sideOk, 0.10)), mul(upS, 0.06));
  const chaseLook = add(sp, mul(fwd, 0.015));
  const padP = to3(M.pad(t).x, M.pad(t).y, t);
  // early liftoff: camera near the ground looking up at the stack
  const lowK = smooth((t - 6) / 14);
  const groundPos = add(add(padP, mul(E2, -0.25)), add(mul(NORTH, -0.18), mul(E1, 0.004)));
  const lp = lerp(groundPos, chasePos, lowK), ll = lerp(sp, chaseLook, lowK);
  const wideK = smooth((t - (M.tDeploy + 15)) / 30);
  const ctr = [0, 0, 0]; const widePos = mul(nrm(add(add(mul(E1, 0.86), mul(NORTH, 0.42)), mul(E2, 0.3))), 3.6 * R); const wideLook = [0, 0, 0];
  const L = { pos: lerp(lp, widePos, wideK), look: lerp(ll, wideLook, wideK), up: wideK > 0.5 ? NORTH : upS, fov: 38, wide: wideK > 0.02, near: wideK > 0.3 ? 5 : 0.0005 };
  if (wideK > 0 && wideK < 1) { // keep the look smooth while flying out
    L.pos = add(lerp(lp, widePos, wideK * wideK), [0, 0, 0]);
  }
  // RIGHT: ground tracking camera before separation, then booster chase, then low landing camera
  let Rv;
  const trackPos = add(add(padP, mul(E2, -3.0)), add(mul(NORTH, 1.6), mul(E1, 0.006)));
  if (t < M.tSep) {
    const d = len(sub(sp, trackPos)); const fov = clamp((2 * Math.atan(0.16 / d) * 180) / Math.PI, 0.25, 40);
    Rv = { pos: trackPos, look: sp, up: E1, fov };
  } else {
    const bp = boostPos(t); const upB = upAt(bp); const alt = len(bp) - R;
    const bs = M.booster(t); const vd = nrm(dir3(bs.vx + W * bs.y, bs.vy - W * bs.x, t));
    const sideB = nrm(cross(PLANE_N, upB).map((x) => x) );
    const chase = add(add(bp, mul(PLANE_N, 0.12)), add(mul(upB, 0.055), mul(vd, -0.03)));
    const landCam = add(add(padP, mul(E2, -0.55)), add(mul(NORTH, 0.35), mul(E1, 0.012)));
    const k = t >= M.tLand ? 1 : smooth((3.5 - alt) / 2.5);
    const d = len(sub(bp, landCam)); const fovL = clamp((2 * Math.atan(0.09 / d) * 180) / Math.PI, 0.6, 30);
    Rv = { pos: lerp(chase, landCam, k), look: t >= M.tLand ? add(padP, mul(E1, 0.02)) : add(bp, mul(upB, 0.015)), up: upB, fov: k > 0.5 ? fovL : 38 };
    void sideB;
  }
  return { L, Rv };
}

/* ---------------- HUD ---------------- */
function hudHtml() {
  return `<div class="m3-top"><div><p class="m3-k">Mission · illustrative simulation</p><h2>Launch to orbit, and the booster comes home</h2></div>
  <div class="m3-btns"><button type="button" class="m3b" id="m3-play">Pause</button><button type="button" class="m3b" id="m3-restart">Restart</button><button type="button" class="m3b" id="m3-snd" aria-pressed="true" title="Engine sound (made in the browser)">Sound: on</button>
  <span class="m3-rate"><button type="button" class="m3b" data-r="0.5">½×</button><button type="button" class="m3b" data-r="1">1×</button><button type="button" class="m3b" data-r="2">2×</button></span>
  <button type="button" class="m3b m3-primary" id="m3-close">Close (Esc)</button></div></div>
  <div class="m3-stage"><div class="m3-tag m3-tl">STAGE 2 CAMERA</div><div class="m3-tag m3-tr">BOOSTER CAMERA</div>
   <div class="m3-tel m3-l" id="m3-tl"></div><div class="m3-tel m3-r" id="m3-tr"></div>
   <div class="m3-clock"><div id="m3-clk">T+00:00:00</div><div id="m3-ev"></div></div>
   <div class="m3-wide" id="m3-wide">8 satellites (dots) · spacing drawn much larger than true</div>
   <div class="m3-cap">Illustrative simulation · generic reusable two-stage rocket · no air drag · not a real vehicle</div></div>
  <div class="m3-foot"><input type="range" id="m3-t" min="0" step="1" aria-label="Mission time"><ol id="m3-evl"></ol></div>`;
}
const CSS = `
#mission3d{position:fixed;inset:0;z-index:110;background:#000;color:#eceae4;display:grid;grid-template-rows:auto 1fr auto;font-family:"IBM Plex Sans",system-ui,sans-serif}
#mission3d[hidden]{display:none}
.m3-top{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:10px 18px;flex-wrap:wrap}
.m3-k{margin:0;font-size:11px;letter-spacing:.14em;text-transform:uppercase;color:#7fc8d8;font-weight:600}
.m3-top h2{margin:2px 0 0;font:600 21px "Source Serif 4",Georgia,serif}
.m3-btns{display:flex;gap:6px;align-items:center}.m3-rate{display:inline-flex;gap:4px;margin:0 6px}
.m3b{font:500 13px "IBM Plex Sans",system-ui,sans-serif;background:#15181f;color:#eceae4;border:1px solid #2b313c;border-radius:999px;padding:6px 13px;cursor:pointer}
.m3b:hover{background:#20252e}.m3-primary{background:#eceae4;color:#101012;border-color:#eceae4}
.m3-stage{position:relative;min-height:0}.m3-stage canvas{position:absolute;inset:0;width:100%;height:100%;display:block}
.m3-tag{position:absolute;top:12px;font-size:11px;letter-spacing:.16em;color:rgba(255,255,255,.7);font-weight:600;text-shadow:0 1px 3px #000}
.m3-tl{left:16px}.m3-tr{left:calc(62% + 16px)}
.m3-tel{position:absolute;bottom:62px;display:flex;gap:22px;text-shadow:0 1px 4px rgba(0,0,0,.8)}
.m3-l{left:22px}.m3-r{left:calc(62% + 22px)}
.m3-tel .b{display:flex;flex-direction:column}.m3-tel .v{font:300 26px "IBM Plex Sans",system-ui,sans-serif;letter-spacing:.02em}
.m3-tel .u{font-size:10.5px;letter-spacing:.18em;color:rgba(255,255,255,.72)}.m3-tel .c{font-size:12.5px;margin-top:4px}
.m3-clock{position:absolute;left:31%;bottom:14px;transform:translateX(-50%);text-align:center;text-shadow:0 1px 5px #000}
#m3-clk{font:400 30px "IBM Plex Mono",ui-monospace,monospace;letter-spacing:.06em}#m3-ev{font-size:14px;letter-spacing:.08em;text-transform:uppercase;color:#f5d08a;min-height:18px}
.m3-wide{position:absolute;left:16px;top:34px;font-size:11.5px;color:rgba(255,255,255,.6);display:none}
.m3-cap{position:absolute;right:14px;bottom:8px;font-size:11px;color:rgba(255,255,255,.55);text-shadow:0 1px 3px #000}
.m3-foot{padding:6px 18px 10px}#m3-t{width:100%;accent-color:#f5c451}
#m3-evl{list-style:none;display:flex;flex-wrap:wrap;gap:3px 14px;margin:4px 0 0;padding:0;font-size:12.5px;color:#8f8e86}#m3-evl li{cursor:pointer}#m3-evl li.on{color:#eceae4}
#m3-evl b{font:500 12px "IBM Plex Mono",ui-monospace,monospace;color:#f5c451;margin-right:4px}
.m3-imp{color:#ff8a5c}.m3-clo{color:#7fb0f0}`;

function telHtml(s, label, extra) {
  const T = telem(s);
  const cls = extra ?? (T.fam === "closed" ? '<span class="m3-clo">path now: closed orbit</span>' : '<span class="m3-imp">path now: impact</span>');
  return `<div class="b"><span class="u">${label} SPEED</span><span class="v">${fmt(Math.round(T.kmh))} <small>km/h</small></span></div>
   <div class="b"><span class="u">ALTITUDE</span><span class="v">${fmt(Math.max(0, T.h), T.h < 10 ? 2 : 0)} <small>km</small></span><span class="c">${cls}</span></div>`;
}

function draw() {
  const { renderer, M } = S; const st = root.querySelector(".m3-stage");
  const w = st.clientWidth, h = st.clientHeight; if (!w || !h) return;
  const dpr = renderer.getPixelRatio();
  if (S.canvas.width !== Math.round(w * dpr) || S.canvas.height !== Math.round(h * dpr)) renderer.setSize(w, h, false);
  const lw = Math.round(w * 0.62) - 3;
  const { L, Rv } = cameras(tSim);
  renderView({ x: 0, y: 0, w: lw, h }, L.pos, L.look, L.up, L.fov, { wide: L.wide, near: L.near, dotSize: 150 });
  renderView({ x: lw + 6, y: 0, w: w - lw - 6, h }, Rv.pos, Rv.look, Rv.up, Rv.fov, {});
  // HUD
  const t = tSim; const ss = M.stack(t), bs = M.booster(t);
  root.querySelector("#m3-tl").innerHTML = telHtml(ss, t < M.tSep ? "ROCKET" : "STAGE 2");
  root.querySelector("#m3-tr").innerHTML = t < M.tSep ? telHtml(ss, "BOOSTER") : telHtml(bs, "BOOSTER", t >= M.tLand ? '<span class="m3-clo">landed on the pad</span>' : '<span class="m3-imp">path now: impact (flies back)</span>');
  root.querySelector("#m3-clk").textContent = clock(t);
  const ev = [...M.events].reverse().find((e) => e.t <= t + 0.01); root.querySelector("#m3-ev").textContent = ev ? ev.label : "";
  root.querySelector("#m3-wide").style.display = L.wide && t >= M.tDeploy ? "block" : "none";
  const sl = root.querySelector("#m3-t"); if (document.activeElement !== sl) sl.value = t;
  root.querySelector("#m3-play").textContent = playing ? "Pause" : t >= M.tEnd ? "Replay" : "Play";
  const cur = M.events.filter((e) => e.t <= t + 0.01).length; [...root.querySelector("#m3-evl").children].forEach((c, i) => c.classList.toggle("on", i < cur));
}

function frame(now) {
  if (!root || root.hidden) { raf = null; return; }
  const dt = lastNow == null ? 0 : Math.min((now - lastNow) / 1000, 0.1); lastNow = now;
  if (playing) { tSim = Math.min(S.M.tEnd, tSim + dt * speedAt(tSim) * rate); if (tSim >= S.M.tEnd) playing = false; }
  draw(); audioUpdate(tSim, playing, S.M); raf = requestAnimationFrame(frame);
}

export function openMission3d(reduced = false, opts = {}) {
  if (!S) S = build();
  if (!root) {
    const style = document.createElement("style"); style.textContent = CSS; document.head.append(style);
    root = document.createElement("div"); root.id = "mission3d"; root.setAttribute("role", "dialog"); root.setAttribute("aria-label", "Mission animation in 3D: launch, booster landing and satellites to orbit");
    root.innerHTML = hudHtml(); document.body.append(root);
    root.querySelector(".m3-stage").prepend(S.canvas);
    const M = S.M; const sl = root.querySelector("#m3-t"); sl.max = M.tEnd;
    root.querySelector("#m3-evl").innerHTML = M.events.map((e) => `<li data-t="${e.t}"><b>${clock(e.t)}</b> ${e.label}</li>`).join("");
    root.querySelector("#m3-close").addEventListener("click", closeMission3d);
    const snd = root.querySelector("#m3-snd");
    snd.addEventListener("click", () => { audioStart(); setMuted(!isMuted()); snd.textContent = `Sound: ${isMuted() ? "off" : "on"}`; snd.setAttribute("aria-pressed", String(!isMuted())); });
    root.querySelector("#m3-play").addEventListener("click", () => { if (tSim >= M.tEnd) tSim = 0; playing = !playing; });
    root.querySelector("#m3-restart").addEventListener("click", () => { tSim = 0; playing = true; });
    sl.addEventListener("input", (e) => { tSim = Number(e.target.value); draw(); });
    for (const b of root.querySelectorAll("[data-r]")) b.addEventListener("click", () => { rate = Number(b.dataset.r); });
    for (const li of root.querySelectorAll("#m3-evl li")) li.addEventListener("click", () => { tSim = Number(li.dataset.t); draw(); });
    root.addEventListener("keydown", (e) => { if (e.key === "Escape") closeMission3d(); else if (e.key === " ") { root.querySelector("#m3-play").click(); e.preventDefault(); } e.stopPropagation(); });
    window.addEventListener("resize", () => { if (root && !root.hidden) draw(); });
    S.texReady.then(() => { if (root && !root.hidden) draw(); });
  }
  root.hidden = false; tSim = 0; playing = !reduced; lastNow = null;
  if (!opts.silent) audioStart();
  draw(); root.querySelector("#m3-close").focus();
  if (!raf) raf = requestAnimationFrame(frame);
}
export function closeMission3d() { if (root) root.hidden = true; audioStop(); }
export const mission3dOpen = () => Boolean(root && !root.hidden);
export function mission3dAt(t) { if (!root) openMission3d(true, { silent: true }); playing = false; tSim = clamp(t, 0, S.M.tEnd); draw(); }
export const mission3dInfo = () => (S ? { tEnd: S.M.tEnd, tSECO: S.M.tSECO, tSep: S.M.tSep, tLand: S.M.tLand, tDeploy: S.M.tDeploy } : null);
export const mission3dReady = () => (S ? S.texReady : Promise.resolve());
