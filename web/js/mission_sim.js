// Full mission for the "Mission" animation: launch, stage separation, booster return to the pad,
// second stage to orbit, satellite deployment.
// ILLUSTRATIVE SIMULATION: point masses in one plane, inverse-square gravity, NO AIR DRAG.
// The ascent (stack and stage 2) is exactly ascent.js simulate(1). The booster return uses
// prescribed accelerations (boostback 0.030, entry 0.035, landing up to 0.040 km/s^2) with simple
// guidance; it is not a model of any real vehicle. Units: km, s, km/s. Origin: Earth centre,
// inertial plane of ascent.js. The launch pad starts at (R, 0) and turns with the Earth at
// OMEGA*cos(LAT) rad/s in this plane (its speed is OMEGA*R*cos(LAT), as in ascent.js).
import { simulate, MU, R, OMEGA, LAT_DEG } from "./ascent.js";

const W = OMEGA * Math.cos((LAT_DEG * Math.PI) / 180); // pad angular rate in the plane (rad/s)
const A_BOOST = 0.030, A_ENTRY = 0.035, A_LAND = 0.040;
const FLIP_S = 4, ENTRY_ALT = 60, ENTRY_S = 15, DT = 0.1;

const hyp = Math.hypot;
const ang = (x, y) => Math.atan2(y, x);

function grav(x, y) { const r = hyp(x, y); const k = -MU / (r * r * r); return [k * x, k * y]; }
/** RK4 step with a constant extra acceleration (ax, ay). */
function rk4(s, dt, ax = 0, ay = 0) {
  const f = (x, y, vx, vy) => { const g = grav(x, y); return [vx, vy, g[0] + ax, g[1] + ay]; };
  const k1 = f(s[0], s[1], s[2], s[3]);
  const k2 = f(s[0] + 0.5 * dt * k1[0], s[1] + 0.5 * dt * k1[1], s[2] + 0.5 * dt * k1[2], s[3] + 0.5 * dt * k1[3]);
  const k3 = f(s[0] + 0.5 * dt * k2[0], s[1] + 0.5 * dt * k2[1], s[2] + 0.5 * dt * k2[2], s[3] + 0.5 * dt * k2[3]);
  const k4 = f(s[0] + dt * k3[0], s[1] + dt * k3[1], s[2] + dt * k3[2], s[3] + dt * k3[3]);
  return s.map((v, i) => v + (dt / 6) * (k1[i] + 2 * k2[i] + 2 * k3[i] + k4[i]));
}
/** Ground-relative velocity, local up/east unit vectors, altitude. */
function local(s) {
  const r = hyp(s[0], s[1]); const ur = [s[0] / r, s[1] / r], ut = [-ur[1], ur[0]];
  const vrel = [s[2] + W * s[1], s[3] - W * s[0]];
  return { r, h: r - R, ur, ut, vrel, vr: vrel[0] * ur[0] + vrel[1] * ur[1], vh: vrel[0] * ut[0] + vrel[1] * ut[1] };
}
const padAngle = (t) => W * t;
/** Downrange distance (km along the ground) of position s from the pad at time t. */
const rangeErr = (s, t) => { let d = ang(s[0], s[1]) - padAngle(t); d = Math.atan2(Math.sin(d), Math.cos(d)); return R * d; };
function elements(s) {
  const r = hyp(s[0], s[1]), v2 = s[2] * s[2] + s[3] * s[3];
  const eps = v2 / 2 - MU / r, h = s[0] * s[3] - s[1] * s[2];
  const e = Math.sqrt(Math.max(0, 1 + (2 * eps * h * h) / (MU * MU)));
  const a = -MU / (2 * eps);
  return { a, e, rp: a * (1 - e), ra: a * (1 + e), period: eps < 0 ? 2 * Math.PI * Math.sqrt(a ** 3 / MU) : Infinity };
}
/** Linear interpolation over evenly spaced samples [t0, t0+dt, ...] of arrays. */
function sampler(t0, dt, arr) {
  return (t) => {
    const u = Math.min(Math.max((t - t0) / dt, 0), arr.length - 1);
    const i = Math.min(Math.floor(u), arr.length - 2), f = u - i;
    if (arr.length === 1) return arr[0];
    const a = arr[i], b = arr[i + 1];
    return a.map((v, k) => v + (b[k] - v) * f);
  };
}

/** Booster flight after separation. Tb = boostback burn length; full = run the landing burn. */
function flyBooster(s0, tSep, Tb, full) {
  let s = s0.slice(), t = tSep, phase = "flip";
  const out = []; let tEntry = null, tLandBurn = null, apogee = local(s).h;
  const ev = {};
  const tBbStart = tSep + FLIP_S, tBbEnd = tBbStart + Tb;
  for (let n = 0; n < 200000; n += 1) {
    const L = local(s);
    if (L.h > apogee) apogee = L.h;
    let a = [0, 0], thrust = false;
    if (t < tBbStart) phase = "flip";
    else if (t < tBbEnd) { phase = "boostback"; a = [-L.ut[0] * A_BOOST, -L.ut[1] * A_BOOST]; thrust = true; }
    else if (tEntry == null) {
      phase = "coast";
      if (L.vr < 0 && L.h <= ENTRY_ALT) { tEntry = t; ev.entry = t; }
    }
    if (tEntry != null && t < tEntry + ENTRY_S) {
      phase = "entry"; const vn = hyp(L.vrel[0], L.vrel[1]);
      a = [-L.vrel[0] / vn * A_ENTRY, -L.vrel[1] / vn * A_ENTRY]; thrust = true;
    } else if (tEntry != null && tLandBurn == null) {
      phase = "descent";
      const g = MU / (L.r * L.r), vn = hyp(L.vrel[0], L.vrel[1]);
      if (full && vn * vn / (2 * 0.7 * (A_LAND - g)) >= L.h) { tLandBurn = t; ev.landing = t; }
    }
    if (tLandBurn != null) {
      phase = "landing"; thrust = true;
      const g = MU / (L.r * L.r), anet = 0.8 * (A_LAND - g);
      const vrDes = -Math.max(0.0015, Math.sqrt(2 * anet * Math.max(L.h, 0)));
      const tgo = Math.max(2, Math.abs(L.vr) / anet + 1);
      const eh = rangeErr(s, t);
      const vcap = Math.min(0.4, 0.5 * Math.abs(L.vr));
      const vhDes = Math.max(-vcap, Math.min(vcap, -eh / tgo)) * Math.min(1, L.h / 0.3);
      // Vertical first (it decides a soft touchdown), the rest of the thrust steers sideways.
      // Feed-forward anet removes the lag of the speed profile.
      const ff = -L.vr > 0.004 ? anet : 0;
      const cr = Math.max(0, Math.min(A_LAND, (vrDes - L.vr) / 0.5 + g + ff));
      const chMax = Math.sqrt(Math.max(0, A_LAND * A_LAND - cr * cr));
      const ch = Math.max(-chMax, Math.min(chMax, (vhDes - L.vh) / 2.0));
      a = [L.ur[0] * cr + L.ut[0] * ch, L.ur[1] * cr + L.ut[1] * ch];
    }
    out.push([t, s[0], s[1], s[2], s[3], phase, thrust, a[0], a[1]]);
    const sn = rk4(s, DT, a[0], a[1]);
    if (local(sn).h <= 0) {
      // touchdown: interpolate to h = 0
      const h0 = L.h, h1 = local(sn).h, f = h0 / (h0 - h1);
      const st = s.map((v, k) => v + (sn[k] - v) * f), tt = t + DT * f;
      return { samples: out, tTouch: tt, sTouch: st, tEntry, tLandBurn, tBbStart, tBbEnd, apogee };
    }
    s = sn; t += DT;
  }
  throw new Error("booster never reached the ground");
}

export function simulateMission(opts = { nSats: 8 }) {
  const nSats = opts.nSats ?? 8;
  const asc = simulate(1);
  const rows = asc.rows; // [t, x, y, vx, vy, phase, m], dt 0.5
  const tSep = asc.tSep, tSECO = asc.tCutoff, tDeploy = tSECO + 60;
  const dtA = rows[1][0] - rows[0][0];
  const ascAt = (t) => {
    const u = Math.min(Math.max(t / dtA, 0), rows.length - 1);
    const i = Math.min(Math.floor(u), rows.length - 2), f = u - i;
    const a = rows[i], b = rows[i + 1];
    return [1, 2, 3, 4].map((k) => a[k] + (b[k] - a[k]) * f);
  };

  // Stage 2 after SECO: two-body, 1 s samples.
  const sSECO = [asc.r[0], asc.r[1], asc.v[0], asc.v[1]];
  const el = elements(sSECO);
  const periodS = el.period, tEnd = tSECO + periodS;
  const orb = [sSECO]; { let s = sSECO; for (let t = tSECO; t < tEnd + 2; t += 1) { s = rk4(rk4(s, 0.5), 0.5); orb.push(s); } }
  const orbAt = sampler(tSECO, 1, orb);

  // Booster: bisection on the boostback length so that the full flight (with landing burn) ends at the pad.
  const sSep = ascAt(tSep);
  const impactErr = (Tb) => { const f = flyBooster(sSep, tSep, Tb, true); return rangeErr(f.sTouch, f.tTouch); };
  let lo = 0, hi = 400, elo = impactErr(lo), ehi = impactErr(hi);
  if (Math.sign(elo) === Math.sign(ehi)) throw new Error(`boostback bracket failed: ${elo} ${ehi}`);
  for (let k = 0; k < 60; k += 1) {
    const mid = 0.5 * (lo + hi), em = impactErr(mid);
    if (Math.sign(em) === Math.sign(elo)) { lo = mid; elo = em; } else { hi = mid; ehi = em; }
  }
  const Tb = 0.5 * (lo + hi);
  const B = flyBooster(sSep, tSep, Tb, true);
  const tLand = B.tTouch;
  const LT = local(B.sTouch);
  const touchdownSpeedMs = hyp(LT.vrel[0], LT.vrel[1]) * 1000;
  const landingErrorKm = Math.abs(rangeErr(B.sTouch, tLand));

  // Booster attitude (nose direction) per sample, smoothed so turns take a few seconds.
  const bs = B.samples, bArr = [];
  let attPrev = null;
  for (const [t, x, y, vx, vy, phase, thrust, ax, ay] of bs) {
    const L = local([x, y, vx, vy]);
    let target;
    if (thrust) target = ang(ax, ay);
    else if (phase === "flip") target = ang(-L.ut[0], -L.ut[1]);
    else target = ang(-L.vrel[0], -L.vrel[1]); // tail first
    if (attPrev == null) attPrev = ang(L.vrel[0], L.vrel[1]);
    let d = Math.atan2(Math.sin(target - attPrev), Math.cos(target - attPrev));
    const rate = phase === "flip" ? 0.25 : 0.08; // per 0.1 s step
    attPrev += Math.max(-rate, Math.min(rate, d * 0.35));
    bArr.push([x, y, vx, vy, attPrev]);
  }
  const bAt = sampler(tSep, DT, bArr);
  const phaseAt = (t) => { const i = Math.min(Math.max(Math.round((t - tSep) / DT), 0), bs.length - 1); return [bs[i][5], bs[i][6]]; };

  // Satellites: inherit stage-2 state at deployment plus a small along-track push.
  const s2d = orbAt(tDeploy), vn = hyp(s2d[2], s2d[3]);
  const sats = [];
  for (let k = 0; k < nSats; k += 1) {
    const dv = nSats > 1 ? (-0.0006 + (0.0012 * k) / (nSats - 1)) : 0;
    let s = [s2d[0], s2d[1], s2d[2] + (s2d[2] / vn) * dv, s2d[3] + (s2d[3] / vn) * dv];
    const arr = [s]; for (let t = tDeploy; t < tEnd + 2; t += 1) { s = rk4(rk4(s, 0.5), 0.5); arr.push(s); }
    sats.push({ at: sampler(tDeploy, 1, arr), el: elements(arr[0]) });
  }

  const pad = (t) => ({ x: R * Math.cos(padAngle(t)), y: R * Math.sin(padAngle(t)) });
  const stack = (t) => {
    if (t < tSECO) { const s = ascAt(t); return { x: s[0], y: s[1], vx: s[2], vy: s[3], phase: t < tSep ? "stack" : "stage2" }; }
    const s = orbAt(t); return { x: s[0], y: s[1], vx: s[2], vy: s[3], phase: "orbit" };
  };
  const booster = (t) => {
    if (t < tSep) {
      const s = ascAt(t), L = local(s);
      const vn2 = hyp(L.vrel[0], L.vrel[1]);
      const att = vn2 > 0.01 ? ang(L.vrel[0], L.vrel[1]) : ang(L.ur[0], L.ur[1]);
      return { x: s[0], y: s[1], vx: s[2], vy: s[3], phase: "attached", thrust: true, att };
    }
    if (t >= tLand) {
      const p = pad(t); const th = padAngle(t);
      return { x: p.x, y: p.y, vx: -W * p.y, vy: W * p.x, phase: "landed", thrust: false, att: th };
    }
    const s = bAt(t); const [phase, thrust] = phaseAt(t);
    return { x: s[0], y: s[1], vx: s[2], vy: s[3], phase, thrust, att: s[4] };
  };
  const satsAt = (t) => (t < tDeploy ? null : sats.map((q) => { const s = q.at(t); return { x: s[0], y: s[1] }; }));

  const events = [
    { t: 0, label: "Liftoff", who: "stack" },
    { t: tSep, label: "Main engine cutoff and stage separation", who: "stack" },
    { t: tSep + 3, label: "Second-stage ignition", who: "stage2" },
    { t: B.tBbStart, label: "Boostback burn", who: "booster" },
    { t: B.tBbEnd, label: "Boostback burn ends", who: "booster" },
    { t: B.tEntry, label: "Entry burn", who: "booster" },
    { t: B.tLandBurn, label: "Landing burn", who: "booster" },
    { t: tLand, label: "Touchdown", who: "booster" },
    { t: tSECO, label: "Second-stage engine cutoff: orbit", who: "stage2" },
    { t: tDeploy, label: "Satellites deployed", who: "sats" },
  ].sort((a, b) => a.t - b.t);

  const Ls = local(sSep);
  const stats = {
    landingErrorKm, touchdownSpeedMs, boosterApogeeKm: B.apogee,
    sepAltKm: Ls.h, sepSpeedKms: hyp(Ls.vrel[0], Ls.vrel[1]), // speed relative to the ground
    orbitPerigeeKm: el.rp - R, orbitApogeeKm: el.ra - R,
    boostbackS: Tb, satPerigeeMinKm: Math.min(...sats.map((q) => q.el.rp - R)),
  };
  return { tSep, tSECO, tDeploy, tLand, tEnd, periodS, stack, booster, sats: satsAt, pad, events, stats };
}
