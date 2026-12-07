// "Mission" animation: one full flight of a generic reusable two-stage rocket.
// Launch -> stage separation -> booster flies back and lands at the pad -> stage 2 reaches orbit
// -> satellites are deployed. ILLUSTRATIVE SIMULATION (mission_sim.js): point masses, one plane,
// no air drag; rockets are drawn much larger than true size. Not a model of a real vehicle.
import { simulateMission } from "./mission_sim.js";
import { MU, R, OMEGA, LAT_DEG } from "./ascent.js";
import { classOf } from "./model.js";

const W = OMEGA * Math.cos((LAT_DEG * Math.PI) / 180);
const SPREAD = 150;
const C = { impact: "#eb6834", closed: "#4f97ec", escape: "#e06cbd", s2: "#f5c451", boost: "#ff8a4c", sat: "#7fe0c3", ink: "#eceae4", dim: "#9a998f" };
let M = null;

/* ---------- helpers ---------- */
const rot = (x, y, a) => [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)];
const fmt = (v, d = 0) => v.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
function telem(s) {
  const r = Math.hypot(s.x, s.y);
  const vx = s.vx + W * s.y, vy = s.vy - W * s.x; // relative to the turning ground
  const v = Math.hypot(s.vx, s.vy);
  const vr = (s.vx * s.x + s.vy * s.y) / r;
  const g = (Math.asin(Math.max(-1, Math.min(1, vr / v))) * 180) / Math.PI;
  return { h: r - R, kmh: Math.hypot(vx, vy) * 3600, v, cls: classOf(r, v, g) };
}
function clsFam(k) { return k === "impact" ? "impact" : k === "escape" ? "escape" : "closed"; }
function clock(t) {
  const s = Math.max(0, Math.floor(t)); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
  return `T+${h ? `${h}:` : ""}${String(m).padStart(2, "0")}:${String(x).padStart(2, "0")}`;
}

/* ---------- drawing primitives ---------- */
function drawRocket(g, x, y, ang, kind, thrust, scale = 1) {
  // ang: direction the nose points, screen radians (0 = right, -PI/2 = up)
  g.save(); g.translate(x, y); g.rotate(ang + Math.PI / 2); g.scale(scale, scale);
  const L = kind === "stack" ? 46 : kind === "booster" ? 30 : 18, w = 5;
  if (thrust) {
    const f = 10 + Math.random() * 8;
    const grd = g.createLinearGradient(0, L / 2, 0, L / 2 + f + 8);
    grd.addColorStop(0, "rgba(255,255,230,0.95)"); grd.addColorStop(0.4, "rgba(255,170,70,0.85)"); grd.addColorStop(1, "rgba(255,90,30,0)");
    g.fillStyle = grd; g.beginPath(); g.moveTo(-w * 0.8, L / 2); g.lineTo(0, L / 2 + f + 8); g.lineTo(w * 0.8, L / 2); g.closePath(); g.fill();
  }
  g.fillStyle = "#f2f1ec"; g.strokeStyle = "#2b2b2b"; g.lineWidth = 0.8;
  g.beginPath();
  if (kind === "booster") {
    g.rect(-w, -L / 2, 2 * w, L); g.fill(); g.stroke();
    g.fillStyle = "#3a3a3a"; g.fillRect(-w - 3, -L / 2 + 2, 3, 3); g.fillRect(w, -L / 2 + 2, 3, 3); // grid fins
    if (kind === "booster") { g.strokeStyle = "#3a3a3a"; g.beginPath(); g.moveTo(-w, L / 2 - 4); g.lineTo(-w - 5, L / 2 + 3); g.moveTo(w, L / 2 - 4); g.lineTo(w + 5, L / 2 + 3); g.stroke(); }
  } else {
    g.moveTo(-w, L / 2); g.lineTo(-w, -L / 2 + 8); g.quadraticCurveTo(0, -L / 2 - 6, w, -L / 2 + 8); g.lineTo(w, L / 2); g.closePath(); g.fill(); g.stroke();
    if (kind === "stack") { g.strokeStyle = "#9a998f"; g.beginPath(); g.moveTo(-w, 4); g.lineTo(w, 4); g.stroke(); }
  }
  g.restore();
}
function sky(g, x, y, w, h, alt) {
  const k = Math.max(0, Math.min(1, alt / 70));
  const top = `rgb(${Math.round(40 * (1 - k))},${Math.round(90 * (1 - k)) + 6},${Math.round(160 * (1 - k)) + 14})`;
  const bot = `rgb(${Math.round(110 * (1 - k)) + 6},${Math.round(160 * (1 - k)) + 10},${Math.round(215 * (1 - k)) + 20})`;
  const grd = g.createLinearGradient(0, y, 0, y + h); grd.addColorStop(0, top); grd.addColorStop(1, bot);
  g.fillStyle = grd; g.fillRect(x, y, w, h);
  if (k > 0.3) { g.fillStyle = `rgba(255,255,255,${(k - 0.3) * 0.9})`; for (let i = 0; i < 60; i += 1) { const sx = x + ((i * 97.3) % w), sy = y + ((i * 53.7) % h); g.fillRect(sx, sy, 1.2, 1.2); } }
}

/* ---------- a ground-fixed side camera ---------- */
// World point (inertial, km) at time tt -> Earth-fixed frame where the pad is at (0, R) "up".
function fixed(x, y, tt) { const [a, b] = rot(x, y, -W * tt); return rot(a, b, Math.PI / 2); } // pad -> (0,R)
function sideView(g, box, t, focus, opts) {
  const { x: X, y: Y, w, h } = box;
  g.save(); g.beginPath(); g.rect(X, Y, w, h); g.clip();
  const fa = fixed(focus[0], focus[1], t);
  const alt = Math.hypot(fa[0], fa[1]) - R;
  sky(g, X, Y, w, h, alt);
  // camera: centre between pad and focus, scale so both fit (min span)
  const pad = [0, R];
  const cx = (fa[0] + (opts.keepPad ? pad[0] : fa[0])) / 2, cy = (fa[1] + (opts.keepPad ? pad[1] : fa[1])) / 2;
  const span = Math.max(opts.minSpan, opts.keepPad ? Math.hypot(fa[0] - pad[0], fa[1] - pad[1]) * 1.35 : 0);
  const s = Math.min(w, h) / span;
  const P = (p) => [X + w / 2 + (p[0] - cx) * s, Y + h / 2 - (p[1] - cy) * s];
  // Earth
  const e = P([0, 0]);
  g.fillStyle = "#14361f"; g.beginPath(); g.arc(e[0], e[1], R * s, 0, Math.PI * 2); g.fill();
  g.strokeStyle = "rgba(140,210,255,0.55)"; g.lineWidth = 2; g.beginPath(); g.arc(e[0], e[1], R * s + 1, 0, Math.PI * 2); g.stroke();
  // altitude guide lines
  g.setLineDash([4, 6]); g.lineWidth = 1; g.strokeStyle = "rgba(255,255,255,0.18)"; g.font = "11px IBM Plex Sans, sans-serif"; g.fillStyle = "rgba(255,255,255,0.45)";
  for (const a of [50, 100, 200, 400]) { if (a * s < 30 || (R + a) * s > 4e6) continue; g.beginPath(); g.arc(e[0], e[1], (R + a) * s, -Math.PI / 2 - 0.4, -Math.PI / 2 + 0.6); g.stroke(); const q = P([0, R + a]); g.fillText(`${a} km`, q[0] + 6, q[1] - 3); }
  g.setLineDash([]);
  // pad and tower
  const pp = P(pad); g.fillStyle = "#cfcac0"; g.fillRect(pp[0] - 9, pp[1] - 2, 18, 3); g.fillStyle = "#555"; g.fillRect(pp[0] - 14, pp[1] - 22, 3, 22);
  // trails
  for (const tr of opts.trails) {
    g.strokeStyle = tr.color; g.lineWidth = 2; g.beginPath(); let on = false;
    for (let tt = tr.t0; tt <= t; tt += tr.dt) { const st = tr.fn(tt); if (!st) continue; const q = P(fixed(st.x, st.y, tt)); if (!on) { g.moveTo(q[0], q[1]); on = true; } else g.lineTo(q[0], q[1]); }
    g.stroke();
  }
  // vehicles
  for (const v of opts.vehicles) {
    const q = P(fixed(v.s.x, v.s.y, t));
    let ang;
    if (v.att != null) { const d = fixed(Math.cos(v.att), Math.sin(v.att), t); const d0 = fixed(0, 0, t); ang = Math.atan2(-(d[1] - d0[1]), d[0] - d0[0]); }
    else { const vx = v.s.vx + W * v.s.y, vy = v.s.vy - W * v.s.x; const d = fixed(vx, vy, t); const d0 = fixed(0, 0, t); const sp = Math.hypot(vx, vy); ang = sp < 0.02 ? -Math.PI / 2 : Math.atan2(-(d[1] - d0[1]), d[0] - d0[0]); }
    drawRocket(g, q[0], q[1], ang, v.kind, v.thrust, v.scale ?? 1);
    if (v.label) { g.font = "600 12px IBM Plex Sans, sans-serif"; g.fillStyle = "#fff"; g.fillText(v.label, q[0] + 14, q[1] - 10); }
  }
  g.restore();
  return { s };
}

/* ---------- orbit view (inertial) ---------- */
function orbitView(g, box, t) {
  const { x: X, y: Y, w, h } = box;
  g.save(); g.beginPath(); g.rect(X, Y, w, h); g.clip();
  g.fillStyle = "#05070c"; g.fillRect(X, Y, w, h);
  g.fillStyle = "rgba(255,255,255,0.6)"; for (let i = 0; i < 90; i += 1) g.fillRect(X + ((i * 131.7) % w), Y + ((i * 71.3) % h), 1.2, 1.2);
  const s = (Math.min(w, h) * 0.42) / (R + 450);
  const cx = X + w / 2, cy = Y + h / 2;
  const P = (x, y) => { const [a, b] = rot(x, y, Math.PI / 2); return [cx + a * s, cy - b * s]; };
  const grd = g.createRadialGradient(cx - R * s * 0.3, cy - R * s * 0.3, R * s * 0.2, cx, cy, R * s);
  grd.addColorStop(0, "#2f6fae"); grd.addColorStop(1, "#0d2a4a"); g.fillStyle = grd; g.beginPath(); g.arc(cx, cy, R * s, 0, Math.PI * 2); g.fill();
  g.strokeStyle = "rgba(120,200,255,0.5)"; g.lineWidth = 3; g.beginPath(); g.arc(cx, cy, R * s + 3, 0, Math.PI * 2); g.stroke();
  // pad marker turning with the Earth
  const pd = M.pad(t); const pq = P(pd.x, pd.y); g.fillStyle = "#cfcac0"; g.beginPath(); g.arc(pq[0], pq[1], 4, 0, Math.PI * 2); g.fill();
  g.font = "12px IBM Plex Sans, sans-serif"; g.fillStyle = "#cfcac0"; g.fillText("launch site", pq[0] + 8, pq[1] + 14);
  // full orbit path (one period from SECO), and ascent path
  g.strokeStyle = "rgba(79,151,236,0.85)"; g.lineWidth = 2; g.beginPath();
  for (let tt = M.tSECO; tt <= M.tEnd; tt += 30) { const st = M.stack(tt); const q = P(st.x, st.y); tt === M.tSECO ? g.moveTo(q[0], q[1]) : g.lineTo(q[0], q[1]); } g.closePath(); g.stroke();
  g.strokeStyle = C.s2; g.beginPath(); for (let tt = 0; tt <= M.tSECO; tt += 5) { const st = M.stack(tt); const q = P(st.x, st.y); tt === 0 ? g.moveTo(q[0], q[1]) : g.lineTo(q[0], q[1]); } g.stroke();
  const st = M.stack(t); const q = P(st.x, st.y);
  const sats = M.sats(t);
  if (sats) {
    const th0 = Math.atan2(st.y, st.x);
    for (const sv of sats) {
      let d = Math.atan2(sv.y, sv.x) - th0; d = Math.atan2(Math.sin(d), Math.cos(d));
      const th = th0 + d * SPREAD, rr = Math.hypot(sv.x, sv.y);
      const a = P(rr * Math.cos(th), rr * Math.sin(th)); g.fillStyle = C.sat; g.beginPath(); g.arc(a[0], a[1], 3.4, 0, Math.PI * 2); g.fill();
    }
    g.font = "11px IBM Plex Sans, sans-serif"; g.fillStyle = "rgba(255,255,255,0.55)"; g.fillText(`satellite spacing drawn ${SPREAD}× larger`, X + 14, Y + h - 70);
  }
  g.fillStyle = C.s2; g.beginPath(); g.arc(q[0], q[1], sats ? 3 : 5, 0, Math.PI * 2); g.fill();
  g.font = "600 13px IBM Plex Sans, sans-serif"; g.fillStyle = sats ? C.sat : C.s2;
  g.fillText(sats ? `${sats.length} satellites · closed orbit` : "stage 2", q[0] + 10, q[1] - 8);
  g.restore();
}

/* ---------- overlay UI ---------- */
let root, cv, ctx2d, raf = null, tSim = 0, playing = true, lastNow = null, rate = 1;
function speedAt(t) { return t < M.tDeploy + 40 ? 12 : 240; } // time warp: ascent x12, orbit x240

function hud(g, box, title, s, color, extra) {
  const T = telem(s); const fam = clsFam(T.cls);
  g.save(); g.fillStyle = "rgba(5,7,12,0.62)"; g.fillRect(box.x + 12, box.y + 12, 250, 96);
  g.font = "600 12px IBM Plex Sans, sans-serif"; g.fillStyle = color; g.fillText(title.toUpperCase(), box.x + 24, box.y + 32);
  g.font = "600 22px IBM Plex Sans, sans-serif"; g.fillStyle = "#fff";
  g.fillText(`${fmt(Math.round(T.kmh))} km/h`, box.x + 24, box.y + 60);
  g.font = "13px IBM Plex Sans, sans-serif"; g.fillStyle = "#cfcac0"; g.fillText(`altitude ${fmt(Math.max(0, T.h), T.h < 10 ? 2 : 1)} km`, box.x + 24, box.y + 80);
  g.fillStyle = C[fam]; g.fillText(extra ?? `path now: ${fam === "closed" ? "closed orbit" : fam}`, box.x + 24, box.y + 98);
  g.restore();
}

function frame(now) {
  if (!root || root.hidden) { raf = null; return; }
  const dt = lastNow == null ? 0 : Math.min((now - lastNow) / 1000, 0.1); lastNow = now;
  if (playing) { tSim = Math.min(M.tEnd, tSim + dt * speedAt(tSim) * rate); if (tSim >= M.tEnd) playing = false; }
  draw(); syncUi();
  raf = requestAnimationFrame(frame);
}
function layout() {
  const dpr = window.devicePixelRatio || 1; const r = cv.getBoundingClientRect();
  cv.width = Math.round(r.width * dpr); cv.height = Math.round(r.height * dpr); ctx2d.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { W: r.width, H: r.height };
}
let dims = null;
function draw() {
  const g = ctx2d; const { W: Wd, H: Ht } = dims; const t = tSim;
  g.clearRect(0, 0, Wd, Ht); g.fillStyle = "#05070c"; g.fillRect(0, 0, Wd, Ht);
  const gap = 10, leftW = Math.round(Wd * 0.62);
  const A = { x: 0, y: 0, w: leftW - gap / 2, h: Ht }, B = { x: leftW + gap / 2, y: 0, w: Wd - leftW - gap / 2, h: Ht };
  const st = M.stack(t), bo = M.booster(t);
  // Left: ascent side view, then the orbit view
  const toOrbit = Math.max(0, Math.min(1, (t - (M.tDeploy + 15)) / 25));
  if (toOrbit < 1) {
    sideView(g, A, t, [st.x, st.y], { keepPad: true, minSpan: 60, trails: [{ fn: M.stack, t0: 0, dt: 2, color: C.s2 }],
      vehicles: [t < M.tSep ? { s: st, kind: "stack", thrust: true, label: "rocket" } : { s: st, kind: "stage2", thrust: t < M.tSECO, label: t < M.tSECO ? "stage 2" : t < M.tDeploy ? "stage 2 + satellites" : "satellites separating" }] });
  }
  if (toOrbit > 0) { g.save(); g.globalAlpha = toOrbit; orbitView(g, A, t); g.restore(); }
  hud(g, A, t < M.tSep ? "Rocket" : "Stage 2", st, C.s2);
  // Right: booster camera
  if (t < M.tSep) {
    sideView(g, B, t, [st.x, st.y], { keepPad: false, minSpan: 30, trails: [], vehicles: [{ s: st, kind: "stack", thrust: true }] });
    hud(g, B, "Booster (attached)", st, C.boost);
  } else {
    const done = t >= M.tLand;
    sideView(g, B, t, [bo.x, bo.y], { keepPad: true, minSpan: done ? 3 : 25, trails: [{ fn: M.booster, t0: M.tSep, dt: 1, color: C.boost }],
      vehicles: [{ s: bo, kind: "booster", thrust: bo.thrust, att: bo.att, label: done ? "landed" : "booster" }] });
    hud(g, B, "Booster", bo, C.boost, done ? "landed on the pad" : `path now: ${clsFam(telem(bo).cls) === "closed" ? "closed orbit" : "impact (must come back)"}`);
  }
  // Clock and current event
  g.font = "600 30px IBM Plex Mono, monospace"; g.fillStyle = "#fff"; g.textAlign = "center"; g.fillText(clock(t), A.w / 2, Ht - 58);
  const ev = [...M.events].reverse().find((e) => e.t <= t + 0.01);
  if (ev) { g.font = "600 17px IBM Plex Sans, sans-serif"; g.fillStyle = ev.who === "booster" ? C.boost : ev.who === "sats" ? C.sat : C.s2; g.fillText(ev.label, A.w / 2, Ht - 32); }
  g.textAlign = "left";
  g.font = "11px IBM Plex Sans, sans-serif"; g.fillStyle = "rgba(255,255,255,0.55)";
  g.fillText("Illustrative simulation · generic reusable two-stage rocket · no air drag · rockets drawn much larger than true size", 14, Ht - 10);
}

function syncUi() {
  const sl = root.querySelector("#ms-t"); if (document.activeElement !== sl) sl.value = tSim;
  root.querySelector("#ms-play").textContent = playing ? "Pause" : tSim >= M.tEnd ? "Replay" : "Play";
  const marks = root.querySelector("#ms-ev"); const cur = [...M.events].filter((e) => e.t <= tSim + 0.01).length;
  [...marks.children].forEach((c, i) => c.classList.toggle("on", i < cur));
}

export function openMission(reduced = false) {
  if (!M) M = simulateMission({ nSats: 8 });
  if (!root) {
    root = document.createElement("div"); root.id = "mission"; root.setAttribute("role", "dialog"); root.setAttribute("aria-label", "Mission animation: launch, booster landing and satellites to orbit");
    root.innerHTML = `<div class="ms-head"><div><p class="ms-k">Mission · illustrative simulation</p><h2>Launch to orbit, and the booster comes home</h2></div>
      <div class="ms-btns"><button type="button" class="btn" id="ms-play">Pause</button><button type="button" class="btn" id="ms-restart">Restart</button>
      <span class="ms-rate"><button type="button" class="btn" data-r="0.5">½×</button><button type="button" class="btn" data-r="1">1×</button><button type="button" class="btn" data-r="2">2×</button></span>
      <button type="button" class="btn btn-primary" id="ms-close">Close (Esc)</button></div></div>
      <canvas id="ms-cv"></canvas>
      <div class="ms-foot"><input type="range" id="ms-t" min="0" max="${M.tEnd}" step="1" aria-label="Mission time"><ol id="ms-ev">${M.events.map((e) => `<li data-t="${e.t}"><b>${clock(e.t)}</b> ${e.label}</li>`).join("")}</ol>
      <p class="ms-note">The speed decision in one flight: the booster stops at about ${fmt(M.stats.sepSpeedKms * 3600)} km/h, far below orbital speed, so its path is impact class and it flies back (lands ${fmt(M.stats.landingErrorKm * 1000)} m from the pad in this model). Stage 2 keeps burning until its path closes: an orbit of ${fmt(M.stats.orbitPerigeeKm)} × ${fmt(M.stats.orbitApogeeKm)} km, then ${M.sats(M.tDeploy + 1).length} satellites separate.</p></div>`;
    document.body.append(root);
    cv = root.querySelector("#ms-cv"); ctx2d = cv.getContext("2d");
    root.querySelector("#ms-close").addEventListener("click", closeMission);
    root.querySelector("#ms-play").addEventListener("click", () => { if (tSim >= M.tEnd) tSim = 0; playing = !playing; });
    root.querySelector("#ms-restart").addEventListener("click", () => { tSim = 0; playing = true; });
    root.querySelector("#ms-t").addEventListener("input", (e) => { tSim = Number(e.target.value); if (!playing) draw(); });
    for (const b of root.querySelectorAll("[data-r]")) b.addEventListener("click", () => { rate = Number(b.dataset.r); });
    for (const li of root.querySelectorAll("#ms-ev li")) li.addEventListener("click", () => { tSim = Number(li.dataset.t); draw(); syncUi(); });
    root.addEventListener("keydown", (e) => { if (e.key === "Escape") closeMission(); else if (e.key === " ") { root.querySelector("#ms-play").click(); e.preventDefault(); } e.stopPropagation(); });
    window.addEventListener("resize", () => { if (!root.hidden) { dims = layout(); draw(); } });
  }
  root.hidden = false; tSim = 0; playing = !reduced; lastNow = null;
  dims = layout(); draw(); syncUi();
  root.querySelector("#ms-close").focus();
  if (!raf) raf = requestAnimationFrame(frame);
}
export function closeMission() { if (root) root.hidden = true; }
export const missionOpen = () => Boolean(root && !root.hidden);
/** For recording: jump to a time and draw synchronously. */
export function missionAt(t) { tSim = t; playing = false; dims = layout(); draw(); syncUi(); }
export const missionInfo = () => (M ? { tEnd: M.tEnd, tSECO: M.tSECO, tSep: M.tSep, tLand: M.tLand, tDeploy: M.tDeploy } : null);
